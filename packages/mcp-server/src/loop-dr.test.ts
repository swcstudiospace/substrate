/**
 * T8 — fabric DR rehearsal (isolated target only). Every input is a
 * fixture: no store is ever touched. What each test proves and the bug
 * it would catch:
 *
 * - the plan covers index restore, Hindsight rebuild, and ledger
 *   continuity with a total inside its RTO target: without the fixed
 *   surface, a rehearsal that quietly drops a store still "passes";
 * - an RTO target smaller than its own step slices is refused: the
 *   target is part of the deliverable, not decoration;
 * - RTO measures injected durations, fails on a failed step, and fails
 *   on a breach: a rehearsal cannot go green by omitting steps or by
 *   running long;
 * - RPO measures head distance, refuses a restored head ahead of the
 *   backup head, and fails on a breach: a restore that silently loses
 *   committed heads is measured, not blessed;
 * - restore verify catches count drift, missing tables, and unexpected
 *   tables: a restore that lost a row must be loud;
 * - the known-row check requires an exact text match;
 * - Hindsight rebuild demands the known snippet among the hits, never
 *   an empty response: a rebuild that retrieved nothing proved nothing;
 * - ledger continuity hashes the canonical replay: any drift between
 *   the archive replay and the committed checkpoint is a mismatch.
 */

import { describe, expect, test } from "bun:test";
import {
	DR_REHEARSAL_STEPS,
	canonicalCheckpointText,
	canonicalDigest,
	computeRpo,
	computeRto,
	drRehearsalPlan,
	hindsightRebuildCheck,
	knownRowVerify,
	ledgerContinuityVerify,
	restoreVerify,
	type DrStepSample,
} from "./loop-dr.ts";

describe("drRehearsalPlan", () => {
	test("the plan covers index restore, Hindsight rebuild, and ledger continuity inside its RTO target", () => {
		const plan = drRehearsalPlan();
		expect(plan.steps.map((step) => step.name)).toEqual(["index-restore", "hindsight-rebuild", "ledger-continuity"]);
		const slices = plan.steps.reduce((sum, step) => sum + step.rtoBudgetMs, 0);
		expect(slices).toBeLessThanOrEqual(plan.rtoTargetMs);
		expect(plan.steps).toEqual(DR_REHEARSAL_STEPS);
	});

	test("an RTO target smaller than the step slices is refused", () => {
		expect(() => drRehearsalPlan({ rtoTargetMs: 1 })).toThrow("rehearsal slices");
		expect(() => drRehearsalPlan({ rpoTarget: -1 })).toThrow("non-negative");
	});
});

describe("computeRto", () => {
	const samples: DrStepSample[] = [
		{ name: "index-restore", ms: 100, ok: true },
		{ name: "hindsight-rebuild", ms: 200, ok: true },
		{ name: "ledger-continuity", ms: 50, ok: true },
	];

	test("RTO is the sum of injected durations", () => {
		expect(computeRto(samples, 400)).toBe(350);
	});

	test("a failed step makes RTO undefined, typed", () => {
		const failing = [...samples, { name: "restore/scratch-and-smoke", ms: 10, ok: false } as DrStepSample];
		expect(() => computeRto(failing, 400)).toThrow("steps failed: restore/scratch-and-smoke");
	});

	test("a breach of the target fails typed", () => {
		expect(() => computeRto(samples, 300)).toThrow("exceeds the 300ms target");
	});
});

describe("computeRpo", () => {
	test("RPO is the head distance between backup and restored", () => {
		expect(computeRpo(120, 120, 1)).toBe(0);
		expect(computeRpo(121, 120, 1)).toBe(1);
	});

	test("an excess distance fails typed, and a restored head ahead of the backup is refused", () => {
		expect(() => computeRpo(122, 120, 1)).toThrow("exceeds the target");
		expect(() => computeRpo(119, 120, 1)).toThrow("ahead of the backup head");
	});
});

