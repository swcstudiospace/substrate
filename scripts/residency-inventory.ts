#!/usr/bin/env bun
/**
 * XFD-86: the data-residency inventory, from this environment's boot settings. Opens no connection.
 *
 * Usage: bun scripts/residency-inventory.ts
 *
 * Prints, as JSON, every store with its class (authoritative or derived) and where its data can egress, and the same per
 * `PLACEMENT` data class. No URL, host or credential is printed. Exit 0 printed, 2 usage.
 */
import { loadConfig } from "../packages/mcp-server/src/config.ts";
import { hasEndpointTarget, classifyEndpoint } from "../packages/mcp-server/src/db-endpoints.ts";
import { residencyView, storeEndpointsOf } from "../packages/mcp-server/src/fabric/governance.ts";

if (Bun.argv.length > 2) {
	console.error("usage: bun scripts/residency-inventory.ts");
	process.exit(2);
}

const config = loadConfig(process.env);
const { dbEndpoints } = config;
const lightrag = config.lightrag ?? config.railwayHosting?.lightrag ?? null;
const lightragEndpoint = dbEndpoints.lightrag ?? (lightrag !== null && hasEndpointTarget(lightrag.url) ? classifyEndpoint("lightrag", lightrag.url, dbEndpoints.allow) : null);
const configured = (set: boolean): { configured: boolean } => ({ configured: set });

const view = residencyView({
	endpoints: dbEndpoints.classes,
	services: {
		dragonfly: configured(config.dragonflyUrl !== undefined || config.dragonflyRefused !== null),
		"timescaledb-index": configured(Boolean(process.env.SUBSTRATE_PG_URL?.trim())),
		greptime: configured(config.greptime !== null),
		lightrag: configured(lightrag !== null),
		hindsight: configured(config.hindsightEnv.urlSet),
		anda: configured(config.anda !== null && config.anda.mode !== "off"),
		tei: configured(config.tei !== null),
		databend: configured(config.databend !== null),
	},
	tei: { endpointClass: dbEndpoints.tei ?? null },
	anda: { endpointClass: dbEndpoints.anda ?? null },
	databend: { endpointClass: dbEndpoints.databend ?? null },
	hindsightEndpoint: dbEndpoints.hindsight ?? null,
	lightragEndpoint,
	corpus: { enabled: config.corpus.enabled, unread: null, readings: { freshnessS: null, recall5: null, ingestDocsPerS: null } },
	storeEndpoints: storeEndpointsOf(config, process.env.SUBSTRATE_ICEBERG_CATALOG_URL?.trim() || null),
});
console.log(JSON.stringify(view, null, "\t"));
