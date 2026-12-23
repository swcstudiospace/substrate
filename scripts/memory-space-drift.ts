#!/usr/bin/env bun
/**
 * XFD-74 (Phase 136): Hindsight bank -> Anda Space registry drift check.
 *
 * Usage: bun scripts/memory-space-drift.ts [--banks=<bank,bank,...> | --banks <bank,bank,...>] [--spaces=<space,space,...> | --spaces <space,space,...>]
 *
 * Reads `packages/mcp-server/src/memory-space-registry.json`, derives the
 * registry the code produces today from SURFACES, and prints every drift:
 * mismatched rows, unmapped surfaces, and any observed bank/space with no
 * registry row (unmapped = default-deny unreachable). Exit 0 = clean,
 * 1 = drift, 2 = usage.
 */
import { driftReportFromEnv, parseSpaceRegistry } from "../packages/mcp-server/src/memory-space-registry.ts";
import { SURFACES } from "../packages/mcp-server/src/types.ts";

const args = Bun.argv.slice(2);
const usage = (): never => {
	console.error("usage: bun scripts/memory-space-drift.ts [--banks=<bank,bank,...>] [--spaces=<space,space,...>]");
	process.exit(2);
};
const values = new Map<string, string>();
for (let i = 0; i < args.length; i++) {
	const arg = args[i] ?? "";
	const flag = arg.startsWith("--banks=") ? "--banks" : arg.startsWith("--spaces=") ? "--spaces" : arg === "--banks" || arg === "--spaces" ? arg : usage();
	if (values.has(flag)) usage();
	if (arg.includes("=")) values.set(flag, arg.slice(flag.length + 1));
	else {
		const next = args[i + 1];
		if (next === undefined || next.startsWith("--")) usage();
		values.set(flag, args[++i] ?? "");
	}
}
const csv = (flag: string): string[] => {
	const value = values.get(flag);
	if (value === undefined) return [];
	// An empty value (e.g. `--banks=` from an empty shell variable) means no banks, like omitting the flag; empty parts are dropped.
	return value.split(",").map((entry) => entry.trim()).filter((part) => part !== "");
};
const banks = csv("--banks");
const spaces = csv("--spaces");
// Control/whitespace in a name would forge extra drift lines in logs; refuse at usage instead of printing it.
if ([...banks, ...spaces].some((value) => /[\s\p{Cc}]/u.test(value))) usage();
const safe = (value: string | null): string => String(value).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, (c) => `\\u${c.codePointAt(0)?.toString(16).padStart(4, "0")}`);
// Malformed/unreadable JSON fails closed: parseSpaceRegistry(null) is empty, so the run reports drift (exit 1), never a stack trace.
const raw: unknown = await Bun.file(new URL("../packages/mcp-server/src/memory-space-registry.json", import.meta.url)).json().catch(() => null);
const report = driftReportFromEnv(parseSpaceRegistry(raw), SURFACES, banks, spaces);
for (const row of report.mismatched) {
	console.log(`mismatched ${safe(row.surface)}: registry bank=${safe(row.foundBank)} space=${safe(row.foundSpace)}, derived bank=${safe(row.expectedBank)} space=${safe(row.expectedSpace)}`);
}
for (const surface of report.duplicateSurfaces) console.log(`duplicate surface ${safe(surface)}`);
for (const bank of report.duplicateBanks) console.log(`duplicate bank ${safe(bank)}`);
for (const surface of report.unmappedSurfaces) console.log(`unmapped surface ${safe(surface)}`);
for (const bank of report.unmappedBanks) console.log(`unmapped bank ${safe(bank)}`);
for (const space of report.unmappedSpaces) console.log(`unmapped space ${safe(space)}`);
console.log(report.clean ? "registry clean: no drift" : "registry drift found");
process.exit(report.clean ? 0 : 1);
