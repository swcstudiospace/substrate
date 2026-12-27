/**
 * The Anda (Cognitive Nexus) plane client against the recording {@link AndaFake}, which speaks the
 * canonical KIP 2.0 envelope wire. No network: every request lands in the fake's call log, so the wire
 * contract (method, path, body, auth presence) and the "sends nothing" refusals are checked, not only
 * the outcome. The pinned binary itself is covered by planes/anda-live.test.ts.
 */
import { describe, expect, test } from "bun:test";
import type { PlaneFetch } from "@substrate/observability";
import { AndaFake } from "../anda-fake.ts";
import { createAndaClient, kipNamesWriteVerb, kipVerb, type AndaWriteEvent } from "./anda.ts";
import { eventKind } from "../anda-write-journal.ts";

const KEY = "anda-bearer-key-1";
const SPACE = "sub-test";

function clientOver(fake: AndaFake, extra: { apiKey?: string } = {}) {
	return createAndaClient(
		{ url: "http://anda.test:8080", timeoutMs: 5_000, ...(extra.apiKey === undefined ? {} : { apiKey: extra.apiKey }) },
		{ fetch: fake.fetch },
	);
}

/** A client over a fake whose test space is provisioned, as the host-side tool provisions it live. */
function provisionedClient(fake: AndaFake, extra: { apiKey?: string } = {}) {
	fake.provision(SPACE);
	return clientOver(fake, extra);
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
		expect(anda.snapshot()).toEqual({ version: null, lastLatencyMs: null, lifecycle: "unconfigured", operations: { success: 0, empty: 0, error: 0, degraded: 0, cancelled: 0 } });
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
		// The fake, like the pinned server, always holds its default space.
		expect(health.value.spaces).toBe(1);
		expect(health.value.latencyMs).toBeGreaterThanOrEqual(0);

		const snapshot = anda.snapshot();
		expect(snapshot.lifecycle).toBe("ready");
		expect(snapshot.version).toBe("fake-0");
		expect(snapshot.lastLatencyMs).not.toBeNull();
		expect(fake.requests.map((request) => [request.method, request.path, request.authed])).toEqual([
			["GET", "/", false],
			["POST", "/kip", false],
		]);
		const listSpaces = fake.requests[1]?.body as { params: { operations: { command: string }[] } };
		expect(listSpaces.params.operations[0]?.command).toBe("LIST SPACES");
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
		const anda = provisionedClient(fake);
		const receipt = await anda.observe({
			space: SPACE,
			text: "the nexus remembers maui",
			actor: "tester",
			idempotencyKey: "obs-1",
		});
		expect(receipt).toEqual({ ok: true, value: { receiptId: "sub-test#1", formed: 1 } });

		// A replay under the same key answers the ORIGINAL receipt — same transaction, same formation
		// count — and forms nothing twice.
		const replay = await anda.observe({
			space: SPACE,
			text: "the nexus remembers maui",
			actor: "tester",
			idempotencyKey: "obs-1",
		});
		expect(replay).toEqual({ ok: true, value: { receiptId: "sub-test#1", formed: 1 } });

		const recall = await anda.recall({ space: SPACE, query: "maui" });
		expect(recall.ok).toBe(true);
		if (!recall.ok) return;
		expect(recall.value.hits).toHaveLength(1);
		expect(recall.value.hits[0]?.text).toBe("the nexus remembers maui");
		expect(recall.value.hits[0]?.concept).toBe("E-1");
		expect(recall.value.hits[0]?.provenance).toBe("sub-test#1");
		expect(recall.value.briefing).toBeNull();

		const miss = await anda.recall({ space: SPACE, query: "absent" });
		expect(miss.ok).toBe(true);
		if (miss.ok) expect(miss.value.hits).toEqual([]);
	});

	test("the observe envelope carries the space, the key and the actor", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake);
		await anda.observe({ space: SPACE, text: "wire shape", actor: "tester", idempotencyKey: "obs-wire" });
		const request = fake.requests.at(-1);
		const body = request?.body as {
			method: string;
			params: {
				kip: string;
				space: { id: string };
				execution: { mode: string; idempotency_key: string };
				context: { client: string };
				operations: { language: string; command: string }[];
			};
		};
		expect(body.method).toBe("execute_kip");
		expect(body.params.kip).toBe("2.0");
		expect(body.params.space).toEqual({ id: SPACE });
		expect(body.params.execution).toEqual({ mode: "independent", idempotency_key: "obs-wire" });
		expect(body.params.context).toEqual({ client: "tester" });
		expect(body.params.operations).toHaveLength(1);
		expect(body.params.operations[0]?.language).toBe("KML");
		expect(body.params.operations[0]?.command).toContain("CREATE EVIDENCE");
		expect(body.params.operations[0]?.command).toContain('CLIENT KEY "obs-wire"');
	});

	test("quotes and newlines in the text survive the command round trip exactly", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake);
		const text = 'say "hi" then\nleave\\quietly';
		expect((await anda.observe({ space: SPACE, text, actor: "tester", idempotencyKey: "obs-esc" })).ok).toBe(true);
		const recall = await anda.recall({ space: SPACE, query: "hi" });
		expect(recall.ok).toBe(true);
		if (!recall.ok) return;
		expect(recall.value.hits).toHaveLength(1);
		expect(recall.value.hits[0]?.text).toBe(text);
	});

	test("probe, revise, attention and the settlement read behave as the pinned server does", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake);
		const commitmentId = fake.seedCommitment(SPACE, {
			name: "ship the nexus",
			summary: "ship the nexus by friday",
			dueAt: "2027-01-15T00:00:00.000Z",
		});
		const noteId = fake.seed(SPACE, "a plain note about tides");

		expect(await anda.probe(SPACE, "tides")).toEqual({ ok: true, value: { known: true } });
		expect(await anda.probe(SPACE, "glacier")).toEqual({ ok: true, value: { known: false } });

		// A concept takes a revision; the revised text is what recall finds afterwards.
		expect(await anda.revise({ space: SPACE, assertionId: commitmentId, text: "ship the nexus by monday", idempotencyKey: "r-1" }))
			.toEqual({ ok: true, value: { revised: true } });
		const afterRevise = await anda.recall({ space: SPACE, query: "monday" });
		expect(afterRevise.ok && afterRevise.value.hits).toHaveLength(1);

		// Evidence is never rewritten: the same call against the note's element id is the Nexus's
		// refusal, mapped — not a silent success.
		expect(await anda.revise({ space: SPACE, assertionId: noteId, text: "a plain note about currents", idempotencyKey: "r-2" }))
			.toEqual({ ok: false, reason: "bad-response" });

		const attention = await anda.attention(SPACE);
		expect(attention.ok).toBe(true);
		if (!attention.ok) return;
		expect(attention.value).toHaveLength(1);
		expect(attention.value[0]?.kind).toBe("commitment");
		expect(attention.value[0]?.text).toBe("ship the nexus by friday");
		expect(attention.value[0]?.dueAt).toBe("2027-01-15T00:00:00.000Z");

		// The pinned primer carries no settlement counts, so the settlement read is an honest refusal.
		expect(await anda.maintain(SPACE, "quick")).toEqual({ ok: false, reason: "bad-response" });
		expect(JSON.stringify(fake.requests.map((request) => request.body))).toContain("DESCRIBE PRIMER");
	});

	test("the raw escape hatch returns the primer document as JSON text", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake);
		const primer = await anda.executeKip(SPACE, "DESCRIBE PRIMER");
		expect(primer.ok).toBe(true);
		if (!primer.ok) return;
		expect(primer.value).toContain('"contents"');
		expect(primer.value).toContain('"evidence"');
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

	test("a space the nexus does not hold is space-refused, from the server's own answer", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		expect(await anda.recall({ space: "sub-ghost", query: "x" })).toEqual({ ok: false, reason: "space-refused" });
		expect(await anda.observe({ space: "sub-ghost", text: "x", actor: "a", idempotencyKey: "k" })).toEqual({
			ok: false,
			reason: "space-refused",
		});
	});
});

