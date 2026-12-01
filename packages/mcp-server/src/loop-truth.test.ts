/**
 * loop-truth: truth discipline — cached values are hints with an age, and steering re-validates
 * against truth before acting.
 *
 * Pinned here: a fresh frontier hint is used (source cache with its age); a stale or aged hint
 * always falls back to truth; a missing hint falls back; steering with an aged hint is decided on
 * the truth gate state and marked revalidated; steering with a fresh hint uses the hint; and the
 * fallback chain returns the first non-null source, skipping nulls and throws.
 */
import { describe, expect, test } from "bun:test";
import { fallbackChain, resolveFrontier, steeringActionGate, type FrontierLike } from "./loop-truth.ts";

const NOW = Date.parse("2026-11-30T10:05:00.000Z");

const cachedFrontier: FrontierLike = { ready: ["cached-ready"], blocked: [], terminal: [] };
const truthFrontier: FrontierLike = { ready: ["truth-ready"], blocked: [], terminal: ["done-node"] };

describe("resolveFrontier", () => {
	test("a fresh hint is used, with its age", () => {
		const result = resolveFrontier({
			cached: { frontier: cachedFrontier, ageMs: 250, stale: false },
			truth: truthFrontier,
			nowMs: NOW,
			maxStaleMs: 1000,
		});
		expect(result).toEqual({ frontier: cachedFrontier, source: "cache", ageMs: 250 });
	});

	test("a hint at exactly maxStaleMs is still fresh", () => {
		const result = resolveFrontier({
			cached: { frontier: cachedFrontier, ageMs: 1000, stale: false },
			truth: truthFrontier,
			nowMs: NOW,
			maxStaleMs: 1000,
		});
		expect(result.source).toBe("cache");
	});

	test("a stale hint falls back to truth", () => {
		const result = resolveFrontier({
			cached: { frontier: cachedFrontier, ageMs: 250, stale: true },
			truth: truthFrontier,
			nowMs: NOW,
			maxStaleMs: 1000,
		});
		expect(result).toEqual({ frontier: truthFrontier, source: "truth", ageMs: 0 });
	});

	test("an aged hint falls back to truth", () => {
		const result = resolveFrontier({
			cached: { frontier: cachedFrontier, ageMs: 1001, stale: false },
			truth: truthFrontier,
			nowMs: NOW,
			maxStaleMs: 1000,
		});
		expect(result).toEqual({ frontier: truthFrontier, source: "truth", ageMs: 0 });
	});

	test("a missing hint falls back to truth", () => {
		const result = resolveFrontier({ cached: null, truth: truthFrontier, nowMs: NOW, maxStaleMs: 1000 });
		expect(result).toEqual({ frontier: truthFrontier, source: "truth", ageMs: 0 });
	});
});

describe("steeringActionGate", () => {
	test("a fresh hint drives the effective state", () => {
		const result = steeringActionGate({
			hintedGateState: "open",
			hintAgeMs: 100,
			maxStaleMs: 1000,
			truthGateState: "closed",
		});
		expect(result).toEqual({ allowed: true, reason: "hint-fresh", effectiveState: "open" });
	});

	test("an aged hint is revalidated against the truth state", () => {
		const result = steeringActionGate({
			hintedGateState: "closed",
			hintAgeMs: 5000,
			maxStaleMs: 1000,
			truthGateState: "open",
		});
		expect(result).toEqual({ allowed: true, reason: "hint-stale-revalidated", effectiveState: "open" });
	});

	test("a missing hint is checked against the truth state", () => {
		const result = steeringActionGate({
			hintedGateState: null,
			hintAgeMs: null,
			maxStaleMs: 1000,
			truthGateState: "open",
		});
		expect(result).toEqual({ allowed: true, reason: "hint-missing-truth-checked", effectiveState: "open" });
	});

	test("a stale hint alone never drives a blocked decision", () => {
		const result = steeringActionGate({
			hintedGateState: "closed",
			hintAgeMs: 5000,
			maxStaleMs: 1000,
			truthGateState: "open",
		});
		expect(result.effectiveState).toBe("open");
		expect(result.allowed).toBe(true);
	});
});

describe("fallbackChain", () => {
	test("returns the first non-null source", async () => {
		const result = await fallbackChain([
			{ name: "dragonfly", read: () => null },
			{ name: "hindsight", read: () => "from-hindsight" },
			{ name: "timescale", read: () => "from-timescale" },
		]);
		expect(result).toEqual({ value: "from-hindsight", source: "hindsight" });
	});

	test("awaits an async source and skips a throwing one", async () => {
		const result = await fallbackChain([
			{
				name: "dragonfly",
				read: () => {
					throw new Error("dragonfly down");
				},
			},
			{ name: "timescale", read: async () => 42 },
		]);
		expect(result).toEqual({ value: 42, source: "timescale" });
	});

	test("returns null when every source misses", async () => {
		const result = await fallbackChain([
			{ name: "dragonfly", read: () => null },
			{ name: "hindsight", read: async () => undefined },
		]);
		expect(result).toBeNull();
	});
});
