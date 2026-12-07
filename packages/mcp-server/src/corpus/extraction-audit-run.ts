/**
 * The extraction audit as an operator run (KB Module Programme Wave 2):
 *
 *   bun packages/mcp-server/src/corpus/extraction-audit-run.ts [--limit <rows>]
 *
 * Probes the active corpus manifest through the docs plane and writes each row's yield verdict
 * (migration step 64): verified, or quarantined with its reason. Prints the run's four counts and
 * exits non-zero when any row was quarantined or could not be probed, so a scheduled or scripted
 * run cannot pass silently over a degraded corpus. Read the ingestion runbook
 * (docs/runbooks/kb-ingestion.md) for where this sits in an ingestion run.
 */
import { loadConfig, lightragFromEnv } from "../config.ts";
import { IndexStore } from "../index-store.ts";
import { auditExtractionYield } from "./extraction-audit.ts";

function exitUsage(message: string): never {
	process.stderr.write(`corpus-extraction-audit: ${message}\n`);
	process.exit(2);
}

const args = process.argv.slice(2);
let limit = 1000;
for (let i = 0; i < args.length; i++) {
	if (args[i] === "--limit") {
		const raw = args[++i];
		if (raw === undefined || !/^\d+$/.test(raw) || Number(raw) < 1) exitUsage("--limit needs a positive integer");
		limit = Number(raw);
	} else {
		exitUsage(`unknown argument ${args[i]}`);
	}
}

const config = loadConfig();
if (!config.postgresUrl) exitUsage("SUBSTRATE_PG_URL is not set");
const lightrag = lightragFromEnv(process.env);
if (lightrag === null) exitUsage("LIGHTRAG_URL is not set");

const store = new IndexStore(config.postgresUrl);
try {
	await store.migrate();
	const summary = await auditExtractionYield({ store: store.corpusStore(), config: lightrag }, limit);
	process.stdout.write(
		`corpus-extraction-audit: audited=${summary.audited} verified=${summary.verified} quarantined=${summary.quarantined} ` +
			`(empty-extraction=${summary.byReason["empty-extraction"]}, degraded-extraction=${summary.byReason["degraded-extraction"]}) ` +
			`unknown=${summary.unknown} skipped=${summary.skipped}\n`,
	);
	process.exit(summary.quarantined > 0 || summary.unknown > 0 ? 1 : 0);
} finally {
	await store.close();
}
