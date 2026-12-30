import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatMemo, HOUR_MS, hourIso, memoToCalldata, merkleRootHex, type EvmRpc, type EvmTransaction, type Runner, type TransactionMemo } from "@substrate/ledger";
import { headReadsFor } from "./anchor-divergence.ts";
import { DEVNET_GENESIS_HASH } from "./anchor.ts";
import { divergenceSources, verifyEventRef, type AnchorLedger, type AnchorVerifyPorts } from "./anchor-verify-deps.ts";
import { loadConfig, readEvmAnchor } from "./config.ts";
import { eventHash } from "./event.ts";
import { preflightAutoEvm, runEvmAnchorJob, verifyEvmAnchor, type EvmAnchorConfig, type EvmVerifyDeps } from "./evm-anchor.ts";
import type { AnchorRow, EvmAnchorRow } from "./greptime.ts";
import { PlaneBreaker } from "./planes/plane-kit.ts";
import { defined } from "./test-support.ts";
import type { SubstrateEvent } from "./types.ts";

const H = Date.parse("2026-12-01T10:00:00.000Z");
const PERIOD = hourIso(H);
const NOW = H + 3 * HOUR_MS;
const ME = `0x${"1".repeat(40)}`;
const GENESIS = `0x${"a".repeat(64)}`;
const HASH = `0x${"d".repeat(64)}`;
const LEAVES = [
	{ event_id: "evt_a", hash: "1".repeat(64) },
	{ event_id: "evt_b", hash: "2".repeat(64) },
];
const MEMO = formatMemo({ periodStartMs: H, rootHex: merkleRootHex(LEAVES.map((leaf) => leaf.hash)), count: 2 });

const CONFIG: EvmAnchorConfig = {
	network: "amoy",
	chainId: 80002,
	genesisHash: GENESIS,
	rpcUrl: "https://rpc.example.test",
	witnessRpcUrl: null,
	addresses: [ME],
	keystorePath: "/k/keystore",
	passwordFile: "/k/pw",
	cast: "/opt/foundry/cast",
	quorum: 1,
	problem: null,
};

const tx = (over: Partial<EvmTransaction> = {}): EvmTransaction => ({ from: ME, to: ME, input: memoToCalldata(MEMO), zeroValue: true, nonce: 5, blockNumber: 100, ...over });

class FakeRpc implements EvmRpc {
	calls = 0;
	down = false;
	id = 80002;
	head = 100;
	latest = 5;
	pending = 5;
	txs = new Map<string, EvmTransaction>();
	reverted = new Set<string>();
	private touch<T>(value: T): Promise<T> {
		this.calls++;
		return this.down ? Promise.reject(new Error("unreachable")) : Promise.resolve(value);
	}
	chainId = () => this.touch(this.id);
	genesisHash = () => this.touch(GENESIS);
	blockNumber = () => this.touch(this.head);
	transaction = (hash: string) => this.touch(this.txs.get(hash) ?? null);
	receipt = (hash: string) => {
		const found = this.txs.get(hash);
		return this.touch(found?.blockNumber == null ? null : { succeeded: !this.reverted.has(hash), blockNumber: found.blockNumber });
	};
	transactionCount = (_address: string, tag: "latest" | "pending") => this.touch(tag === "latest" ? this.latest : this.pending);
	blockTransactions = (n: number) => this.touch([...this.txs].filter(([, t]) => t.blockNumber === n).map(([hash, t]) => ({ ...t, hash })));
}

const solanaRow: AnchorRow = { period_start: PERIOD, period_end: hourIso(H + HOUR_MS), root: "0".repeat(64), event_count: 2, memo: MEMO, tx_sig: "5".repeat(88), signer: "S", cluster: "devnet", slot: 1, anchored_at: PERIOD, stale_hashes: null };
const intent: EvmAnchorRow = { period_start: PERIOD, chain_id: 80002, memo: MEMO, tx_hash: "", sender: ME, nonce: 5, from_block: 99, block_number: null, anchored_at: PERIOD };

