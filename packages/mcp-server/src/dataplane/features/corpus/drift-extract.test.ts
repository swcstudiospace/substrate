import { describe, expect, test } from "bun:test";
import { list, OMP, OPERATOR, REPO, read, sha256Hex, world } from "./corpus.testkit.ts";
import { DRIFT, driftBaseline, driftExtractModules, REPAIR, type DriftData, type RepairData } from "./drift-extract.ts";
import { afterIngest } from "./hooks.ts";
import { testHarness } from "../../engine/testing.ts";
import type { CorpusDocument } from "@substrate/corpus";
import type { ServerContext, TestHarness } from "../../engine/types.ts";

/** A document whose header claims `seq` and the checksum of another body. */
function projection(seq: number, body: string, claimed: string = body): CorpusDocument {
	const text = `<!-- substrate:projection seq="${seq}" checksum="${sha256Hex(claimed)}" -->\n${body}`;
	return { repo: REPO, path: "STATE.md", kind: "doc", tier: 1, sha256: sha256Hex(text), bytes: text.length, source: "fs", body: text };
}

const context = (h: TestHarness, substrate: unknown = {}): ServerContext => ({
	features: h.features,
	lock: h.lock,
	deps: { substrate: substrate as ServerContext["deps"]["substrate"], config: {} as ServerContext["deps"]["config"], sql: null, ledger: async () => [], now: () => new Date() },
});

async function ingest(w: ReturnType<typeof world>, document: CorpusDocument): Promise<void> {
	const host = w.corpus.host();
	await afterIngest(context(w.h, { corpusHost: () => host }), [document], { results: [{ repo: REPO, path: document.path, status: "ingested" }] }, new Map());
}

describe("CF-CORPUS-01 drift findings", () => {
	test("Given a drifted file is open, when the server restarts, then the finding and its sequence baseline are still read and the drift count is unchanged.", async () => {
		const w = world(driftExtractModules);
		await ingest(w, projection(7, "new body", "other body"));
		// A restart keeps only the stored records: a fresh ingest reads them from the same store.
		expect(await driftBaseline(context(w.h), REPO, "STATE.md")).toBe(7);
		await ingest(w, projection(7, "new body", "other body"));
		expect((await list<DriftData>(w.h, DRIFT)).filter((entry) => entry.state === "open")).toHaveLength(1);
	});

	test("Given a finding was accepted, when an older header sequence with other content arrives, then it reopens rather than counting as first sight.", async () => {
		const w = world(driftExtractModules);
		await ingest(w, projection(7, "new body", "other body"));
		const [open] = await list<DriftData>(w.h, DRIFT);
		await w.h.act(OPERATOR, DRIFT, open?.key ?? "", "accept", { reason: "intended" });
		await ingest(w, projection(3, "older body"));
		const after = await read<DriftData>(w.h, DRIFT, open?.key ?? "");
		expect(after.state).toBe("open");
		expect(after.data.findings.map((finding) => finding.field)).toEqual(["transition-seq"]);
		expect(after.data.seq).toBe(7);
	});

	test("a surface cannot open or accept a finding", async () => {
		const h = testHarness(driftExtractModules);
		const refused = await h.create(OMP, DRIFT, { repo: REPO, path: "a.md", contentSha256: sha256Hex("a"), findings: [{ field: "checksum", expectedPrefix: "a", actualPrefix: "b" }], seq: null });
		expect(refused.ok).toBe(false);
	});
});

describe("CF-CORPUS-02 extraction audit", () => {
	test("Given a manifest larger than one slice, when sweeps run, then every active row is eventually probed and newly ingested rows are probed without an operator command.", async () => {
		const w = world(driftExtractModules);
		for (let i = 0; i < 40; i++) w.corpus.put(`docs/${i}.md`, `body ${i}`);
		w.corpus.probes = Array<"verified">(100).fill("verified");
		await w.h.sweep();
		await w.h.sweep();
		w.corpus.put("docs/new.md", "new body");
		await w.h.sweep();
		expect([...w.corpus.store.rows.values()].filter((row) => row.yieldAuditedAt === null)).toEqual([]);
	});

	test("Given a quarantined document changes while being re-extracted, when the probe returns, then the old repair record does not mark the new content verified.", async () => {
		const w = world(driftExtractModules);
		const row = w.corpus.put("docs/a.md", "old body");
		w.corpus.probes = ["quarantined"];
		await w.h.sweep();
		const [record] = await list<RepairData>(w.h, REPAIR);
		expect(record?.state).toBe("reextracting");
		w.corpus.probes = ["verified"];
		w.corpus.onProbe = () => void w.corpus.put("docs/a.md", "new body");
		await w.h.sweep();
		expect((await read(w.h, REPAIR, record?.key ?? "")).state).toBe("reextracting");
		expect(w.corpus.row("docs/a.md")?.sha256).not.toBe(row.sha256);
		expect(w.corpus.row("docs/a.md")?.yieldState).toBeNull();
	});
});
