import { describe, expect, test } from "bun:test";
import { DEFAULT_PRESENCE_TTL_S, normalizePresencePath, pathsOverlap, PRESENCE_MAX_ITEMS, PRESENCE_MAX_PER_SURFACE, PresenceBoard, presenceFromEnv, presenceTtlS, readWorkItems, type WorkItemInput } from "./presence.ts";

const input = (over: Partial<{ repo: string; session_id: string; files: string[]; intent: string }> = {}) => ({ repo: "swcstudio/agent-substrate", session_id: "s1", files: ["src/a.ts"], intent: "fix a", ...over });

describe("presenceFromEnv", () => {
	test("on for on/1/true/yes; a typo never switches it on", () => {
		expect(presenceFromEnv({}).enabled).toBe(false);
		expect(presenceFromEnv({ SUBSTRATE_PRESENCE: "true" }).enabled).toBe(true);
		expect(presenceFromEnv({ SUBSTRATE_PRESENCE: "onn" }).enabled).toBe(false);
		expect(presenceFromEnv({ SUBSTRATE_PRESENCE: " ON " }).enabled).toBe(true);
	});
	test("ttl defaults to 900 s and is clamped to 30..86400", () => {
		expect(presenceFromEnv({}).ttlS).toBe(DEFAULT_PRESENCE_TTL_S);
		expect(presenceFromEnv({ SUBSTRATE_PRESENCE_TTL_S: "abc" }).ttlS).toBe(DEFAULT_PRESENCE_TTL_S);
		expect(presenceFromEnv({ SUBSTRATE_PRESENCE_TTL_S: "1" }).ttlS).toBe(30);
		expect(presenceFromEnv({ SUBSTRATE_PRESENCE_TTL_S: "9999999" }).ttlS).toBe(86_400);
	});
});

describe("path overlap", () => {
	test("normalizes spellings", () => {
		expect(normalizePresencePath("./src\\a.ts")).toBe("src/a.ts");
		expect(normalizePresencePath("/src//lib/")).toBe("src/lib/");
		expect(normalizePresencePath("  ")).toBe("");
	});
	test("a file matches itself and a directory that holds it, never a sibling prefix", () => {
		expect(pathsOverlap("src/a.ts", "src/a.ts")).toBe(true);
		expect(pathsOverlap("src/", "src/a.ts")).toBe(true);
		expect(pathsOverlap("src/a.ts", "src/")).toBe(true);
		expect(pathsOverlap("src/", "srcs/a.ts")).toBe(false);
		expect(pathsOverlap("src/a.ts", "src/b.ts")).toBe(false);
		expect(pathsOverlap("", "src/a.ts")).toBe(false);
	});
});

describe("PresenceBoard", () => {
	test("a published focus is visible until its ttl, then gone", () => {
		let now = 1_000_000;
		const board = new PresenceBoard(() => now);
		const out = board.publish("omp", input(), 60);
		expect(out.ok).toBe(true);
		expect(board.who({}).map((h) => h.surface)).toEqual(["omp"]);
		now += 59_000;
		expect(board.who({})).toHaveLength(1);
		now += 1_000;
		expect(board.who({})).toHaveLength(0);
	});

	test("republishing the same (surface, session) replaces it and extends the expiry", () => {
		let now = 0;
		const board = new PresenceBoard(() => now);
		board.publish("omp", input({ intent: "first" }), 60);
		now += 30_000;
		board.publish("omp", input({ intent: "second" }), 60);
		now += 40_000;
		const held = board.who({});
		expect(held).toHaveLength(1);
		expect(held[0]?.intent).toBe("second");
	});

	test("one surface cannot clear or overwrite another's focus", () => {
		const board = new PresenceBoard(() => 0);
		board.publish("omp", input(), 60);
		board.publish("muse", input({ intent: "mine" }), 60);
		expect(board.clear("hermes", "s1")).toBe(false);
		expect(board.who({})).toHaveLength(2);
		expect(board.clear("muse", "s1")).toBe(true);
		expect(board.who({}).map((h) => h.surface)).toEqual(["omp"]);
	});

	test("who filters by repository (case-insensitive), granted repositories and overlapping files", () => {
		const board = new PresenceBoard(() => 0);
		board.publish("omp", input({ files: ["src/a.ts"] }), 60);
		board.publish("muse", input({ repo: "swcstudio/other", files: ["src/"] }), 60);
		expect(board.who({ repo: "SWCSTUDIO/AGENT-SUBSTRATE" }).map((h) => h.surface)).toEqual(["omp"]);
		expect(board.who({ repos: ["swcstudio/other"] }).map((h) => h.surface)).toEqual(["muse"]);
		expect(board.who({ repos: [] })).toHaveLength(0);
		const overlapping = board.who({ files: ["src/a.ts"] });
		expect(overlapping).toHaveLength(2);
		expect(overlapping.find((h) => h.surface === "omp")?.overlap).toEqual(["src/a.ts"]);
		expect(board.who({ files: ["docs/x.md"] })).toHaveLength(0);
	});

	test("a surface is capped, and the cap does not block replacing an existing entry", () => {
		const board = new PresenceBoard(() => 0);
		for (let i = 0; i < PRESENCE_MAX_PER_SURFACE; i += 1) expect(board.publish("omp", input({ session_id: `s${i}` }), 60).ok).toBe(true);
		expect(board.publish("omp", input({ session_id: "extra" }), 60)).toEqual({ ok: false, reason: "surface-capacity" });
		expect(board.publish("omp", input({ session_id: "s0", intent: "again" }), 60).ok).toBe(true);
		expect(board.publish("muse", input({ session_id: "s0" }), 60).ok).toBe(true);
	});
});

