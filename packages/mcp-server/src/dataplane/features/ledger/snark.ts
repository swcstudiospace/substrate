/**
 * CF-LEDGER-11's external prover and verifier: the snarkjs command over the circuit artefacts built by
 * `tools/ledger-snark`, and the Groth16 verifier program on Solana devnet, run by transaction simulation.
 *
 * `SUBSTRATE_SNARK=on` turns it on. `SUBSTRATE_SNARK_DIR/<circuit version>/` holds `period_root.wasm`, `final.zkey`,
 * `verification_key.json` and `circuit.json` (`depth`, and `program_id` once the program is deployed).
 * `SUBSTRATE_SNARK_SNARKJS` names the command (default `snarkjs`).
 */
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bs58decode, createRpc, isBase58Pubkey, merkleRootHex, type Runner } from "@substrate/ledger";
import { z } from "zod";
import { DEVNET_GENESIS_HASH } from "../../../anchor.ts";
import { envFlag } from "../../../env-flag.ts";

export interface SnarkProof {
	/** The snarkjs proof and its public signals, as stored. */
	proof: Uint8Array;
	publicSignals: readonly string[];
}

export interface SnarkStatement {
	poseidonRoot: string;
	sha256Root: string;
	count: number;
}

export interface SnarkPort {
	/** Null when the circuit version's artefacts are in place, else the reason. */
	ready(circuitVersion: string): Promise<string | null>;
	/** The Poseidon root of the leaves, read from the circuit witness. */
	poseidonRoot(hashes: readonly string[], circuitVersion: string): Promise<string>;
	/** A Groth16 proof that passed the local verification key; throws when the tools cannot produce one. */
	prove(hashes: readonly string[], circuitVersion: string): Promise<SnarkProof>;
	/** False when the devnet program rejects the proof for this statement; throws when it cannot be asked. */
	verifyOnDevnet(input: SnarkStatement & { proof: Uint8Array; circuitVersion: string; rpcUrl: string; payer: string }): Promise<boolean>;
}

/** The circuit's public signals in order: the Poseidon root, the SHA-256 root as two 128-bit halves, the leaf count. */
export function publicSignals({ poseidonRoot, sha256Root, count }: SnarkStatement): string[] {
	return [BigInt(`0x${poseidonRoot}`), BigInt(`0x${sha256Root.slice(0, 32)}`), BigInt(`0x${sha256Root.slice(32)}`), BigInt(count)].map(String);
}

const manifestSchema = z.object({ depth: z.number().int().min(1).max(16), program_id: z.string().refine(isBase58Pubkey).optional() });

const zField = z.string().regex(/^\d{1,78}$/);
const zG1 = z.tuple([zField, zField, z.string()]);
const zG2 = z.tuple([z.tuple([zField, zField]), z.tuple([zField, zField]), z.array(z.string())]);
const proofSchema = z.object({ proof: z.object({ pi_a: zG1, pi_b: zG2, pi_c: zG1 }), public: z.array(zField) });

/** The BN254 base field modulus; negating a G1 point negates its y coordinate in this field. */
const FIELD_MODULUS = 21888242871839275222246405745257275088696311157297823662689037894645226208583n;

const word = (value: string | bigint): Buffer => Buffer.from(BigInt(value).toString(16).padStart(64, "0"), "hex");

/** The verifier program's instruction data: -A, B, C in big-endian (G2 as c1, c0), then the public signals. */
function instructionData({ pi_a, pi_b, pi_c }: z.infer<typeof proofSchema>["proof"], signals: readonly string[]): Buffer {
	const [ax, ay] = pi_a;
	const [bx, by] = pi_b;
	const [cx, cy] = pi_c;
	const negated = (FIELD_MODULUS - BigInt(ay)) % FIELD_MODULUS;
	return Buffer.concat([ax, negated, bx[1], bx[0], by[1], by[0], cx, cy, ...signals].map(word));
}

/** An unsigned legacy transaction calling `programId` with `data` and no accounts, for a simulation that skips signatures. */
function unsignedTransaction(payer: string, programId: string, data: Buffer): Buffer {
	const length = data.length;
	const compactLength = length < 128 ? [length] : [(length & 0x7f) | 0x80, length >> 7];
	return Buffer.concat([
		Buffer.from([1]),
		Buffer.alloc(64),
		Buffer.from([1, 0, 1, 2]),
		bs58decode(payer),
		bs58decode(programId),
		Buffer.alloc(32),
		Buffer.from([1, 1, 0, ...compactLength]),
		data,
	]);
}

const simulationSchema = z.object({ result: z.object({ value: z.object({ err: z.unknown(), logs: z.array(z.string()).nullable() }) }) });
/** The program's own refusal: a custom error from the only instruction. */
const rejectionSchema = z.object({ InstructionError: z.tuple([z.literal(0), z.object({ Custom: z.number() })]) });

