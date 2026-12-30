/** The SOON mirror job with a fake ledger, RPC and CLI runner: nothing is spawned or sent. */
import { describe, expect, test } from "bun:test";
import { formatMemo, HOUR_MS } from "@substrate/ledger";
import type { AnchorRow, SoonAnchorRow } from "./greptime.ts";
import { runSoonAnchorJob, type SoonJobDeps } from "./soon-anchor.ts";

const H = Date.UTC(2026, 11, 20, 10);
const PUBKEY = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
const GENESIS = "7n1t7w5w44YAJTWFqrGZmnw3mt4hFYYsEN4pXe5ncxPt";
const SIGNATURE = `5${"a".repeat(87)}`;

function setup() {
	const hour = (root: string): AnchorRow => ({
		period_start: new Date(H).toISOString(),
		period_end: new Date(H + HOUR_MS).toISOString(),
		root,
		event_count: 2,
		memo: formatMemo({ periodStartMs: H, rootHex: root, count: 2 }),
		tx_sig: "devnet",
		signer: PUBKEY,
		cluster: "devnet",
		slot: 1,
		anchored_at: new Date(H + 2 * HOUR_MS).toISOString(),
		stale_hashes: null,
	});
	const state = { devnet: hour("ab".repeat(32)), soon: new Map<string, SoonAnchorRow>(), argv: [] as (readonly string[])[], genesis: GENESIS };
	const deps: SoonJobDeps = {
		ledger: {
			ensureSoonAnchorsTable: async () => {},
			anchorsBetween: async () => [state.devnet],
			soonAnchorsBetween: async () => [...state.soon.values()],
			insertSoonAnchor: async (row) => void state.soon.set(row.period_start, row),
		},
		rpc: { getGenesisHash: async () => state.genesis, balance: async () => 5_000_000_000 },
		runner: async (argv) => {
			state.argv.push(argv);
			return { code: 0, stdout: JSON.stringify({ signature: SIGNATURE }), stderr: "" };
		},
		config: { rpcUrl: "http://127.0.0.1:8899", genesis: GENESIS, problem: null },
		env: { cli: "/opt/solana", keypairPath: "/etc/key.json", pubkey: PUBKEY },
		clock: () => H + 5 * HOUR_MS,
	};
	return { deps, state, hour };
}

describe("SOON mirror", () => {
	test("sends the devnet memo once, and again only when devnet's memo for the hour changed", async () => {
		const { deps, state, hour } = setup();
		await runSoonAnchorJob(deps);
		await runSoonAnchorJob(deps);
		expect(state.argv).toHaveLength(1);
		expect(state.argv[0]).toContain(state.devnet.memo);
		expect(state.argv[0]).toContain("http://127.0.0.1:8899");
		state.devnet = hour("cd".repeat(32));
		await runSoonAnchorJob(deps);
		expect(state.argv).toHaveLength(2);
		expect([...state.soon.values()].map((row) => row.memo)).toEqual([state.devnet.memo]);
	});

	test("another genesis than the pin refuses before any send", async () => {
		const { deps, state } = setup();
		state.genesis = "someone-elses-chain";
		expect((await runSoonAnchorJob(deps)).refused).toBe(true);
		expect(state.argv).toEqual([]);
		expect(state.soon.size).toBe(0);
	});
});
