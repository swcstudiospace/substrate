#!/usr/bin/env bun
/**
 * Feed changed pages of the document index to LightRAG's knowledge graph (ADR 0035, docs/docs-search-ingest.md).
 *
 *   bun packages/mcp-server/src/docs-graph-feed-run.ts --seed   mark every page indexed now as handled (run once)
 *   bun packages/mcp-server/src/docs-graph-feed-run.ts          one run; does nothing unless SUBSTRATE_DOCS_GRAPH_FEED=on
 *
 * A busy pipeline or an extraction LLM that does not answer ends the run with exit 0 and nothing written.
 */
import { SQL } from "bun";
import { docsGraphFromEnv, lightragFromEnv } from "./config.ts";
import { pipelineState, probeExtractLlm, runGraphFeed, seedGraphFeed } from "./docs-graph-feed.ts";
import { createLightragBulkPlane, lightragDocumentStatus } from "./planes/lightrag-bulk.ts";

const log = (line: string): void => {
	process.stdout.write(`doc-graph-feed: ${line}\n`);
};

async function main(): Promise<void> {
	const settings = docsGraphFromEnv(process.env);
	const seed = process.argv.includes("--seed");
	if (!seed && !settings.feed) {
		log("off (SUBSTRATE_DOCS_GRAPH_FEED is not on)");
		return;
	}
	const pgUrl = process.env.SUBSTRATE_PG_URL?.trim();
	if (!pgUrl) throw new Error("SUBSTRATE_PG_URL is not set");
	const sql = new SQL(pgUrl);
	try {
		if (seed) {
			log(`seeded ${await seedGraphFeed(sql)} page(s)`);
			return;
		}
		const lightrag = lightragFromEnv(process.env);
		if (lightrag === null) throw new Error("LIGHTRAG_URL is not set");
		const { probe } = settings;
		const outcome = await runGraphFeed(
			{
				sql,
				plane: createLightragBulkPlane(lightrag),
				status: (id) => lightragDocumentStatus(lightrag, id),
				pipeline: () => pipelineState(lightrag),
				probe: async () => (probe === null ? "LIGHTRAG_EXTRACT_PROBE_URL and LIGHTRAG_EXTRACT_PROBE_MODEL are not set" : probeExtractLlm(probe)),
				log,
			},
			{ maxDocs: settings.feedMaxDocs, paths: settings.feedPaths },
		);
		if (outcome.status === "unseeded") log("the ledger is empty: run with --seed first");
		else if (outcome.status === "skipped") log(`skipped: ${outcome.reason}`);
		else log(`fed ${outcome.fed}, failed ${outcome.failed}`);
	} finally {
		await sql.close();
	}
}

await main();