function job(seed: EvmAnchorRow | null = null, hours: AnchorRow[] = [solanaRow], keystoreAddress = ME) {
	const rpc = new FakeRpc();
	const stored: EvmAnchorRow[] = seed === null ? [] : [seed];
	const argvs: string[][] = [];
	const runner: Runner = async (argv) => {
		argvs.push([...argv]);
		if (argv[1] === "wallet") return { code: 0, stdout: `${keystoreAddress}\n`, stderr: "" };
		rpc.txs.set(HASH, tx());
		return { code: 0, stdout: `${HASH}\n`, stderr: "" };
	};
	const run = () =>
		runEvmAnchorJob({
			ledger: {
				ensureEvmAnchorsTable: async () => {},
				anchorsBetween: async () => hours,
				evmAnchorsBetween: async () => [...new Map(stored.map((row) => [row.period_start, row])).values()],
				insertEvmAnchor: async (row) => {
					stored.push(row);
				},
			},
			rpc,
			runner,
			config: CONFIG,
			breaker: new PlaneBreaker(),
			clock: () => NOW,
			sleep: async () => {},
		});
	const sends = () => argvs.filter((argv) => argv[1] === "send");
	return { rpc, stored, sends, run };
}

describe("chain B job", () => {
	test("records the intent before sending, then the mined transaction; a second run does nothing", async () => {
		const w = job();
		expect(await w.run()).toEqual({ anchored: 1, adopted: 0, pending: 0, failed: 0 });
		expect(w.stored.map((row) => [row.tx_hash, row.block_number])).toEqual([["", null], [HASH, null], [HASH, 100]]);
		const calls = w.rpc.calls;
		await w.run();
		expect(w.sends()).toHaveLength(1);
		expect(w.rpc.calls).toBe(calls);
	});

	test("adopts a transaction whose hash was lost instead of anchoring twice", async () => {
		const w = job(intent);
		w.rpc.latest = 6;
		w.rpc.pending = 6;
		w.rpc.txs.set(HASH, tx());
		expect(await w.run()).toMatchObject({ adopted: 1, anchored: 0 });
		expect(w.sends()).toHaveLength(0);
		expect(w.stored.at(-1)).toMatchObject({ tx_hash: HASH, block_number: 100 });
	});

	test("waits for a transaction still in the mempool, and resends an unseen one with the same nonce", async () => {
		const waiting = job(intent);
		waiting.rpc.pending = 6;
		expect(await waiting.run()).toMatchObject({ pending: 1 });
		expect(waiting.sends()).toHaveLength(0);
		const lost = job(intent);
		await lost.run();
		const argv = lost.sends()[0] ?? [];
		expect(argv[argv.indexOf("--nonce") + 1]).toBe("5");
		expect(lost.stored.at(-1)?.from_block).toBe(99);
	});

	test.each([
		["has another recipient", { to: `0x${"9".repeat(40)}` }],
		["moves value", { zeroValue: false }],
		["carries another memo", { input: "0x00" }],
	])("does not adopt a recorded hash whose transaction %s, and sends the hour again", async (_name, over) => {
		const w = job({ ...intent, tx_hash: HASH });
		w.rpc.latest = 6;
		w.rpc.pending = 6;
		w.rpc.txs.set(HASH, tx(over));
		expect(await w.run()).toMatchObject({ adopted: 0, anchored: 1 });
		const argv = w.sends()[0] ?? [];
		expect(argv[argv.indexOf("--nonce") + 1]).toBe("6");
	});

	test("waits for a pending nonce although the node does not know the recorded hash", async () => {
		const w = job({ ...intent, tx_hash: HASH });
		w.rpc.pending = 6;
		expect(await w.run()).toEqual({ anchored: 0, adopted: 0, pending: 1, failed: 0 });
		expect(w.sends()).toHaveLength(0);
	});

	test("sends nothing when the nonce is used but its transaction cannot be found", async () => {
		const w = job(intent);
		w.rpc.latest = 6;
		expect(await w.run()).toMatchObject({ failed: 1 });
		expect(w.sends()).toHaveLength(0);
	});

	test("a reverted transaction is not anchored, and the hour is sent again with a new nonce", async () => {
		const w = job({ ...intent, tx_hash: HASH });
		w.rpc.latest = 6;
		w.rpc.pending = 6;
		w.rpc.txs.set(HASH, tx());
		w.rpc.reverted.add(HASH);
		expect(await w.run()).toEqual({ anchored: 0, adopted: 0, pending: 0, failed: 1 });
		const argv = w.sends()[0] ?? [];
		expect(argv[argv.indexOf("--nonce") + 1]).toBe("6");
		expect(w.stored.every((row) => row.block_number === null)).toBe(true);
	});

	test("searches past the first window on the next run for a late-mined lost transaction", async () => {
		const w = job(intent);
		w.rpc.latest = 6;
		w.rpc.head = 1_000;
		w.rpc.txs.set(HASH, tx({ blockNumber: 550 }));
		expect(await w.run()).toMatchObject({ failed: 1, adopted: 0 });
		expect(await w.run()).toMatchObject({ failed: 0, adopted: 1 });
		expect(w.stored.at(-1)).toMatchObject({ tx_hash: HASH, block_number: 550 });
		expect(w.sends()).toHaveLength(0);
	});

	test("an hour whose lost transaction is not found does not block later hours", async () => {
		const later = { ...solanaRow, period_start: hourIso(H + HOUR_MS) };
		const w = job(intent, [solanaRow, later]);
		w.rpc.latest = 6;
		w.rpc.pending = 6;
		expect(await w.run()).toMatchObject({ failed: 1, anchored: 1 });
		expect(w.stored.at(-1)).toMatchObject({ period_start: later.period_start, block_number: 100 });
	});

	test("a keystore for another address is refused; an unreachable endpoint only fails", async () => {
		const wrong = job(null, [solanaRow], `0x${"2".repeat(40)}`);
		expect(await wrong.run()).toMatchObject({ failed: 1, refused: true });
		expect(wrong.sends()).toHaveLength(0);
		const down = job();
		down.rpc.down = true;
		const result = await down.run();
		expect(result).toMatchObject({ failed: 1 });
		expect(result.refused).toBeUndefined();
	});

	test.each([
		["a mainnet", 137],
		["another", 11155111],
	])("sends nothing to %s chain id", async (_name, id) => {
		const w = job();
		w.rpc.id = id;
		expect(await w.run()).toMatchObject({ failed: 1, anchored: 0, refused: true });
		expect(w.sends()).toHaveLength(0);
		expect(w.stored).toHaveLength(0);
	});
});