describe("restoreVerify", () => {
	const manifest = { memory_entries: 3, graph_nodes: 5, graph_edges: 7 };

	test("a faithful restore reports no mismatches", () => {
		expect(restoreVerify(manifest, { memory_entries: 3, graph_nodes: 5, graph_edges: 7 })).toEqual([]);
	});

	test("count drift, a missing table, and an unexpected table are each named", () => {
		const mismatches = restoreVerify(manifest, { memory_entries: 2, graph_nodes: 5, sessions: 1 });
		expect(mismatches).toEqual([
			"memory_entries: expected 3, restored 2",
			"graph_edges: expected 7, restored missing",
			"sessions: restored but not in the manifest",
		]);
	});
});

describe("knownRowVerify", () => {
	test("the known row must match exactly", () => {
		expect(knownRowVerify("p96offbox1", "p96offbox1")).toBe(true);
		expect(knownRowVerify("p96offbox1", "")).toBe(false);
		expect(knownRowVerify(undefined, "p96offbox1")).toBe(false);
	});
});

describe("hindsightRebuildCheck", () => {
	test("the known snippet must be among the hits; empty responses fail", () => {
		expect(hindsightRebuildCheck("projection contract", ["a doc", "the projection contract is quoted", "other"])).toBe(true);
		expect(hindsightRebuildCheck("projection contract", ["a doc", "other"])).toBe(false);
		expect(hindsightRebuildCheck("projection contract", [])).toBe(false);
		expect(hindsightRebuildCheck("", ["anything"])).toBe(false);
	});
});

describe("ledgerContinuityVerify", () => {
	const notes = [
		{ seq: 2, key: "b", payload: "second" },
		{ seq: 1, key: "a", payload: "first" },
		{ seq: 3, key: "c", payload: "third" },
	];
	const committedDigest = canonicalDigest(canonicalCheckpointText(notes));

	test("replaying the archive in seq order reproduces the committed digest", () => {
		expect(ledgerContinuityVerify(notes, committedDigest)).toBe(true);
	});

	test("a tampered archive does not reproduce the digest", () => {
		const tampered = [...notes, { seq: 4, key: "d", payload: "extra" }];
		expect(ledgerContinuityVerify(tampered, committedDigest)).toBe(false);
		const altered = notes.map((note) => (note.seq === 2 ? { ...note, payload: "edited" } : note));
		expect(ledgerContinuityVerify(altered, committedDigest)).toBe(false);
	});

	test("the canonical text is seq-ordered regardless of input order", () => {
		expect(canonicalCheckpointText(notes)).toBe("1|a|first\n2|b|second\n3|c|third");
		expect(canonicalDigest("")).toHaveLength(64);
	});
});

describe("the rehearsal twin — all three surfaces end to end on fixtures", () => {
	test("index, Hindsight, and ledger rehearsals agree on one fixture world", () => {
		const plan = drRehearsalPlan({});
		expect(plan.steps).toHaveLength(3);

		// Index restore
		const manifest = { memory_entries: 3, graph_nodes: 5, graph_edges: 7 };
		const restored = { memory_entries: 3, graph_nodes: 5, graph_edges: 7 };
		expect(restoreVerify(manifest, restored)).toEqual([]);
		expect(knownRowVerify("p96offbox1", "p96offbox1")).toBe(true);

		// Hindsight rebuild
		expect(hindsightRebuildCheck("substrate-prod-pg", ["unrelated", "container substrate-prod-pg on 5432"])).toBe(true);

		// Ledger continuity
		const notes = [
			{ seq: 1, key: "anchor", payload: "frontier6" },
			{ seq: 2, key: "checkpoint", payload: "head120" },
		];
		expect(ledgerContinuityVerify(notes, canonicalDigest(canonicalCheckpointText(notes)))).toBe(true);

		// RTO/RPO inside targets
		const rto = computeRto(
			[
				{ name: "index-restore", ms: 615, ok: true },
				{ name: "hindsight-rebuild", ms: 500, ok: true },
				{ name: "ledger-continuity", ms: 100, ok: true },
			],
			plan.rtoTargetMs,
		);
		expect(rto).toBe(1215);
		expect(computeRpo(120, 120, plan.rpoTarget)).toBe(0);
	});
});
