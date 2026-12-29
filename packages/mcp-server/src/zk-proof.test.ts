/** The zk verify transaction and the proof job: fake RPC, fake prover, a throwaway ed25519 key. No network, no real clock. */
import { describe, expect, test } from "bun:test";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { bs58decode, formatMemo, HOUR_MS, merkleRootHex } from "@substrate/ledger";
import { DEVNET_GENESIS_HASH } from "./anchor.ts";
import type { AnchorRow, ZkAnchorRow } from "./greptime.ts";
import { runZkProofJob, type ZkJobDeps } from "./zk-proof-run.ts";
import { createZkChain, signingKey, verifyTransaction, ZK_PROOF_BYTES, zkPublicValues } from "./zk-proof.ts";

// Any 32-byte base58 strings.
const PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const PAYER = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
const H = Date.UTC(2026, 11, 20, 10);
const LEAVES = ["11".repeat(32), "22".repeat(32), "33".repeat(32)];
const ROOT = merkleRootHex(LEAVES);
const PROOF = Buffer.alloc(ZK_PROOF_BYTES, 7);

function base58(bytes: Uint8Array): string {
	const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
	let number = BigInt(`0x${Buffer.from(bytes).toString("hex")}`);
	let text = "";
	for (; number > 0n; number /= 58n) text = `${alphabet[Number(number % 58n)]}${text}`;
	for (let i = 0; bytes[i] === 0; i++) text = `1${text}`;
	return text;
}

function keypair(): { pubkey: string; json: string } {
	const { privateKey, publicKey } = generateKeyPairSync("ed25519");
	const seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
	const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
	return { pubkey: base58(raw), json: JSON.stringify([...seed, ...raw]) };
}

describe("the verify transaction", () => {
	test("is signed by the payer over a message ending in proof then root and count", () => {
		const { pubkey, json } = keypair();
		const publicValues = zkPublicValues(ROOT, 3);
		const wire = verifyTransaction({ payer: pubkey, programId: PROGRAM, proof: PROOF, publicValues, blockhash: new Uint8Array(32) }, signingKey(json, pubkey));
		const message = wire.subarray(65);
		const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), bs58decode(pubkey)]);
		expect(wire[0]).toBe(1);
		expect(verify(null, message, createPublicKey({ key: spki, format: "der", type: "spki" }), wire.subarray(1, 65))).toBe(true);
		expect(message.subarray(-396)).toEqual(Buffer.concat([PROOF, publicValues]));
		expect(publicValues.subarray(0, 32).toString("hex")).toBe(ROOT);
		expect(publicValues.readBigUInt64LE(32)).toBe(3n);
		// The whole transaction fits one packet.
		expect(wire.length).toBeLessThanOrEqual(1232);
	});

	test("refuses a keypair file of another account without quoting it", () => {
		const other = keypair();
		expect(() => signingKey(other.json, PAYER)).toThrow("does not hold SOLANA_ANCHOR_PUBKEY");
		expect(() => signingKey("[1,2,secret", PAYER)).toThrow("the keypair file is not JSON");
	});
});

describe("simulate", () => {
	const chain = (value: unknown) =>
		createZkChain({
			rpcUrl: "https://api.devnet.solana.com",
			programId: PROGRAM,
			payer: PAYER,
			fetchImpl: (async () => Response.json({ jsonrpc: "2.0", id: 1, result: { value } })) as unknown as typeof fetch,
		});

	test("only the program's own Custom(1) is a rejection; a success must have run the program", async () => {
		const values = zkPublicValues(ROOT, 3);
		expect(await chain({ err: null, logs: [`Program ${PROGRAM} success`] }).simulate(PROOF, values)).toBe("accepted");
		expect(await chain({ err: { InstructionError: [1, { Custom: 1 }] }, logs: [] }).simulate(PROOF, values)).toBe("rejected");
		await expect(chain({ err: null, logs: [] }).simulate(PROOF, values)).rejects.toThrow();
		await expect(chain({ err: "AccountNotFound", logs: [] }).simulate(PROOF, values)).rejects.toThrow();
		await expect(chain({ err: { InstructionError: [1, "ProgramFailedToComplete"] }, logs: [] }).simulate(PROOF, values)).rejects.toThrow();
	});
});