function verifyDeps(rpc: FakeRpc, over: Partial<EvmVerifyDeps> = {}): EvmVerifyDeps {
	return { config: CONFIG, breaker: new PlaneBreaker(), rpc: () => rpc, readRow: async () => ({ ...intent, tx_hash: HASH, block_number: 100 }), listHourLeaves: async () => LEAVES, nowMs: NOW, anchorLagMs: 3 * HOUR_MS, maxLeaves: 10, ...over };
}

describe("chain B verdict", () => {
	const check = (deps: EvmVerifyDeps) => verifyEvmAnchor(deps, H, "evt_a", "1".repeat(64));

	test("anchored when the calldata commits the recomputed root", async () => {
		const rpc = new FakeRpc();
		rpc.txs.set(HASH, tx());
		expect(await check(verifyDeps(rpc))).toMatchObject({ status: "anchored", block_number: 100, count: 2, reasons: [] });
	});

	test("a readable chain that contradicts the ledger is mismatch", async () => {
		const rpc = new FakeRpc();
		rpc.txs.set(HASH, tx());
		const changed = [...LEAVES.slice(0, 1), { event_id: "evt_b", hash: "3".repeat(64) }];
		expect((await check(verifyDeps(rpc, { listHourLeaves: async () => changed }))).status).toBe("mismatch");
		rpc.txs.set(HASH, tx({ from: `0x${"9".repeat(40)}`, to: `0x${"9".repeat(40)}` }));
		expect((await check(verifyDeps(rpc))).status).toBe("mismatch");
	});

	test("unreachable, wrong chain and unknown transaction are unverified", async () => {
		const rpc = new FakeRpc();
		expect((await check(verifyDeps(rpc))).status).toBe("unverified");
		rpc.txs.set(HASH, tx());
		rpc.id = 137;
		expect((await check(verifyDeps(rpc))).status).toBe("unverified");
		rpc.id = 80002;
		rpc.down = true;
		expect((await check(verifyDeps(rpc))).status).toBe("unverified");
	});

	test("an open breaker is unverified and makes no call", async () => {
		const rpc = new FakeRpc();
		rpc.down = true;
		const deps = verifyDeps(rpc, { breaker: new PlaneBreaker({ failureThreshold: 1 }) });
		await check(deps);
		const calls = rpc.calls;
		const result = await check(deps);
		expect(result.status).toBe("unverified");
		expect(result.reasons[0]).toContain("circuit open");
		expect(rpc.calls).toBe(calls);
	});
});

