/** The grants and deadline the source ports apply, and the bounds an answer admits to. */
import { describe, expect, test } from "bun:test";
import { routeClass } from "../admission.ts";
import { loadConfig } from "../config.ts";
import { normalizeRoute } from "../observe.ts";
import { Substrate } from "../service.ts";
import type { MemoryEntry } from "../types.ts";
import { insightIdOf } from "./route.ts";
import { namesRef, substrateSources } from "./sources.ts";
import { node, ok, run } from "./testkit.ts";

const entry = (over: Partial<MemoryEntry>): MemoryEntry => ({ id: "mem_1", scope: "global", kind: "fact", text: "lesson", writer: "omp", subject: "teachable:x", actor: "agent", trust: "agent-claimed", ttl: "forever", created: "2026-03-01T00:00:00.000Z", version: 1, entry_hash: "h", needs_reverification: false, ...over });

function substrate(env: Record<string, string> = {}, rows: MemoryEntry[] = []) {
	const made = new Substrate(loadConfig(env), { index: null, greptime: null, steering: { history: null, liveSessions: null } });
	made.searchMemoryPage = async () => ({ entries: rows, next: null });
	return made;
}

describe("source grants", () => {
	test("a lesson in a registered scope the caller holds no read grant for is withheld", async () => {
		const made = substrate({ SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify({ "repo:o/private": { kind: "repo", owner: "hermes" } }) });
		made.teachablesForSurface = async () => [entry({ id: "mem_open" }), entry({ id: "mem_held", scope: "repo:o/private" })];
		// The port reads only whether an index exists; the teachables themselves are fixed above.
		Object.defineProperty(made, "index", { value: {} });
		const read = await made.insightLessons("omp");
		expect(read.ok && read.data.map((found) => found.id)).toEqual(["mem_open"]);
	});

	test("court cases of an ungranted repository scope are refused", async () => {
		const made = substrate({ SUBSTRATE_REPO_SCOPES: JSON.stringify({ omp: ["o/granted"] }) });
		const sources = substrateSources(made, { surface: "omp", isOperator: false });
		expect(await sources.courtCases("repo:o/private")).toEqual({ ok: false, reason: "repo-not-granted" });
	});

	test("a port called after the run's deadline starts no read", async () => {
		const sources = substrateSources(substrate(), { surface: "omp", isOperator: false }, AbortSignal.abort());
		expect(await sources.verdicts()).toEqual({ ok: false, reason: "timeout" });
	});

	test("handoff acknowledgements of an ungranted graph are refused without reading the ledger", async () => {
		const made = substrate({ SUBSTRATE_REPO_SCOPES: JSON.stringify({ omp: ["o/granted"] }) });
		let reads = 0;
		made.queryEvents = async () => {
			reads += 1;
			return { events: [], count: 0, truncated: false };
		};
		const sources = substrateSources(made, { surface: "omp", isOperator: false });
		expect(await sources.handoffAcks("g-unknown")).toEqual({ ok: false, reason: "repo-not-granted" });
		expect(reads).toBe(0);
	});

	test("a read made of several requests starts no further one after the deadline", async () => {
		const made = substrate();
		const deadline = new AbortController();
		made.searchMemoryPage = async () => {
			deadline.abort();
			return { entries: [entry({ text: "about F-1" })], next: null };
		};
		let traced = 0;
		made.memoryProvenance = async () => {
			traced += 1;
			throw new Error("traced after the deadline");
		};
		const sources = substrateSources(made, { surface: "omp", isOperator: false }, deadline.signal);
		expect(await sources.memoryTrail("F-1", undefined)).toEqual({ ok: false, reason: "timeout" });
		expect(traced).toBe(0);
	});

	test("a repository's graphs looked for in a full window are reported as partial", async () => {
		const made = substrate();
		const recent = Array.from({ length: 200 }, (_, i) => ({ graph_id: `g${i}`, repo: "o/busy" }));
		Object.defineProperty(made, "index", { value: { recentGraphs: async () => recent } });
		const sources = substrateSources(made, { surface: "omp", isOperator: false });
		expect(await sources.graphs("o/quiet", 5)).toEqual({ ok: true, data: [], partial: "newest-200-graphs-only" });
		expect(await sources.graphs("o/busy", 1)).toEqual({ ok: true, data: [{ graph_id: "g0", repo: "o/busy" }] });
	});

	test("memory that does not name the finding is not attributed to it", async () => {
		const made = substrate({}, [entry({ text: "about F-10 and F-1.2" })]);
		const sources = substrateSources(made, { surface: "omp", isOperator: false });
		expect(await sources.memoryTrail("F-1", undefined)).toEqual({ ok: true, data: null });
		expect(namesRef("fixed F-1.", "F-1")).toBe(true);
	});
});

describe("bounds", () => {
	const many = Array.from({ length: 16 }, (_, i) => node({ node_kind: "finding", ref: `F-${i}`, status: "open" }));

	test("a cap below the asked limit is reported, a smaller limit is not", async () => {
		expect(await run("verdict-explain-trail", { verdicts: () => ok(many) })).toMatchObject({ state: "partial", reason: "findings: capped-at-15" });
		expect(await run("verdict-explain-trail", { verdicts: () => ok(many) }, { limit: 15 })).toMatchObject({ state: "ok" });
	});

	test("lessons past the comparison cap are reported", async () => {
		const lessons = Array.from({ length: 201 }, (_, i) => ({ subject: `teachable:${i}`, text: `${i}`, scope: "global" }));
		expect(await run("lesson-skill-candidates", { lessons: () => ok(lessons) })).toMatchObject({ state: "partial", reason: "lessons: first-200-of-201" });
	});
});

describe("skill return", () => {
	test("a wildcard lend does not count for an ownerless skill, and grant instants honour offsets", async () => {
		const answer = await run("skill-roi", {
			skills: () => ok([{ name: "ownerless", proposed_by: null }, { name: "owned", proposed_by: "hermes" }]),
			// 01:00+02:00 is 23:00Z the day before: earlier than the fix, though its text sorts later.
			skillLends: () => ok([{ owner: "hermes", skill: "*", borrower: "cursor", granted_at: "2026-03-01T01:00:00+02:00" }]),
			verdicts: () => ok([node({ node_kind: "fix", ref: "x", by: "cursor", at: "2026-03-01T00:00:00.000Z" })]),
		});
		expect(answer).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ skill: "owned", fixes: 1 }), expect.objectContaining({ skill: "ownerless", borrowers: "", fixes: 0 })]) });
	});
});

describe("the templated route", () => {
	test("is classed and labelled as one route, and only a slug is an id", () => {
		expect(routeClass("GET", "/insights/skill-roi")).toBe("read");
		expect(normalizeRoute("/insights/skill-roi")).toBe("/insights/:id");
		expect(insightIdOf("/insights/skill-roi")).toBe("skill-roi");
		for (const path of ["/insights/", "/insights/a/b", "/insights/a%2Fb"]) expect(insightIdOf(path)).toBeNull();
	});
});