describe("the proof job", () => {
	function setup() {
		const anchor: AnchorRow = {
			period_start: new Date(H).toISOString(),
			period_end: new Date(H + HOUR_MS).toISOString(),
			root: ROOT,
			event_count: 3,
			memo: formatMemo({ periodStartMs: H, rootHex: ROOT, count: 3 }),
			tx_sig: "sig",
			signer: PAYER,
			cluster: "devnet",
			slot: 1,
			anchored_at: new Date(H + 2 * HOUR_MS).toISOString(),
			stale_hashes: null,
		};
		const state = { rows: new Map<string, ZkAnchorRow>(), leaves: LEAVES, proofs: 0, sends: [] as Buffer[], sendFails: false, genesis: DEVNET_GENESIS_HASH };
		const deps: ZkJobDeps = {
			ledger: {
				ensureZkAnchorsTable: async () => {},
				anchorsBetween: async () => [anchor],
				zkAnchorsBetween: async () => [...state.rows.values()],
				insertZkAnchor: async (row) => void state.rows.set(row.period_start, row),
				hourLeaves: async () => state.leaves.map((hash, i) => ({ event_id: `e${i}`, ingested_at: H + i, hash })),
			},
			chain: {
				getGenesisHash: async () => state.genesis,
				send: async (_proof, values) => {
					if (state.sendFails) throw new Error("blockhash not found");
					state.sends.push(Buffer.from(values));
					return "verifysig";
				},
			},
			prove: async ({ root, count }) => {
				state.proofs++;
				return { proof: PROOF, publicValues: zkPublicValues(root, count), proveMs: 5 };
			},
			programId: PROGRAM,
			keypairJson: "[]",
			clock: () => H + 5 * HOUR_MS,
		};
		return { deps, state };
	}

	test("a failed send keeps the proof, the next run sends it without proving again, and then the hour is done", async () => {
		const { deps, state } = setup();
		state.sendFails = true;
		await expect(runZkProofJob(deps)).rejects.toThrow("blockhash not found");
		expect([...state.rows.values()].map((row) => row.tx_sig)).toEqual([""]);
		state.sendFails = false;
		expect(await runZkProofJob(deps)).toBe(0);
		expect(await runZkProofJob(deps)).toBe(0);
		expect(state.proofs).toBe(1);
		expect(state.sends).toEqual([zkPublicValues(ROOT, 3)]);
		expect([...state.rows.values()].map((row) => row.tx_sig)).toEqual(["verifysig"]);
	});

	test("a stored proof that does not decode is proved again", async () => {
		const { deps, state } = setup();
		state.sendFails = true;
		await expect(runZkProofJob(deps)).rejects.toThrow("blockhash not found");
		for (const [hour, row] of state.rows) state.rows.set(hour, { ...row, proof: "abcd" });
		state.sendFails = false;
		expect(await runZkProofJob(deps)).toBe(0);
		expect(state.proofs).toBe(2);
		expect([...state.rows.values()].map((row) => [row.proof, row.tx_sig])).toEqual([[PROOF.toString("hex"), "verifysig"]]);
	});

	test("a proof of the wrong size is neither stored nor sent", async () => {
		const { deps, state } = setup();
		const short: ZkJobDeps = { ...deps, prove: async (input) => ({ ...(await deps.prove(input)), proof: PROOF.subarray(1) }) };
		await expect(runZkProofJob(short)).rejects.toThrow("355 bytes");
		expect(state.rows.size).toBe(0);
		expect(state.sends).toEqual([]);
	});

	test("an unsent proof made for another verifier program is proved again, not resent", async () => {
		const { deps, state } = setup();
		state.sendFails = true;
		await expect(runZkProofJob(deps)).rejects.toThrow("blockhash not found");
		state.sendFails = false;
		expect(await runZkProofJob({ ...deps, programId: PAYER })).toBe(0);
		expect(state.proofs).toBe(2);
		expect([...state.rows.values()].map((row) => [row.program_id, row.tx_sig])).toEqual([[PAYER, "verifysig"]]);
	});

	test("leaves that no longer reproduce the anchored root are never proved", async () => {
		const { deps, state } = setup();
		state.leaves = [LEAVES[0] as string, LEAVES[1] as string, "44".repeat(32)];
		expect(await runZkProofJob(deps)).toBe(1);
		expect(state.proofs).toBe(0);
		expect(state.rows.size).toBe(0);
	});

	test("nothing is sent to a cluster that is not devnet", async () => {
		const { deps, state } = setup();
		state.genesis = "somewhere-else";
		await expect(runZkProofJob(deps)).rejects.toThrow("not Solana devnet");
		expect(state.sends).toEqual([]);
	});
});