describe("failure mapping", () => {
	test("a 500 and a thrown transport error are unavailable; a non-JSON 200 is bad-response", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake);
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

	test("a command the nexus cannot parse is bad-response, never a value", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake);
		expect(await anda.executeKip(SPACE, "BOGUS VERB")).toEqual({ ok: false, reason: "bad-response" });
	});
});

describe("forget", () => {
	test("a dry run rehearses the purge on the server, and a real forget removes the element", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake);
		const id = fake.seed(SPACE, "forget me not");
		const before = fake.requests.length;

		// The dry run is a real request — the envelope's dry_run option — and the Nexus's rehearsal
		// answers that the element WOULD be forgotten; nothing is removed by it.
		expect(await anda.forget({ space: SPACE, assertionId: id, dryRun: true })).toEqual({
			ok: true,
			value: { forgotten: true, dryRun: true },
		});
		expect(fake.requests.length).toBeGreaterThan(before);
		const dryBody = JSON.stringify(fake.requests.at(-1)?.body);
		expect(dryBody).toContain("PURGE");
		expect(dryBody).toContain('"dry_run":true');
		expect(await anda.probe(SPACE, "forget")).toEqual({ ok: true, value: { known: true } });

		expect(await anda.forget({ space: SPACE, assertionId: id, dryRun: false })).toEqual({
			ok: true,
			value: { forgotten: true, dryRun: false },
		});
		expect(JSON.stringify(fake.requests.map((request) => request.body))).toContain("PURGE");
		expect(await anda.probe(SPACE, "forget")).toEqual({ ok: true, value: { known: false } });

		// Forgetting what was never there is a settled false, not an error.
		expect(await anda.forget({ space: SPACE, assertionId: "E-99", dryRun: false })).toEqual({
			ok: true,
			value: { forgotten: false, dryRun: false },
		});
	});
});

