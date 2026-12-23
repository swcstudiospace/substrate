import { describe, expect, test } from "bun:test";
import type { NatsPlane } from "../planes/nats.ts";
import { createGpcFlow } from "./flow.ts";
import type { GpcRecord } from "./machine.ts";

const rec: GpcRecord = { id: "g1/key#0", graph_id: "g1", node_id: "n1", node_seq: 1, event: "ACTIVATE", from_state: "proposed", to_state: "active", origin: null, evidence_ref: null, at: "2026-12-23T00:00:00.000Z", source_key: "key", seq: 1 };

test("publish never skips in-process and shifted seq gets a new dedupe key", async () => {
	const keys: string[] = [];
	const plane = { publish: async (_s: string, _p: unknown, o: { dedupeKey: string }) => { keys.push(o.dedupeKey); return { ok: true as const, outcome: "published" as const }; }, lastOnSubject: async () => null } as unknown as NatsPlane;
	const flow = createGpcFlow(() => plane);
	expect(await flow.publish([rec])).toEqual({ ok: true, value: undefined });
	expect(await flow.publish([rec])).toEqual({ ok: true, value: undefined });
	expect(await flow.publish([{ ...rec, node_seq: 2 }])).toEqual({ ok: true, value: undefined });
	expect(keys).toHaveLength(3);
	expect(keys[0]).toBe(keys[1]);
	expect(keys[2]).not.toBe(keys[0]);
	expect(keys[0]).toContain("g1");
});
