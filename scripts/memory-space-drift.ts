#!/usr/bin/env bun
/**
 * XFD-74 (Phase 136): Hindsight bank -> Anda Space registry drift check.
 *
 * Usage: bun scripts/memory-space-drift.ts [--banks=<bank,bank,...>] [--spaces=<space,space,...>]
 *
 * Reads `packages/mcp-server/src/memory-space-registry.json`, derives the
 * registry the code produces today from SURFACES, and prints every drift:
 * mismatched rows, unmapped surfaces, and any observed bank/space with no
 * registry row (unmapped = default-deny unreachable). Exit 0 = clean,
 * 1 = drift, 2 = usage.
 */
import { driftReport, parseSpaceRegistry } from "../packages/mcp-server/src/memory-space-registry.ts";
import { hindsightBankPrefixFromEnv } from "../packages/mcp-server/src/planes/hindsight.ts";
import { SURFACES } from "../packages/mcp-server/src/types.ts";

const args = Bun.argv.slice(2);
const csv = (flag: string): string[] => {
	const arg = args.find((entry) => entry.startsWith(`${flag}=`));
	return (arg?.slice(flag.length + 1) ?? "").split(",").map((value) => value.trim()).filter((value) => value !== "");
};
const unknown = args.filter((arg) => !arg.startsWith("--banks=") && !arg.startsWith("--spaces="));
const duplicated =
	args.filter((arg) => arg.startsWith("--banks=")).length > 1 || args.filter((arg) => arg.startsWith("--spaces=")).length > 1;
if (unknown.length > 0 || duplicated) {
	console.error("usage: bun scripts/memory-space-drift.ts [--banks=<bank,bank,...>] [--spaces=<space,space,...>]");
	process.exit(2);
}
const raw: unknown = await Bun.file(new URL("../packages/mcp-server/src/memory-space-registry.json", import.meta.url)).json();
const report = driftReport(parseSpaceRegistry(raw), SURFACES, { bankPrefix: hindsightBankPrefixFromEnv() }, csv("--banks"), csv("--spaces"));
for (const row of report.mismatched) {
	console.log(`mismatched ${row.surface}: registry bank=${row.foundBank} space=${row.foundSpace}, derived bank=${row.expectedBank} space=${row.expectedSpace}`);
}
for (const surface of report.unmappedSurfaces) console.log(`unmapped surface ${surface}`);
for (const bank of report.unmappedBanks) console.log(`unmapped bank ${bank}`);
for (const space of report.unmappedSpaces) console.log(`unmapped space ${space}`);
console.log(report.clean ? "registry clean: no drift" : "registry drift found");
process.exit(report.clean ? 0 : 1);
