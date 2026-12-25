/** The ledger's append verification against a fake endpoint: a racing peer's row is never claimed as this call's append. */
import { describe, expect, test } from "bun:test";
import { createDatabendClient } from "../planes/databend.ts";
import { fakeDatabend } from "./databend.testkit.ts";
import { createGpcLedger } from "./ledger.ts";
import type { GpcRecord } from "./machine.ts";

const DATABEND = { url: "http://127.0.0.1:9", user: "u", password: "p", database: "gpc_ut", timeoutMs: 1_000 };

function rec(id: string, graph_id = "g1"): GpcRecord {
	return { id, graph_id, node_id: "n1", node_seq: 1, event: "ACTIVATE", from_state: "proposed", to_state: "active", origin: null, evidence_ref: null, at: "2026-01-01T00:00:00.000Z", source_key: `k-${id}`, seq: 1 };
}

/**
 * A ledger over the fake endpoint; `onInsert` runs just before the fake applies this call's INSERT (the race
 * window), `afterInsert` just after it applies it but before the verification SELECT (a store rendering
 * recorded_at its own way), and `now` fixes this call's recorded_at stamp.
 */
function world(onInsert?: (databend: ReturnType<typeof fakeDatabend>) => void, failVerifySelect = false, now?: () => Date, afterInsert?: (databend: ReturnType<typeof fakeDatabend>) => void) {
	const databend = fakeDatabend();
	let selects = 0;
	const fetchWrap: typeof databend.fetch = async (url, init) => {
		const sql = String((JSON.parse(String(init?.body)) as { sql?: string }).sql ?? "");
		if (sql.trimStart().startsWith("INSERT INTO")) onInsert?.(databend);
		if (failVerifySelect && sql.trimStart().startsWith("SELECT id")) {
			selects += 1;
			if (selects > 1) throw new Error("transient verification failure");
		}
		const result = await databend.fetch(url, init);
		if (sql.trimStart().startsWith("INSERT INTO")) afterInsert?.(databend);
		return result;
	};
	const ledger = createGpcLedger(createDatabendClient(DATABEND, { fetch: fetchWrap }), DATABEND.database, now ?? (() => new Date()));
	return { ledger, databend };
}

/** A peer's stored row; recorded_at/append_token are the peer's own — absent token, whatever the stamp. */
const peerRow = (graph_id: string, recorded_at = "2000-01-01T00:00:00.000Z", append_token?: string) => ({ graph_id, node_id: "n1", node_seq: 1, to_state: "active", at: "2026-01-01T00:00:00.000Z", source_key: "k-peer", seq: 1, recorded_at, append_token });

describe("append verification", () => {
	test("a same-graph peer that wins the race is settled, not claimed as appended by this call", async () => {
		const { ledger } = world((databend) => databend.rows.set("a#0", peerRow("g1")));
		expect(await ledger.append([rec("a#0"), rec("b#0")])).toEqual({ ok: true, value: ["b#0"] });
	});

	test("a peer stamped in the same millisecond as this call is settled, not claimed", async () => {
		const now = () => new Date("2026-01-01T00:00:00.000Z");
		const { ledger } = world((databend) => databend.rows.set("a#0", peerRow("g1", "2026-01-01T00:00:00.000Z")), false, now);
		expect(await ledger.append([rec("a#0"), rec("b#0")])).toEqual({ ok: true, value: ["b#0"] });
	});

	test("a peer with an empty recorded_at is settled, not claimed", async () => {
		const { ledger } = world((databend) => databend.rows.set("a#0", peerRow("g1", "")));
		expect(await ledger.append([rec("a#0"), rec("b#0")])).toEqual({ ok: true, value: ["b#0"] });
	});

	test("own rows are claimed even when the store renders recorded_at zone-less in server-local time", async () => {
		const { ledger, databend } = world(undefined, false, undefined, (db) => {
			for (const row of db.rows.values()) row.recorded_at = "2026-01-01 05:00:00.000";
		});
		expect(await ledger.append([rec("a#0")])).toEqual({ ok: true, value: ["a#0"] });
		expect(databend.rows.get("a#0")?.recorded_at).toBe("2026-01-01 05:00:00.000");
	});

	test("a peer that stores a fresh id under another graph is a collision, not a settlement", async () => {
		const { ledger } = world((databend) => databend.rows.set("a#0", peerRow("g2")));
		expect(await ledger.append([rec("a#0")])).toMatchObject({ ok: false, reason: "ledger id a#0 is already stored under graph g2" });
	});

	test("a failed verification SELECT fails closed instead of claiming unverified appends", async () => {
		const { ledger } = world(undefined, true);
		expect(await ledger.append([rec("a#0")])).toEqual({ ok: false, reason: "unavailable" });
	});

	test("a duplicate stored for a fresh id fails the append instead of claiming it", async () => {
		let selects = 0;
		const query = async (sql: string) => {
			if (sql.trimStart().startsWith("SELECT id")) {
				selects += 1;
				const dup = { id: "a#0", graph_id: "g1", recorded_at: "", append_token: "peer-token" };
				return { ok: true as const, value: selects === 1 ? [] : [dup, dup] };
			}
			return { ok: true as const, value: [] };
		};
		const ledger = createGpcLedger({ query } as never, "gpc_ut");
		expect(await ledger.append([rec("a#0")])).toMatchObject({ ok: false, reason: "ledger id a#0 was stored more than once" });
	});

	test("sequential appends after the queue drains still append, and a replay appends nothing", async () => {
		const { ledger } = world();
		expect(await ledger.append([rec("a#0")])).toEqual({ ok: true, value: ["a#0"] });
		expect(await ledger.append([rec("b#0")])).toEqual({ ok: true, value: ["b#0"] });
		expect(await ledger.append([rec("a#0")])).toEqual({ ok: true, value: [] });
	});

	test("a record with quotes and backslashes in its id and fields is stored unescaped, claimed, and replayed", async () => {
		const { ledger, databend } = world();
		const quoted: GpcRecord = { ...rec("q'#0"), at: "2026-01-01T00:00:00.000'Z", origin: "o'\\p", evidence_ref: "e'v\\1", source_key: "s'k\\" };
		expect(await ledger.append([quoted])).toEqual({ ok: true, value: ["q'#0"] });
		const row = databend.rows.get("q'#0");
		expect(row).toMatchObject({ source_key: "s'k\\", at: quoted.at });
		expect(row?.recorded_at).toEqual(expect.any(String));
		expect(row?.append_token).toBeTruthy();
		expect(await ledger.heads("g1")).toEqual({ ok: true, value: new Map([["n1", { node_seq: 1, state: "active" }]]) });
		expect(await ledger.append([quoted])).toEqual({ ok: true, value: [] });
	});
});

describe("heads", () => {
	test("heads fails closed when an id is stored more than once instead of undercounting it", async () => {
		const query = async (sql: string) => (sql.includes("GROUP BY id") ? { ok: true as const, value: [{ id: "a#0", n: 2 }] } : { ok: true as const, value: [] });
		const ledger = createGpcLedger({ query } as never, "gpc_ut");
		expect(await ledger.heads("g1", { ensure: false })).toMatchObject({ ok: false, reason: "ledger id a#0 was stored more than once" });
	});
});
