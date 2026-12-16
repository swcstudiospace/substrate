import { describe, expect, test } from "bun:test";
import {
	compareCanary,
	parseCanaryGoldenFlag,
	RECALL_ALERT_SUBJECT,
	runCanary,
	startCanaryTimer,
	type CanaryGoldenRow,
	type CanaryPlanePort,
	type CanaryPorts,
	type PlaneAnswer,
} from "./canary-golden.ts";
import type { PublishResult } from "./planes/nats.ts";

const golden: CanaryGoldenRow[] = [
	{ query: "project codename", expected: { anda: ["m1"], hindsight: ["h1"], lightrag: ["l1"] } },
	{ query: "deploy window", expected: { anda: ["m2"], hindsight: ["h2"], lightrag: ["l2"] } },
];

/** Every plane answers every golden query with its expected ids first: a clean run. */
const CLEAN: Record<string, Record<string, string[]>> = {
	anda: { "project codename": ["m1", "x"], "deploy window": ["m2", "x"] },
	hindsight: { "project codename": ["h1"], "deploy window": ["h2"] },
	lightrag: { "project codename": ["l1"], "deploy window": ["l2"] },
};

interface Recorded {
	subject: string;
	payload: Record<string, unknown>;
	dedupeKey: string;
}

/** A plane answering from a table; calls are recorded so a test can prove a plane was or was not asked. */
function planeFrom(table: Record<string, string[]>, calls: string[] = []): CanaryPlanePort {
	return {
		topIds: async (query) => {
			calls.push(query);
			return table[query] ?? [];
		},
	};
}

/** A publish fake that records every call and returns the given result. */
function alertsRecording(result: PublishResult = { ok: true, outcome: "published" }) {
	const published: Recorded[] = [];
	return {
		published,
		alerts: {
			publish: async (subject: string, payload: Record<string, unknown>, options: { dedupeKey: string }): Promise<PublishResult> => {
				published.push({ subject, payload, dedupeKey: options.dedupeKey });
				return result;
			},
		},
	};
}

function portsWith(planes: Record<string, Record<string, string[]>>, alerts: CanaryPorts["alerts"], calls: string[] = []): CanaryPorts {
	return {
		golden,
		planes: {
			anda: planeFrom(planes.anda ?? {}, calls),
			hindsight: planeFrom(planes.hindsight ?? {}, calls),
			lightrag: planeFrom(planes.lightrag ?? {}, calls),
		},
		alerts,
	};
}

const OK_EMPTY: PlaneAnswer = { state: "ok", results: [] };

describe("compareCanary", () => {
	test("an expected id inside the top K is no regression", () => {
		const answers: Record<"anda" | "hindsight" | "lightrag", PlaneAnswer> = {
			anda: { state: "ok", results: [{ query: "project codename", ids: ["m1"] }, { query: "deploy window", ids: ["m2"] }] },
			hindsight: { state: "ok", results: [{ query: "project codename", ids: ["h1"] }, { query: "deploy window", ids: ["h2"] }] },
			lightrag: { state: "ok", results: [{ query: "project codename", ids: ["l1"] }, { query: "deploy window", ids: ["l2"] }] },
		};
		expect(compareCanary(golden, answers)).toEqual([]);
	});

	test("an expected id ranked below K is a regression, and only the first K ids count", () => {
		const answers = {
			anda: { state: "ok", results: [{ query: "project codename", ids: ["m1"] }, { query: "deploy window", ids: ["m2"] }] },
			hindsight: { state: "ok", results: [{ query: "project codename", ids: ["h1"] }, { query: "deploy window", ids: ["h2"] }] },
			lightrag: {
				state: "ok",
				results: [{ query: "project codename", ids: ["a", "b", "c", "d", "e", "l1"] }, { query: "deploy window", ids: ["l2"] }],
			},
		} satisfies Record<"anda" | "hindsight" | "lightrag", PlaneAnswer>;
		expect(compareCanary(golden, answers, 5)).toEqual([{ query: "project codename", plane: "lightrag", missing: ["l1"] }]);
		expect(compareCanary(golden, answers, 6)).toEqual([]);
	});

	test("a plane with no answer for a golden query misses every expected id for it", () => {
		const answers = {
			anda: OK_EMPTY,
			hindsight: { state: "ok", results: [{ query: "project codename", ids: ["h1"] }, { query: "deploy window", ids: ["h2"] }] },
			lightrag: { state: "ok", results: [{ query: "project codename", ids: ["l1"] }, { query: "deploy window", ids: ["l2"] }] },
		} satisfies Record<"anda" | "hindsight" | "lightrag", PlaneAnswer>;
		expect(compareCanary(golden, answers)).toEqual([
			{ query: "project codename", plane: "anda", missing: ["m1"] },
			{ query: "deploy window", plane: "anda", missing: ["m2"] },
		]);
	});

	test("an unavailable plane contributes no regression", () => {
		const answers = {
			anda: { state: "unavailable" },
			hindsight: { state: "ok", results: [{ query: "project codename", ids: ["h1"] }, { query: "deploy window", ids: ["h2"] }] },
			lightrag: { state: "ok", results: [{ query: "project codename", ids: ["l1"] }, { query: "deploy window", ids: ["l2"] }] },
		} satisfies Record<"anda" | "hindsight" | "lightrag", PlaneAnswer>;
		expect(compareCanary(golden, answers)).toEqual([]);
	});
});

