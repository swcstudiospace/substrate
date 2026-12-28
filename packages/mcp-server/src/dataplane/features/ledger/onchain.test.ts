import { describe, expect, test } from "bun:test";
import { merkleRootHex, type Runner } from "@substrate/ledger";
import { publicSignals, type SnarkPort } from "./snark.ts";
import { HOUR0, OPERATOR, PERIOD, World } from "./testkit.ts";

const batch = { period_start: PERIOD, circuit_version: "v1" };
const batchKey = `${PERIOD}:v1`;

const poseidon = (hashes: readonly string[]): string => `00${merkleRootHex([...hashes].reverse()).slice(2)}`;

/** A prover whose public signals are computed from the leaves it was given; `skew` drops one from the Poseidon root. */
function prover(skew: { drop: boolean }): SnarkPort {
	return {
		ready: async () => null,
		poseidonRoot: async (hashes) => poseidon(hashes),
		prove: async (hashes) => ({
			proof: Buffer.from("proof"),
			publicSignals: publicSignals({ poseidonRoot: poseidon(skew.drop ? hashes.slice(1) : hashes), sha256Root: merkleRootHex(hashes), count: hashes.length }),
		}),
		verifyOnDevnet: async () => true,
	};
}

describe("CF-LEDGER-11", () => {
	test("Given the flag is off, then no Poseidon root is computed.", async () => {
		const world = new World();
		world.add();
		const harness = world.start(["CF-LEDGER-11"]);
		expect((await harness.create(OPERATOR, "CF-LEDGER-11", batch)).ok).toBe(false);
		await harness.sweep();
		expect(await harness.features.list("CF-LEDGER-11")).toEqual([]);
	});

	test("Given a root pair that disagrees on leaves, then no proof is accepted.", async () => {
		const world = new World();
		world.add();
		world.add();
		const skew = { drop: true };
		const harness = world.start(["CF-LEDGER-11"], { ports: { snark: prover(skew) } });
		await harness.create(OPERATOR, "CF-LEDGER-11", batch);
		await harness.act(OPERATOR, "CF-LEDGER-11", batchKey, "commit");
		expect((await harness.act(OPERATOR, "CF-LEDGER-11", batchKey, "prove")).ok).toBe(false);
		expect((await harness.features.get("CF-LEDGER-11", batchKey))?.state).toBe("committed");
		skew.drop = false;
		expect((await harness.act(OPERATOR, "CF-LEDGER-11", batchKey, "prove")).ok).toBe(true);
	});
});

describe("CF-LEDGER-11 approval", () => {
	test("only an operator other than the proposer can approve the deployment, on the question the server asked", async () => {
		const world = new World();
		world.add();
		const harness = world.start(["CF-LEDGER-11"], {
			ports: { snark: prover({ drop: false }) },
			config: { tokens: new Map([["a", "muse"], ["b", "claude-code"]]), operatorTokens: new Set(["a", "b"]) },
		});
		await harness.create(OPERATOR, "CF-LEDGER-11", batch);
		await harness.act(OPERATOR, "CF-LEDGER-11", batchKey, "commit");
		await harness.act(OPERATOR, "CF-LEDGER-11", batchKey, "prove");
		const [question = ""] = world.asked;
		const answer = (surface: "muse" | "claude-code" | "omp") => world.add({ surface, session_id: `htil:${question}`, payload: { action: "loop.htil.answer", answer: "approve" } });
		answer("muse");
		answer("omp");
		expect((await harness.act(OPERATOR, "CF-LEDGER-11", batchKey, "verify")).ok).toBe(false);
		answer("claude-code");
		expect((await harness.act(OPERATOR, "CF-LEDGER-11", batchKey, "verify")).ok).toBe(true);
	});
});

