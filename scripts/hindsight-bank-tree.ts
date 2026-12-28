#!/usr/bin/env bun
/**
 * Provisions the ct2 memory bank tree (see docs/memory-banks.md).
 *
 *   bun scripts/hindsight-bank-tree.ts [plan|apply] [--surfaces a,b] [--as <surface>]
 *
 * `plan` (the default) writes nothing. `apply` creates missing Hindsight banks and registers missing links; it never
 * deletes. Reads HINDSIGHT_URL, HINDSIGHT_API_KEY, HINDSIGHT_BANK_PREFIX, HINDSIGHT_BANKS, SUBSTRATE_PG_URL and
 * HINDSIGHT_BANK_TOPOLOGY (links need shadow or enforce). No value is printed.
 */
import { parseArgs } from "node:util";
import { applyBankTree, planBankTree, type ProvisionDeps } from "../packages/mcp-server/src/dataplane/bank-provision.ts";
import { IndexStore } from "../packages/mcp-server/src/index-store.ts";
import { parseBankName } from "../packages/mcp-server/src/memory-banks.ts";
import { hindsightBanksFromEnv, hindsightFromEnv } from "../packages/mcp-server/src/planes/hindsight.ts";
import { redact } from "../packages/mcp-server/src/redact.ts";

async function main(): Promise<number> {
	const { values, positionals } = parseArgs({ args: Bun.argv.slice(2), allowPositionals: true, options: { surfaces: { type: "string" }, as: { type: "string" } } });
	const command = positionals[0] ?? "plan";
	if (command !== "plan" && command !== "apply") {
		process.stderr.write("usage: hindsight-bank-tree.ts [plan|apply] [--surfaces a,b] [--as <surface>]\n");
		return 2;
	}
	const config = hindsightFromEnv();
	if (config === null) {
		process.stderr.write("HINDSIGHT_URL and HINDSIGHT_API_KEY are required\n");
		return 2;
	}
	const fanout = hindsightBanksFromEnv() ?? [];
	const surfaces =
		values.surfaces?.split(",").map((surface) => surface.trim()).filter((surface) => surface.length > 0) ??
		fanout.flatMap((name) => {
			const parsed = parseBankName(name, config.bankPrefix);
			return "problem" in parsed || parsed.surface === null ? [] : [parsed.surface];
		});
	const topology = process.env.HINDSIGHT_BANK_TOPOLOGY?.trim().toLowerCase();
	const url = process.env.SUBSTRATE_PG_URL?.trim();
	const store = url ? new IndexStore(url) : null;
	const deps: ProvisionDeps = {
		config,
		store,
		policy: { mode: topology === "shadow" || topology === "enforce" ? topology : "off", grants: [], prefix: config.bankPrefix, fanout },
		caller: { writer: values.as ?? "substrate", isOperator: true },
		surfaces,
	};
	try {
		if (command === "plan") {
			const { create, links, drift } = await planBankTree(deps);
			process.stdout.write(`${JSON.stringify({ create, links, drift }, null, 2)}\n`);
			return 0;
		}
		const result = await applyBankTree(deps);
		process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
		return result.failed.length === 0 ? 0 : 1;
	} finally {
		await store?.close();
	}
}

process.exitCode = await main().catch((cause: unknown) => {
	process.stderr.write(`${redact(String(cause))}\n`);
	return 1;
});
