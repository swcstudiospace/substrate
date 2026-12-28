import { describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import { z } from "zod";
import { testHarness } from "../../engine/testing.ts";
import { creation, feature } from "../../engine/types.ts";
import { ledgerModules } from "./index.ts";
import { OPERATOR, World } from "./testkit.ts";

/** The chunk catalogue and the rows of one hypertable. */
function database(rows: Array<{ receipt_id: string }>, dropped: string[]): SQL {
	return {
		unsafe: async (text: string) => {
			if (text.includes("timescaledb_information.chunks")) return [{ chunk_name: "c1", range_start: "2026-08-01T00:00:00.000Z", range_end: "2026-08-08T00:00:00.000Z" }];
			if (text.startsWith("select drop_chunks")) {
				dropped.push("c1");
				return [];
			}
			return rows.map((row) => ({ row }));
		},
	} as unknown as SQL;
}

const key = "tool_call_receipts:c1";

describe("CF-LEDGER-16", () => {
	test("Given an unverified archive, then the drop is refused.", async () => {
		const dropped: string[] = [];
		const world = new World();
		const stored = new Map<string, Uint8Array>();
		const blobs = world.ports().blobs;
		const harness = world.start(["CF-LEDGER-16"], {
			sql: database([{ receipt_id: "r1" }], dropped),
			ports: {
				blobs: (deps) => {
					const real = blobs(deps);
					return real === null ? null : { ...real, put: async (bytes) => {
						stored.set("copy", bytes);
						return real.put(bytes);
					}, get: async (digest) => (stored.has("corrupt") ? new TextEncoder().encode("[]") : real.get(digest)) };
				},
			},
		});
		await harness.sweep();
		expect((await harness.act(OPERATOR, "CF-LEDGER-16", key, "drop")).ok).toBe(false);
		expect((await harness.act(OPERATOR, "CF-LEDGER-16", key, "archive")).ok).toBe(true);
		stored.set("corrupt", new Uint8Array());
		expect((await harness.act(OPERATOR, "CF-LEDGER-16", key, "drop")).ok).toBe(false);
		expect(dropped).toEqual([]);
	});

	test("rows an approved expiry removed are not corruption", async () => {
		const rows = [{ receipt_id: "r1", started_at: "2026-08-02T10:00:00.000Z", recorded_at: "2026-08-02T10:00:01.000Z" }];
		const expiry = feature({
			id: "CF-LAKEHOUSE-03",
			create: creation({ role: "operator", input: z.object({}), key: () => "plan", state: "EXPIRED", data: () => ({ chunks: [{ hour: "2026-08-02T10:00:00.000Z", upTo: "2026-09-01T00:00:00.000Z" }] }) }),
			actions: {},
		});
		const world = new World();
		const harness = testHarness([...ledgerModules(world.ports()).filter((module) => module.id === "CF-LEDGER-16"), expiry], { now: () => new Date(world.now), sql: database(rows, []) });
		await harness.sweep();
		rows.shift();
		await harness.create(OPERATOR, "CF-LAKEHOUSE-03", {});
		await harness.sweep();
		expect((await harness.features.get("CF-LEDGER-16", key))?.state).toBe("sealed");
		expect(await harness.features.get("CF-LEDGER-16", `${key}:v2`)).toBeNull();
	});

	test("Given a late insert into a sealed chunk, then it is resealed with a new version and the old seal kept.", async () => {
		const rows = [{ receipt_id: "r1" }];
		const harness = new World().start(["CF-LEDGER-16"], { sql: database(rows, []) });
		await harness.sweep();
		const first = await harness.features.get<{ contentRoot: string }>("CF-LEDGER-16", key);
		rows.push({ receipt_id: "r2" });
		await harness.sweep();
		const second = await harness.features.get<{ contentRoot: string; version: number }>("CF-LEDGER-16", `${key}:v2`);
		expect(second?.state).toBe("sealed");
		expect(second?.data.version).toBe(2);
		expect(second?.data.contentRoot).not.toBe(first?.data.contentRoot);
		expect(await harness.features.get("CF-LEDGER-16", key)).toMatchObject({ state: "sealed", data: { contentRoot: first?.data.contentRoot } });
		rows.shift();
		await harness.sweep();
		expect((await harness.features.get("CF-LEDGER-16", `${key}:v2`))?.state).toBe("corrupt");
	});
});