const SOLANA_KEY = "So11111111111111111111111111111111111111112";

function ports(evmRpc: FakeRpc, quorum: 1 | 2 | null, witness: FakeRpc | null = null, solanaUp = false): AnchorVerifyPorts {
	const bare = { id: "evt_a", ts: PERIOD, surface: "substrate", kind: "note", session_id: null, graph_id: null, node_id: null, linear: null, repo: null, branch: null, actor: null, summary: "s", payload: {}, prev: null } as unknown as Omit<SubstrateEvent, "hash">;
	const event: SubstrateEvent = { ...bare, hash: eventHash(bare) };
	const leaves = [{ event_id: "evt_a", hash: event.hash, ingested_at: H + 1 }];
	const memo = formatMemo({ periodStartMs: H, rootHex: merkleRootHex([event.hash]), count: 1 });
	evmRpc.txs.set(HASH, tx({ input: memoToCalldata(memo) }));
	witness?.txs.set(HASH, tx({ input: memoToCalldata(memo) }));
	const ledger = {
		eventsByIds: async () => [event],
		cursorPosition: async () => ({ ingestedAt: H + 1 }),
		hourLeaves: async () => leaves,
		anchorForPeriod: async () => ({ ...solanaRow, memo, root: merkleRootHex([event.hash]), event_count: 1, signer: SOLANA_KEY }),
		queryEvents: async () => [],
	} as unknown as AnchorLedger;
	const solanaDown = {
		getGenesisHash: async (): Promise<string> => {
			throw new Error("unreachable");
		},
		transactionMemo: async (): Promise<TransactionMemo | null> => null,
		addressMemos: async () => [],
		balance: async () => 0,
	};
	const solanaAnchored = {
		...solanaDown,
		getGenesisHash: async () => DEVNET_GENESIS_HASH,
		transactionMemo: async (): Promise<TransactionMemo> => ({ memo, payer: SOLANA_KEY, payerSigned: true, err: null, slot: 1, fee: 5000, blockTime: (H + 2 * HOUR_MS) / 1000 }),
	};
	return {
		ledger,
		rowToEvent: (row) => row as unknown as SubstrateEvent,
		rpc: () => (solanaUp ? solanaAnchored : solanaDown),
		solana: { pubkey: SOLANA_KEY, problem: null },
		operatorSurfaces: new Set(),
		nowMs: () => NOW,
		...(quorum === null
			? {}
			: {
					evm: {
						config: { ...CONFIG, quorum },
						rpc: () => evmRpc,
						witness: witness === null ? null : { rpc: () => witness, breaker: new PlaneBreaker() },
						readRow: async () => ({ ...intent, memo, tx_hash: HASH, block_number: 100 }),
						solanaBreaker: new PlaneBreaker(),
						evmBreaker: new PlaneBreaker(),
					},
				}),
	};
}

