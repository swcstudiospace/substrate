/**
 * The Anda (Cognitive Nexus) plane client against the recording {@link AndaFake}. No network: every request
 * lands in the fake's call log, so the wire contract (method, path, body, auth presence) and the "sends
 * nothing" refusals are checked, not only the outcome.
 */
import { describe, expect, test } from "bun:test";
import type { PlaneFetch } from "@substrate/observability";
import { AndaFake } from "../anda-fake.ts";
import { createAndaClient } from "./anda.ts";

const KEY = "anda-bearer-key-1";
const SPACE = "sub-test";

function clientOver(fake: AndaFake, extra: { apiKey?: string } = {}) {
	return createAndaClient(
		{ url: "http://anda.test:8080", timeoutMs: 5_000, ...(extra.apiKey === undefined ? {} : { apiKey: extra.apiKey }) },
		{ fetch: fake.fetch },
	);
}

describe("not configured", () => {
	test("every method answers not-configured and sends nothing", async () => {
		const fake = new AndaFake();
		const anda = createAndaClient(null, { fetch: fake.fetch });
		expect(anda.configured).toBe(false);
		expect(await anda.health()).toEqual({ ok: false, reason: "not-configured" });
		expect(await anda.executeKip(SPACE, "DESCRIBE PRIMER")).toEqual({ ok: false, reason: "not-configured" });
		expect(await anda.observe({ space: SPACE, text: "x", actor: "a", idempotencyKey: "k" })).toEqual({
			ok: false,
			reason: "not-configured",
		});
		expect(await anda.recall({ space: SPACE, query: "x" })).toEqual({ ok: false, reason: "not-configured" });
		expect(await anda.revise({ space: SPACE, assertionId: "k", text: "y", idempotencyKey: "r" })).toEqual({
			ok: false,
			reason: "not-configured",
		});
		expect(await anda.forget({ space: SPACE, assertionId: "k", dryRun: false })).toEqual({
			ok: false,
			reason: "not-configured",
		});
		expect(await anda.probe(SPACE, "x")).toEqual({ ok: false, reason: "not-configured" });
		expect(await anda.attention(SPACE)).toEqual({ ok: false, reason: "not-configured" });
		expect(await anda.maintain(SPACE, "daydream")).toEqual({ ok: false, reason: "not-configured" });
		expect(await anda.exportDigest(SPACE)).toEqual({ ok: false, reason: "not-configured" });
		expect(fake.requests).toHaveLength(0);
		expect(anda.snapshot()).toEqual({ version: null, lastLatencyMs: null, lifecycle: "unconfigured" });
	});
});

describe("health and lifecycle", () => {
	test("a configured client starts connecting and an ok health read lands ready", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		expect(anda.configured).toBe(true);
		expect(anda.snapshot().lifecycle).toBe("connecting");

		const health = await anda.health();
		expect(health.ok).toBe(true);
		if (!health.ok) return;
		expect(health.value.version).toBe("fake-0");
		expect(health.value.spaces).toBe(0);
		expect(health.value.latencyMs).toBeGreaterThanOrEqual(0);

		const snapshot = anda.snapshot();
		expect(snapshot.lifecycle).toBe("ready");
		expect(snapshot.version).toBe("fake-0");
		expect(snapshot.lastLatencyMs).not.toBeNull();
		expect(fake.requests).toEqual([{ method: "GET", path: "/", authed: false, body: null }]);
	});

	test("a failed health read lands failed and a later ok read recovers to ready", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		fake.failNext(1, "http500");
		expect(await anda.health()).toEqual({ ok: false, reason: "unavailable" });
		expect(anda.snapshot().lifecycle).toBe("failed");
		expect((await anda.health()).ok).toBe(true);
		expect(anda.snapshot().lifecycle).toBe("ready");
	});
});

