import { describe, expect, test } from "bun:test";
import type { SubstrateEvent } from "../../../types.ts";
import { type FeatureDeps, WRITER_FIELD } from "../../engine/types.ts";
import { event } from "../../fixtures.testkit.ts";
import { sessionEvent, sessionOwner } from "./common.ts";

const START = Date.parse("2026-12-28T10:00:00.000Z");

const stamped = (): SubstrateEvent => event({ session_id: "s-1", payload: { [WRITER_FIELD]: "omp" } });

function depsFor(ledger: FeatureDeps["ledger"], clock: () => number, greptime: Record<string, unknown> = {}): FeatureDeps {
	return {
		substrate: { greptime } as unknown as FeatureDeps["substrate"],
		config: {} as FeatureDeps["config"],
		sql: null,
		ledger,
		now: () => new Date(clock()),
	};
}

describe("sessionOwner", () => {
	test("two lookups for one session within 60 s return its owner and read the ledger once", async () => {
		let clock = START;
		let reads = 0;
		const deps = depsFor(async (filter) => {
			// walkLedger asks for the page after a non-empty one; count the walk's first page.
			if (filter.before === undefined) reads += 1;
			return [stamped()];
		}, () => clock);
		expect(await sessionOwner(deps, "s-1")).toBe("omp");
		clock += 59_999;
		expect(await sessionOwner(deps, "s-1")).toBe("omp");
		expect(reads).toBe(1);
	});

	test("after 60 s the next lookup reads the ledger again", async () => {
		let clock = START;
		let reads = 0;
		const deps = depsFor(async (filter) => {
			if (filter.before === undefined) reads += 1;
			return [stamped()];
		}, () => clock);
		expect(await sessionOwner(deps, "s-1")).toBe("omp");
		clock += 60_000;
		expect(await sessionOwner(deps, "s-1")).toBe("omp");
		expect(reads).toBe(2);
	});

	test("a null owner is not cached, so both lookups read the ledger", async () => {
		const clock = START;
		let reads = 0;
		const deps = depsFor(async (filter) => {
			if (filter.before === undefined) reads += 1;
			return [];
		}, () => clock);
		expect(await sessionOwner(deps, "s-1")).toBeNull();
		expect(await sessionOwner(deps, "s-1")).toBeNull();
		expect(reads).toBe(2);
	});
});

describe("sessionEvent", () => {
	const row = (over: Record<string, unknown> = {}) => ({
		id: "evt_1",
		ts: START,
		surface: "omp",
		session_id: "s-1",
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: "acme/app",
		branch: null,
		actor: "agent",
		kind: "note",
		summary: "something happened",
		payload: "{}",
		hash: "a".repeat(64),
		prev: null,
		...over,
	});

	test("a row of another session is not returned", async () => {
		const deps = depsFor(async () => [], () => START, { eventsByIds: async () => [row({ session_id: "s-2" })] });
		expect(await sessionEvent(deps, "s-1", "evt_1")).toBeNull();
	});

	test("the row of the event in the session is returned as the event", async () => {
		const deps = depsFor(async () => [], () => START, { eventsByIds: async () => [row()] });
		expect(await sessionEvent(deps, "s-1", "evt_1")).toMatchObject({ id: "evt_1", session_id: "s-1", hash: "a".repeat(64), repo: "acme/app" });
	});

	test("a by-id read that returns only unrelated rows falls back to the session walk", async () => {
		const found = event({ id: "evt_1", session_id: "s-1" });
		const deps = depsFor(async () => [found], () => START, { eventsByIds: async () => [row({ id: "evt_other", session_id: "s-2" })] });
		expect(await sessionEvent(deps, "s-1", "evt_1")).toEqual(found);
	});

	test("a stored row of another session answers null without walking the session", async () => {
		let walks = 0;
		const deps = depsFor(
			async (filter) => {
				if (filter.before === undefined) walks += 1;
				return [];
			},
			() => START,
			{ eventsByIds: async () => [row({ session_id: "s-2" })] },
		);
		expect(await sessionEvent(deps, "s-1", "evt_1")).toBeNull();
		expect(walks).toBe(0);
	});

	test("a by-id read that throws still finds the event through the session walk", async () => {
		const found = event({ id: "evt_1", session_id: "s-1" });
		const deps = depsFor(async () => [found], () => START, {
			eventsByIds: async () => {
				throw new Error("the ledger is unreachable");
			},
		});
		expect(await sessionEvent(deps, "s-1", "evt_1")).toEqual(found);
	});
});