describe("export digest", () => {
	test("the digest is an honest refusal: the pinned nexus has no whole-space export", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake);
		await anda.observe({ space: SPACE, text: "alpha digest text", actor: "a", idempotencyKey: "d-1" });
		expect(await anda.exportDigest(SPACE)).toEqual({ ok: false, reason: "bad-response" });
		// The attempt was really sent — the refusal is the server's surface, not a local shortcut.
		expect(JSON.stringify(fake.requests.map((request) => request.body))).toContain("EXPORT CAPSULE");
	});
});

describe("api key handling", () => {
	test("the key rides as a bearer on every request and appears in no result, snapshot, or log", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake, { apiKey: KEY });
		const health = await anda.health();
		const receipt = await anda.observe({ space: SPACE, text: "keyed observation", actor: "a", idempotencyKey: "k-1" });
		const recall = await anda.recall({ space: SPACE, query: "keyed" });
		expect(fake.requests.length).toBeGreaterThan(0);
		expect(fake.requests.every((request) => request.authed)).toBe(true);
		expect(JSON.stringify([health, receipt, recall, anda.snapshot(), fake.requests])).not.toContain(KEY);
	});
});

describe("operation outcome counts", () => {
	test("a fresh snapshot counts nothing, in the closed terminal vocabulary", () => {
		const anda = clientOver(new AndaFake());
		expect(anda.snapshot().operations).toEqual({ success: 0, empty: 0, error: 0, degraded: 0, cancelled: 0 });
	});

	test("settled operations count by outcome; pre-flight refusals count nothing", async () => {
		const fake = new AndaFake();
		const anda = provisionedClient(fake);
		await anda.observe({ space: SPACE, text: "counted observation", actor: "a", idempotencyKey: "op-1" });
		expect(anda.snapshot().operations).toMatchObject({ success: 1, empty: 0, error: 0 });
		expect(await anda.observe({ space: SPACE, text: "", actor: "a", idempotencyKey: "op-2" })).toEqual({ ok: false, reason: "input-refused" });
		expect(anda.snapshot().operations).toMatchObject({ success: 1, empty: 0, error: 0 });
		const emptyRecall = await anda.recall({ space: SPACE, query: "zzznomatchterm" });
		expect(emptyRecall.ok).toBe(true);
		expect(anda.snapshot().operations).toMatchObject({ success: 1, empty: 2, error: 0 });
	});

	test("a server refusal and a transport failure both land on error", async () => {
		const fake = new AndaFake();
		const anda = clientOver(fake);
		expect(await anda.recall({ space: "sub-ghost", query: "x" })).toEqual({ ok: false, reason: "space-refused" });
		expect(anda.snapshot().operations).toMatchObject({ error: 2 });
		const timeoutFetch: PlaneFetch = async () => {
			const error = new Error("timed out");
			error.name = "TimeoutError";
			throw error;
		};
		const slow = createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000 }, { fetch: timeoutFetch });
		expect(await slow.recall({ space: SPACE, query: "x" })).toEqual({ ok: false, reason: "timeout" });
		expect(slow.snapshot().operations).toMatchObject({ error: 2, success: 0 });
	});
});

