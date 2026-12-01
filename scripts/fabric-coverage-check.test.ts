/**
 * The fabric coverage check proves its three exits from fixtures alone: no live
 * planes, no sockets, no clock. Every current status is built with the same
 * pure builders the script reads live (`buildFabricStatus` over fixture facts),
 * and every baseline is an inline JSON pair to that status.
 *
 * What each test proves, and the bug it would catch:
 * - clean pair exits 0 and prints `clean`, so a healthy fabric stays silent;
 * - a state regression (greptime ok->unavailable, lightrag ok->unconfigured)
 *   exits 1 and names both rows with their newly-down notes, so Wave 2 sees
 *   exactly what drifted rather than a bare code;
 * - a missing baseline exits 2 with a usage line (never a throw), so an
 *   operator who runs the check before U1's capture gets told what to do;
 * - malformed baselines (not JSON, wrong version, unknown/duplicate/missing
 *   resource, bad counts) each exit 2;
 * - improvements alone exit 0 (marked `+`), and a lateral move between the two
 *   down states still exits 1, so the rank rule cannot silently pass drift;
 * - stored counts that disagree with the rows warn on stderr while the rows
 *   still decide the verdict.
 */
import { describe, expect, test } from "bun:test";
import { healthyFacts, healthyServices } from "../packages/mcp-server/src/fabric/fixtures.ts";
import { buildFabricStatus } from "../packages/mcp-server/src/fabric/status.ts";
import type { FabricFacts, FabricState, FabricStatus, ServiceName } from "../packages/mcp-server/src/fabric/types.ts";
import { compareBaseline, formatReport, loadBaseline, main, type Baseline } from "./fabric-coverage-check.ts";

type ServicePatch = Partial<FabricFacts["services"][ServiceName]>;

function withServices(patches: Array<[ServiceName, ServicePatch]>): FabricStatus {
	const services = healthyServices();
	for (const [name, override] of patches) services[name] = { ...services[name], ...override };
	return buildFabricStatus(healthyFacts({ services }));
}

/** A service nothing configures: the same shape the fabric's own fixtures use. */
function absent(): ServicePatch {
	return { configured: false, held: false, answered: null, breaker: "off", degraded: false, source: "config" };
}

/** The all-healthy status the fixtures imply. */
const HEALTHY = buildFabricStatus(healthyFacts());

/** Baseline JSON pinning the rows of `status` (counts recomputed, never hand-set). */
function baselineJson(status: FabricStatus, overrides: Record<string, unknown> = {}): string {
	return JSON.stringify(
		{
			version: 1,
			capturedAt: "2026-11-30T00:00:00.000Z",
			capturedBy: "phase-99-wave-1",
			resources: status.resources.map((row) => ({ resource: row.resource, endpointClass: row.endpointClass, state: row.state, source: row.source })),
			counts: { ...status.counts },
			notes: ["fixture"],
			...overrides,
		},
		null,
		2,
	);
}

function run(baseline: string, current: FabricStatus, argv: readonly string[] = []) {
	let stdout = "";
	let stderr = "";
	const promise = main(argv, {
		readFile: () => baseline,
		captureCurrent: async () => current,
		out: (line) => {
			stdout += `${line}\n`;
		},
		err: (line) => {
			stderr += `${line}\n`;
		},
	});
	return { promise, stdout: () => stdout, stderr: () => stderr };
}

describe("compareBaseline", () => {
	test("identical rows are clean", () => {
		const baseline = loadBaseline(baselineJson(HEALTHY), "baseline.json") satisfies Baseline;
		const diff = compareBaseline(baseline, HEALTHY);
		expect(diff.changes).toEqual([]);
		expect(diff.regressions).toEqual([]);
		expect(formatReport(diff)).toContain("clean");
	});

	test("ok->unavailable and ok->unconfigured are regressions with newly-down notes", () => {
		const current = withServices([
			["greptime", { breaker: "open" }],
			["lightrag", absent()],
		]);
		expect(current.resources.find((row) => row.resource === "greptime")?.state satisfies FabricState | undefined).toBe("unavailable");
		expect(current.resources.find((row) => row.resource === "lightrag")?.state satisfies FabricState | undefined).toBe("unconfigured");
		const diff = compareBaseline(loadBaseline(baselineJson(HEALTHY), "baseline.json"), current);
		expect(diff.regressions.map((change) => change.resource)).toEqual(["greptime", "lightrag"]);
		expect(diff.changes.map((change) => change.note)).toEqual(["newly unavailable", "newly unconfigured"]);
	});

	test("an improvement alone is not a regression, and a lateral down-state move is", () => {
		const degradedBaseline = loadBaseline(baselineJson(withServices([["dragonfly", { held: true }]])), "baseline.json");
		const improved = compareBaseline(degradedBaseline, HEALTHY);
		expect(improved.regressions).toEqual([]);
		expect(improved.improvements.map((change) => change.resource)).toEqual(["dragonfly"]);

		const downBaseline = loadBaseline(baselineJson(withServices([["greptime", { breaker: "open" }]])), "baseline.json");
		const lateral = withServices([["greptime", absent()]]);
		const lateralDiff = compareBaseline(downBaseline, lateral);
		expect(lateralDiff.regressions).toHaveLength(1);
		expect(lateralDiff.regressions[0]).toMatchObject({ resource: "greptime", baseline: "unavailable", current: "unconfigured" });
	});
});

