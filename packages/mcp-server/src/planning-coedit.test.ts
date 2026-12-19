import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GraphLifetime } from "./memory-policy.ts";
import { FakeStore } from "./memory-write.testkit.ts";
import { parseSectionRef, parseSectionText, PLANNING_LIST_MAX_PAGES, PLANNING_SECTION_MAX_CHARS, sectionOfSubject, sectionSubject } from "./planning-coedit.ts";
import { Substrate } from "./service.ts";
import type { MemorySearch, MemorySearchPage, SubstrateEvent } from "./types.ts";

/** The ledger as the service writes to it: every insert lands, nothing is read. */
const ledger = { ensureAppendMode: async () => true, lastHash: async () => null, insertEvent: async (_event: SubstrateEvent) => undefined };

describe("section identity", () => {
	test("a doc and section build the planning-doc subject", () => {
		expect(parseSectionRef({ doc: "roadmap", section: "phase-4" })).toEqual({ ok: true, value: { doc: "roadmap", section: "phase-4", subject: "planning-doc:roadmap#phase-4" } });
		expect(sectionSubject("a", "b")).toBe("planning-doc:a#b");
	});
	test("an id with a separator, upper case, a leading dash, empty or over 64 characters is refused", () => {
		for (const bad of ["Road Map", "a#b", "-a", "", "a".repeat(65), 3, undefined]) {
			expect(parseSectionRef({ doc: bad, section: "s" }).ok).toBe(false);
			expect(parseSectionRef({ doc: "d", section: bad }).ok).toBe(false);
		}
	});
	test("a subject maps back to its section only for its own document", () => {
		expect(sectionOfSubject("roadmap", "planning-doc:roadmap#phase-4")).toBe("phase-4");
		expect(sectionOfSubject("roadmap", "planning-doc:other#phase-4")).toBeNull();
		expect(sectionOfSubject("roadmap", "teachable:roadmap#x")).toBeNull();
		expect(sectionOfSubject("roadmap", undefined)).toBeNull();
	});
	test("a subject whose section is not a valid id is not a section", () => {
		expect(sectionOfSubject("roadmap", "planning-doc:roadmap#a#b")).toBeNull();
		expect(sectionOfSubject("roadmap", "planning-doc:roadmap#")).toBeNull();
		expect(sectionOfSubject("roadmap", "planning-doc:roadmap#Phase 4")).toBeNull();
	});
});

describe("section text", () => {
	test("the cap is inclusive; over it is refused, never cut; blank is refused", () => {
		expect(parseSectionText("x".repeat(PLANNING_SECTION_MAX_CHARS)).ok).toBe(true);
		expect(parseSectionText("x".repeat(PLANNING_SECTION_MAX_CHARS + 1)).ok).toBe(false);
		expect(parseSectionText("  ").ok).toBe(false);
		expect(parseSectionText(5).ok).toBe(false);
	});
});

/**
 * The real memory gate over the in-memory `FakeStore`, with the two reads the co-edit path adds: `searchMemoryPage` pages the standing rows newest
 * first (`created desc, id desc`) as the index does, and `graphLifetime` answers for the graphs a test registers. Runs without a database.
 */
class PlanningStore extends FakeStore {
	readonly graphs = new Set<string>();
	pageCalls = 0;

	async graphLifetime(entry: { scope: string }): Promise<GraphLifetime | null> {
		return this.graphs.has(entry.scope.slice("graph:".length)) ? { status: "active" } : null;
	}

	async searchMemoryPage(search: MemorySearch): Promise<MemorySearchPage> {
		this.pageCalls += 1;
		const limit = search.limit ?? 20;
		const rows = this.standing()
			.filter((e) => e.scope === search.scope && e.kind === search.kind && (e.subject ?? "").startsWith(search.subjectPrefix ?? ""))
			.filter((e) => search.before === undefined || e.created < search.before || (e.created === search.before && e.id < (search.beforeId ?? "")))
			.sort((a, b) => (a.created === b.created ? (a.id < b.id ? 1 : -1) : a.created < b.created ? 1 : -1))
			.slice(0, limit);
		const last = rows.at(-1);
		return { entries: rows, next: rows.length === limit && last !== undefined ? { before: last.created, before_id: last.id } : null };
	}
}

