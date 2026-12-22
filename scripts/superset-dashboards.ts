#!/usr/bin/env bun
/**
 * Lists how the live Superset dashboards differ from the ones in the repo (v1.19 phase 133, XFD-46).
 *
 *   bun scripts/superset-dashboards.ts --dry-run
 *
 * It only reads, and imports nothing. `--dry-run` must be spelled out because it is the only mode: importing is a step an operator
 * takes on the twin itself (`docs/runbooks/superset-twin.md`). Compared: each dashboard's title and charts, and each chart's
 * dataset and settings. Not compared: the layout, which Superset rewrites with its own ids on import.
 *
 * Exits 0 with no drift or with SUBSTRATE_SUPERSET off, 1 on drift or when Superset cannot be read, 2 on a usage or settings error.
 */
import { createSupersetPort, loadSupersetSettings, type SupersetPort } from "../packages/mcp-server/src/planes/superset.ts";
import { dashboardDrift, readAssets } from "./superset-assets.ts";

export interface Deps {
	env?: Record<string, string | undefined>;
	port?: Pick<SupersetPort, "dashboards">;
	write?: (line: string) => void;
}

export async function main(argv: readonly string[], deps: Deps = {}): Promise<number> {
	const write = deps.write ?? ((line: string) => void process.stdout.write(`${line}\n`));
	if (argv.length !== 1 || argv[0] !== "--dry-run") {
		write("usage: bun scripts/superset-dashboards.ts --dry-run (it compares and never imports)");
		return 2;
	}
	let port = deps.port;
	if (port === undefined) {
		try {
			const settings = loadSupersetSettings(deps.env ?? process.env);
			if (settings === null) {
				write("superset dashboards: skipped, SUBSTRATE_SUPERSET is off");
				return 0;
			}
			port = createSupersetPort(settings);
		} catch (cause) {
			write(`superset dashboards: ${cause instanceof Error ? cause.message : "bad settings"}`);
			return 2;
		}
	}
	const { dashboards } = readAssets();
	try {
		const drift = dashboardDrift(dashboards, await port.dashboards());
		for (const line of drift) write(`drift: ${line}`);
		write(drift.length === 0 ? `superset dashboards: ${dashboards.length} match the repo; nothing was imported` : `superset dashboards: ${drift.length} differences; nothing was imported`);
		return drift.length === 0 ? 0 : 1;
	} catch {
		write("superset dashboards: Superset could not be read; nothing was compared");
		return 1;
	}
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