describe("main exits", () => {
	test("clean pair exits 0 and prints clean", async () => {
		const check = run(baselineJson(HEALTHY), HEALTHY);
		await expect(check.promise).resolves.toBe(0);
		expect(check.stdout()).toContain("fabric-coverage: clean");
		expect(check.stderr()).toBe("");
	});

	test("regression exits 1 and names the rows", async () => {
		const current = withServices([
			["greptime", { breaker: "open" }],
			["lightrag", absent()],
		]);
		const check = run(baselineJson(HEALTHY), current);
		await expect(check.promise).resolves.toBe(1);
		expect(check.stdout()).toContain("REGRESSION (2 regressions)");
		expect(check.stdout()).toContain("greptime: ok -> unavailable (newly unavailable)");
		expect(check.stdout()).toContain("lightrag: ok -> unconfigured (newly unconfigured)");
		expect(check.stdout()).toContain("counts:");
	});

	test("a missing baseline is a usage error, not a crash", async () => {
		let stdout = "";
		let stderr = "";
		const code = await main([], {
			readFile: () => {
				throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
			},
			captureCurrent: async () => HEALTHY,
			out: (line) => {
				stdout += `${line}\n`;
			},
			err: (line) => {
				stderr += `${line}\n`;
			},
		});
		expect(code).toBe(2);
		expect(stdout).toBe("");
		expect(stderr).toContain("usage:");
	});

	test("the default reader maps a missing file to the usage error", async () => {
		let stderr = "";
		const code = await main(["--baseline", "/nonexistent/fabric-coverage-baseline.json"], {
			captureCurrent: async () => HEALTHY,
			err: (line) => {
				stderr += `${line}\n`;
			},
		});
		expect(code).toBe(2);
		expect(stderr).toContain("no baseline at /nonexistent/fabric-coverage-baseline.json");
	});

	test("invalid baselines exit 2", async () => {
		const bad: Array<[string, string]> = [
			["not JSON", "not json at all"],
			["wrong version", baselineJson(HEALTHY, { version: 2 })],
			[
				"unknown resource",
				baselineJson(HEALTHY).replace('"dragonfly"', '"warpdrive"'),
			],
			[
				"missing row",
				(() => {
					const parsed: Baseline = JSON.parse(baselineJson(HEALTHY));
					return JSON.stringify({ ...parsed, resources: parsed.resources.slice(0, 7) });
				})(),
			],
			["bad counts", baselineJson(HEALTHY, { counts: { ok: 8, degraded: 0, unavailable: -1, unconfigured: 0 } })],
		];
		for (const [name, text] of bad) {
			const check = run(text, HEALTHY);
			await expect(check.promise, name).resolves.toBe(2);
			expect(check.stderr(), name).toContain("usage:");
		}
	});

	test("stored counts that disagree with the rows warn but do not fail a clean check", async () => {
		const check = run(baselineJson(HEALTHY, { counts: { ok: 7, degraded: 1, unavailable: 0, unconfigured: 0 } }), HEALTHY);
		await expect(check.promise).resolves.toBe(0);
		expect(check.stderr()).toContain("warning: baseline counts");
		expect(check.stdout()).toContain("clean");
	});

	test("--json reports the diff as data", async () => {
		const current = withServices([["greptime", { breaker: "open" }]]);
		const check = run(baselineJson(HEALTHY), current, ["--json"]);
		await expect(check.promise).resolves.toBe(1);
		const report: unknown = JSON.parse(check.stdout());
		expect(report).toMatchObject({ regressions: 1, changes: [{ resource: "greptime", baseline: "ok", current: "unavailable", kind: "regression", note: "newly unavailable" }] });
	});

	test("unknown flags and a missing --baseline value exit 2", async () => {
		const unknown = run(baselineJson(HEALTHY), HEALTHY, ["--write"]);
		await expect(unknown.promise).resolves.toBe(2);
		const missing = run(baselineJson(HEALTHY), HEALTHY, ["--baseline"]);
		await expect(missing.promise).resolves.toBe(2);
	});
});
