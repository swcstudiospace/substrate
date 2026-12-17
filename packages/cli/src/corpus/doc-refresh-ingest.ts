/**
 * The doc-refresh ingest adapter (v1.17 phase 114, MF14): the F1 writer the doc-refresh producer's
 * {@link IngestFn} seam needs, built over the corpus `executeIngest` pipeline.
 *
 * Each call refreshes exactly one doc: the `docKey` (`${repo}:${base}`) is split at the first `:` into a repo
 * and a path (a key with no `:` is repo-less and matches on path alone), the corpus is inventoried and planned
 * through the substrate corpus endpoint, the plan is narrowed to that one (repo, path) item, and the narrowed
 * plan runs through `executeIngest` — so a refreshed doc is written by exactly the same pipeline an operator's
 * `ingest-all` run uses, with the same body store, skip rules and status accounting.
 *
 * A plan with no item for the doc means the corpus endpoint already considers it current: a no-op success.
 * A fatal client error, or the doc's own item ending failed or refused, throws — the producer's refresher
 * owns the retry budget and the dead-letter discipline, and a throw is how it hears the refresh did not land.
 */
import type { CorpusPlanResponse } from "@substrate/corpus";
import type { BodyStore } from "./bodies.ts";
import type { CorpusClient } from "./client.ts";
import { executeIngest, type IngestOutcome } from "./ingest.ts";
import type { Inventory } from "./inventory.ts";

export interface DocRefreshIngestDeps {
	/** Inventory the configured corpus roots and ask the corpus endpoint for its plan. */
	scan: () => Promise<{ plan: CorpusPlanResponse; inventory: Inventory }>;
	/** The corpus client `executeIngest` writes the narrowed plan through. */
	client: CorpusClient;
	/** The shared body store, when the host keeps one. Omitted: the service reuses bodies it holds. */
	bodies?: BodyStore | null;
	/** Reads a file's bytes, for the ingest's reads. */
	readFile: (path: string) => Uint8Array;
	/** The ingest byte cap a document body must fit under. */
	maxBytes: number;
	/** Documents per ingest batch. */
	batchDocs: number;
	/** Total bytes per ingest batch. */
	batchBytes: number;
}

/** Build the producer's `IngestFn` over the corpus ingest pipeline. */
export function createDocRefreshIngest(deps: DocRefreshIngestDeps): (plan: { docKey: string; cursor: number }) => Promise<void> {
	return async (refresh) => {
		const split = refresh.docKey.indexOf(":");
		const repo = split === -1 ? null : refresh.docKey.slice(0, split);
		const path = split === -1 ? refresh.docKey : refresh.docKey.slice(split + 1);
		const { plan, inventory } = await deps.scan();
		const item = plan.items.find((candidate) => candidate.path === path && (repo === null || candidate.repo === repo));
		if (item === undefined) return; // The endpoint's plan has no work for this doc: already current.
		const counts: CorpusPlanResponse["counts"] = { add: 0, change: 0, update: 0, rename: 0, tombstone: 0, unchanged: 0 };
		counts[item.action] = 1;
		const narrowed: CorpusPlanResponse = { ...plan, items: [item], counts };
		const outcome: IngestOutcome = await executeIngest({
			plan: narrowed,
			inventory,
			client: deps.client,
			bodies: deps.bodies ?? null,
			readFile: deps.readFile,
			maxBytes: deps.maxBytes,
			batchDocs: deps.batchDocs,
			batchBytes: deps.batchBytes,
		});
		if (outcome.fatal !== null) {
			throw new Error(`doc-refresh ingest of ${refresh.docKey} stopped: ${outcome.fatal.message}`);
		}
		const problem = outcome.summary.problems.find((candidate) => candidate.repo === item.repo && candidate.path === item.path);
		if (problem !== undefined) {
			throw new Error(`doc-refresh ingest of ${refresh.docKey} ended ${problem.status}${problem.reason === undefined ? "" : `: ${problem.reason}`}`);
		}
	};
}