export function externalSnark(deps: { runner: Runner; env: Readonly<Record<string, string | undefined>>; fetch: typeof fetch }): SnarkPort | null {
	const { env } = deps;
	if (!envFlag(env["SUBSTRATE_SNARK"])) return null;
	const root = env["SUBSTRATE_SNARK_DIR"] ?? "";
	const command = env["SUBSTRATE_SNARK_SNARKJS"] ?? "snarkjs";

	const directory = (circuitVersion: string): string => {
		if (root === "") throw new Error("SUBSTRATE_SNARK_DIR is not set");
		return join(root, circuitVersion);
	};
	const manifest = async (circuitVersion: string): Promise<z.infer<typeof manifestSchema>> =>
		manifestSchema.parse(JSON.parse(await readFile(join(directory(circuitVersion), "circuit.json"), "utf8")));
	const snarkjs = async (...args: string[]): Promise<void> => {
		const run = await deps.runner([command, ...args]);
		if (run.code !== 0) throw new Error(`snarkjs ${args.slice(0, 2).join(" ")} did not succeed (exit ${String(run.code)})`);
	};

	/** Calculates the witness for the leaves in a scratch directory that lives as long as `use`. */
	const withWitness = async <T>(hashes: readonly string[], circuitVersion: string, use: (scratch: string, witness: string) => Promise<T>): Promise<T> => {
		const { depth } = await manifest(circuitVersion);
		const size = 2 ** depth;
		if (hashes.length === 0 || hashes.length > size) throw new Error(`the circuit takes 1 to ${size} leaves, not ${hashes.length}`);
		const half = (from: number): string[] => Array.from({ length: size }, (_, index) => BigInt(`0x${hashes[index]?.slice(from, from + 32) ?? "0"}`).toString());
		const sha256Root = merkleRootHex(hashes);
		const scratch = await mkdtemp(join(tmpdir(), "ledger-snark-"));
		try {
			const [, shaHi, shaLo, count] = publicSignals({ poseidonRoot: "0", sha256Root, count: hashes.length });
			const input = join(scratch, "input.json");
			const witness = join(scratch, "witness.wtns");
			await writeFile(input, JSON.stringify({ shaHi, shaLo, count, leafHi: half(0), leafLo: half(32) }));
			await snarkjs("wtns", "calculate", join(directory(circuitVersion), "period_root.wasm"), input, witness);
			return await use(scratch, witness);
		} finally {
			await rm(scratch, { recursive: true, force: true });
		}
	};

	return {
		ready: async (circuitVersion) => {
			try {
				await manifest(circuitVersion);
				for (const name of ["period_root.wasm", "final.zkey", "verification_key.json"]) await access(join(directory(circuitVersion), name));
				return null;
			} catch {
				return `the Poseidon batch proof is off: circuit ${circuitVersion} is not built (tools/ledger-snark)`;
			}
		},
		poseidonRoot: (hashes, circuitVersion) =>
			withWitness(hashes, circuitVersion, async (scratch, witness) => {
				const exported = join(scratch, "witness.json");
				await snarkjs("wtns", "export", "json", witness, exported);
				// Signal 0 is the constant one; signal 1 is the circuit's first public output, the root.
				const [, poseidonRoot] = z.tuple([z.literal("1"), zField], z.string()).parse(JSON.parse(await readFile(exported, "utf8")));
				return BigInt(poseidonRoot).toString(16).padStart(64, "0");
			}),
		prove: (hashes, circuitVersion) =>
			withWitness(hashes, circuitVersion, async (scratch, witness) => {
				const proofFile = join(scratch, "proof.json");
				const publicFile = join(scratch, "public.json");
				await snarkjs("groth16", "prove", join(directory(circuitVersion), "final.zkey"), witness, proofFile, publicFile);
				await snarkjs("groth16", "verify", join(directory(circuitVersion), "verification_key.json"), publicFile, proofFile);
				const stored = proofSchema.parse({ proof: JSON.parse(await readFile(proofFile, "utf8")), public: JSON.parse(await readFile(publicFile, "utf8")) });
				return { proof: Buffer.from(JSON.stringify(stored)), publicSignals: stored.public };
			}),
		verifyOnDevnet: async ({ proof, circuitVersion, rpcUrl, payer, ...statement }) => {
			const { program_id: programId } = await manifest(circuitVersion);
			if (programId === undefined) throw new Error("the verifier program is not deployed: circuit.json names no program_id");
			const data = instructionData(proofSchema.parse(JSON.parse(Buffer.from(proof).toString("utf8"))).proof, publicSignals(statement));
			const rpc = createRpc({ url: rpcUrl, timeoutMs: 8_000, attempts: 2, backoffMs: 500, fetchImpl: deps.fetch });
			if ((await rpc.getGenesisHash()) !== DEVNET_GENESIS_HASH) throw new Error("the RPC endpoint is not Solana devnet");
			const response = await deps.fetch(rpcUrl, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "simulateTransaction",
					params: [unsignedTransaction(payer, programId, data).toString("base64"), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }],
				}),
				signal: AbortSignal.timeout(8_000),
			});
			if (!response.ok) throw new Error(`simulateTransaction answered HTTP ${response.status}`);
			const { err, logs } = simulationSchema.parse(await response.json()).result.value;
			if (err === null) return logs?.includes(`Program ${programId} success`) === true;
			if (rejectionSchema.safeParse(err).success) return false;
			throw new Error("devnet could not run the verifier program");
		},
	};
}