describe("work items", () => {
	const item = (status: WorkItemInput["status"], id = "t1"): WorkItemInput => ({ id, text: "port", status });

	test("an entry with items lives the work ttl, a bare focus the ordinary one", () => {
		const settings = presenceFromEnv({});
		expect(presenceTtlS(settings, [])).toBe(900);
		expect(presenceTtlS(settings, [item("pending")])).toBe(14_400);
		// A finished list expires like a bare focus, so done sessions free their slot.
		expect(presenceTtlS(settings, [item("completed")])).toBe(900);
		expect(presenceTtlS(presenceFromEnv({ SUBSTRATE_PRESENCE_WORK_TTL_S: "60" }), [item("pending")])).toBe(60);
	});

	test("state follows the items, and a republish does not restart the stall clock", () => {
		let now = 0;
		const board = new PresenceBoard(() => now, 1000);
		const state = (...items: WorkItemInput[]) => {
			board.publish("omp", { ...input(), items }, 60);
			return board.who({})[0]?.state;
		};
		expect(state()).toBe("active");
		expect(state(item("pending"))).toBe("idle");
		expect(state(item("in_progress"))).toBe("active");
		now = 1000;
		expect(state(item("in_progress"))).toBe("drifting");
		expect(state({ ...item("in_progress"), text: "port the rest" })).toBe("active");
		expect(state(item("completed"))).toBe("done");
		expect(state(item("completed"), item("blocked", "t2"))).toBe("idle");
	});

	test("carryClocks gives unchanged items their stored earlier since, and only those", () => {
		let now = 10_000;
		const board = new PresenceBoard(() => now);
		board.carryClocks("omp", "s1", new Date(now).toISOString(), []);
		expect(board.entry("omp", "s1")).toBeUndefined();

		const items = ["t1", "t2", "t3", "t4"].map((id) => item("in_progress", id));
		board.publish("omp", { ...input(), items }, 60);
		const first = new Date(now).toISOString();
		now += 1000;
		const changed = { ...item("in_progress", "t4"), text: "port the rest" };
		board.publish("omp", { ...input(), items: [...items.slice(0, 3), changed] }, 60);
		const later = new Date(now).toISOString();

		const earlier = new Date(0).toISOString();
		board.carryClocks("omp", "s1", first, [
			{ ...item("in_progress", "t1"), since: earlier },
			{ ...item("in_progress", "t2"), text: "other", since: earlier },
			{ ...item("pending", "t3"), since: earlier },
			{ ...changed, since: earlier },
		]);
		expect(board.entry("omp", "s1")?.items.map((held) => held.since)).toEqual([earlier, first, first, later]);
	});

	test("refuses too many items, over-long fields, unknown statuses and duplicate ids", () => {
		const refused = (raw: unknown) => expect(readWorkItems(raw).ok).toBe(false);
		refused(Array.from({ length: PRESENCE_MAX_ITEMS + 1 }, (_, i) => item("pending", `t${i}`)));
		refused([item("pending", "x".repeat(65))]);
		refused([{ ...item("pending"), text: "x".repeat(301) }]);
		refused([{ ...item("pending"), status: "doing" }]);
		refused([item("pending"), item("completed")]);
		expect(readWorkItems([{ ...item("pending", "x".repeat(64)), text: "x".repeat(300) }]).ok).toBe(true);
	});
});
