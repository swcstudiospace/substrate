/**
 * The extraction contract, tested at its seams: the evidence reader, the pure classifier, the
 * probe against a fake plane, and the audit run against a fake store. The contract's point is
 * that an empty or degraded extraction can never pass as a plain success: each of those shapes
 * lands quarantined with its reason, a failed probe lands nothing at all, and the run's counts
 * always sum to the rows it audited.
 */
import { describe, expect, test } from "bun:test";
import type { LightragConfig } from "../config.ts";
import type { FetchLike } from "../planes/lightrag.ts";
import { auditExtractionYield, classifyYield, probeDocumentYield, probeQuestion, readYieldEvidence } from "./extraction-audit.ts";
import type { CorpusStore, ManifestRow } from "./store.ts";

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A LightRAG `/query` stand-in that answers with the given context text. */
function planeServing(contextText: string): FetchLike {
	return async () => json({ response: contextText });
}

const HEALTHY_CONTEXT = [
	"Knowledge Graph Data (Entity):",
	'{"entity": "ADR 0004", "type": "content", "description": "assigns the store roles"}',
	'{"entity": "GreptimeDB", "type": "data", "description": "the append-only ledger"}',
	"Knowledge Graph Data (Relationship):",
	'{"entity1": "ADR 0004", "entity2": "GreptimeDB", "description": "assigns"}',
].join("\n");

const DEGRADED_CONTEXT = [
	"Knowledge Graph Data (Entity):",
	'{"entity": "ADR 0004", "type": "content", "description": "<|COMPLETE|>"}',
].join("\n");

function row(path: string, over: Partial<ManifestRow> = {}): ManifestRow {
	return {
		repo: "agent-substrate",
		path,
		kind: "doc",
		tier: 1,
		sha256: "a".repeat(64),
		bytes: 10,
		source: "fs",
		commit: null,
		state: "active",
		documentId: `doc-${path}`,
		manifestSeq: 1,
		supersededBy: null,
		ingestedAt: null,
		yieldState: null,
		yieldReason: null,
		yieldAuditedAt: null,
		...over,
	};
}

describe("readYieldEvidence + classifyYield (the contract)", () => {
	test("a context naming entities with no sentinel is verified", () => {
		const evidence = readYieldEvidence(HEALTHY_CONTEXT);
		expect(evidence).toEqual({ entities: 2, sentinel: false });
		expect(classifyYield(evidence)).toEqual({ state: "verified", reason: null });
	});

	test("a context naming no entity is an empty extraction", () => {
		const evidence = readYieldEvidence("Knowledge Graph Data (Entity):\n(none)");
		expect(evidence.entities).toBe(0);
		expect(classifyYield(evidence)).toEqual({ state: "quarantined", reason: "empty-extraction" });
	});

	test("the sentinel anywhere in the context is a degraded extraction, even beside real entities", () => {
		const evidence = readYieldEvidence(DEGRADED_CONTEXT);
		expect(evidence.sentinel).toBe(true);
		expect(classifyYield(evidence)).toEqual({ state: "quarantined", reason: "degraded-extraction" });
		expect(classifyYield({ entities: 0, sentinel: true })).toEqual({ state: "quarantined", reason: "degraded-extraction" });
	});
});

describe("probeDocumentYield", () => {
	test("the probe question is the document's plane name as words", () => {
		expect(probeQuestion(row("docs/adr/0004-store-roles.md"))).toContain("0004 store roles");
	});

	test("healthy, degraded and empty planes give verified, degraded-quarantine and empty-quarantine", async () => {
		const config: LightragConfig = { url: "http://audit-healthy.test" };
		expect(await probeDocumentYield(config, row("a.md"), planeServing(HEALTHY_CONTEXT))).toEqual({ state: "verified" });
		expect(await probeDocumentYield({ url: "http://audit-degraded.test" }, row("a.md"), planeServing(DEGRADED_CONTEXT))).toEqual({
			state: "quarantined",
			reason: "degraded-extraction",
		});
		expect(await probeDocumentYield({ url: "http://audit-empty.test" }, row("a.md"), planeServing("no entities here"))).toEqual({
			state: "quarantined",
			reason: "empty-extraction",
		});
	});

	test("a failed probe is unknown: no verdict is ever guessed", async () => {
		const failing: FetchLike = async () => json({ detail: "boom" }, 500);
		const verdict = await probeDocumentYield({ url: "http://audit-down.test" }, row("a.md"), failing);
		expect(verdict.state).toBe("unknown");
	});
});

describe("auditExtractionYield", () => {
	/** A store holding the given rows, recording every yield write. */
	function fakeStore(rows: ManifestRow[]) {
		const writes: Array<{ repo: string; path: string; yieldState: string; yieldReason: string | null }> = [];
		const store = {
			activeRows: async () => ({ rows, truncated: false }),
			markYield: async (marked: { repo: string; path: string; yieldState: "verified" | "quarantined"; yieldReason: string | null }) => {
				writes.push(marked);
				return true;
			},
		} as unknown as CorpusStore;
		return { store, writes };
	}

	test("verdicts are written per row, quarantine is counted by reason, and the counts sum to the audit", async () => {
		const rows = [row("docs/adr/0004-store-roles.md"), row("docs/degraded.md"), row("docs/never-landed.md", { documentId: null })];
		const { store, writes } = fakeStore(rows);
		const plane: FetchLike = async (_input, init) => {
			const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
			return json({ response: body.query?.includes("degraded") ? DEGRADED_CONTEXT : HEALTHY_CONTEXT });
		};
		const summary = await auditExtractionYield({ store, config: { url: "http://audit-run.test" }, fetchImpl: plane }, 100);
		expect(summary.audited).toBe(2);
		expect(summary.verified).toBe(1);
		expect(summary.quarantined).toBe(1);
		expect(summary.byReason).toEqual({ "empty-extraction": 0, "degraded-extraction": 1 });
		expect(summary.unknown).toBe(0);
		expect(summary.skipped).toBe(1);
		expect(summary.verified + summary.quarantined + summary.unknown).toBe(summary.audited);
		expect(writes).toEqual([
			{ repo: "agent-substrate", path: "docs/adr/0004-store-roles.md", yieldState: "verified", yieldReason: null },
			{ repo: "agent-substrate", path: "docs/degraded.md", yieldState: "quarantined", yieldReason: "degraded-extraction" },
		]);
	});

	test("a plane that fails every probe leaves every row unwritten and counts them unknown", async () => {
		const { store, writes } = fakeStore([row("a.md"), row("b.md")]);
		const failing: FetchLike = async () => json({ detail: "boom" }, 500);
		const summary = await auditExtractionYield({ store, config: { url: "http://audit-alldown.test" }, fetchImpl: failing }, 100);
		expect(summary).toMatchObject({ audited: 2, verified: 0, quarantined: 0, unknown: 2 });
		expect(writes).toEqual([]);
	});
});