describe("runCanary", () => {
	test("a seeded regression raises exactly one fabric.alert.recall carrying the count", async () => {
		const { published, alerts } = alertsRecording();
		const ports = portsWith(
			{
				anda: CLEAN.anda ?? {},
				hindsight: CLEAN.hindsight ?? {},
				// `l1` is pushed out of the top 5 for the first query: one seeded regression.
				lightrag: { "project codename": ["a", "b", "c", "d", "e", "l1"], "deploy window": ["l2"] },
			},
			alerts,
		);
		const run = await runCanary(ports, 500, { enabled: true, runId: "2026-12-16" });
		expect(run.state).toBe("ran");
		if (run.state !== "ran") return;
		expect(run.regressions).toEqual([{ query: "project codename", plane: "lightrag", missing: ["l1"] }]);
		expect(run.alert).toBe("published");
		expect(published).toHaveLength(1);
		expect(published[0]?.subject).toBe(RECALL_ALERT_SUBJECT);
		expect(published[0]?.payload).toMatchObject({ kind: "canary-golden", run_id: "2026-12-16", regressions: 1 });
		expect(published[0]?.dedupeKey).toBe("canary-golden:2026-12-16");
	});

	test("several regressions in one run still raise exactly one alert, carrying the total", async () => {
		const { published, alerts } = alertsRecording();
		const ports = portsWith({ anda: {}, hindsight: { "project codename": ["x"] }, lightrag: {} }, alerts);
		const run = await runCanary(ports, 500, { enabled: true, runId: "r2" });
		expect(run.state === "ran" && run.regressions).toHaveLength(6);
		expect(published).toHaveLength(1);
		expect(published[0]?.payload.regressions).toBe(6);
	});

	test("a clean run raises no alert", async () => {
		const { published, alerts } = alertsRecording();
		const run = await runCanary(portsWith(CLEAN, alerts), 500, { enabled: true, runId: "clean" });
		expect(run).toEqual({ state: "ran", regressions: [], unavailable: [], alert: "none", parity: [] });
		expect(published).toEqual([]);
	});

	test("a plane that fails is unavailable, not a regression, and raises no alert on its own", async () => {
		const { published, alerts } = alertsRecording();
		const failing: CanaryPlanePort = {
			topIds: async () => {
				throw new Error("connection refused");
			},
		};
		const ports: CanaryPorts = {
			golden,
			planes: { anda: failing, hindsight: planeFrom(CLEAN.hindsight ?? {}), lightrag: planeFrom(CLEAN.lightrag ?? {}) },
			alerts,
		};
		const run = await runCanary(ports, 500, { enabled: true, runId: "down" });
		expect(run).toEqual({ state: "ran", regressions: [], unavailable: ["anda"], alert: "none", parity: [] });
		expect(published).toEqual([]);
	});

	test("a plane that hangs past the deadline is unavailable and does not block the run", async () => {
		const { published, alerts } = alertsRecording();
		const hung: CanaryPlanePort = { topIds: () => new Promise<readonly string[]>(() => {}) };
		const ports: CanaryPorts = {
			golden,
			planes: { anda: planeFrom(CLEAN.anda ?? {}), hindsight: hung, lightrag: planeFrom(CLEAN.lightrag ?? {}) },
			alerts,
		};
		const run = await runCanary(ports, 10, { enabled: true, runId: "slow" });
		expect(run).toEqual({ state: "ran", regressions: [], unavailable: ["hindsight"], alert: "none", parity: [] });
		expect(published).toEqual([]);
	});

	test("a malformed plane answer is unavailable, never a zero-hit regression", async () => {
		const { alerts } = alertsRecording();
		const malformed: CanaryPlanePort = { topIds: async () => [42] as unknown as readonly string[] };
		const ports: CanaryPorts = {
			golden,
			planes: { anda: malformed, hindsight: planeFrom(CLEAN.hindsight ?? {}), lightrag: planeFrom(CLEAN.lightrag ?? {}) },
			alerts,
		};
		const run = await runCanary(ports, 500, { enabled: true, runId: "bad" });
		expect(run).toEqual({ state: "ran", regressions: [], unavailable: ["anda"], alert: "none", parity: [] });
	});

	test("flag off: skipped, no plane is called and nothing is published", async () => {
		const { published, alerts } = alertsRecording();
		const calls: string[] = [];
		const run = await runCanary(portsWith({}, alerts, calls), 500, { enabled: false, runId: "off" });
		expect(run).toEqual({ state: "skipped", reason: "off" });
		expect(calls).toEqual([]);
		expect(published).toEqual([]);
	});

	test("no alert path wired: the regression is still reported, with alert unwired", async () => {
		const run = await runCanary(portsWith({ hindsight: {} }, null), 500, { enabled: true, runId: "nowire" });
		expect(run.state === "ran" && run.alert).toBe("unwired");
		expect(run.state === "ran" && run.regressions.length).toBeGreaterThan(0);
	});

	test("a publish that is skipped or fails is reported, never thrown", async () => {
		const skipped = alertsRecording({ ok: false, outcome: "skipped", reason: "off" }).alerts;
		const failed = alertsRecording({ ok: false, outcome: "failed", reason: "error" }).alerts;
		const thrown = {
			publish: async (): Promise<PublishResult> => {
				throw new Error("broker gone");
			},
		};
		expect(await runCanary(portsWith({ hindsight: {} }, skipped), 500, { enabled: true, runId: "a" })).toMatchObject({ alert: "skipped" });
		expect(await runCanary(portsWith({ hindsight: {} }, failed), 500, { enabled: true, runId: "b" })).toMatchObject({ alert: "failed" });
		expect(await runCanary(portsWith({ hindsight: {} }, thrown), 500, { enabled: true, runId: "c" })).toMatchObject({ alert: "failed" });
	});
});

describe("canary flag and timer", () => {
	test("flag parsing: only `on` turns it on, case- and space-insensitively", () => {
		expect(parseCanaryGoldenFlag(" On ")).toBe(true);
		expect(parseCanaryGoldenFlag("shadow")).toBe(false);
		expect(parseCanaryGoldenFlag(undefined)).toBe(false);
	});

	test("flag off arms no timer", () => {
		expect(startCanaryTimer({ enabled: false, intervalMs: 60_000, tick: async () => undefined })).toBeNull();
	});

	test("flag on arms one stoppable timer", () => {
		const handle = startCanaryTimer({ enabled: true, intervalMs: 60_000, tick: async () => undefined });
		expect(handle).not.toBeNull();
		handle?.stop();
	});
});
