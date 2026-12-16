import { describe, expect, test } from "bun:test";
import type { NexusResult, RecallHit as NexusHit, RecallOutput } from "./anda/port.ts";
import { type CanaryPlane, type CanaryPlanePort, RECALL_ALERT_SUBJECT } from "./canary-golden.ts";
import { andaPlanePort, hindsightPlanePort, lightragPlanePort, runGoldenCanary, unavailablePlanePort } from "./canary-golden-ports.ts";
import type { IntentParity } from "./canary-parity.ts";
import type { GoldenSet } from "./canary-golden-set.ts";
import type { HindsightResult, RecallHit } from "./planes/hindsight.ts";
import type { PublishResult } from "./planes/nats.ts";
import type { RagLightragChunk } from "./types.ts";

const nexusHit = (concept: string): NexusHit => ({ concept, text: "", score: 1, actor: null, provenance: null });
const memoryHit = (id: string): RecallHit => ({ id, text: "", tags: [], metadata: {} });
const chunk = (sourceUrl: string, title: string): RagLightragChunk => ({ content: "", title, sourceUrl, score: 1 });
const fixed = (ids: string[]): CanaryPlanePort => ({ topIds: async () => ids });

describe("anda plane port (MF28)", () => {
	test("asks the surface's space for the query and keeps the hit concepts, best first, within k", async () => {
		const asked: unknown[] = [];
		const port = andaPlanePort(async (input) => {
			asked.push(input);
			const answer: NexusResult<RecallOutput> = { ok: true, value: { briefing: null, hits: [nexusHit("m1"), nexusHit("m2"), nexusHit("m3")] } };
			return answer;
		}, "space-substrate");
		expect(await port.topIds("deploy window", 2)).toEqual(["m1", "m2"]);
		expect(asked).toEqual([{ space: "space-substrate", query: "deploy window", limit: 2 }]);
	});

	test("a refused recall, or no surface, is unavailable: it rejects, never an empty answer", async () => {
		const refused = andaPlanePort(async () => ({ ok: false, reason: "unavailable" }), "space-substrate");
		await expect(refused.topIds("q", 5)).rejects.toThrow("anda recall");
		const noSurface = andaPlanePort(async () => {
			throw new Error("must not be called without a space");
		}, null);
		await expect(noSurface.topIds("q", 5)).rejects.toThrow("no surface");
	});
});

describe("hindsight plane port (MF28)", () => {
	const ok = (ids: string[]): HindsightResult<RecallHit[]> => ({ ok: true, value: ids.map(memoryHit) });

	test("unions the bank answers in bank order, keeps the first occurrence, and stops at k", async () => {
		const answers: Record<string, string[]> = { alpha: ["h1", "h2"], beta: ["h2", "h3"] };
		const port = hindsightPlanePort(["alpha", "beta"], async (bank) => ok(answers[bank] ?? []));
		expect(await port.topIds("q", 3)).toEqual(["h1", "h2", "h3"]);
		expect(await port.topIds("q", 2)).toEqual(["h1", "h2"]);
	});

	test("a failed bank is unavailable, and no bank configured is unavailable", async () => {
		const failing = hindsightPlanePort(["alpha"], async () => ({ ok: false, error: { kind: "timeout", message: "deadline" } }));
		await expect(failing.topIds("q", 5)).rejects.toThrow("hindsight recall failed");
		await expect(failing.topIds("q", 5)).rejects.toThrow("alpha");
		await expect(failing.topIds("q", 5)).rejects.toThrow("timeout");
		await expect(failing.topIds("q", 5)).rejects.toThrow("deadline");
		await expect(hindsightPlanePort([], async () => ok(["h1"])).topIds("q", 5)).rejects.toThrow("no bank");
	});
});

describe("lightrag plane port (MF28)", () => {
	test("names each chunk by its source url, else by its title, in the order the plane returned them", async () => {
		const port = lightragPlanePort(async () => [chunk("", "Deploy window"), chunk("docs/a.md", "A")]);
		expect(await port.topIds("q", 5)).toEqual(["Deploy window", "docs/a.md"]);
	});

	test("trims the returned id and drops chunks with neither a url nor a title", async () => {
		const port = lightragPlanePort(async () => [
			chunk("  docs/a.md  ", "A"),
			chunk("   ", "  Deploy window  "),
			chunk("", ""),
			chunk("  ", " "),
			chunk("docs/b.md", "B"),
		]);
		expect(await port.topIds("q", 5)).toEqual(["docs/a.md", "Deploy window", "docs/b.md"]);
		expect(await port.topIds("q", 2)).toEqual(["docs/a.md", "Deploy window"]);
	});

	test("an empty id does not take a top-k slot", async () => {
		const port = lightragPlanePort(async () => [chunk("", ""), chunk("docs/b.md", "B")]);
		expect(await port.topIds("q", 1)).toEqual(["docs/b.md"]);
	});
});

