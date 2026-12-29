/**
 * The on-chain half of the hourly zk proof (SUBSTRATE_ZK_PROOF): the transaction that calls our SP1 Groth16 verifier
 * program (`tools/ledger-zk/program`) on Solana devnet. The solana CLI cannot invoke an arbitrary instruction, so the
 * legacy transaction is built and signed here with `node:crypto`.
 *
 * The statement: the public values are `root[32] ‖ count u64 LE`, and the program accepts `proof[356] ‖ public_values[40]`
 * with no accounts only when the proof verifies against its pinned verifying key.
 */
import { createPrivateKey, sign } from "node:crypto";
import { assertDevnetRpcUrl, bs58decode, createRpc } from "@substrate/ledger";
import { z } from "zod";
import { DEVNET_GENESIS_HASH } from "./anchor.ts";

export const ZK_PROOF_BYTES = 356;
export const ZK_PUBLIC_VALUES_BYTES = 40;
/** A Groth16 verification costs about 270k compute units; the default budget of 200k is not enough. */
export const ZK_COMPUTE_UNITS = 500_000;
export const ZK_PROVER = "sp1-6.10.0";
const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";
/** PKCS8 wrapper of a raw ed25519 seed. */
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const RPC_TIMEOUT_MS = 8_000;
const CONFIRM_POLLS = 30;
const CONFIRM_POLL_MS = 2_000;

/** The stored proof bytes, or null when the text is not a proof of the expected size. */
export function decodeZkProof(hex: string): Buffer | null {
	return hex.length === ZK_PROOF_BYTES * 2 && /^[0-9a-f]+$/.test(hex) ? Buffer.from(hex, "hex") : null;
}

export function zkPublicValues(root: string, count: number): Buffer {
	if (!/^[0-9a-f]{64}$/.test(root)) throw new Error("zkPublicValues: root is not 64 lowercase hex characters");
	const values = Buffer.alloc(ZK_PUBLIC_VALUES_BYTES);
	values.write(root, 0, "hex");
	values.writeBigUInt64LE(BigInt(count), 32);
	return values;
}

/** Solana's compact-u16 length, for values below 2^14. */
function shortLength(length: number): number[] {
	return length < 128 ? [length] : [(length & 0x7f) | 0x80, length >> 7];
}

export interface VerifyTransactionInput {
	/** The fee payer, base58. */
	payer: string;
	programId: string;
	proof: Uint8Array;
	publicValues: Uint8Array;
	/** 32 bytes. */
	blockhash: Uint8Array;
}

/** The legacy message: a compute-budget instruction, then the verify instruction, one signer (the payer). */
export function verifyMessage({ payer, programId, proof, publicValues, blockhash }: VerifyTransactionInput): Buffer {
	const limit = Buffer.alloc(5);
	limit.writeUInt8(2, 0); // ComputeBudgetInstruction::SetComputeUnitLimit
	limit.writeUInt32LE(ZK_COMPUTE_UNITS, 1);
	return Buffer.concat([
		// One signature; no read-only signed account; the two programs are read-only and unsigned.
		Buffer.from([1, 0, 2, 3]),
		bs58decode(payer),
		bs58decode(COMPUTE_BUDGET_PROGRAM_ID),
		bs58decode(programId),
		blockhash,
		Buffer.from([2, 1, 0, limit.length]),
		limit,
		Buffer.from([2, 0, ...shortLength(proof.length + publicValues.length)]),
		proof,
		publicValues,
	]);
}

/** The payer's signing key from a solana keypair file (64 numbers: seed then public key). Refuses another account's file. */
export function signingKey(keypairJson: string, payer: string): ReturnType<typeof createPrivateKey> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(keypairJson);
	} catch {
		// The parse error would quote the file.
		throw new Error("the keypair file is not JSON");
	}
	const keypair = z.array(z.number().int().min(0).max(255)).length(64).safeParse(parsed);
	if (!keypair.success) throw new Error("the keypair file is not a 64-byte solana keypair");
	const bytes = Buffer.from(keypair.data);
	if (!bytes.subarray(32).equals(bs58decode(payer))) throw new Error("the keypair file does not hold SOLANA_ANCHOR_PUBKEY");
	return createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, bytes.subarray(0, 32)]), format: "der", type: "pkcs8" });
}

