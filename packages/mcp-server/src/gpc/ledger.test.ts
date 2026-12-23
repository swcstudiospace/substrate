/** The seq-column fallback: a transiently refused ALTER is retried by ensure(), and append keeps working without seq meanwhile. */
import { describe, expect, test } from "bun:test";
import { createGpcLedger } from "./ledger.ts";
import type { GpcRecord } from "./machine.ts";

function record(id: string, seq: number): GpcRecord {
	return { id, graph_id: "g1", node_id: "n1", node_seq: seq, event: "ACTIVATE", from_state: "proposed", to_state: "active", origin: null, evidence_ref: null, at: "2026-12-23T00:00:00.000Z", source_key: `k-${seq}`, seq };
}

describe("ledger seq fallback", () => {
	test("append inserts without seq after a refused ALTER, and ensure() retries the ALTER on the next append", async () => {
		const statements: string[] = [];
		let alterAttempts = 0;
		const client = {
			query: async (sql: string) => {
				statements.push(sql);
				if (sql.startsWith("ALTER")) {
					alterAttempts += 1;
					return alterAttempts === 1 ? { ok: false as const, reason: "unsupported alter" } : { ok: true as const, rows: [] };
				}
				return { ok: true as const, rows: [] };
			},
		};
		const ledger = createGpcLedger(client as never, "gpc_ut");
		expect((await ledger.append([record("r1", 1)])).ok).toBe(true);
		expect((await ledger.append([record("r2", 2)])).ok).toBe(true);
		const inserts = statements.filter((sql) => sql.startsWith("INSERT"));
		expect(inserts).toHaveLength(2);
		expect(inserts[0]).not.toContain(", seq)");
		expect(inserts[0]).not.toContain(" seq");
		expect(inserts[1]).toContain(", seq)");
		expect(alterAttempts).toBeGreaterThanOrEqual(2);
	});
});
