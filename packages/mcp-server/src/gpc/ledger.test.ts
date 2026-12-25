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

/** A ledger over the fake endpoint; `onInsert` runs just before the fake applies this call's INSERT (the race window). */
function world(onInsert?: (databend: ReturnType<typeof fakeDatabend>) => void, failVerifySelect = false) {
	const databend = fakeDatabend();
	let selects = 0;
	const fetchWrap: typeof databend.fetch = async (url, init) => {
		const sql = String((JSON.parse(String(init?.body)) as { sql?: string }).sql ?? "");
		if (sql.trimStart().startsWith("INSERT INTO")) onInsert?.(databend);
		if (failVerifySelect && sql.trimStart().startsWith("SELECT id")) {
			selects += 1;
			if (selects > 1) throw new Error("transient verification failure");
		}
		return databend.fetch(url, init);
	};
	const ledger = createGpcLedger(createDatabendClient(DATABEND, { fetch: fetchWrap }), DATABEND.database);
	return { ledger, databend };
}

const peerRow = (graph_id: string) => ({ graph_id, node_id: "n1", node_seq: 1, to_state: "active", at: "2026-01-01T00:00:00.000Z", source_key: "k-peer", seq: 1, recorded_at: "2000-01-01T00:00:00.000Z" });

describe("append verification", () => {
	test("a same-graph peer that wins the race is settled, not claimed as appended by this call", async () => {
		const { ledger } = world((databend) => databend.rows.set("a#0", peerRow("g1")));
		expect(await ledger.append([rec("a#0"), rec("b#0")])).toEqual({ ok: true, value: ["b#0"] });
	});

	test("a peer that stores a fresh id under another graph is a collision, not a settlement", async () => {
		const { ledger } = world((databend) => databend.rows.set("a#0", peerRow("g2")));
		expect(await ledger.append([rec("a#0")])).toMatchObject({ ok: false, reason: "ledger id a#0 is already stored under graph g2" });
	});

	test("a failed verification SELECT fails closed instead of claiming unverified appends", async () => {
		const { ledger } = world(undefined, true);
		expect(await ledger.append([rec("a#0")])).toEqual({ ok: false, reason: "unavailable" });
	});

	test("sequential appends after the queue drains still append, and a replay appends nothing", async () => {
		const { ledger } = world();
		expect(await ledger.append([rec("a#0")])).toEqual({ ok: true, value: ["a#0"] });
		expect(await ledger.append([rec("b#0")])).toEqual({ ok: true, value: ["b#0"] });
		expect(await ledger.append([rec("a#0")])).toEqual({ ok: true, value: [] });
	});
});
