#!/usr/bin/env bun
/**
 * XFD-79 (Phase 136): golden-question recall eval, twin-only and report-only.
 *
 * Usage: bun scripts/golden-recall-eval.ts --twin --fixtures <file.json> [--baseline <file.json>] [--surface <surface>]
 *
 * Run it in the environment of the twin being judged: it reads the plane settings from there and issues recall reads
 * only. Beside `--twin`, that environment must set `SUBSTRATE_GOLDEN_RECALL_TWIN=on`, and every plane URL it sets
 * (Anda, Hindsight, LightRAG) must be loopback. Fixtures are `[{ "query": "...", "expected": { "anda": ["..."], "hindsight": ["..."] } }]`; the baseline is
 * hits per plane, `{ "anda": 3 }`. The report is printed as JSON; a regression is a finding in it, never a failed exit.
 * Exit 0 = report printed, 2 = usage or unreadable input.
 */
import { loadConfig } from "../packages/mcp-server/src/config.ts";
import { GOLDEN_PLANES, type GoldenPlane, type GoldenRecallFixture } from "../packages/mcp-server/src/golden-recall-eval.ts";
import { Substrate } from "../packages/mcp-server/src/service.ts";

const usage = (problem: string): never => {
	console.error(`golden-recall-eval: ${problem}\nusage: bun scripts/golden-recall-eval.ts --twin --fixtures <file.json> [--baseline <file.json>] [--surface <surface>]`);
	process.exit(2);
};

const options = new Map<string, string>();
let twin = false;
const args = Bun.argv.slice(2);
for (let i = 0; i < args.length; i++) {
	const arg = args[i] ?? "";
	if (arg === "--twin") twin = true;
	else if (arg === "--fixtures" || arg === "--baseline" || arg === "--surface") {
		const value = args[++i];
		if (value === undefined || value.startsWith("--") || options.has(arg)) usage(`${arg} needs one value`);
		else options.set(arg, value);
	} else usage(`unknown argument ${arg}`);
}
if (!twin) usage("--twin is required: the eval runs against a twin, not production");
if ((process.env.SUBSTRATE_GOLDEN_RECALL_TWIN ?? "").trim().toLowerCase() !== "on") usage("set SUBSTRATE_GOLDEN_RECALL_TWIN=on in the twin's environment, never in a production one");

const readJson = async (path: string): Promise<unknown> => {
	try {
		return await Bun.file(path).json();
	} catch {
		return usage(`cannot read JSON from ${path}`);
	}
};
const isIdList = (value: unknown): value is string[] => Array.isArray(value) && value.every((id) => typeof id === "string");
const isPlane = (name: string): name is GoldenPlane => (GOLDEN_PLANES as readonly string[]).includes(name);

const fixtures = await readJson(options.get("--fixtures") ?? usage("--fixtures is required"));
const validFixtures = (value: unknown): value is GoldenRecallFixture[] =>
	Array.isArray(value) &&
	value.length > 0 &&
	value.every(
		(row) =>
			typeof row === "object" &&
			row !== null &&
			typeof row.query === "string" &&
			row.query.trim() !== "" &&
			typeof row.expected === "object" &&
			row.expected !== null &&
			!Array.isArray(row.expected) &&
			Object.keys(row.expected).length > 0 &&
			Object.entries(row.expected).every(([plane, ids]) => isPlane(plane) && isIdList(ids)),
	);
if (!validFixtures(fixtures)) usage("fixtures must be a non-empty array of { query, expected: { plane: [ids] } }");

const baselinePath = options.get("--baseline");
const baseline = baselinePath === undefined ? {} : await readJson(baselinePath);
const validBaseline = (value: unknown): value is Partial<Record<GoldenPlane, number>> =>
	typeof value === "object" && value !== null && !Array.isArray(value) && Object.entries(value).every(([plane, hits]) => isPlane(plane) && typeof hits === "number" && Number.isInteger(hits) && hits >= 0);
if (!validBaseline(baseline)) usage("the baseline must map planes to hit counts");

// The twin variable is the operator's word; the configured endpoints have to bear it out: each eval plane that is set is loopback.
const config = loadConfig();
const planeUrls = [
	["anda", process.env.ANDA_NEXUS_URL?.trim() || process.env.ANDA_BRAIN_URL?.trim()],
	["hindsight", process.env.HINDSIGHT_URL?.trim()],
	["lightrag", process.env.SUBSTRATE_LIGHTRAG_URL?.trim() || process.env.LIGHTRAG_URL?.trim()],
] as const;
const remote = planeUrls.flatMap(([plane, url]) => (url && config.dbEndpoints[plane] !== "loopback" ? [plane] : []));
if (remote.length > 0) usage(`not a twin: ${remote.join(", ")} is not a loopback endpoint`);

const substrate = new Substrate(config, { index: null, greptime: null });
const report = await substrate.goldenRecallEval(fixtures as GoldenRecallFixture[], baseline as Partial<Record<GoldenPlane, number>>, options.get("--surface") ?? null);
console.log(JSON.stringify(report, null, 2));
process.exit(0);
