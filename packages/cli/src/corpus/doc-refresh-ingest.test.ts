/**
 * The doc-refresh ingest adapter (v1.17 phase 114, MF14): a refresh plan is narrowed to the one named doc and
 * written through the corpus ingest pipeline; a plan with no item for the doc is an already-current no-op; a
 * fatal client error and the doc's own failed status both throw, so the producer's refresher applies its
 * retry/dead-letter discipline. Runs against a fake corpus client and an in-memory inventory; no network.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
	CORPUS_PROTOCOL,
	documentKey,
	type CorpusEntry,
	type CorpusIngestRequest,
	type CorpusPlanResponse,
	type PlanItem,
} from "@substrate/corpus";
import type { CorpusClient } from "./client.ts";
import { createDocRefreshIngest } from "./doc-refresh-ingest.ts";
import type { Inventory } from "./inventory.ts";

const REPO = "acme/substrate";
const PATH = "docs/runbook.md";
const BODY = "# Runbook\n\nRestart the relay before draining.\n";
const SHA256 = createHash("sha256").update(BODY).digest("hex");
const LOCATION = "/repos/substrate/docs/runbook.md";

const ENTRY: CorpusEntry = { repo: REPO, path: PATH, kind: "doc", tier: 1, sha256: SHA256, bytes: BODY.length, source: "fs" };

function inventoryOf(entries: CorpusEntry[]): Inventory {
	return {
		entries,
		paths: new Map(entries.map((entry) => [documentKey(entry.repo, entry.path), LOCATION])),
		report: { checkouts: 1, repos: [], collapsed: { clones: 0, worktrees: 0, identical: 0, identicalGroups: 0, identicalCopies: [] }, skipped: [], skippedByReason: {}, emptyCollections: 0, notes: [] },
		sources: ["fs"],
		maxTier: 3,
		scope: { coverage: [], maxTier: 3 },
	};
}

function planOf(items: PlanItem[]): CorpusPlanResponse {
	return {
		protocol: CORPUS_PROTOCOL,
		items,
		counts: { add: 0, change: 0, update: 0, rename: 0, tombstone: 0, unchanged: 0 },
		manifestVersion: 3,
	};
}

function fakeClient(respond: (request: CorpusIngestRequest) => unknown): {
	client: CorpusClient;
	requests: CorpusIngestRequest[];
} {
	const requests: CorpusIngestRequest[] = [];
	const client = {
		ingest: async (request: CorpusIngestRequest) => {
			requests.push(request);
			return respond(request);
		},
	} as unknown as CorpusClient;
	return { client, requests };
}

function okClient(status: "ingested" | "failed"): { client: CorpusClient; requests: CorpusIngestRequest[] } {
	return fakeClient((request) => ({
		ok: true,
		value: {
			protocol: CORPUS_PROTOCOL,
			results: request.documents.map((doc) => ({ repo: doc.repo, path: doc.path, status, ...(status === "failed" ? { reason: "plane-down" } : {}) })),
			counts: { ingested: 0, updated: 0, unchanged: 0, tombstoned: 0, refused: 0, failed: 0 },
			manifestVersion: 7,
		},
	}));
}

function adapter(client: CorpusClient, plan: CorpusPlanResponse, inventory: Inventory) {
	return createDocRefreshIngest({
		scan: async () => ({ plan, inventory }),
		client,
		readFile: () => new TextEncoder().encode(BODY),
		maxBytes: 1_000_000,
		batchDocs: 20,
		batchBytes: 1_000_000,
	});
}

describe("doc-refresh ingest adapter (phase 114, MF14)", () => {
	test("narrows the plan to the one named doc and writes it through the pipeline", async () => {
		const { client, requests } = okClient("ingested");
		const other: PlanItem = { action: "add", repo: REPO, path: "docs/other.md" };
		const plan = planOf([{ action: "update", repo: REPO, path: PATH, sha256: SHA256 }, other]);
		const ingest = adapter(client, plan, inventoryOf([ENTRY]));
		await ingest({ docKey: `${REPO}:${PATH}`, cursor: 10 });
		expect(requests).toHaveLength(1);
		expect(requests[0]?.documents.map((doc) => `${doc.repo}:${doc.path}`)).toEqual([`${REPO}:${PATH}`]);
		expect(requests[0]?.documents[0]?.body).toBe(BODY);
	});

	test("a repo-less docKey matches on path alone", async () => {
		const { client, requests } = okClient("ingested");
		const plan = planOf([{ action: "add", repo: "acme/other", path: PATH, sha256: SHA256 }]);
		const entry: CorpusEntry = { ...ENTRY, repo: "acme/other" };
		const ingest = adapter(client, plan, inventoryOf([entry]));
		await ingest({ docKey: PATH, cursor: 3 });
		expect(requests).toHaveLength(1);
		expect(requests[0]?.documents[0]?.repo).toBe("acme/other");
	});

	test("no plan item for the doc: already current, a no-op success", async () => {
		const { client, requests } = okClient("ingested");
		const plan = planOf([{ action: "add", repo: REPO, path: "docs/other.md" }]);
		const ingest = adapter(client, plan, inventoryOf([ENTRY]));
		await ingest({ docKey: `${REPO}:${PATH}`, cursor: 10 });
		expect(requests).toEqual([]);
	});

	test("a fatal client error throws, so the refresher's discipline applies", async () => {
		const { client } = fakeClient(() => ({ ok: false, error: { kind: "transport", message: "connection refused" } }));
		const plan = planOf([{ action: "update", repo: REPO, path: PATH, sha256: SHA256 }]);
		const ingest = adapter(client, plan, inventoryOf([ENTRY]));
		await expect(ingest({ docKey: `${REPO}:${PATH}`, cursor: 10 })).rejects.toThrow("connection refused");
	});

	test("the doc's own failed status throws", async () => {
		const { client } = okClient("failed");
		const plan = planOf([{ action: "update", repo: REPO, path: PATH, sha256: SHA256 }]);
		const ingest = adapter(client, plan, inventoryOf([ENTRY]));
		await expect(ingest({ docKey: `${REPO}:${PATH}`, cursor: 10 })).rejects.toThrow("failed");
	});
});