describe("planning co-edit through the service, without a database", () => {
	const SCOPE = "repo:swcstudiospace/planning-fake";
	const DOC = "roadmap";
	function scratch(env: Record<string, string> = { SUBSTRATE_PLANNING_COEDIT: "on" }, store = new PlanningStore()) {
		const substrate = new Substrate(loadConfig(env), { index: store as never, greptime: ledger as never, steering: { history: null, liveSessions: null } });
		/** Each write a second after the last, so the listing's newest-first order is the write order. */
		const write = (surface: "omp" | "muse", over: Record<string, unknown> = {}) => {
			store.clock += 1000;
			return substrate.planningSectionWrite(surface, { scope: SCOPE, doc: DOC, section: "goals", text: "first draft", ...over });
		};
		return { substrate, store, write };
	}

	test("the flag off or no surface refuses both tools and stores nothing", async () => {
		const { substrate, store } = scratch({});
		expect(await substrate.planningSectionWrite("omp", { scope: SCOPE, doc: DOC, section: "x", text: "t" })).toMatchObject({ status: 503, body: { error: "planning-coedit-disabled" } });
		expect(await substrate.planningSectionRead("omp", { scope: SCOPE, doc: DOC })).toMatchObject({ status: 503, body: { error: "planning-coedit-disabled" } });
		const on = scratch(undefined, store).substrate;
		expect((await on.planningSectionWrite(null, { scope: SCOPE, doc: DOC, section: "x", text: "t" })).status).toBe(401);
		expect(store.entries()).toEqual([]);
	});

	test("a missing or stale version is a conflict that returns the section as it stands; the current version replaces it", async () => {
		const { substrate, write } = scratch();
		expect(await write("omp")).toMatchObject({ status: 200, body: { ok: true, version: 1 } });
		expect(await write("muse", { text: "muse draft" })).toMatchObject({ status: 409, body: { error: "planning-conflict", reason: "version.required", current: { version: 1, text: "first draft", writer: "omp" } } });
		expect(await write("muse", { text: "muse draft", expected_version: 7 })).toMatchObject({ status: 409, body: { reason: "version.stale", current: { version: 1 } } });
		expect(await write("muse", { text: "merged draft", expected_version: 1 })).toMatchObject({ status: 200, body: { version: 2 } });
		expect((await substrate.planningSectionRead("omp", { scope: SCOPE, doc: DOC, section: "goals" })).body).toMatchObject({ version: 2, text: "merged draft", writer: "muse" });
		expect(await write("omp", { text: "late edit", expected_version: 1 })).toMatchObject({ status: 409, body: { reason: "version.stale", current: { version: 2, text: "merged draft" } } });
	});

	test("a graph: section is listed and read only while its graph is registered", async () => {
		const { substrate, store, write } = scratch();
		const scope = "graph:pc-fake";
		store.graphs.add("pc-fake");
		expect((await write("omp", { scope, section: "plan", text: "graph plan" })).status).toBe(200);
		expect((await substrate.planningSectionRead("muse", { scope, doc: DOC })).body.sections).toEqual([expect.objectContaining({ section: "plan", version: 1 })]);
		expect((await substrate.planningSectionRead("muse", { scope, doc: DOC, section: "plan" })).status).toBe(200);
		store.graphs.delete("pc-fake");
		expect((await substrate.planningSectionRead("muse", { scope, doc: DOC })).body).toMatchObject({ ok: true, sections: [], truncated: false });
		expect((await substrate.planningSectionRead("muse", { scope, doc: DOC, section: "plan" })).status).toBe(404);
	});

	test("a plain fact whose subject is not a valid section id is not listed", async () => {
		const { substrate, write } = scratch();
		expect((await write("omp", { section: "risks", text: "risk list" })).status).toBe(200);
		const plain = await substrate.writeMemory({ scope: SCOPE, kind: "fact", subject: `planning-doc:${DOC}#a#b`, text: "stray", writer: "omp" }, "omp");
		expect(plain.outcome).toBe("accepted");
		expect((await substrate.planningSectionRead("omp", { scope: SCOPE, doc: DOC })).body.sections).toEqual([expect.objectContaining({ section: "risks", version: 1, writer: "omp", chars: 9 })]);
	});

	test("a document over 100 sections lists the newest 100, sorted by id, and says it was truncated", async () => {
		const { substrate, write } = scratch();
		for (let n = 0; n <= 100; n++) expect((await write("omp", { section: `s${String(n).padStart(3, "0")}`, text: `section ${n}` })).status).toBe(200);
		const listing = await substrate.planningSectionRead("muse", { scope: SCOPE, doc: DOC });
		expect(listing.body.truncated).toBe(true);
		expect((listing.body.sections as Array<{ section: string }>).map((s) => s.section)).toEqual(Array.from({ length: 100 }, (_, i) => `s${String(i + 1).padStart(3, "0")}`));
	});

	test("a document whose pages hold only hidden rows is read for a bounded number of pages and reported truncated", async () => {
		class HiddenRows extends PlanningStore {
			override async searchMemoryPage(): Promise<MemorySearchPage> {
				this.pageCalls += 1;
				return { entries: [], next: { before: new Date(this.clock - this.pageCalls).toISOString(), before_id: "x" } };
			}
		}
		const store = new HiddenRows();
		const { substrate } = scratch(undefined, store);
		expect((await substrate.planningSectionRead("omp", { scope: SCOPE, doc: DOC })).body).toMatchObject({ ok: true, sections: [], truncated: true });
		expect(store.pageCalls).toBe(PLANNING_LIST_MAX_PAGES);
	});
});