describe("observe and recall", () => {
	test("an observation is recalled as a hit carrying its text and provenance", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		const receipt = await anda.observe({
			space: SPACE,
			text: "the nexus remembers maui",
			actor: "tester",
			idempotencyKey: "obs-1",
		});
		expect(receipt).toEqual({ ok: true, value: { receiptId: "obs-1", formed: 1 } });

		const replay = await anda.observe({
			space: SPACE,
			text: "the nexus remembers maui",
			actor: "tester",
			idempotencyKey: "obs-1",
		});
		expect(replay).toEqual({ ok: true, value: { receiptId: "obs-1", formed: 0 } });

		const recall = await anda.recall({ space: SPACE, query: "maui" });
		expect(recall.ok).toBe(true);
		if (!recall.ok) return;
		expect(recall.value.hits).toHaveLength(1);
		expect(recall.value.hits[0]?.text).toBe("the nexus remembers maui");
		expect(recall.value.hits[0]?.provenance).toBe(SPACE);
		expect(recall.value.briefing).toBeNull();

		const miss = await anda.recall({ space: SPACE, query: "absent" });
		expect(miss.ok).toBe(true);
		if (miss.ok) expect(miss.value.hits).toEqual([]);
	});

	test("quotes and newlines in the text survive the command round trip exactly", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		const text = 'say "hi" then\nleave\\quietly';
		expect((await anda.observe({ space: SPACE, text, actor: "tester", idempotencyKey: "obs-esc" })).ok).toBe(true);
		const recall = await anda.recall({ space: SPACE, query: "hi" });
		expect(recall.ok).toBe(true);
		if (!recall.ok) return;
		expect(recall.value.hits).toHaveLength(1);
		expect(recall.value.hits[0]?.text).toBe(text);
	});

	test("probe, revise, attention and maintain read back what was formed", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		await anda.observe({ space: SPACE, text: "commitment: ship the nexus by 2027-01-15", actor: "a", idempotencyKey: "c-1" });
		await anda.observe({ space: SPACE, text: "a plain note about tides", actor: "a", idempotencyKey: "n-1" });

		expect(await anda.probe(SPACE, "tides")).toEqual({ ok: true, value: { known: true } });
		expect(await anda.probe(SPACE, "glacier")).toEqual({ ok: true, value: { known: false } });

		expect(await anda.revise({ space: SPACE, assertionId: "n-1", text: "a plain note about currents", idempotencyKey: "r-1" }))
			.toEqual({ ok: true, value: { revised: true } });
		const afterRevise = await anda.recall({ space: SPACE, query: "currents" });
		expect(afterRevise.ok && afterRevise.value.hits).toHaveLength(1);

		const attention = await anda.attention(SPACE);
		expect(attention.ok).toBe(true);
		if (!attention.ok) return;
		expect(attention.value).toHaveLength(1);
		expect(attention.value[0]?.kind).toBe("commitment");
		expect(attention.value[0]?.text).toContain("ship the nexus");
		expect(attention.value[0]?.dueAt).toBe("2027-01-15");

		const report = await anda.maintain(SPACE, "quick");
		expect(report).toEqual({
			ok: true,
			value: { scope: "quick", formedSinceLast: 2, corrections: 1, commitmentsDue: 1, archived: 0 },
		});
	});
});

describe("refusals send nothing", () => {
	test("oversize input, an unnameable space and a missing key are refused with zero fetches", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		expect(
			await anda.observe({ space: SPACE, text: "x".repeat(20_001), actor: "a", idempotencyKey: "k" }),
		).toEqual({ ok: false, reason: "input-refused" });
		expect(await anda.observe({ space: "Bad Space", text: "x", actor: "a", idempotencyKey: "k" })).toEqual({
			ok: false,
			reason: "space-refused",
		});
		expect(await anda.observe({ space: SPACE, text: "x", actor: "a", idempotencyKey: "" })).toEqual({
			ok: false,
			reason: "input-refused",
		});
		expect(await anda.revise({ space: SPACE, assertionId: "k", text: "y", idempotencyKey: "  " })).toEqual({
			ok: false,
			reason: "input-refused",
		});
		expect(await anda.recall({ space: SPACE, query: "q".repeat(2_001) })).toEqual({ ok: false, reason: "input-refused" });
		expect(await anda.executeKip(SPACE, "SEARCH ".padEnd(8_001, "z"))).toEqual({ ok: false, reason: "input-refused" });
		expect(await anda.recall({ space: "-leading-dash", query: "x" })).toEqual({ ok: false, reason: "space-refused" });
		expect(fake.requests).toHaveLength(0);
	});
});