describe("runGoldenCanary (MF28)", () => {
	const set: GoldenSet = {
		surface: "substrate",
		rows: [{ query: "deploy window", expected: { anda: ["m1"], hindsight: ["h1"], lightrag: ["l1"] } }],
	};

	test("off loads nothing and calls no plane", async () => {
		const calls: string[] = [];
		const outcome = await runGoldenCanary({
			enabled: false,
			goldenFile: "/golden.json",
			load: () => {
				calls.push("load");
				return set;
			},
			planes: () => {
				calls.push("planes");
				throw new Error("a plane must not be built when off");
			},
			alerts: null,
			deadlineMs: 1000,
			runId: "run-off",
		});
		expect(outcome).toEqual({ state: "skipped", reason: "off" });
		expect(calls).toEqual([]);
	});

	test("no golden file, or a file that does not load, is a skip that calls no plane", async () => {
		const planes = () => {
			throw new Error("a plane must not be built without a golden set");
		};
		const base = { enabled: true, planes, alerts: null, deadlineMs: 1000, runId: "run-skip" };
		expect(await runGoldenCanary({ ...base, goldenFile: null, load: () => set })).toEqual({ state: "skipped", reason: "no-golden-set" });
		expect(await runGoldenCanary({ ...base, goldenFile: "/golden.json", load: () => null })).toEqual({ state: "skipped", reason: "no-golden-set" });
	});

	test("a regression publishes one alert named by its run; a plane that is down is unavailable, never a regression", async () => {
		const published: { subject: string; payload: Record<string, unknown>; dedupeKey: string }[] = [];
		const alerts = {
			publish: async (subject: string, payload: Record<string, unknown>, options: { dedupeKey: string }): Promise<PublishResult> => {
				published.push({ subject, payload, dedupeKey: options.dedupeKey });
				return { ok: true, outcome: "published" };
			},
		};
		const surfaces: (string | null)[] = [];
		const planes = (surface: string | null): Record<CanaryPlane, CanaryPlanePort> => {
			surfaces.push(surface);
			return { anda: fixed(["x"]), hindsight: unavailablePlanePort("hindsight is not configured"), lightrag: fixed(["l1"]) };
		};
		const outcome = await runGoldenCanary({
			enabled: true,
			goldenFile: "/golden.json",
			load: () => set,
			planes,
			alerts,
			deadlineMs: 1000,
			runId: "run-1",
		});
		expect(surfaces).toEqual(["substrate"]);
		expect(outcome).toEqual({
			state: "ran",
			regressions: [{ query: "deploy window", plane: "anda", missing: ["m1"] }],
			unavailable: ["hindsight"],
			alert: "published",
			parity: [],
		});
		expect(published).toHaveLength(1);
		expect(published[0]).toMatchObject({ subject: RECALL_ALERT_SUBJECT, dedupeKey: "canary-golden:run-1" });
		expect(published[0]?.payload).toMatchObject({ kind: "canary-golden", run_id: "run-1", regressions: 1, unavailable_planes: ["hindsight"] });
	});
});

describe("runGoldenCanary feeds the bandit (MF8)", () => {
	test("each labelled intent is fed once; an unlabelled row feeds nothing; nothing is fed when the canary is off", async () => {
		const set: GoldenSet = {
			surface: "substrate",
			rows: [
				{ query: "deploy window", intent: "factual", expected: { anda: ["m1"] } },
				{ query: "project codename", expected: { anda: ["m2"] } },
			],
		};
		const fed: { intent: string; total: number }[] = [];
		const onParity = async (feed: IntentParity): Promise<void> => {
			fed.push({ intent: feed.intent, total: feed.report.totalExpected });
		};
		const planes = () => ({ anda: fixed(["m1", "m2"]), hindsight: unavailablePlanePort("off"), lightrag: unavailablePlanePort("off") });
		await runGoldenCanary({ enabled: true, goldenFile: "/golden.json", load: () => set, planes, alerts: null, deadlineMs: 1000, runId: "run-feed", onParity });
		expect(fed).toEqual([{ intent: "factual", total: 1 }]);
		await runGoldenCanary({ enabled: false, goldenFile: "/golden.json", load: () => set, planes, alerts: null, deadlineMs: 1000, runId: "run-off", onParity });
		expect(fed).toHaveLength(1);
	});
});
