/**
 * The Hindsight client proven against the fake banks server (D26-09).
 *
 * Every behavior the G1/G2 live probes will confirm is proven here first:
 * bearer carriage, bank-in-path, chunks ensure, both recall shapes,
 * timeout-as-Result, and errors that never leak the key or an array-detail.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { CircuitBreaker, gatedFetch, type PlaneSample } from "@substrate/observability";
import { HindsightFake } from "../hindsight-fake.ts";
import { checkEnvelope } from "../event.ts";
import {
	bankForSurface,
	checkHindsightEnvelope,
	clearEnsuredBanks,
	dedupeRetainItems,
	deleteBank,
	deleteDocument,
	ensureBank,
	envelopeOfHit,
	getDocument,
	hindsightBanksFromEnv,
	hindsightEnvelope,
	hindsightFromEnv,
	hindsightIdempotencyKey,
	hindsightOp,
	lateHindsightIds,
	orderHindsightForRead,
	patchDocumentTags,
	probeHealth,
	probeVersion,
	recallBank,
	retainIdempotencyKey,
	retainMemories,
	type HindsightConfig,
} from "./hindsight.ts";

const CONFIG: HindsightConfig = { url: "http://fake", apiKey: "test-bearer", bankPrefix: "sub-" };

function setup(): HindsightFake {
	const fake = new HindsightFake();
	fake.seed("sub-cursor", [
		{ id: "m1", text: "fence the lease before handoff", document_id: "mwd_1", tags: ["cursor"], metadata: {}, score: 0.9 },
		{ id: "m2", text: "quote versions in conflicts", document_id: "mwd_2", tags: ["cursor"], metadata: {}, score: 0.4 },
	]);
	return fake;
}

beforeEach(() => {
	clearEnsuredBanks();
});

describe("hindsightFromEnv", () => {
	test("trims and strips trailing slashes, defaults the bank prefix", () => {
		const config = hindsightFromEnv({ HINDSIGHT_URL: " http://plane:8888// ", HINDSIGHT_API_KEY: " k " });
		expect(config).toEqual({ url: "http://plane:8888", apiKey: "k", bankPrefix: "sub-" });
	});

	test("honours an explicit bank prefix and parses the bank list", () => {
		const config = hindsightFromEnv({ HINDSIGHT_URL: "http://plane:8888", HINDSIGHT_API_KEY: "k", HINDSIGHT_BANK_PREFIX: "lab-" });
		expect(config?.bankPrefix).toBe("lab-");
		expect(hindsightBanksFromEnv({ HINDSIGHT_BANKS: "sub-cursor, sub-hermes\nsub-omp" })).toEqual(["sub-cursor", "sub-hermes", "sub-omp"]);
		expect(hindsightBanksFromEnv({})).toBeNull();
	});

	test("desk banks never enter the fan-out set", () => {
		expect(hindsightBanksFromEnv({ HINDSIGHT_BANKS: "sub-cursor, pd-desk, pd-lead" })).toEqual(["sub-cursor"]);
		expect(hindsightBanksFromEnv({ HINDSIGHT_BANKS: "pd-desk, pd-lead" })).toBeNull();
	});

	test("is null without a URL and key", () => {
		expect(hindsightFromEnv({})).toBeNull();
		expect(hindsightFromEnv({ HINDSIGHT_URL: "http://plane:8888" })).toBeNull();
	});

	test("banks are prefix plus surface", () => {
		expect(bankForSurface(CONFIG, "cursor")).toBe("sub-cursor");
	});
});

describe("probes", () => {
	test("health and version carry no bearer and parse", async () => {
		const fake = setup();
		const health = await probeHealth(CONFIG, fake.fetch);
		const version = await probeVersion(CONFIG, fake.fetch);
		expect(health).toEqual({ ok: true, value: { status: "healthy", database: "connected" } });
		expect(version).toEqual({ ok: true, value: { api_version: "0.9.1", features: { recall: true, retain: true } } });
		const probed = fake.requests.filter((request) => request.path === "/health" || request.path === "/version");
		expect(probed.length).toBe(2);
		for (const request of probed) expect(request.authed).toBe(false);
	});

	test("a minimal version still parses (U-01 version pair)", async () => {
		const fake = setup();
		fake.versionShape = "minimal";
		const version = await probeVersion(CONFIG, fake.fetch);
		expect(version).toEqual({ ok: true, value: { api_version: "unknown", features: {} } });
	});
});

describe("ensureBank", () => {
	test("a bank already in chunks mode costs one authed GET", async () => {
		const fake = setup();
		const ensured = await ensureBank(CONFIG, "sub-cursor", fake.fetch);
		expect(ensured).toEqual({ ok: true, value: { created: false } });
		expect(fake.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
			"GET /v1/default/banks/sub-cursor/config",
		]);
		for (const request of fake.requests) expect(request.authed).toBe(true);
	});

	test("a missing bank is created then pinned to chunks", async () => {
		const fake = setup();
		const ensured = await ensureBank(CONFIG, "sub-hermes", fake.fetch);
		expect(ensured).toEqual({ ok: true, value: { created: true } });
		expect(fake.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
			"GET /v1/default/banks/sub-hermes/config",
			"PUT /v1/default/banks/sub-hermes",
			"PATCH /v1/default/banks/sub-hermes/config",
		]);
		expect(fake.requests.at(-1)?.body).toEqual({ updates: { retain_extraction_mode: "chunks" } });
		expect(fake.banks.get("sub-hermes")?.mode).toBe("chunks");
	});

	test("pinning the mode of an existing bank is not creating it", async () => {
		const fake = setup();
		await fake.fetch("http://fake/v1/default/banks/sub-legacy", {
			method: "PUT",
			headers: { authorization: "Bearer test-bearer", "content-type": "application/json" },
			body: JSON.stringify({}),
		});
		expect(fake.banks.get("sub-legacy")?.mode).toBe("server-default");
		const ensured = await ensureBank(CONFIG, "sub-legacy", fake.fetch);
		expect(ensured).toEqual({ ok: true, value: { created: false } });
		expect(fake.banks.get("sub-legacy")?.mode).toBe("chunks");
	});

	test("a success stays ensured; a failure retries next call", async () => {
		const fake = setup();
		await ensureBank(CONFIG, "sub-cursor", fake.fetch);
		await ensureBank(CONFIG, "sub-cursor", fake.fetch);
		expect(fake.requests.length).toBe(1);
		clearEnsuredBanks();
		await ensureBank(CONFIG, "sub-cursor", fake.fetch);
		expect(fake.requests.length).toBe(2);
	});
});

describe("retainMemories", () => {
	test("upserts with document_id, update_mode replace and async false", async () => {
		const fake = setup();
		const retained = await retainMemories(
			CONFIG,
			"sub-cursor",
			[{ content: "fence the lease", tags: ["cursor"], metadata: { surface: "cursor" }, document_id: "mwd_3" }],
			fake.fetch,
		);
		expect(retained).toEqual({ ok: true, value: { items_count: 1 } });
		const bodies = fake.retainBodies();
		expect(bodies.length).toBe(1);
		const body = bodies[0];
		expect(body).toMatchObject({ async: false });
		if (body !== null && typeof body === "object" && "items" in body && Array.isArray(body.items)) {
			expect(body.items[0]).toMatchObject({ content: "fence the lease", document_id: "mwd_3", update_mode: "replace" });
		} else {
			throw new Error("retain body had no items");
		}
	});

	test("an unkeyed retain rejects before any network call", async () => {
		const fake = setup();
		await expect(
			retainMemories(CONFIG, "sub-cursor", [{ content: "x", tags: [], document_id: "" }], fake.fetch),
		).rejects.toThrow(/document_id/);
		expect(fake.requests.length).toBe(0);
	});

	test("the fake 400s an unkeyed retain on the wire", async () => {
		const fake = setup();
		const response = await fake.fetch("http://fake/v1/default/banks/sub-cursor/memories", {
			method: "POST",
			headers: { authorization: "Bearer test-bearer", "content-type": "application/json" },
			body: JSON.stringify({ items: [{ content: "x" }], async: false }),
		});
		expect(response.status).toBe(400);
	});
});

describe("recallBank", () => {
	test("parses the bare shape with the recall body", async () => {
		const fake = setup();
		const recalled = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, fake.fetch);
		expect(recalled.ok).toBe(true);
		if (!recalled.ok) return;
		expect(recalled.value.map((hit) => hit.text)).toEqual(["fence the lease before handoff", "quote versions in conflicts"]);
		const bodies = fake.recalls();
		expect(bodies.length).toBe(1);
		expect(bodies[0]).toMatchObject({ query: "lease", budget: "low", max_tokens: 400 });
		const first = bodies[0];
		if (first !== null && typeof first === "object" && "types" in first && Array.isArray(first.types)) {
			expect(first.types).toEqual(["world", "experience", "observation"]);
		} else {
			throw new Error("recall body had no types");
		}
	});

	test("parses the wrapped shape identically", async () => {
		const fake = setup();
		fake.recallShape = "wrapped";
		const recalled = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, fake.fetch);
		expect(recalled.ok).toBe(true);
		if (!recalled.ok) return;
		expect(recalled.value.length).toBe(2);
	});

	test("caps at four hits per bank", async () => {
		const fake = setup();
		fake.seed(
			"sub-omp",
			Array.from({ length: 6 }, (_, index) => ({ id: `o${index}`, text: `memory ${index}`, tags: [], metadata: {} })),
		);
		const recalled = await recallBank(CONFIG, "sub-omp", { query: "memory" }, fake.fetch);
		expect(recalled.ok).toBe(true);
		if (!recalled.ok) return;
		expect(recalled.value.length).toBe(4);
	});

	test("a missing results array is an invalid-response, never an empty success", async () => {
		const recalled = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, () =>
			Promise.resolve(Response.json({ unexpected: true })),
		);
		expect(recalled.ok).toBe(false);
		if (recalled.ok) return;
		expect(recalled.error.kind).toBe("invalid-response");
	});

	test("a timeout is a Result, never a throw", async () => {
		const fake = setup();
		fake.recallDelayMs["sub-cursor"] = 5_000;
		const recalled = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, fake.fetch, 50);
		expect(recalled.ok).toBe(false);
		if (recalled.ok) return;
		expect(recalled.error.kind).toBe("timeout");
	});

	test("an array detail is never shown; a string detail is", async () => {
		const arrayed = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, () =>
			Promise.resolve(Response.json({ detail: ["field a broke", "field b broke"] }, { status: 422 })),
		);
		expect(arrayed.ok).toBe(false);
		if (arrayed.ok) return;
		expect(arrayed.error.kind).toBe("bad-request");
		expect(arrayed.error.message).not.toContain("field a broke");
		expect(arrayed.error.message).toContain("422");

		const stringed = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, () =>
			Promise.resolve(Response.json({ detail: "bank is sealed" }, { status: 403 })),
		);
		expect(stringed.ok).toBe(false);
		if (stringed.ok) return;
		expect(stringed.error.kind).toBe("auth");
		expect(stringed.error.message).toContain("bank is sealed");
	});

	test("no recall runs without a bank path segment", async () => {
		const fake = setup();
		const response = await fake.fetch("http://fake/v1/default/memories/recall", {
			method: "POST",
			headers: { authorization: "Bearer test-bearer", "content-type": "application/json" },
			body: JSON.stringify({ query: "lease" }),
		});
		expect(response.status).toBe(500);
		expect(fake.requests.at(-1)?.path).toBe("/v1/default/memories/recall");
	});
});

describe("documents", () => {
	test("get, retag and delete round-trip; missing is null, not an error", async () => {
		const fake = setup();
		const found = await getDocument(CONFIG, "sub-cursor", "mwd_1", fake.fetch);
		expect(found.ok).toBe(true);
		if (!found.ok) return;
		expect(found.value?.text).toContain("fence the lease");

		const missing = await getDocument(CONFIG, "sub-cursor", "mwd-nope", fake.fetch);
		expect(missing).toEqual({ ok: true, value: null });

		const patched = await patchDocumentTags(CONFIG, "sub-cursor", "mwd_1", ["cursor", "lease"], fake.fetch);
		expect(patched).toEqual({ ok: true, value: undefined });

		const deleted = await deleteDocument(CONFIG, "sub-cursor", "mwd_1", fake.fetch);
		expect(deleted).toEqual({ ok: true, value: true });
		const gone = await getDocument(CONFIG, "sub-cursor", "mwd_1", fake.fetch);
		expect(gone).toEqual({ ok: true, value: null });
		const again = await deleteDocument(CONFIG, "sub-cursor", "mwd_1", fake.fetch);
		expect(again).toEqual({ ok: true, value: false });
	});

	test("deleteBank removes the bank the probe created", async () => {
		const fake = setup();
		await ensureBank(CONFIG, "sub-throwaway", fake.fetch);
		expect(fake.banks.has("sub-throwaway")).toBe(true);
		const deleted = await deleteBank(CONFIG, "sub-throwaway", fake.fetch);
		expect(deleted).toEqual({ ok: true, value: undefined });
		expect(fake.banks.has("sub-throwaway")).toBe(false);
	});
});

describe("bodyless deletes", () => {
	test("an empty 204 is a success that clears the ensured-bank entry", async () => {
		const fake = setup();
		fake.emptyDelete = true;
		const deletedDoc = await deleteDocument(CONFIG, "sub-cursor", "mwd_1", fake.fetch);
		expect(deletedDoc).toEqual({ ok: true, value: true });
		const missing = await getDocument(CONFIG, "sub-cursor", "mwd_1", fake.fetch);
		expect(missing).toEqual({ ok: true, value: null });

		await ensureBank(CONFIG, "sub-throwaway", fake.fetch);
		const requestsBefore = fake.requests.length;
		const deletedBank = await deleteBank(CONFIG, "sub-throwaway", fake.fetch);
		expect(deletedBank).toEqual({ ok: true, value: undefined });
		expect(fake.banks.has("sub-throwaway")).toBe(false);
		// The ensured entry was cleared: re-ensuring probes the plane again.
		await ensureBank(CONFIG, "sub-throwaway", fake.fetch);
		expect(fake.requests.length).toBeGreaterThan(requestsBefore + 1);
	});
});

describe("the plane gate (uplift-2 R2)", () => {
	test("hindsightOp is a fixed table over the routes, never the path", () => {
		expect(hindsightOp("GET", "http://fake/health")).toBe("health");
		expect(hindsightOp("GET", "http://fake/version")).toBe("version");
		expect(hindsightOp("POST", "http://fake/v1/default/banks/sub-cursor/memories/recall")).toBe("recall");
		expect(hindsightOp("POST", "http://fake/v1/default/banks/sub-cursor/memories")).toBe("retain");
		expect(hindsightOp("GET", "http://fake/v1/default/banks/sub-cursor/documents/mwd_1")).toBe("document");
		expect(hindsightOp("PATCH", "http://fake/v1/default/banks/sub-cursor/config")).toBe("bank-config");
		expect(hindsightOp("PUT", "http://fake/v1/default/banks/sub-cursor")).toBe("bank-create");
		expect(hindsightOp("DELETE", "http://fake/v1/default/banks/sub-cursor")).toBe("bank-delete");
		expect(hindsightOp("GET", "http://fake/v1/other")).toBe("other");
	});

	test("an open breaker is a network error saying `circuit open`, and no request goes out", async () => {
		const fake = setup();
		fake.failRecallWith = 502;
		const samples: PlaneSample[] = [];
		const breaker = new CircuitBreaker("hindsight", { failureThreshold: 2, openMs: 30_000 }, () => 0);
		const fetchImpl = gatedFetch({ plane: "hindsight", breaker, observe: (s) => samples.push(s) }, fake.fetch, hindsightOp);

		const first = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, fetchImpl);
		const second = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, fetchImpl);
		expect(first.ok).toBe(false);
		expect(second.ok).toBe(false);
		if (!first.ok) expect(first.error).toMatchObject({ kind: "server", status: 502 });
		expect(breaker.state()).toBe("open");

		const before = fake.requests.length;
		const refused = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, fetchImpl);
		const health = await probeHealth(CONFIG, fetchImpl);
		if (refused.ok || health.ok) throw new Error("expected refusals");
		expect(refused.error).toEqual({ kind: "network", message: "hindsight POST /v1/default/banks/sub-cursor/memories/recall: circuit open" });
		expect(health.error).toEqual({ kind: "network", message: "hindsight GET /health: circuit open" });
		expect(fake.requests.length).toBe(before);
		expect(samples.map((s) => `${s.op}:${s.outcome}`)).toEqual(["recall:error", "recall:error", "recall:open", "health:open"]);
	});

	test("a 4xx does not charge the breaker", async () => {
		const fake = setup();
		const breaker = new CircuitBreaker("hindsight", { failureThreshold: 1 }, () => 0);
		const fetchImpl = gatedFetch({ plane: "hindsight", breaker, observe: null }, fake.fetch, hindsightOp);
		const missing = await getDocument(CONFIG, "sub-cursor", "nope", fetchImpl);
		expect(missing).toEqual({ ok: true, value: null });
		expect(breaker.state()).toBe("closed");
	});
});

describe("the envelope (wave 2/3 sole-fabric)", () => {
	test("the builder truncates seq and the key is doc_id:seq through the shared kernel", () => {
		const envelope = hindsightEnvelope("mwd_1", 7.9, "2026-11-29T00:00:00.000Z");
		expect(envelope).toEqual({ doc_id: "mwd_1", seq: 7, arrived_ts: "2026-11-29T00:00:00.000Z" });
		expect(hindsightIdempotencyKey(envelope)).toBe("mwd_1:7");
		// A replayed write keys the same: first-write-wins, a replay is a no-op.
		expect(hindsightIdempotencyKey(hindsightEnvelope("mwd_1", 7, "2026-11-29T00:00:01.000Z"))).toBe("mwd_1:7");
	});

	test("validation is the shared kernel: no new refusal vocabulary", () => {
		const good = { surface: "cursor", kind: "note", summary: "x" };
		expect(checkHindsightEnvelope(good)).toEqual(checkEnvelope(good));
		for (const bad of [null, 42, "nope", {}, { surface: "nope", kind: "note", summary: "x" }]) {
			expect(checkHindsightEnvelope(bad)).toEqual(checkEnvelope(bad));
		}
	});

	test("a hit's envelope is its document_id and seq; less reads as none", () => {
		expect(envelopeOfHit({ id: "m1", document_id: "mwd_1", seq: 3 })).toEqual({ id: "m1", doc_id: "mwd_1", seq: 3 });
		expect(envelopeOfHit({ id: "m1", document_id: "mwd_1" })).toBeNull();
		expect(envelopeOfHit({ id: "m1", seq: 3 })).toEqual({ id: "m1", doc_id: "m1", seq: 3 });
		expect(envelopeOfHit({ id: "", seq: 3 })).toBeNull();
		expect(envelopeOfHit({ id: "m1", document_id: "mwd_1", seq: Number.NaN })).toBeNull();
	});

	test("stale and superseded hits flag at read time, accepted never reordered or dropped", () => {
		const hits = [
			{ id: "new", document_id: "mwd_1", seq: 9 },
			{ id: "old", document_id: "mwd_1", seq: 4 },
			{ id: "other", document_id: "mwd_2", seq: 1 },
			{ id: "no-envelope", document_id: "mwd_3" },
		];
		expect(lateHindsightIds(hits)).toEqual(["old"]);
		// Order-independent: the same arrivals in arrival order flag the same hit.
		expect(lateHindsightIds([...hits].reverse())).toEqual(["old"]);
		// The input is arrival order and is never mutated.
		const frozen = hits.map((hit) => ({ ...hit }));
		lateHindsightIds(hits);
		expect(hits).toEqual(frozen);
	});

	test("the read-time view sorts per-document seq without touching arrival order", () => {
		const rows = [
			{ id: "b", doc_id: "mwd_1", seq: 9 },
			{ id: "a", doc_id: "mwd_1", seq: 4 },
		];
		expect(orderHindsightForRead(rows).map((row) => row.id)).toEqual(["a", "b"]);
		expect(rows.map((row) => row.id)).toEqual(["b", "a"]);
	});

	test("ingest dedups by envelope key: first-write-wins, a replay is a no-op", () => {
		const first = { content: "fence the lease", tags: [], document_id: "mwd_1", seq: 3 };
		const replay = { content: "changed", tags: [], document_id: "mwd_1", seq: 3 };
		const next = { content: "more", tags: [], document_id: "mwd_1", seq: 4 };
		expect(retainIdempotencyKey(first)).toBe("mwd_1:3");
		expect(retainIdempotencyKey({ content: "x", tags: [], document_id: "mwd_1" })).toBe("mwd_1");
		expect(dedupeRetainItems([first, replay, next])).toEqual([first, next]);
	});

	test("a replayed batch retains once; seq mirrors into metadata so recall carries it", async () => {
		const fake = setup();
		const retained = await retainMemories(
			CONFIG,
			"sub-cursor",
			[
				{ content: "fence the lease", tags: ["cursor"], document_id: "mwd_9", seq: 7 },
				{ content: "replay", tags: ["cursor"], document_id: "mwd_9", seq: 7 },
			],
			fake.fetch,
		);
		expect(retained).toEqual({ ok: true, value: { items_count: 1 } });
		expect(fake.retains.length).toBe(1);
		expect(fake.retains[0]?.item).toMatchObject({ document_id: "mwd_9", metadata: { seq: "7" } });

		const recalled = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, fake.fetch);
		expect(recalled.ok).toBe(true);
		if (!recalled.ok) return;
		const carried = recalled.value.find((hit) => hit.document_id === "mwd_9");
		expect(carried).toMatchObject({ seq: 7 });
	});

	test("recall carries the envelope: seq from metadata, arrival from the plane", async () => {
		const fake = setup();
		fake.seed("sub-cursor", [
			{ id: "m1", text: "fence the lease", document_id: "mwd_1", tags: [], metadata: { seq: "9" }, arrived_ts: "2026-11-29T00:00:00.000Z" },
		]);
		const recalled = await recallBank(CONFIG, "sub-cursor", { query: "lease" }, fake.fetch);
		expect(recalled.ok).toBe(true);
		if (!recalled.ok) return;
		expect(recalled.value.length).toBe(1);
		expect(recalled.value).toMatchObject([{ seq: 9, arrived_ts: "2026-11-29T00:00:00.000Z" }]);
		const first = recalled.value[0];
		if (!first) throw new Error("expected one hit");
		expect(envelopeOfHit(first)).toEqual({ id: "m1", doc_id: "mwd_1", seq: 9 });
	});
});
