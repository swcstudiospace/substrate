import { describe, expect, test } from "bun:test";
import { clampTtl, foldLease, isLive, leaseRefusalText, parseLeaseMode, violationPayload, writerVerdict, type LeaseRow } from "./aggregate-lease.ts";

const T0 = Date.parse("2026-12-20T00:00:00.000Z");
const row = (surface: string, action: string, atS: number, ttl?: number): LeaseRow => ({ surface, ts: new Date(T0 + atS * 1000).toISOString(), payload: { action: `aggregate.lease.${action}`, ...(ttl === undefined ? {} : { ttl_s: ttl }) } });

describe("foldLease", () => {
	test("no notes is no lease; an acquire takes it at epoch 1 until its ttl", () => {
		expect(foldLease([])).toEqual({ holder: null, epoch: 0, expiresAtMs: null });
		const state = foldLease([row("omp", "acquire", 0, 60)]);
		expect(state).toEqual({ holder: "omp", epoch: 1, expiresAtMs: T0 + 60_000 });
		expect(isLive(state, T0 + 59_000)).toBe(true);
		expect(isLive(state, T0 + 60_000)).toBe(false);
	});

	test("renew from the live holder extends it; renew from anyone else, or after expiry, changes nothing", () => {
		expect(foldLease([row("omp", "acquire", 0, 60), row("omp", "renew", 30, 60)]).expiresAtMs).toBe(T0 + 90_000);
		expect(foldLease([row("omp", "acquire", 0, 60), row("muse", "renew", 30, 600)]).expiresAtMs).toBe(T0 + 60_000);
		expect(foldLease([row("omp", "acquire", 0, 60), row("omp", "renew", 120, 600)]).expiresAtMs).toBe(T0 + 60_000);
	});

	test("an acquire while another surface holds a live lease is ignored even if a racing writer got it in", () => {
		const state = foldLease([row("omp", "acquire", 0, 60), row("muse", "acquire", 10, 60)]);
		expect(state).toMatchObject({ holder: "omp", epoch: 1 });
	});

	test("a takeover after expiry or release bumps the epoch; the holder re-acquiring while live keeps it", () => {
		expect(foldLease([row("omp", "acquire", 0, 60), row("muse", "acquire", 100, 60)])).toMatchObject({ holder: "muse", epoch: 2 });
		expect(foldLease([row("omp", "acquire", 0, 60), row("omp", "release", 5), row("muse", "acquire", 6, 60)])).toMatchObject({ holder: "muse", epoch: 2 });
		expect(foldLease([row("omp", "acquire", 0, 60), row("omp", "acquire", 10, 60)])).toMatchObject({ holder: "omp", epoch: 1, expiresAtMs: T0 + 70_000 });
	});

	test("only the holder can release; a release by another changes nothing", () => {
		expect(foldLease([row("omp", "acquire", 0, 60), row("muse", "release", 5)]).holder).toBe("omp");
		expect(foldLease([row("omp", "acquire", 0, 60), row("omp", "release", 5)])).toMatchObject({ holder: null, epoch: 1 });
	});

	test("a row with an unreadable time or an unknown action is skipped", () => {
		expect(foldLease([{ surface: "omp", ts: "nope", payload: { action: "aggregate.lease.acquire" } }, row("omp", "unknown", 0)])).toEqual({ holder: null, epoch: 0, expiresAtMs: null });
	});
});

describe("writerVerdict", () => {
	const state = foldLease([row("omp", "acquire", 0, 60)]);
	test("the holder and anyone when no lease is live may write; another surface may not while it is", () => {
		expect(writerVerdict(state, "omp", T0 + 1000)).toEqual({ ok: true });
		expect(writerVerdict(state, "muse", T0 + 61_000)).toEqual({ ok: true });
		expect(writerVerdict({ holder: null, epoch: 0, expiresAtMs: null }, "muse", T0)).toEqual({ ok: true });
		const refused = writerVerdict(state, "muse", T0 + 10_000);
		expect(refused).toEqual({ ok: false, holder: "omp", epoch: 1, expiresInS: 50 });
		if (!refused.ok) expect(leaseRefusalText(refused)).toContain("omp holds the writer lease");
	});

	test("the violation note names writer, holder and aggregate, never content", () => {
		const refused = writerVerdict(state, "muse", T0 + 10_000);
		if (refused.ok) throw new Error("expected a refusal");
		expect(violationPayload("enforce", refused, { surface: "muse", kind: "note", session_id: "s-agg-0001", summary: "SECRET" } as never)).toEqual({ action: "aggregate.lease.violation", mode: "enforce", outcome: "refused", holder: "omp", epoch: 1, writer_surface: "muse", event_kind: "note", aggregate: "s-agg-0001" });
		expect(violationPayload("shadow", refused, { surface: "muse" })).toMatchObject({ outcome: "stored" });
	});
});

describe("settings", () => {
	test("mode: anything but shadow or enforce is off; ttl is a whole number of seconds in range, default 300", () => {
		expect(parseLeaseMode(" Enforce ")).toBe("enforce");
		expect(parseLeaseMode("on")).toBe("off");
		expect(clampTtl(undefined)).toEqual({ ok: true, ttlS: 300 });
		expect(clampTtl(60)).toEqual({ ok: true, ttlS: 60 });
		for (const bad of [5, 4000, 1.5, "60", null]) expect(clampTtl(bad).ok).toBe(false);
	});
});
