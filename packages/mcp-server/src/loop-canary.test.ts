/**
 * Deterministic canary gating, proved from the bucket property alone:
 *
 * - the same key at the same percentage always makes the same decision, so
 *   a restart or a second process cannot flip a key;
 * - 0% turns every key off and 100% turns every key on, so the boundaries
 *   are exact rather than approximate;
 * - raising the percentage never turns off a key that was on, so a ramp
 *   only ever admits more keys;
 * - `canarySplit` partitions the whole key list, both sides sorted, and
 *   gives the same answer for the same keys in any input order.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canaryGate, canarySplit, DEFAULT_LOOP_CANARY_FIXTURE, evaluateLoopCanary, LOOP_CANARY_MISSED_RUN_THRESHOLD_MS, main } from "./loop-canary.ts";
import type { LoopCanaryFixture } from "./loop-canary.ts";

const KEYS = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "flag-a", "flag-b"];

describe("canaryGate determinism", () => {
	test("the same key and percentage always make the same decision", () => {
		for (const key of KEYS) {
			expect(canaryGate(key, 37)).toBe(canaryGate(key, 37));
		}
	});

	test("raising the percentage never turns off a key that was on", () => {
		for (const key of KEYS) {
			let wasOn = false;
			for (const pct of [0, 10, 25, 50, 75, 90, 100]) {
				const on = canaryGate(key, pct);
				if (wasOn) expect(on).toBe(true);
				wasOn = on;
			}
		}
	});
});

describe("canaryGate boundaries", () => {
	test("0% turns every key off", () => {
		for (const key of KEYS) expect(canaryGate(key, 0)).toBe(false);
	});

	test("100% turns every key on", () => {
		for (const key of KEYS) expect(canaryGate(key, 100)).toBe(true);
	});
});

describe("canarySplit", () => {
	test("partitions every key exactly once, both sides sorted", () => {
		const { on, off } = canarySplit(KEYS, 50);
		expect([...on, ...off].sort()).toEqual([...KEYS].sort());
		expect(on).toEqual([...on].sort());
		expect(off).toEqual([...off].sort());
		for (const key of on) expect(canaryGate(key, 50)).toBe(true);
		for (const key of off) expect(canaryGate(key, 50)).toBe(false);
	});

	test("the split is stable for the same keys in any input order", () => {
		const shuffled: string[] = ["delta", "alpha", "flag-b", "beta", "zeta", "gamma", "flag-a", "epsilon"];
		expect(canarySplit(shuffled, 50)).toEqual(canarySplit(KEYS, 50));
		expect(canarySplit(KEYS, 50)).toEqual(canarySplit(KEYS, 50));
	});

	test("0% is all off and 100% is all on", () => {
		const sorted = [...KEYS].sort();
		expect(canarySplit(KEYS, 0)).toEqual({ on: [], off: sorted });
		expect(canarySplit(KEYS, 100)).toEqual({ on: sorted, off: [] });
	});

	test("does not mutate the input list", () => {
		const keys = [...KEYS];
		canarySplit(keys, 50);
		expect(keys).toEqual(KEYS);
	});
});

function captureIo(fixtureJson?: string, nowMs: number = 1_700_000_000_000) {
	const stdout: string[] = [];
	const stderr: string[] = [];
	return {
		stdout,
		stderr,
		io: {
			stdout: (line: string) => void stdout.push(line),
			stderr: (line: string) => void stderr.push(line),
			nowMs,
			...(fixtureJson === undefined ? {} : { readFixture: (_path: string) => fixtureJson }),
		},
	};
}

describe("evaluateLoopCanary fixture verdict", () => {
	test("the built-in fixture graph is green with no failing store or link", () => {
		const report = evaluateLoopCanary(DEFAULT_LOOP_CANARY_FIXTURE, { nowMs: 1_700_000_000_000 });
		expect(report.verdict).toBe("green");
		expect(report.failures).toEqual([]);
		expect(report.failedStores).toEqual([]);
		expect(report.failedLinks).toEqual([]);
		expect(report.graphId).toBe("loop-canary-graph");
	});

	test("a node on an unknown store goes red and names the store", () => {
		const fixture: LoopCanaryFixture = {
			...DEFAULT_LOOP_CANARY_FIXTURE,
			nodes: DEFAULT_LOOP_CANARY_FIXTURE.nodes.map((node) =>
				node.id === "clock-node" ? { ...node, store: "bogus-store" } : node,
			),
		};
		const report = evaluateLoopCanary(fixture, { nowMs: 1_700_000_000_000 });
		expect(report.verdict).toBe("red");
		expect(report.failedStores).toContain("bogus-store");
		expect(report.failures.some((f) => f.store === "bogus-store")).toBe(true);
	});

	test("a link to a missing node goes red and names the link", () => {
		const fixture: LoopCanaryFixture = {
			...DEFAULT_LOOP_CANARY_FIXTURE,
			links: [
				...DEFAULT_LOOP_CANARY_FIXTURE.links,
				{ id: "broken-link", from: "clock-node", to: "ghost-node", store: "timescale" },
			],
		};
		const report = evaluateLoopCanary(fixture, { nowMs: 1_700_000_000_000 });
		expect(report.verdict).toBe("red");
		expect(report.failedLinks).toContain("broken-link");
		expect(report.failures.some((f) => f.kind === "link" && f.id === "broken-link")).toBe(true);
	});

	test("last-success age is reported and a stale one is a missed-run board finding", () => {
		const nowMs = 1_700_000_000_000;
		const fresh = evaluateLoopCanary(DEFAULT_LOOP_CANARY_FIXTURE, { nowMs, lastSuccessMs: nowMs - 3_600_000 });
		expect(fresh.lastSuccessAgeMs).toBe(3_600_000);
		expect(fresh.missedRun).toBe(false);
		expect(fresh.boardFinding).toContain("last success 3600000ms ago");
		const stale = evaluateLoopCanary(DEFAULT_LOOP_CANARY_FIXTURE, {
			nowMs,
			lastSuccessMs: nowMs - LOOP_CANARY_MISSED_RUN_THRESHOLD_MS - 1,
		});
		expect(stale.missedRun).toBe(true);
		expect(stale.boardFinding).toContain("missed run");
		const unknown = evaluateLoopCanary(DEFAULT_LOOP_CANARY_FIXTURE, { nowMs });
		expect(unknown.lastSuccessAgeMs).toBeNull();
		expect(unknown.missedRun).toBe(false);
	});
});

describe("loop-canary CLI entry", () => {
	test("green over the fixture graph prints one JSON verdict line and exits 0", () => {
		const { io, stdout } = captureIo();
		expect(main([], io)).toBe(0);
		expect(stdout).toHaveLength(1);
		const report = JSON.parse(stdout[0] as string) as { verdict: string; graphId: string; lastSuccessAgeMs: number | null };
		expect(report.verdict).toBe("green");
		expect(report.graphId).toBe("loop-canary-graph");
		expect("lastSuccessAgeMs" in report).toBe(true);
	});

	test("a failing store names the store in the verdict line and exits 1", () => {
		const fixture: LoopCanaryFixture = {
			...DEFAULT_LOOP_CANARY_FIXTURE,
			links: [
				...DEFAULT_LOOP_CANARY_FIXTURE.links,
				{ id: "broken-link", from: "clock-node", to: "ghost-node", store: "timescale" },
			],
		};
		const { io, stdout, stderr } = captureIo(JSON.stringify(fixture));
		expect(main(["--fixture", "fixture.json"], io)).toBe(1);
		expect(stdout).toHaveLength(1);
		const line = stdout[0] as string;
		expect(line).toContain("broken-link");
		expect(line).toContain("timescale");
		const report = JSON.parse(line) as { verdict: string; failedLinks: string[]; failedStores: string[] };
		expect(report.verdict).toBe("red");
		expect(report.failedLinks).toEqual(["broken-link"]);
		expect(report.failedStores).toEqual(["timescale"]);
		expect(stderr.join("")).toContain("broken-link");
	});

	test("--help prints usage and exits 0 without a verdict", () => {
		const { io, stdout } = captureIo();
		expect(main(["--help"], io)).toBe(0);
		expect(stdout.join("")).toContain("usage: bun packages/mcp-server/src/loop-canary.ts");
	});

	test("the process exits 0 on green and 1 on red", () => {
		const entry = join(import.meta.dir, "loop-canary.ts");
		const run = (args: string[]) =>
			Bun.spawnSync([process.execPath, entry, ...args], { stdout: "pipe", stderr: "pipe" });
		const green = run([]);
		expect(green.exitCode).toBe(0);
		const greenLine = green.stdout.toString().trim();
		expect(greenLine.split("\n")).toHaveLength(1);
		expect(JSON.parse(greenLine) as { verdict: string }).toEqual(
			expect.objectContaining({ verdict: "green" }),
		);
		const dir = mkdtempSync(join(tmpdir(), "loop-canary-"));
		const fixturePath = join(dir, "fixture.json");
		const fixture: LoopCanaryFixture = {
			...DEFAULT_LOOP_CANARY_FIXTURE,
			nodes: DEFAULT_LOOP_CANARY_FIXTURE.nodes.map((node) =>
				node.id === "clock-node" ? { ...node, store: "bogus-store" } : node,
			),
		};
		writeFileSync(fixturePath, JSON.stringify(fixture));
		const red = run(["--fixture", fixturePath]);
		expect(red.exitCode).toBe(1);
		expect(red.stdout.toString()).toContain("bogus-store");
	}, 30_000);
});

describe("substrate-canary staged units", () => {
	const root = join(import.meta.dir, "..", "..", "..");
	test("the timer names a nightly schedule and the canary service", () => {
		const timer = readFileSync(join(root, "infra/vps/substrate-canary.timer"), "utf8");
		expect(timer).toMatch(/^OnCalendar=.+$/m);
		const schedule = /OnCalendar=(\S.*)/.exec(timer)?.[1] ?? "";
		expect(/(daily|\*-\*-\* \d{2}:\d{2})/.test(schedule)).toBe(true);
		expect(timer).toContain("Unit=substrate-canary.service");
		expect(timer).toContain("Persistent=true");
	});

	test("the service references the existing loop-canary CLI entry point", () => {
		const service = readFileSync(join(root, "infra/vps/substrate-canary.service"), "utf8");
		expect(service).toContain("packages/mcp-server/src/loop-canary.ts");
		expect(existsSync(join(root, "packages/mcp-server/src/loop-canary.ts"))).toBe(true);
		expect(service).toContain("Type=oneshot");
	});
});
