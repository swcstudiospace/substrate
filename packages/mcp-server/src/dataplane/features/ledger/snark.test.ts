import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bs58decode } from "@substrate/ledger";
import { DEVNET_GENESIS_HASH } from "../../../anchor.ts";
import { externalSnark, type SnarkPort } from "./snark.ts";

const root = await mkdtemp(join(tmpdir(), "snark-test-"));
const PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
await mkdir(join(root, "v1"));
await writeFile(join(root, "v1", "circuit.json"), JSON.stringify({ depth: 2, program_id: PROGRAM }));
afterAll(() => rm(root, { recursive: true, force: true }));

const absent = async () => ({ code: null, stdout: "", stderr: "" });
const port = (answer: unknown, sent: Buffer[] = []): SnarkPort => {
	const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
		const call = JSON.parse(String(init?.body)) as { id: number; method: string; params: string[] };
		if (call.method === "getGenesisHash") return Response.json({ jsonrpc: "2.0", id: call.id, result: DEVNET_GENESIS_HASH });
		sent.push(Buffer.from(call.params[0] ?? "", "base64"));
		return Response.json({ jsonrpc: "2.0", id: call.id, result: { value: answer } });
	}) as typeof fetch;
	const snark = externalSnark({ runner: absent, env: { SUBSTRATE_SNARK: "on", SUBSTRATE_SNARK_DIR: root }, fetch: fetchImpl });
	if (snark === null) throw new Error("expected the port");
	return snark;
};

const proof = Buffer.from(JSON.stringify({ proof: { pi_a: ["1", "2", "1"], pi_b: [["3", "4"], ["5", "6"], ["1", "0"]], pi_c: ["7", "8", "1"] }, public: ["9"] }));
const statement = { proof, poseidonRoot: "0".repeat(64), sha256Root: "a".repeat(64), count: 1, circuitVersion: "v1", rpcUrl: "https://api.devnet.solana.com", payer: "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T" };

describe("externalSnark", () => {
	test("is absent unless SUBSTRATE_SNARK is on", () => {
		expect(externalSnark({ runner: absent, env: { SUBSTRATE_SNARK_DIR: root }, fetch })).toBeNull();
	});

	test("computes no root when snarkjs cannot run or the circuit is not built", async () => {
		const snark = port(null);
		await expect(snark.poseidonRoot(["a".repeat(64)], "v1")).rejects.toThrow("snarkjs");
		expect(await snark.ready("v1")).toContain("not built");
	});

	test("sends the negated A point to the program and accepts only its success", async () => {
		const sent: Buffer[] = [];
		expect(await port({ err: null, logs: [`Program ${PROGRAM} success`] }, sent).verifyOnDevnet(statement)).toBe(true);
		const transaction = sent[0] ?? Buffer.alloc(0);
		const data = transaction.subarray(transaction.length - 384);
		expect(Buffer.from(bs58decode(PROGRAM)).equals(transaction.subarray(101, 133))).toBe(true);
		expect(BigInt(`0x${data.subarray(32, 64).toString("hex")}`)).toBe(21888242871839275222246405745257275088696311157297823662689037894645226208581n);
		expect(await port({ err: null, logs: [] }).verifyOnDevnet(statement)).toBe(false);
	});

	test("reads a program refusal as rejected and anything else as unanswered", async () => {
		expect(await port({ err: { InstructionError: [0, { Custom: 1 }] }, logs: [] }).verifyOnDevnet(statement)).toBe(false);
		await expect(port({ err: "ProgramAccountNotFound", logs: null }).verifyOnDevnet(statement)).rejects.toThrow("could not run");
	});
});