describe("exact read (MF16)", () => {
	function readingClient(fake: AndaFake) {
		return createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000, exactRead: true }, { fetch: fake.fetch });
	}

	test("off (absent or false) answers not-configured and sends nothing", async () => {
		const fake = new AndaFake();
		const id = fake.seed(SPACE, "held");
		for (const anda of [clientOver(fake), createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000, exactRead: false }, { fetch: fake.fetch })]) {
			expect(await anda.exactRead(SPACE, id)).toEqual({ ok: false, reason: "not-configured" });
		}
		expect(await createAndaClient(null, { fetch: fake.fetch }).exactRead(SPACE, id)).toEqual({ ok: false, reason: "not-configured" });
		expect(fake.requests).toHaveLength(0);
	});

	test("an observation comes back verbatim, quotes, backslashes and newlines included", async () => {
		const fake = new AndaFake();
		const text = 'line one\r\nsay "hi" \\ done  ';
		const id = fake.seed(SPACE, text);
		expect(await readingClient(fake).exactRead(SPACE, id)).toEqual({ ok: true, value: { assertionId: id, text, concept: id } });
		const envelope = fake.requests[0]?.body as { params: { space: { id: string }; operations: { language: string; command: string }[] } };
		expect(envelope.params.space).toEqual({ id: SPACE });
		expect(envelope.params.operations).toEqual([{ language: "KQL", command: `FIND(?x) WHERE { ?x EVIDENCE {id: "${id}"} }` }]);
	});

	test("a concept answers its summary, and its revised text once corrected", async () => {
		const fake = new AndaFake();
		const id = fake.seedCommitment(SPACE, { name: "ship", summary: "ship the slice" });
		const anda = readingClient(fake);
		expect(await anda.exactRead(SPACE, id)).toEqual({ ok: true, value: { assertionId: id, text: "ship the slice", concept: "ship" } });
		await anda.revise({ space: SPACE, assertionId: id, text: "ship the slice, revised", idempotencyKey: "rev" });
		expect(await anda.exactRead(SPACE, id)).toEqual({ ok: true, value: { assertionId: id, text: "ship the slice, revised", concept: "ship" } });
	});

	test("a missing or forgotten element is unavailable, never an empty success", async () => {
		const fake = new AndaFake();
		const id = fake.seed(SPACE, "to be forgotten");
		const anda = readingClient(fake);
		expect(await anda.exactRead(SPACE, "E-999")).toEqual({ ok: false, reason: "unavailable" });
		await anda.forget({ space: SPACE, assertionId: id, dryRun: false });
		expect(await anda.exactRead(SPACE, id)).toEqual({ ok: false, reason: "unavailable" });
		expect(await anda.exactRead(SPACE, fake.seed(SPACE, ""))).toEqual({ ok: false, reason: "bad-response" });
	});

	test("an element is read only from the space that holds it", async () => {
		const fake = new AndaFake();
		const id = fake.seed(SPACE, "mine");
		fake.provision("sub-other");
		expect(await readingClient(fake).exactRead("sub-other", id)).toEqual({ ok: false, reason: "unavailable" });
	});

	test("a blank or unreadable id, or an unnameable space, is input-refused and sends nothing", async () => {
		const fake = new AndaFake();
		const anda = readingClient(fake);
		for (const id of ["", "   ", "zzz", "P-1", " E-1", 'E-1"} }']) {
			expect(await anda.exactRead(SPACE, id)).toEqual({ ok: false, reason: "input-refused" });
		}
		expect(await anda.exactRead("Not A Space", "E-1")).toEqual({ ok: false, reason: "input-refused" });
		expect(fake.requests).toHaveLength(0);
	});

	test("a space the nexus does not hold is input-refused", async () => {
		expect(await readingClient(new AndaFake()).exactRead("sub-ghost", "E-1")).toEqual({ ok: false, reason: "input-refused" });
	});

	test("a failing nexus keeps its closed reason", async () => {
		const fake = new AndaFake();
		const id = fake.seed(SPACE, "held");
		const anda = readingClient(fake);
		fake.failNext(1, "http500");
		expect(await anda.exactRead(SPACE, id)).toEqual({ ok: false, reason: "unavailable" });
		fake.failNext(1, "garbage");
		expect(await anda.exactRead(SPACE, id)).toEqual({ ok: false, reason: "bad-response" });
	});

	test("an answer naming another element is bad-response", async () => {
		const fetch: PlaneFetch = async () =>
			Response.json({ kip: "2.0", status: "succeeded", results: [{ status: "succeeded", result: [{ id: "E-2", payload: { inline: "other" } }] }] });
		const anda = createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000, exactRead: true }, { fetch });
		expect(await anda.exactRead(SPACE, "E-1")).toEqual({ ok: false, reason: "bad-response" });
	});
});