/** The wire transaction; without a key the signature is zero bytes, which only a `sigVerify: false` simulation accepts. */
export function verifyTransaction(input: VerifyTransactionInput, key: ReturnType<typeof createPrivateKey> | null): Buffer {
	const message = verifyMessage(input);
	return Buffer.concat([Buffer.from([1]), key === null ? Buffer.alloc(64) : sign(null, message, key), message]);
}

export interface ZkChain {
	getGenesisHash(): Promise<string>;
	/** `rejected` is the program's own refusal; anything that stops it from judging the proof throws. */
	simulate(proof: Uint8Array, publicValues: Uint8Array): Promise<"accepted" | "rejected">;
	/** Sends and confirms the verify transaction; resolves to its signature. A rejected proof fails preflight and throws. */
	send(proof: Uint8Array, publicValues: Uint8Array, keypairJson: string): Promise<string>;
}

const simulationSchema = z.object({ value: z.object({ err: z.unknown(), logs: z.array(z.string()).nullable() }) });
/** Instruction 1 is the verify call (0 sets the compute budget); the program maps every verification failure to Custom(1). */
const rejectionSchema = z.object({ InstructionError: z.tuple([z.literal(1), z.object({ Custom: z.literal(1) })]) });
const blockhashSchema = z.object({ value: z.object({ blockhash: z.string() }) });
const statusSchema = z.object({ value: z.array(z.object({ err: z.unknown(), confirmationStatus: z.string().nullish() }).nullable()) });

export function createZkChain(options: { rpcUrl: string; programId: string; payer: string; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> }): ZkChain {
	const { rpcUrl, programId, payer, fetchImpl = fetch, sleep = Bun.sleep } = options;
	assertDevnetRpcUrl(rpcUrl);
	const rpc = createRpc({ url: rpcUrl, timeoutMs: RPC_TIMEOUT_MS, attempts: 2, backoffMs: 500, fetchImpl });

	const call = async (method: string, params: unknown[]): Promise<unknown> => {
		const response = await fetchImpl(rpcUrl, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
			signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
		});
		if (!response.ok) throw new Error(`${method} answered HTTP ${response.status}`);
		const body = (await response.json()) as { result?: unknown; error?: { message?: unknown } };
		if (body.error != null) throw new Error(`${method} failed: ${String(body.error.message).slice(0, 200)}`);
		return body.result;
	};

	return {
		getGenesisHash: () => rpc.getGenesisHash(),

		async simulate(proof, publicValues) {
			const transaction = verifyTransaction({ payer, programId, proof, publicValues, blockhash: new Uint8Array(32) }, null);
			const answer = await call("simulateTransaction", [transaction.toString("base64"), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }]);
			const { err, logs } = simulationSchema.parse(answer).value;
			if (err === null) {
				if (logs?.includes(`Program ${programId} success`) !== true) throw new Error("the simulation did not run the verifier program");
				return "accepted";
			}
			if (rejectionSchema.safeParse(err).success) return "rejected";
			throw new Error(`devnet could not run the verifier program: ${JSON.stringify(err).slice(0, 200)}`);
		},

		async send(proof, publicValues, keypairJson) {
			const key = signingKey(keypairJson, payer);
			const { blockhash } = blockhashSchema.parse(await call("getLatestBlockhash", [{ commitment: "confirmed" }])).value;
			const transaction = verifyTransaction({ payer, programId, proof, publicValues, blockhash: bs58decode(blockhash) }, key);
			const signature = z.string().parse(await call("sendTransaction", [transaction.toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]));
			for (let poll = 0; poll < CONFIRM_POLLS; poll++) {
				await sleep(CONFIRM_POLL_MS);
				const [status] = statusSchema.parse(await call("getSignatureStatuses", [[signature]])).value;
				if (status == null) continue;
				if (status.err !== null) throw new Error(`the verify transaction ${signature} failed on chain`);
				if (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized") return signature;
			}
			throw new Error(`the verify transaction ${signature} was not confirmed in time`);
		},
	};
}

/** The only cluster a proof is ever sent to. */
export async function assertZkCluster(chain: Pick<ZkChain, "getGenesisHash">): Promise<void> {
	if ((await chain.getGenesisHash()) !== DEVNET_GENESIS_HASH) throw new Error("the RPC endpoint is not Solana devnet");
}