describe("two chains through verification", () => {
	test("with Solana unreachable, quorum 1 is anchored by a witnessed chain B and quorum 2 is unverified", async () => {
		const one = await verifyEventRef(ports(new FakeRpc(), 1, new FakeRpc()), "evt_a");
		expect(one).toMatchObject({ status: "anchored", chains: { solana: { status: "unverified" }, evm: { status: "anchored", witnessed: true } } });
		const two = await verifyEventRef(ports(new FakeRpc(), 2, new FakeRpc()), "evt_a");
		expect(two.status).toBe("unverified");
	});

	test("one endpoint alone, or with an unreadable witness, does not stand in for chain A", async () => {
		const down = new FakeRpc();
		down.down = true;
		for (const witness of [null, down]) {
			const result = await verifyEventRef(ports(new FakeRpc(), 1, witness), "evt_a");
			expect(result).toMatchObject({ status: "unverified", chains: { evm: { status: "anchored", witnessed: false } } });
		}
	});

	test("a witness that reports another block makes chain B unverified", async () => {
		const witness = new FakeRpc();
		const wired = ports(new FakeRpc(), 1, witness);
		const reported = witness.txs.get(HASH);
		witness.txs.set(HASH, tx({ ...reported, blockNumber: 101 }));
		const result = await verifyEventRef(wired, "evt_a");
		expect(result).toMatchObject({ status: "unverified", chains: { evm: { status: "unverified", witnessed: false } } });
	});

	test("a chain B mismatch overrules an anchored chain A only when the witness reports the same transaction", async () => {
		const forge = (rpc: FakeRpc) => rpc.txs.set(HASH, tx({ ...rpc.txs.get(HASH), input: "0x00" }));
		for (const [quorum, status] of [
			[1, "anchored"],
			[2, "unverified"],
		] as const) {
			const primary = new FakeRpc();
			const alone = ports(primary, quorum, null, true);
			forge(primary);
			expect(await verifyEventRef(alone, "evt_a")).toMatchObject({ status, chains: { solana: { status: "anchored" }, evm: { status: "mismatch", witnessed: false } } });
		}
		const primary = new FakeRpc();
		const witness = new FakeRpc();
		const both = ports(primary, 1, witness, true);
		forge(primary);
		forge(witness);
		expect(await verifyEventRef(both, "evt_a")).toMatchObject({ status: "mismatch", chains: { evm: { status: "mismatch", witnessed: true } } });
	});

	test("off: no chain B I/O, no chains field and no evm head", async () => {
		const rpc = new FakeRpc();
		const off = ports(rpc, null);
		const result = await verifyEventRef(off, "evt_a");
		expect(result.status).toBe("unverified");
		expect("chains" in result).toBe(false);
		expect("evm" in headReadsFor(divergenceSources(off, "https://api.devnet.solana.com"))).toBe(false);
		expect(rpc.calls).toBe(0);
	});
});

describe("chain B config", () => {
	test("is null unless switched on", () => {
		expect(loadConfig({ SUBSTRATE_EVM_ANCHOR_ADDRESS: ME }).evmAnchor).toBeNull();
	});

	test("defaults to Amoy with quorum 1, and refuses expchain without a genesis hash or a URL with credentials", () => {
		const on = { SUBSTRATE_EVM_ANCHOR: "on", SUBSTRATE_EVM_ANCHOR_ADDRESS: ME };
		expect(loadConfig(on).evmAnchor).toMatchObject({ network: "amoy", chainId: 80002, quorum: 1, problem: null });
		expect(loadConfig({ ...on, SUBSTRATE_EVM_ANCHOR_NETWORK: "expchain" }).evmAnchor?.problem).toContain("SUBSTRATE_EVM_GENESIS");
		const refused = loadConfig({ ...on, SUBSTRATE_EVM_RPC_URL: "https://u:sekret@rpc.example.test" }).evmAnchor?.problem ?? "";
		expect(refused).toContain("SUBSTRATE_EVM_RPC_URL");
		expect(refused).not.toContain("sekret");
		expect(loadConfig({ ...on, SUBSTRATE_EVM_RPC_URL: "https://rpc.example.test/a", SUBSTRATE_EVM_WITNESS_RPC_URL: "https://rpc.example.test/b" }).evmAnchor?.problem).toContain("SUBSTRATE_EVM_WITNESS_RPC_URL");
	});
});