/** `cast` against a contract that keeps one root per period and reverts another. */
function contract(roots: Map<string, string>, calls: string[][]): Runner {
	return async (argv) => {
		calls.push([...argv]);
		const [, verb, , signature, period = "", root = ""] = argv;
		if (verb === "code") return { code: 0, stdout: "0x6001", stderr: "" };
		if (verb === "send") {
			roots.set(period, root);
			return { code: 0, stdout: JSON.stringify({ transactionHash: `0x${"a".repeat(64)}`, status: "0x1" }), stderr: "" };
		}
		if (signature === "signer()(address)") return { code: 0, stdout: `0x${"1".repeat(40)}`, stderr: "" };
		if (signature?.startsWith("store")) {
			return roots.get(period) === root ? { code: 0, stdout: "0x", stderr: "" } : { code: 1, stdout: "", stderr: "execution reverted: Conflict" };
		}
		return { code: 0, stdout: roots.get(period) ?? `0x${"0".repeat(64)}`, stderr: "" };
	};
}

const rpc = (async (_url: unknown, init?: RequestInit) => {
	const call = JSON.parse(String(init?.body)) as { id: number; method: string };
	const result = call.method === "eth_chainId" ? "0x13882" : { hash: "0x7202b2b53c5a0836e773e319d18922cc756dd67432f9a1f65352b61f4406c697" };
	return new Response(JSON.stringify({ jsonrpc: "2.0", id: call.id, result }));
}) as typeof fetch;

describe("CF-LEDGER-12", () => {
	const address = `0x${"c".repeat(40)}`;
	const key = `80002:${address}:${PERIOD}`;
	const env = {
		SUBSTRATE_EVM_ANCHOR: "on",
		SUBSTRATE_EVM_ANCHOR_ADDRESS: `0x${"1".repeat(40)}`,
		SUBSTRATE_EVM_KEYSTORE: "/keys/evm",
		SUBSTRATE_EVM_PASSWORD_FILE: "/keys/evm.pass",
	};
	const registered = async (roots: Map<string, string>, calls: string[][]) => {
		const world = new World();
		world.add();
		const row = world.anchor();
		const harness = world.start(["CF-LEDGER-12"], { env, ports: { runner: contract(roots, calls), fetch: rpc } });
		await harness.create(OPERATOR, "CF-LEDGER-12", { chain_id: 80002, contract: address, period_start: PERIOD });
		await harness.act(OPERATOR, "CF-LEDGER-12", key, "deploy");
		await harness.sweep();
		expect((await harness.features.get("CF-LEDGER-12", key))?.state).toBe("registered");
		return { world, harness, row };
	};

	test("Given a registered period, when resubmitted with the same root, then no transaction is sent.", async () => {
		const calls: string[][] = [];
		const root = new Map<string, string>();
		const { harness, row } = await registered(root, calls);
		expect(calls.filter((argv) => argv[1] === "send")).toHaveLength(1);
		expect(root.get(String(HOUR0 / 1000))).toBe(`0x${row.root}`);
		await harness.create(OPERATOR, "CF-LEDGER-12", { chain_id: 80002, contract: address, period_start: PERIOD });
		await harness.sweep();
		expect(calls.filter((argv) => argv[1] === "send")).toHaveLength(1);
	});

	test("a different root already stored before registration raises the alarm", async () => {
		const world = new World();
		world.add();
		world.anchor();
		const harness = world.start(["CF-LEDGER-12"], { env, ports: { runner: contract(new Map([[String(HOUR0 / 1000), `0x${"f".repeat(64)}`]]), []), fetch: rpc } });
		await harness.create(OPERATOR, "CF-LEDGER-12", { chain_id: 80002, contract: address, period_start: PERIOD });
		await harness.act(OPERATOR, "CF-LEDGER-12", key, "deploy");
		await harness.sweep();
		expect((await harness.features.get("CF-LEDGER-12", key))?.state).toBe("deployed");
		expect(world.logs.join("\n")).toContain("root registry conflict");
	});

	test("Given a different root for that period, then the contract rejects it and an alarm fires.", async () => {
		const calls: string[][] = [];
		const { world, harness } = await registered(new Map(), calls);
		world.add({}, HOUR0 + 60_000);
		world.anchor();
		await harness.sweep();
		expect((await harness.features.get("CF-LEDGER-12", key))?.state).toBe("conflicting");
		expect(harness.emitted.map((event) => JSON.stringify(event)).join("\n")).toContain("anchor.registry.conflict");
		expect(world.logs.join("\n")).toContain("root registry conflict");
	});
});
