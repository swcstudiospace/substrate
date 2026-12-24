import { describe, expect, test } from "bun:test";
import type { PlanningPage } from "./docs-ingest.ts";
import { PlanningBacklog, type PlanningSelectionRules } from "./planning-backlog.ts";

const page = (path: string, body = `# ${path}\n`): PlanningPage => ({ checkout: "wt", path, body });
const keyOf = (path: string): string => `wt:${path}`;
const paths = (pages: readonly PlanningPage[]): string[] => pages.map((entry) => entry.path);

/** Refuses any page whose body says `bad`, and records which pages were gated. */
function rules(overrides: Partial<PlanningSelectionRules> = {}, gated: string[] = []): PlanningSelectionRules {
	return {
		limit: 2,
		maxGated: 100,
		gate: (entry) => {
			gated.push(entry.path);
			return entry.body.includes("bad") ? "secret-findings" : undefined;
		},
		urgent: () => false,
		...overrides,
	};
}

describe("PlanningBacklog.select", () => {
	test("refused pages at the head of the queue do not hold back the pages behind them", async () => {
		const backlog = new PlanningBacklog();
		const pending = [page("a", "bad"), page("b", "bad"), page("c"), page("d"), page("e")];
		const selection = await backlog.select(pending, rules());
		expect(paths(selection.selected)).toEqual(["c", "d"]);
		expect([...selection.newlyRefused]).toEqual([keyOf("a"), keyOf("b")]);
		expect(selection.newRefusalReasons).toEqual(new Map([["secret-findings", 2]]));
		expect(selection).toMatchObject({ refused: 2, waiting: 1 });
	});

	test("a refusal is remembered until the page's content changes", async () => {
		const backlog = new PlanningBacklog();
		await backlog.select([page("a", "bad")], rules());
		const gated: string[] = [];
		const again = await backlog.select([page("a", "bad")], rules({}, gated));
		expect(gated).toEqual([]);
		expect(again.newlyRefused.size).toBe(0);
		expect(again.refused).toBe(1);
		const fixed = await backlog.select([page("a", "clean")], rules({}, gated));
		expect(gated).toEqual(["a"]);
		expect(paths(fixed.selected)).toEqual(["a"]);
	});

	test("a page the plane failed goes behind the pages that failed less often, until it is stored", async () => {
		const backlog = new PlanningBacklog();
		const pending = [page("a"), page("b"), page("c")];
		backlog.failed(page("a"));
		backlog.failed(page("a"));
		backlog.failed(page("b"));
		expect(paths((await backlog.select(pending, rules({ limit: 3 }))).selected)).toEqual(["c", "b", "a"]);
		backlog.stored(page("a"));
		expect(paths((await backlog.select(pending, rules({ limit: 3 }))).selected)).toEqual(["a", "c", "b"]);
	});

	test("an edited page starts with a clean history, so an updated STATE.md goes back to the front", async () => {
		const backlog = new PlanningBacklog();
		backlog.failed(page("STATE.md"));
		const urgent = rules({ limit: 3, urgent: (entry) => entry.path === "STATE.md" });
		expect(paths((await backlog.select([page("a"), page("STATE.md")], urgent)).selected)).toEqual(["a", "STATE.md"]);
		expect(paths((await backlog.select([page("a"), page("STATE.md", "# Shipped\n")], urgent)).selected)).toEqual(["STATE.md", "a"]);
	});

	test("urgent pages go first among pages with the same history", async () => {
		const selection = await new PlanningBacklog().select([page("a"), page("b"), page("STATE.md")], rules({ urgent: (entry) => entry.path === "STATE.md" }));
		expect(paths(selection.selected)).toEqual(["STATE.md", "a"]);
	});

	test("one pass gates a bounded number of pages and the next carries on past the refusals it remembers", async () => {
		const backlog = new PlanningBacklog();
		const pending = [page("a", "bad"), page("b", "bad"), page("c", "bad"), page("d")];
		const first = await backlog.select(pending, rules({ maxGated: 2 }));
		expect(first.selected).toEqual([]);
		expect(first).toMatchObject({ refused: 2, waiting: 2 });
		const second = await backlog.select(pending, rules({ maxGated: 2 }));
		expect(paths(second.selected)).toEqual(["d"]);
		expect(second).toMatchObject({ refused: 3, waiting: 0 });
	});

	test("a page that is no longer pending is forgotten", async () => {
		const backlog = new PlanningBacklog();
		await backlog.select([page("a", "bad")], rules());
		await backlog.select([], rules());
		const gated: string[] = [];
		await backlog.select([page("a", "bad")], rules({}, gated));
		expect(gated).toEqual(["a"]);
	});
});