describe("SUBSTRATE_EVM_ANCHOR=auto", () => {
	const PRIMARY = "https://rpc.example.test";
	const WITNESS = "https://witness.example.test";
	const OTHER = `0x${"b".repeat(64)}`;
	const genesisFile = () => join(mkdtempSync(join(tmpdir(), "evm-genesis-")), "evm-genesis.json");
	const env = (file: string) => ({
		SUBSTRATE_EVM_ANCHOR: "auto",
		SUBSTRATE_EVM_ANCHOR_NETWORK: "expchain",
		SUBSTRATE_EVM_ANCHOR_ADDRESS: ME,
		SUBSTRATE_EVM_RPC_URL: PRIMARY,
		SUBSTRATE_EVM_WITNESS_RPC_URL: WITNESS,
		SUBSTRATE_EVM_GENESIS_FILE: file,
	});
	/** Every URL not in `up` answers HTTP 530, as do block reads of one in `blind`. `explorer` is the hash the explorer publishes; absent, it is down. */
	const network = (up: string[], genesis = GENESIS, explorer?: string, blind: string[] = []) =>
		(async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			if (url === "https://expchain.polyhedra.network/blockscout-testnet/api/v2/blocks/0") return explorer === undefined ? new Response("down", { status: 530 }) : Response.json({ hash: explorer });
			if (!up.includes(url)) return new Response("down", { status: 530 });
			const { method } = JSON.parse(String(init?.body)) as { method: string };
			if (method !== "eth_chainId" && blind.includes(url)) return new Response("down", { status: 530 });
			return Response.json({ jsonrpc: "2.0", id: 1, result: method === "eth_chainId" ? "0x49c0" : { hash: genesis } });
		}) as typeof fetch;
	const preflight = (file: string, fetchImpl: typeof fetch) => preflightAutoEvm(defined(readEvmAnchor(env(file))), fetchImpl);

	test("waits while no endpoint answers or the explorer does not confirm block 0, and pins nothing", async () => {
		const file = genesisFile();
		for (const fetchImpl of [network([]), network([PRIMARY]), network([PRIMARY], GENESIS, OTHER)]) {
			expect(await preflight(file, fetchImpl)).toMatchObject({ state: "waiting" });
		}
		expect(() => readFileSync(file)).toThrow();
		expect(loadConfig(env(file)).evmAnchor).toBeNull();
	});

	test("sends through the witness when only it answers, pins the confirmed genesis and refuses another one later", async () => {
		const file = genesisFile();
		const ready = await preflight(file, network([WITNESS], GENESIS, GENESIS));
		expect(ready).toMatchObject({ state: "ready", config: { rpcUrl: WITNESS, witnessRpcUrl: null, genesisHash: GENESIS } });
		expect(loadConfig(env(file)).evmAnchor).toMatchObject({ genesisHash: GENESIS, problem: null });
		// The pin now stands alone: the explorer is not asked again.
		expect(await preflight(file, network([PRIMARY]))).toMatchObject({ state: "ready", config: { rpcUrl: PRIMARY, witnessRpcUrl: WITNESS } });
		expect(await preflight(file, network([PRIMARY], OTHER, OTHER))).toMatchObject({ state: "refused" });
	});

	test("sends through the witness when the primary answers the chain id but not block 0", async () => {
		const ready = await preflight(genesisFile(), network([PRIMARY, WITNESS], GENESIS, GENESIS, [PRIMARY]));
		expect(ready).toMatchObject({ state: "ready", config: { rpcUrl: WITNESS, witnessRpcUrl: null, genesisHash: GENESIS } });
	});

	test("at quorum 2 with no pin the server keeps chain B, so chain A alone does not verify", () => {
		expect(loadConfig({ ...env(genesisFile()), SUBSTRATE_ANCHOR_QUORUM: "2" }).evmAnchor).toMatchObject({ genesisHash: null, problem: null, quorum: 2 });
	});

	test("a damaged pin is a problem, never a reason to pin again", () => {
		const file = genesisFile();
		writeFileSync(file, "{");
		expect(readEvmAnchor(env(file))?.problem).toContain("SUBSTRATE_EVM_GENESIS_FILE");
	});
});
