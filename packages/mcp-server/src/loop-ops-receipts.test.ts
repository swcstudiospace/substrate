/**
 * Weekly ops digest bars, proved from a 7-night fixture:
 *
 * - the measured bars (nights present, per-leg counts, last-success age)
 *   are exact over the fixture, not approximations;
 * - a missed anchor hour and a failed night surface as rows with causes,
 *   never averaged away into the verdict;
 * - an empty record set renders an explicit zero-night digest, not a pass;
 * - the staged replay units parse-check against the staged-canary
 *   conventions, read from disk.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	computeLoopOpsDigest,
	LOOP_OPS_INSTALL_COMMANDS,
	renderLoopOpsDigest,
	renderLoopOpsSummary,
} from "./loop-ops-receipts.ts";
import type { LoopOpsNightInput } from "./loop-ops-receipts.ts";

const NOW_MS = 1_700_000_000_000;

/** Seven nights: 5 green/clean, 1 red canary with one missed hour, 1 fully missing. */
const WEEK: LoopOpsNightInput[] = [
	{ date: "2026-11-01", canary: "green", replay: "clean", succeededAtMs: NOW_MS - 6 * 86_400_000 },
	{ date: "2026-11-02", canary: "green", replay: "clean", succeededAtMs: NOW_MS - 5 * 86_400_000 },
	{ date: "2026-11-03", canary: "green", replay: "clean", succeededAtMs: NOW_MS - 4 * 86_400_000 },
	{ date: "2026-11-04", canary: "green", replay: "clean", succeededAtMs: NOW_MS - 3 * 86_400_000 },
	{ date: "2026-11-05", canary: "green", replay: "clean", succeededAtMs: NOW_MS - 2 * 86_400_000 },
	{
		date: "2026-11-06",
		canary: "red",
		canaryCause: "store timescale unknown",
		missedHours: [{ hour: "2026-11-06T03:00:00Z", cause: "rate limited" }],
		replay: "findings",
		replayCause: 'replayed state "execute" does not match truth "verify"',
		succeededAtMs: NOW_MS - 1 * 86_400_000,
	},
	{ date: "2026-11-07", canary: "missing", anchorsPresent: false, missedHours: [], replay: "missing" },
];

describe("computeLoopOpsDigest 7-night fixture", () => {
	test("the measured bars are exact over the fixture", () => {
		const digest = computeLoopOpsDigest(WEEK, NOW_MS);
		expect(digest.nightsTotal).toBe(7);
		expect(digest.nightsPresent).toBe(6);
		expect(digest.nightsAbsent).toBe(1);
		expect(digest.canaryGreen).toBe(5);
		expect(digest.canaryRed).toBe(1);
		expect(digest.canaryMissing).toBe(1);
		expect(digest.replayClean).toBe(5);
		expect(digest.replayFindings).toBe(1);
		expect(digest.replayMissing).toBe(1);
		expect(digest.lastSuccessAgeMs).toBe(86_400_000);
		expect(digest.verdict).toBe("attention");
	});

	test("a missed hour surfaces with its cause, never averaged away", () => {
		const digest = computeLoopOpsDigest(WEEK, NOW_MS);
		expect(digest.missedHourCount).toBe(1);
		expect(digest.missedHours).toEqual([{ date: "2026-11-06", hour: "2026-11-06T03:00:00Z", cause: "rate limited" }]);
		const summary = renderLoopOpsSummary(digest);
		expect(summary).toContain("| 2026-11-06 | 2026-11-06T03:00:00Z | rate limited |");
		expect(summary).toContain("| missed anchor hours | 1 |");
	});

	test("a failed night surfaces with its causes, never averaged away", () => {
		const digest = computeLoopOpsDigest(WEEK, NOW_MS);
		expect(digest.failedNightCount).toBe(1);
		expect(digest.failedNights).toEqual([
			{
				date: "2026-11-06",
				canary: "red",
				canaryCause: "store timescale unknown",
				replay: "findings",
				replayCause: 'replayed state "execute" does not match truth "verify"',
			},
		]);
		const summary = renderLoopOpsSummary(digest);
		expect(summary).toContain("| 2026-11-06 | red | store timescale unknown | findings |");
	});
});

describe("empty record set", () => {
	test("renders an explicit zero-night digest, not a pass", () => {
		const digest = computeLoopOpsDigest([], NOW_MS);
		expect(digest.nightsTotal).toBe(0);
		expect(digest.nightsPresent).toBe(0);
		expect(digest.verdict).toBe("no-data");
		expect(digest.lastSuccessAgeMs).toBe(null);
		const summary = renderLoopOpsSummary(digest);
		expect(summary).toContain("| nights present | 0 / 0 |");
		expect(summary).toContain("| verdict | no-data |");
		expect(summary).toContain("no nights recorded — zero-night digest, not a pass");
		expect(summary).not.toContain("| verdict | pass |");
	});
});

describe("install note", () => {
	test("documents the install command set without executing it, appended to the digest output", () => {
		expect(LOOP_OPS_INSTALL_COMMANDS).toContain("systemctl enable --now substrate-replay.timer");
		const output = renderLoopOpsDigest(computeLoopOpsDigest(WEEK, NOW_MS));
		expect(output).toContain("### Install (documented, not executed)");
		expect(output).toContain("substrate-replay timers not installed");
		expect(output).toContain("systemctl enable --now substrate-replay.timer");
	});
});

describe("substrate-replay staged units", () => {
	const root = join(import.meta.dir, "..", "..", "..");
	const servicePath = join(root, "infra/vps/substrate-replay.service");
	const timerPath = join(root, "infra/vps/substrate-replay.timer");
	const sandboxPath = join(root, "infra/vps/substrate-replay.service.d/30-sandbox.conf.example");

	test("the service and timer exist and declare the staged pair", () => {
		expect(existsSync(servicePath)).toBe(true);
		expect(existsSync(timerPath)).toBe(true);
		const service = readFileSync(servicePath, "utf8");
		const timer = readFileSync(timerPath, "utf8");
		expect(service).toContain("EnvironmentFile=/etc/substrate/substrate-replay.env");
		expect(service).toContain("ConditionPathExists=/opt/agent-substrate/current/packages/mcp-server/src/loop-replay.ts");
		expect(service).toContain("WorkingDirectory=/opt/agent-substrate/current");
		expect(service).toContain("Type=oneshot");
		expect(service).toContain("packages/mcp-server/src/loop-replay.ts");
		expect(service).toContain("staged");
		expect(timer).toContain("Unit=substrate-replay.service");
		expect(timer).toContain("Persistent=true");
	});

	test("the sandbox drop-in example exists for the replay service", () => {
		expect(existsSync(sandboxPath)).toBe(true);
		const sandbox = readFileSync(sandboxPath, "utf8");
		expect(sandbox).toContain("[Service]");
		expect(sandbox).toContain("ProtectSystem=strict");
		expect(sandbox).toContain("ProtectHome=read-only");
	});

	test("the timer is nightly and systemd-parseable", () => {
		const timer = readFileSync(timerPath, "utf8");
		expect(timer).toMatch(/^OnCalendar=.+$/m);
		const schedule = /OnCalendar=(\S.*)/.exec(timer)?.[1] ?? "";
		expect(/(daily|\*-\*-\* \d{2}:\d{2})/.test(schedule)).toBe(true);
		for (const section of ["[Unit]", "[Timer]", "[Install]"]) {
			expect(timer).toContain(section);
		}
		const service = readFileSync(servicePath, "utf8");
		for (const section of ["[Unit]", "[Service]", "[Install]"]) {
			expect(service).toContain(section);
		}
	});
});