describe("write attribution hook (FR-31b)", () => {
	test("executeKip reports every command but a known read; reads reach the nexus without an event", async () => {
		const fake = new AndaFake();
		fake.provision(SPACE);
		const events: AndaWriteEvent[] = [];
		const anda = createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000, onWrite: (event) => void events.push(event) }, { fetch: fake.fetch });
		await anda.executeKip(SPACE, "DESCRIBE PRIMER");
		await anda.executeKip(SPACE, "  find(?c) WHERE { ?c {type: \"Event\"} }");
		await anda.executeKip(SPACE, "// a note\n/* and a block */ FIND(?c) WHERE { ?c {type: \"Event\"} }");
		expect(events).toEqual([]);
		await anda.executeKip(SPACE, "UPSERT { CONCEPT ?c { {type: \"Event\", name: \"e\"} } }");
		await anda.executeKip(SPACE, "// a note\nUPSERT { CONCEPT ?c { {type: \"Event\", name: \"e\"} } }");
		await anda.executeKip(SPACE, "-- unknown prefix\nUPSERT { CONCEPT ?c { {type: \"Event\", name: \"e\"} } }");
		await anda.executeKip(SPACE, "FIND(?c) WHERE { ?c {type: \"Event\"} }\nDELETE CONCEPT ?c DETACH WHERE { ?c {type: \"Event\"} }");
		expect(events.map((event) => [event.method, event.verb, eventKind(event)])).toEqual([
			["executeKip", "UPSERT", "write"],
			["executeKip", "UPSERT", "write"],
			["executeKip", null, "write"],
			["executeKip", "FIND", "write"],
		]);
		expect(fake.requests).toHaveLength(7);
	});

	test("kipVerb skips leading whitespace and comments, and reads no verb past a prefix it does not know", () => {
		expect(kipVerb("UPSERT{ }")).toBe("UPSERT");
		expect(kipVerb("  /* c */\n// d\n delete(?x)")).toBe("DELETE");
		expect(kipVerb("/* unterminated UPSERT")).toBeNull();
		expect(kipVerb("// only a comment")).toBeNull();
		expect(kipVerb("# UPSERT")).toBeNull();
	});

	test("kipNamesWriteVerb counts bare write verbs only, not ones inside strings, comments or identifiers", () => {
		expect(kipNamesWriteVerb('FIND(?c) WHERE { ?c {name: "drop"} }')).toBe(false);
		expect(kipNamesWriteVerb("FIND(?c) WHERE { ?c {name: 'it\\'s a delete'} }")).toBe(false);
		expect(kipNamesWriteVerb("FIND(?drop) WHERE { ?drop.attributes.update {type: \"Event\"} }")).toBe(false);
		expect(kipNamesWriteVerb("// DELETE later\nFIND(?c) /* UPSERT */ WHERE { ?c {drop_count: 1} }")).toBe(false);
		expect(kipNamesWriteVerb('FIND(?c) WHERE { ?c {name: "x"} }\ndelete CONCEPT ?c DETACH')).toBe(true);
		expect(kipNamesWriteVerb('FIND(?c) WHERE { ?c {name: "unterminated} } DROP')).toBe(true);
	});

	test("the declared language reads only the command's first word, as before the hook, with or without it", async () => {
		const commands = [
			"// a note\nDESCRIBE PRIMER",
			"/* a block */ find(?c) WHERE { ?c {type: \"Event\"} }",
			"// a note\nUPSERT { CONCEPT ?c { {type: \"Event\", name: \"e\"} } }",
			"-- unknown prefix\nFIND(?c) WHERE { ?c {type: \"Event\"} }",
		];
		for (const onWrite of [undefined, () => {}]) {
			const fake = new AndaFake();
			fake.provision(SPACE);
			const anda = createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000, ...(onWrite === undefined ? {} : { onWrite }) }, { fetch: fake.fetch });
			for (const command of commands) await anda.executeKip(SPACE, command);
			const languages = fake.requests.map((request) => /"language":"([A-Z]+)"/.exec(JSON.stringify(request.body))?.[1]);
			expect(languages).toEqual(["KML", "KML", "KML", "KML"]);
		}
	});

	test("a forget dry run reaches the nexus without an event; a real forget reports one", async () => {
		const fake = new AndaFake();
		fake.provision(SPACE);
		const id = fake.seed(SPACE, "forget me not");
		const events: AndaWriteEvent[] = [];
		const anda = createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000, onWrite: (event) => void events.push(event) }, { fetch: fake.fetch });
		const before = fake.requests.length;
		expect(await anda.forget({ space: SPACE, assertionId: id, dryRun: true })).toEqual({ ok: true, value: { forgotten: true, dryRun: true } });
		expect(fake.requests.length).toBeGreaterThan(before);
		expect(events).toEqual([]);
		await anda.forget({ space: SPACE, assertionId: id, dryRun: false });
		expect(events.map((event) => [event.method, event.outcome])).toEqual([["forget", "ok"]]);
	});
});