describe("failure mapping", () => {
	test("a 500 and a thrown transport error are unavailable; a non-JSON 200 is bad-response", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		fake.failNext(1, "http500");
		expect(await anda.health()).toEqual({ ok: false, reason: "unavailable" });
		fake.failNext(1, "throw");
		expect(await anda.recall({ space: SPACE, query: "x" })).toEqual({ ok: false, reason: "unavailable" });
		fake.failNext(1, "garbage");
		expect(await anda.health()).toEqual({ ok: false, reason: "bad-response" });
	});

	test("an open breaker is breaker-open and an aborted call is a timeout", async () => {
		// Anda has no gate plane yet (a later integration wave), so no BreakerOpenError can be built for it;
		// the client recognises the refusal by name too, exactly as it does the TimeoutError below.
		const breakerFetch: PlaneFetch = async () => {
			const error = new Error("circuit open; retry in 1 s");
			error.name = "BreakerOpenError";
			throw error;
		};
		const broken = createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000 }, { fetch: breakerFetch });
		expect(await broken.health()).toEqual({ ok: false, reason: "breaker-open" });
		expect(await broken.observe({ space: SPACE, text: "x", actor: "a", idempotencyKey: "k" })).toEqual({
			ok: false,
			reason: "breaker-open",
		});

		const timeoutFetch: PlaneFetch = async () => {
			const error = new Error("timed out");
			error.name = "TimeoutError";
			throw error;
		};
		const slow = createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000 }, { fetch: timeoutFetch });
		expect(await slow.recall({ space: SPACE, query: "x" })).toEqual({ ok: false, reason: "timeout" });
	});

	test("a JSON-RPC error answer is bad-response, never a value", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		expect(await anda.executeKip(SPACE, "BOGUS VERB")).toEqual({ ok: false, reason: "bad-response" });
	});
});

describe("forget", () => {
	test("a dry run sends no command at all, and a real forget removes the assertion", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		await anda.observe({ space: SPACE, text: "forget me not", actor: "a", idempotencyKey: "f-1" });
		const before = fake.requests.length;

		expect(await anda.forget({ space: SPACE, assertionId: "f-1", dryRun: true })).toEqual({
			ok: true,
			value: { forgotten: false, dryRun: true },
		});
		expect(fake.requests).toHaveLength(before);
		expect(JSON.stringify(fake.requests.map((request) => request.body))).not.toContain("DELETE");

		expect(await anda.forget({ space: SPACE, assertionId: "f-1", dryRun: false })).toEqual({
			ok: true,
			value: { forgotten: true, dryRun: false },
		});
		expect(JSON.stringify(fake.requests.map((request) => request.body))).toContain("DELETE CONCEPT");
		expect(await anda.probe(SPACE, "forget")).toEqual({ ok: true, value: { known: false } });
	});
});

describe("export digest", () => {
	test("the digest is stable for the same content and moves when the content does", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		await anda.observe({ space: SPACE, text: "alpha digest text", actor: "a", idempotencyKey: "d-1" });
		const first = await anda.exportDigest(SPACE);
		const second = await anda.exportDigest(SPACE);
		expect(first.ok).toBe(true);
		expect(second).toEqual(first);
		if (!first.ok) return;
		expect(first.value.digest).toMatch(/^[0-9a-f]{64}$/);
		expect(first.value.bytes).toBe("alpha digest text".length);

		await anda.observe({ space: SPACE, text: "beta digest text", actor: "a", idempotencyKey: "d-2" });
		const third = await anda.exportDigest(SPACE);
		expect(third.ok).toBe(true);
		if (third.ok) expect(third.value.digest).not.toBe(first.value.digest);
	});
});

describe("api key handling", () => {
	test("the key rides as a bearer on every request and appears in no result, snapshot, or log", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake, { apiKey: KEY });
		const health = await anda.health();
		const receipt = await anda.observe({ space: SPACE, text: "keyed observation", actor: "a", idempotencyKey: "k-1" });
		const recall = await anda.recall({ space: SPACE, query: "keyed" });
		expect(fake.requests.length).toBeGreaterThan(0);
		expect(fake.requests.every((request) => request.authed)).toBe(true);
		expect(JSON.stringify([health, receipt, recall, anda.snapshot(), fake.requests])).not.toContain(KEY);
	});
});
