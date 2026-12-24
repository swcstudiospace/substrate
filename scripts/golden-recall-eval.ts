#!/usr/bin/env bun
/**
 * XFD-79 (Phase 136): golden-question recall eval, twin-only and report-only.
 *
 * Usage: bun scripts/golden-recall-eval.ts --twin --fixtures <file.json> [--baseline <file.json>] [--surface <surface>]
 *
 * Run it in the environment of the twin being judged: it reads the plane settings from there and issues recall reads
 * only. `--twin` alone is not proof of a twin: the environment must also carry `SUBSTRATE_GOLDEN_RECALL_TWIN=on`
 * (set it in the twin's env file, never in a production one) AND every configured eval plane (anda/hindsight/
 * lightrag) must classify loopback in the loaded config, or the script refuses before reading any plane.
 * Fixtures are `[{ "query": "...", "expected": { "anda": ["..."], "hindsight": ["..."] } }]`; the baseline is
 * hits per plane, `{ "anda": 3 }`. The report is printed as JSON; a regression is a finding in it, never a failed exit.
 * Exit 0 = report printed, 2 = usage or unreadable input.
 */
import { loadConfig } from "../packages/mcp-server/src/config.ts";
import { GOLDEN_PLANES, type GoldenPlane, type GoldenRecallFixture } from "../packages/mcp-server/src/golden-recall-eval.ts";
import { Substrate } from "../packages/mcp-server/src/service.ts";

const usage: (problem: string) => never = (problem) => {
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
		if (options.has(arg)) usage(`${arg} given more than once; exactly one value is allowed`);
		const value = args[++i];
		// Only a missing value, or the next known flag in its place, is a usage error: a value that
		// merely starts with "--" (e.g. an unusual fixture path) is taken as the value it is.
		if (value === undefined || value === "--twin" || value === "--fixtures" || value === "--baseline" || value === "--surface") usage(`${arg} needs one value`);
		options.set(arg, value);
	} else usage(`unknown argument ${arg}`);
}
if (!twin) usage("--twin is required: the eval runs against a twin, not production");
if ((process.env.SUBSTRATE_GOLDEN_RECALL_TWIN ?? "").trim().toLowerCase() !== "on")
	usage("--twin is not proof of a twin: set SUBSTRATE_GOLDEN_RECALL_TWIN=on in the twin's environment (never production's) before running");

const readJson = async (path: string): Promise<unknown> => {
	try {
		return await Bun.file(path).json();
	} catch {
		return usage(`cannot read JSON from ${path}`);
	}
};
const isIdList = (value: unknown): value is string[] =>
	Array.isArray(value) &&
	value.length > 0 &&
	value.every((id) => typeof id === "string" && id.trim() !== "") &&
	new Set(value.map((id) => id.trim())).size === value.length;
const isPlane = (name: string): name is GoldenPlane => (GOLDEN_PLANES as readonly string[]).includes(name);

const fixtures = await readJson(options.get("--fixtures") ?? usage("--fixtures is required"));
const validFixtures = (value: unknown): value is GoldenRecallFixture[] =>
	Array.isArray(value) &&
	value.length > 0 &&
	value.every(
		(row) =>
			typeof row?.query === "string" &&
			row.query.trim() !== "" &&
			// An array expected passes Object.entries vacuously and {} expects nothing: both are meaningless fixtures, refused here rather than scored clean.
			typeof row.expected === "object" &&
			row.expected !== null &&
			!Array.isArray(row.expected) &&
			Object.entries(row.expected).length > 0 &&
			Object.entries(row.expected).every(([plane, ids]) => isPlane(plane) && isIdList(ids)),
	);
if (!validFixtures(fixtures)) usage("fixtures must be a non-empty array of { query, expected: { plane: [ids] } }");

const baselinePath = options.get("--baseline");
const baseline = baselinePath === undefined ? {} : await readJson(baselinePath);
const validBaseline = (value: unknown): value is Partial<Record<GoldenPlane, number>> =>
	typeof value === "object" &&
	value !== null &&
	!Array.isArray(value) &&
	Object.entries(value).every(([plane, hits]) => isPlane(plane) && typeof hits === "number" && Number.isFinite(hits) && Number.isInteger(hits) && hits >= 0);
if (!validBaseline(baseline)) usage("the baseline must map planes to finite non-negative integer hit counts per plane");

const surface = options.get("--surface") ?? null;
if (surface !== null && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(surface)) usage(`--surface must be a surface name (letters/digits/-/_ slug, 1-64 chars, no leading - or _), not ${JSON.stringify(surface)}`);

// F-5: the env flag alone is operator-controlled, so a twin must also prove non-production from config: every configured eval plane (anda/hindsight/lightrag — the legs goldenRecallEval queries) must classify loopback, and a plane URL that is set but unclassifiable refuses. A direct/cloud endpoint (a copied production env) exits 2 before any plane is read; with no plane configured nothing can be queried, so the report is vacuous-but-harmless.
const gateConfig = loadConfig();
const gateClasses = [gateConfig.dbEndpoints.anda, gateConfig.dbEndpoints.hindsight, gateConfig.dbEndpoints.lightrag];
const gateUrlVars = ["ANDA_NEXUS_URL", "ANDA_BRAIN_URL", "HINDSIGHT_URL", "SUBSTRATE_LIGHTRAG_URL", "LIGHTRAG_URL"];
if (
	gateUrlVars.some((name) => (process.env[name] ?? "").trim() !== "") &&
	(gateClasses.some((endpointClass) => endpointClass === undefined) || gateClasses.some((endpointClass) => endpointClass !== undefined && endpointClass !== "loopback"))
)
	usage("the eval planes are not all loopback: SUBSTRATE_GOLDEN_RECALL_TWIN=on in a production-shaped environment is not a twin; point the eval planes at a loopback twin");

const substrate = new Substrate(gateConfig, { index: null, greptime: null });
const report = await substrate.goldenRecallEval(fixtures as GoldenRecallFixture[], baseline as Partial<Record<GoldenPlane, number>>, surface);
console.log(JSON.stringify(report, null, 2));
process.exit(0);
