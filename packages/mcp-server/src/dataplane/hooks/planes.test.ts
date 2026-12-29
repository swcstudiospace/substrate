import { describe, expect, test } from "bun:test";
import { loadConfig } from "../../config.ts";
import type { MemoryEntry, SubstrateEvent } from "../../types.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { WRITER_FIELD } from "../engine/types.ts";
import { MemoryFeatureStore } from "../engine/memory-store.ts";
import { server, START } from "../features/sessions/testkit.ts";
import { briefReceipt, planeBrief } from "./brief.ts";
import { changesRecall, heldEntries, unheld, unheldHits, unsuppressedRows } from "./collectors.ts";
import { readingsOf } from "./insights.ts";

/** A running engine whose record lists answer `list`. */
const engineWith = (list: (feature: string) => Promise<unknown[]>) => ({ runs: () => true, features: () => ({ list }) }) as unknown as FeatureEngine;

const entry = (id: string, fields: Partial<MemoryEntry> = {}) => ({ id, writer: "codex", session_id: "s-1", ...fields }) as MemoryEntry;

describe("collectors on reads", () => {
	const flagged = engineWith(async () => [{ owner: "codex", data: { entryIds: ["m-1"], contentSessionId: "s-1" } }]);

	test("a held id and the held session's forwarded summaries are dropped from entries and derived hits", async () => {
		const held = await heldEntries(flagged);
		const summary = entry("m-2", { source_event: "claude-mem:summaries:9" });
		expect(unheld(held, [entry("m-1"), summary, entry("m-3")]).map((kept) => kept.id)).toEqual(["m-3"]);
		const hits = [{ id: "h-1", entry_id: "m-2" }, { id: "h-2", entry_id: "m-3" }];
		expect(await unheldHits(held, hits, async (id) => (id === "m-2" ? summary : entry(id)))).toEqual([{ id: "h-2", entry_id: "m-3" }]);
	});

	test("unreadable holds withhold every forwarded summary", async () => {
		const held = await heldEntries(engineWith(() => Promise.reject(new Error("down"))));
		expect(unheld(held, [entry("m-1", { source_event: "claude-mem:summaries:1" }), entry("m-2")]).map((kept) => kept.id)).toEqual(["m-2"]);
	});

	test("confirmed duplicates leave the ledger rows, and a stored hold marks the cached answers stale", async () => {
		const engine = engineWith(async () => [{ data: { eventIds: ["e-1", "e-2"], keptEventId: "e-1" } }]);
		expect(await unsuppressedRows(engine, [{ id: "e-1" }, { id: "e-2" }])).toEqual([{ id: "e-1" }]);
		const event = (action: string, writer: string) => ({ payload: { action, [WRITER_FIELD]: writer } }) as unknown as SubstrateEvent;
		expect([changesRecall(event("collectors.sensitive.quarantined", "server")), changesRecall(event("collectors.session.closed", "server")), changesRecall(event("collectors.sensitive.quarantined", "omp"))]).toEqual([true, false, false]);
	});

	test("with the surface off nothing is filtered", async () => {
		expect(await heldEntries(null)).toBeNull();
		expect(await unsuppressedRows(null, [{ id: "e-2" }])).toEqual([{ id: "e-2" }]);
	});
});

test("a breaker that is not closed is a breached objective", () => {
	const inputs = { catalogue: [], planes: [], burn: [], capacity: [], breakers: { greptime: { state: "half-open", failures: 3 }, cache: null } };
	expect(readingsOf(inputs as unknown as Parameters<typeof readingsOf>[0])).toEqual([{ objective: "breaker.greptime", status: "breached", observed: 3, target: null }]);
});

test("without the data plane a brief gains no sections and a resume is answered in full", async () => {
	expect(await planeBrief(null, { surface: "omp", sessionId: "s-1", repo: null, graphId: null, digests: true })).toEqual({ sections: [], replacesDigest: false });
	const served = { traceId: "tr_2", surface: "omp" as const, sessionId: "s-1", repo: null, etag: 'W/"a"', sections: [], failed: [] };
	expect(await briefReceipt(null, { ...served, sinceTraceId: "tr_1" })).toEqual({ mode: "full" });
	expect(await briefReceipt(null, served)).toBeNull();
});

test("a resume names the brief held and is answered with what changed since it", async () => {
	const engine = server(new MemoryFeatureStore(), {}, () => new Date(START));
	const brief = (traceId: string, etag: string, line: string) => ({ traceId, surface: "omp" as const, sessionId: "s-1", repo: null, etag, sections: [{ id: "warnings" as const, lines: ["", "Warnings", line], items: [] }], failed: [] });
	await briefReceipt(engine, brief("tr_1", 'W/"a"', "- old"));
	await engine.idle();
	const resumed = await briefReceipt(engine, { ...brief("tr_2", 'W/"b"', "- new"), sinceTraceId: "tr_1" });
	expect(resumed?.mode).toBe("delta");
	expect(resumed?.mode === "delta" ? resumed.text : "").toContain("- new");
	expect(await briefReceipt(engine, { ...brief("tr_3", 'W/"c"', "- newer"), sinceTraceId: "tr_unknown" })).toEqual({ mode: "full" });
});

test("capsule bytes live under the artefact directory unless a directory is named", () => {
	const artefacts = { SUBSTRATE_ARTEFACTS: "on", SUBSTRATE_ARTEFACT_DIR: "/var/lib/substrate/artefacts" };
	expect(loadConfig({}).sessionBlobDir).toBeNull();
	expect(loadConfig(artefacts).sessionBlobDir).toBe("/var/lib/substrate/artefacts/sessions");
	expect(loadConfig({ ...artefacts, SUBSTRATE_SESSION_BLOB_DIR: "/srv/capsules" }).sessionBlobDir).toBe("/srv/capsules");
	expect(() => loadConfig({ SUBSTRATE_SESSION_BLOB_DIR: "capsules" })).toThrow("SUBSTRATE_SESSION_BLOB_DIR");
});
