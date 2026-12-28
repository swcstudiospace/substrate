import { describe, expect, test } from "bun:test";
import type { SubstrateEvent } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { WRITER_FIELD } from "../../engine/types.ts";
import type { Writer } from "../../engine/types.ts";
import { ShadowComparisons } from "../../hooks/substrate.ts";
import { comparisonSession, effectiveEnforcement, fingerprint, flagFingerprintModule, PROMOTION_MODULE } from "./flags.ts";
import { clock, ledgerEvent, named, OPERATOR, OPERATOR_TWO, SURFACE } from "./testkit.ts";

const PROMOTION = "CF-SUBSTRATE-02";
const FINGERPRINT = "CF-SUBSTRATE-03";
const FLAG = "SUBSTRATE_EVENT_IDEMPOTENCY";

function comparison(ts: string, comparisons: number, mismatches: number, samples: string[] = [], writer: Writer = "server"): SubstrateEvent {
	const event = ledgerEvent("substrate.flag.comparison", ts, { flag: FLAG, comparisons, mismatches, errors: 0, samples, [WRITER_FIELD]: writer });
	return { ...event, session_id: comparisonSession(FLAG) };
}

async function promotion(ledger: (at: (offsetMs: number) => string) => SubstrateEvent[]) {
	const time = clock();
	const windowStart = time.at();
	const events = ledger(time.at);
	const h = testHarness([flagFingerprintModule({ names: [] }), PROMOTION_MODULE], { now: time.now, ledger: events });
	await h.features.create(FINGERPRINT, { host: "host-a", bootId: "boot-1", flag: FLAG, valueSha256: fingerprint("shadow") });
	await h.create(OPERATOR, PROMOTION, { flag: FLAG, windowStart, windowHours: 24, minComparisons: 100, mismatchLimit: 0.01, errorLimit: 0.01 });
	const key = `${FLAG}|${windowStart}`;
	await h.act(OPERATOR, PROMOTION, key, "shadow");
	time.advance(60_000);
	return { h, time, key, events };
}

describe(PROMOTION, () => {
	test("Given zero comparisons, when eligibility is checked, then it is refused", async () => {
		const { h, key } = await promotion(() => []);
		const outcome = await h.act(SURFACE, PROMOTION, key, "qualify");
		expect(outcome).toMatchObject({ ok: false });
		expect((await h.features.get(PROMOTION, key))?.state).toBe("SHADOWING");
	});

	test("Given mismatches above the limit, when promoted, then it is refused with samples", async () => {
		const { h, time, key } = await promotion((at) => [comparison(at(1000), 200, 0), comparison(at(120_000), 100, 50, ["call 7 differed"])]);
		expect((await h.act(SURFACE, PROMOTION, key, "qualify")).ok).toBe(true);
		time.advance(120_000);
		const outcome = await h.act(OPERATOR, PROMOTION, key, "promote");
		expect(outcome.ok).toBe(false);
		if (!outcome.ok) expect(outcome.error).toContain("call 7 differed");
		expect(named(h.emitted, "substrate.flag.promoted")).toHaveLength(0);
	});

	test("Given two operators promoting at once, when committed, then one promotion is recorded", async () => {
		const { h, key } = await promotion((at) => [comparison(at(1000), 200, 0)]);
		await h.act(SURFACE, PROMOTION, key, "qualify");
		const outcomes = await Promise.all([h.act(OPERATOR, PROMOTION, key, "promote"), h.act(OPERATOR_TWO, PROMOTION, key, "promote")]);
		expect(outcomes.filter((outcome) => outcome.ok && !outcome.replayed)).toHaveLength(1);
		expect(named(h.emitted, "substrate.flag.promoted")).toHaveLength(1);
	});

	test("an enforced flag reverts by itself when mismatches pass the limit", async () => {
		const { h, time, key, events } = await promotion((at) => [comparison(at(1000), 200, 0)]);
		await h.act(SURFACE, PROMOTION, key, "qualify");
		await h.act(OPERATOR, PROMOTION, key, "promote");
		expect(await effectiveEnforcement(h.features, FLAG)).toBe("enforce");
		time.advance(120_000);
		// What the service reports for the decisions it compares while it enforces.
		const reports = new ShadowComparisons(async (report) => {
			const event = ledgerEvent("substrate.flag.comparison", time.at(), { ...report.payload, [WRITER_FIELD]: "server" });
			events.push({ ...event, session_id: report.session_id ?? null });
		});
		for (let call = 0; call < 10; call += 1) reports.note(FLAG, { mismatch: true });
		await reports.flush();
		await h.sweep();
		expect(await effectiveEnforcement(h.features, FLAG)).toBe("shadow");
		expect(named(h.emitted, "substrate.flag.reverted")).toHaveLength(1);
	});

	test("comparisons a surface wrote neither qualify nor revert a flag", async () => {
		const forged = await promotion((at) => [comparison(at(1000), 500, 0, [], "codex")]);
		expect((await forged.h.act(SURFACE, PROMOTION, forged.key, "qualify")).ok).toBe(false);

		const { h, time, key, events } = await promotion((at) => [comparison(at(1000), 200, 0)]);
		await h.act(SURFACE, PROMOTION, key, "qualify");
		await h.act(OPERATOR, PROMOTION, key, "promote");
		time.advance(120_000);
		const mismatch = comparison(time.at(), 1000, 1000, [], "codex");
		events.push(mismatch);
		await h.observe(mismatch);
		await h.sweep();
		expect(await effectiveEnforcement(h.features, FLAG)).toBe("enforce");
	});
});

describe(FINGERPRINT, () => {
	test("Given a flag changed before restart, when booting, then one change event is emitted", async () => {
		const time = clock();
		const h = testHarness([flagFingerprintModule({ boot: { host: "host-a", bootId: "boot-2" }, env: { [FLAG]: "enforce" }, names: [FLAG] })], { now: time.now });
		await h.features.create(FINGERPRINT, { host: "host-a", bootId: "boot-1", flag: FLAG, valueSha256: fingerprint("shadow") });
		time.advance(1000);
		await h.sweep();
		await h.sweep();
		expect(named(h.emitted, "substrate.flag.changed")).toHaveLength(1);
		expect((await h.features.get(FINGERPRINT, `${FLAG}|host-a|boot-2`))?.state).toBe("CHANGED");
	});

	test("Given two hosts with different values, when compared, then both are named", async () => {
		const h = testHarness([flagFingerprintModule({ names: [] })]);
		await h.features.create(FINGERPRINT, { host: "host-a", bootId: "boot-1", flag: FLAG, valueSha256: fingerprint("shadow") });
		await h.features.create(FINGERPRINT, { host: "host-b", bootId: "boot-1", flag: FLAG, valueSha256: fingerprint("enforce") });
		const outcome = await h.query(SURFACE, FINGERPRINT, "compare", { flag: FLAG });
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) return;
		expect(outcome.result).toMatchObject({ agree: false });
		expect(JSON.stringify(outcome.result)).toContain("host-a");
		expect(JSON.stringify(outcome.result)).toContain("host-b");
	});

	test("Given a secret value, when recorded, then only its hash appears", async () => {
		const value = "correct horse battery staple";
		const flag = "SUBSTRATE_TOKEN_OMP";
		const h = testHarness([flagFingerprintModule({ boot: { host: "host-a", bootId: "boot-1" }, env: { [flag]: value }, names: [flag] })]);
		await h.sweep();
		const stored = JSON.stringify([await h.features.list(FINGERPRINT), h.emitted]);
		expect(stored).not.toContain(value);
		expect(stored).toContain(fingerprint(value));
	});
});
