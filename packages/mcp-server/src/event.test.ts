import { describe, expect, test } from "bun:test";
import {
	canonicalJson,
	type ChainLink,
	checkEnvelope,
	checkEventHash,
	compareToAnchoredHead,
	detectForks,
	headRecordsFromLeaves,
	envelopeIdempotencyKey,
	type EnvelopeCheck,
	eventHash,
	inChainOrder,
	InvalidEventError,
	isEnvelopeAbsent,
	isLateArrival,
	LEGACY_UNVERIFIABLE_REASON,
	normalizeEvent,
	normalizeIdentifier,
	parseStoredLine,
	sha256Hex,
	type SteeringSession,
	steeringSessionPayload,
	type StoredLeaf,
	StoredEvent,
	verifyChain,
} from "./event.ts";
import { REDACTED } from "./redact.ts";
import { steeringSessionEvent } from "./planning/session-state.ts";
import { steeringQueuedEvent } from "./planning/steering-delivery.ts";
import { defined } from "./test-support.ts";
import type { EventInput, SubstrateEvent } from "./types.ts";

const base: EventInput = {
	surface: "claude-code",
	kind: "file.edit",
	summary: "edited gateway/ws.rs, ran cargo test (pass)",
	session_id: "sess-1",
	graph_id: "ut-mz3k1q-8a1f2c3d",
	node_id: "n2",
	repo: "swcstudiospace/autonogrammer",
};

describe("canonicalJson", () => {
	test("sorts object keys so two encoders agree", () => {
		expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
		expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
	});

	test("preserves array order, which is meaningful", () => {
		expect(canonicalJson([3, 1, 2])).toBe("[3,1,2]");
	});

	test("sorts nested keys too", () => {
		expect(canonicalJson({ z: { y: 1, x: 2 } })).toBe('{"z":{"x":2,"y":1}}');
	});

	test("drops undefined values rather than emitting invalid JSON", () => {
		expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
	});
});

describe("normalizeEvent", () => {
	test("fills id, ts, actor and hash", () => {
		const event = normalizeEvent(base, null);
		expect(event.id).toMatch(/^evt_[0-9a-f]{32}$/);
		expect(event.actor).toBe("agent");
		expect(event.prev).toBeNull();
		expect(event.hash).toMatch(/^[0-9a-f]{64}$/);
		expect(new Date(event.ts).getTime()).toBeGreaterThan(0);
	});

	test("redacts the summary and the payload on the write path", () => {
		const event = normalizeEvent(
			{ ...base, summary: "exported PGPASSWORD=s3cr3t", payload: { api_key: "abc", cmd: "cargo test" } },
			null,
		);
		expect(event.summary).toBe(`exported PGPASSWORD=${REDACTED}`);
		expect(event.payload.api_key).toBe(REDACTED);
		expect(event.payload.cmd).toBe("cargo test");
	});

	test("rejects an unknown surface or kind rather than storing it", () => {
		expect(() => normalizeEvent({ ...base, surface: "nope" as never }, null)).toThrow(InvalidEventError);
		expect(() => normalizeEvent({ ...base, kind: "nope" as never }, null)).toThrow(InvalidEventError);
	});

	test("requires a summary", () => {
		expect(() => normalizeEvent({ ...base, summary: "" }, null)).toThrow(InvalidEventError);
	});

	test("rejects an unparseable timestamp", () => {
		expect(() => normalizeEvent({ ...base, ts: "not-a-date" }, null)).toThrow(InvalidEventError);
	});

	test("truncates a runaway summary", () => {
		const event = normalizeEvent({ ...base, summary: "x".repeat(5000) }, null);
		expect(event.summary.length).toBe(2000);
	});

	test("redacts every free-text field, not only the summary", () => {
		// A branch name and a session id are agent-supplied too, and there is no
		// second chance once the row is in an append-only log.
		const event = normalizeEvent(
			{
				...base,
				branch: "fix/GITHUB_TOKEN=ghp_pasted_by_accident",
				session_id: "sess-authorization: Bearer abcdefghijklmnop",
				repo: "swcstudiospace/x",
			},
			null,
		);
		expect(event.branch).toBe(`fix/GITHUB_TOKEN=${REDACTED}`);
		expect(event.session_id).toBe(`sess-authorization: ${REDACTED}`);
		expect(event.repo).toBe("swcstudiospace/x");
	});

	test("redacts before truncating, so a cut-off token cannot survive", () => {
		// Truncating first would leave a fragment the pattern no longer matches.
		const token = `ghp_${"a".repeat(40)}`;
		const event = normalizeEvent({ ...base, summary: `${"x".repeat(1990)} ${token}` }, null);
		expect(event.summary).not.toContain("ghp_");
	});

	test("an empty optional field is stored as NULL, not as an empty string", () => {
		const { node_id: _present, ...withoutNode } = base;
		const event = normalizeEvent({ ...withoutNode, branch: "" }, null);
		expect(event.branch).toBeNull();
		expect(event.node_id).toBeNull();
	});

	test("keeps step a whole number", () => {
		expect(normalizeEvent({ ...base, step: 2.7 }, null).step).toBe(2);
		expect(normalizeEvent({ ...base, step: Number.NaN }, null).step).toBeNull();
	});
});

describe("payload limits", () => {
	test("caps an individual oversized string but keeps its siblings", () => {
		const event = normalizeEvent({ ...base, payload: { diff: "d".repeat(9000), file: "ws.rs" } }, null);
		expect(String(event.payload.diff)).toContain("[truncated]");
		expect(String(event.payload.diff).length).toBeLessThan(4100);
		expect(event.payload.file).toBe("ws.rs");
	});

	test("replaces a payload that is still oversized after capping", () => {
		// Many medium strings pass the per-string cap and still bloat the log, so
		// the whole payload is swapped for a marker rather than half-written.
		const payload: Record<string, unknown> = {};
		for (let i = 0; i < 20; i++) payload[`k${i}`] = "v".repeat(2000);
		const event = normalizeEvent({ ...base, payload }, null);
		expect(event.payload._dropped).toContain("exceeded");
		expect(typeof event.payload._bytes).toBe("number");
		expect(event.payload.k0).toBeUndefined();
	});

	test("caps strings nested in arrays and objects", () => {
		const event = normalizeEvent({ ...base, payload: { runs: [{ out: "o".repeat(9000) }] } }, null);
		const runs = event.payload.runs as Array<{ out: string }>;
		expect(runs[0]?.out).toContain("[truncated]");
	});

	test("leaves a payload within the limits untouched", () => {
		const payload = { cmd: "cargo test", exit: 0, ok: true, files: ["a.rs"] };
		expect(normalizeEvent({ ...base, payload }, null).payload).toEqual(payload);
	});
});

describe("hash chain", () => {
	test("the hash covers prev, so reordering is detectable", () => {
		const first = normalizeEvent(base, null);
		const second = normalizeEvent(base, first.hash);
		const { hash: _h, ...rest } = second;
		expect(eventHash({ ...rest, prev: "something-else" })).not.toBe(second.hash);
	});

	test("verifies an intact chain", () => {
		const a = normalizeEvent(base, null);
		const b = normalizeEvent({ ...base, summary: "ran cargo build" }, a.hash);
		const c = normalizeEvent({ ...base, summary: "committed 3f2a1c" }, b.hash);
		expect(verifyChain([a, b, c])).toEqual({ ok: true });
	});

	test("flags an altered event", () => {
		const a = normalizeEvent(base, null);
		const b = normalizeEvent({ ...base, summary: "ran cargo build" }, a.hash);
		const tampered: SubstrateEvent = { ...b, summary: "ran rm -rf /" };
		const result = verifyChain([a, tampered]);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.brokenAt).toBe(b.id);
			expect(result.reason).toContain("hash");
		}
	});

	test("flags a spliced-out event", () => {
		const a = normalizeEvent(base, null);
		const b = normalizeEvent({ ...base, summary: "ran cargo build" }, a.hash);
		const c = normalizeEvent({ ...base, summary: "committed 3f2a1c" }, b.hash);
		const result = verifyChain([a, c]); // b removed
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toContain("prev");
	});
});

describe("lossy-window grandfather", () => {
	// A row written while the ledger dropped the envelope columns: its hash
	// covers a server-stamped arrival time that was never stored. Re-hash
	// with the envelope, then lose it the way the lossy write did.
	const lossyOf = (event: SubstrateEvent): SubstrateEvent => {
		const { hash: _dropped, ...body } = event;
		const enveloped = { ...body, dataset: null, seq: null, arrived_ts: "2026-10-01T10:00:01.000Z" };
		const storedHash = eventHash(enveloped);
		return { ...enveloped, hash: storedHash, dataset: null, seq: null, arrived_ts: null };
	};

	test("verifies a pre-envelope row against the body without it", () => {
		const full = normalizeEvent(base, null);
		const { hash: _dropped, dataset: _dataset, seq: _seq, arrived_ts: _arrived, ...body } = full;
		const pre: SubstrateEvent = { ...body, hash: eventHash(body) };
		expect(isEnvelopeAbsent(pre)).toBe(true);
		expect(checkEventHash(pre)).toEqual({ ok: true });
		const next = normalizeEvent(base, pre.hash);
		const { dataset: _d2, seq: _s2, arrived_ts: _a2, hash: _h2, ...nextBody } = next;
		const nextPre: SubstrateEvent = { ...nextBody, hash: eventHash(nextBody) };
		expect(verifyChain([pre, nextPre])).toEqual({ ok: true });
	});

	test("names a lossy-window row legacy-unverifiable, never tampering", () => {
		const full = normalizeEvent(base, null);
		const lossy = lossyOf(full);
		expect(isEnvelopeAbsent(lossy)).toBe(true);
		const verdict = checkEventHash(lossy);
		expect(verdict).toMatchObject({ ok: false, legacy: true, reason: LEGACY_UNVERIFIABLE_REASON });
		const result = verifyChain([lossy]);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.brokenAt).toBe(full.id);
			expect(result.reason).toBe(LEGACY_UNVERIFIABLE_REASON);
			expect(result.reason).not.toContain("hash does not match contents");
		}
	});

	test("a tampered row with no envelope is still legacy, not silent", () => {
		// Indistinguishable from the lossy window by construction: an edit on
		// a NULL-envelope row cannot recompute either way, so it fails with
		// the legacy reason rather than passing or crying tamper.
		const full = normalizeEvent(base, null);
		const edited: SubstrateEvent = { ...lossyOf(full), summary: "rewritten after the fact" };
		const result = verifyChain([edited]);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toBe(LEGACY_UNVERIFIABLE_REASON);
	});

	test("a tampered full row keeps the tampering reason", () => {
		const full = normalizeEvent(base, null);
		const tampered: SubstrateEvent = { ...full, summary: "rewritten after the fact" };
		expect(isEnvelopeAbsent(tampered)).toBe(false);
		expect(checkEventHash(tampered)).toMatchObject({ ok: false, legacy: false, reason: "hash does not match contents" });
		const result = verifyChain([tampered]);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toBe("hash does not match contents");
	});
});

describe("inChainOrder", () => {
	const chain = () => {
		const a = normalizeEvent(base, null);
		const b = normalizeEvent({ ...base, summary: "ran cargo build" }, a.hash);
		const c = normalizeEvent({ ...base, summary: "committed 3f2a1c" }, b.hash);
		return { a, b, c };
	};

	test("restores the order a shared millisecond loses", () => {
		// The regression: with append_mode both rows survive a same-millisecond
		// append, and Greptime may return them in either order. Verifying what it
		// happened to return would report a break in an intact chain.
		const { a, b, c } = chain();
		expect(verifyChain([c, a, b]).ok).toBe(false);
		expect(verifyChain(inChainOrder([c, a, b]))).toEqual({ ok: true });
	});

	test("leaves an already-ordered chain alone", () => {
		const { a, b, c } = chain();
		expect(inChainOrder([a, b, c]).map((event) => event.id)).toEqual([a.id, b.id, c.id]);
	});

	test("orders rows that do not reach back to the first event", () => {
		// A window into the middle of a session: nothing here has prev === null.
		const { b, c } = chain();
		expect(inChainOrder([c, b]).map((event) => event.id)).toEqual([b.id, c.id]);
	});

	test("still reports a spliced-out event rather than hiding the gap", () => {
		const { a, c } = chain();
		const result = verifyChain(inChainOrder([a, c]));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toContain("prev");
	});

	test("still reports a tampered event", () => {
		// Ordering by `prev` must not make the hash check vacuous.
		const { a, b } = chain();
		const result = verifyChain(inChainOrder([a, { ...b, summary: "ran rm -rf /" }]));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toContain("hash");
	});

	test("reports a fork instead of silently following one branch", () => {
		// Two events claiming the same prev, which concurrent appends can produce.
		const { a, b } = chain();
		const rival = normalizeEvent({ ...base, summary: "another agent, same session" }, a.hash);
		const ordered = inChainOrder([a, b, rival]);
		expect(ordered).toHaveLength(3); // nothing dropped from the count
		expect(verifyChain(ordered).ok).toBe(false);
	});

	test("keeps every event when the chain is a cycle", () => {
		const { a, b } = chain();
		expect(inChainOrder([{ ...a, prev: b.hash }, b])).toHaveLength(2);
	});
});

describe("normalizeIdentifier", () => {
	test("matches what normalizeEvent stores, so a lookup by it can hit", () => {
		// The bug this prevents: `emit` looked the session up by the raw id while
		// storing a cleaned one, so every append restarted the chain.
		const raw = `sess-GITHUB_TOKEN=ghp_${"a".repeat(40)}`;
		expect(normalizeEvent({ ...base, session_id: raw }, null).session_id).toBe(normalizeIdentifier(raw));
		expect(normalizeIdentifier(raw)).toContain(REDACTED);
	});

	test("agrees with the stored value for an over-long identifier", () => {
		const raw = "g".repeat(900);
		expect(normalizeEvent({ ...base, graph_id: raw }, null).graph_id).toBe(normalizeIdentifier(raw));
		expect(normalizeIdentifier(raw)?.length).toBe(512);
	});

	test("leaves an ordinary identifier untouched", () => {
		expect(normalizeIdentifier("ut-mz3k1q-8a1f2c3d")).toBe("ut-mz3k1q-8a1f2c3d");
		expect(normalizeIdentifier(undefined)).toBeNull();
	});
});

describe("new live events expose public metadata only", () => {
	const privateFields = {
		steering: "PRIVATE_DIRECTION_MARKER_71",
		planning_hash: "a1".repeat(32),
		session_binding: "sb_PRIVATE_PROOF_MARKER_71",
		proof_hash: "b2".repeat(32),
		body: "PRIVATE_DIRECTIVE_BODY_MARKER_71",
		directive_count: 731,
		question: "PRIVATE_AUGMENTED_QUESTION_MARKER_71",
		nested: { steering: "PRIVATE_NESTED_MARKER_71" },
	};
	const session: SteeringSession & typeof privateFields = {
		session_id: `ls_${"c3".repeat(32)}`,
		repo_id: "owner/repo",
		state: "CONTEXT_REFRESH",
		updated_at: "2026-10-31T12:00:00.000Z",
		...privateFields,
	};
	const publicPayload = {
		action: "docs.steering",
		repo_id: session.repo_id,
		session_id: session.session_id,
		state: session.state,
		updated_at: session.updated_at,
		non_blocking: true,
	};

	function expectNoPrivateFields(value: unknown): void {
		const serialized = JSON.stringify(value);
		for (const marker of [
			privateFields.steering,
			privateFields.planning_hash,
			privateFields.session_binding,
			privateFields.proof_hash,
			privateFields.body,
			privateFields.question,
			privateFields.nested.steering,
		]) expect(serialized).not.toContain(marker);
	}

	test("the transition payload is an exact allowlist, with previous state only when supplied", () => {
		expect(steeringSessionPayload(session)).toEqual(publicPayload);
		expect(steeringSessionPayload(session, "ACTIVE")).toEqual({ ...publicPayload, previous_state: "ACTIVE" });
		expectNoPrivateFields(steeringSessionPayload(session, "ACTIVE"));
	});

	test("the actual transition producer ignores private snapshot fields and arbitrary acknowledgement extras", () => {
		for (const state of ["CONTEXT_REFRESH", "PAUSED"] as const) {
			const event = steeringSessionEvent("omp", { ...session, state }, "ACTIVE", {
				...privateFields,
				directive_id: "steer-public-71",
				via: "steering_acknowledge",
			});
			expect(event.kind).toBe(state === "PAUSED" ? "warning" : "note");
			expect(event.session_id).toBe(session.session_id);
			expect(event.repo).toBe(session.repo_id);
			expect(event.payload).toEqual({
				...publicPayload,
				state,
				previous_state: "ACTIVE",
				directive_id: "steer-public-71",
				via: "steering_acknowledge",
			});
			const stored = normalizeEvent(event, null);
			expect(stored.payload).toEqual(defined(event.payload, "transition event payload"));
			expectNoPrivateFields(stored);
		}
	});

	test("unknown transition extras cannot overwrite public metadata or become a via marker", () => {
		const event = steeringSessionEvent("omp", session, undefined, {
			...privateFields,
			action: "private-action-marker-71",
			session_id: "private-target-marker-71",
			repo_id: "private/repo",
			state: "PAUSED",
			updated_at: "private-time-marker-71",
			non_blocking: false,
			via: "PRIVATE_NESTED_MARKER_71",
			directive_id: { body: privateFields.body },
		});
		expect(event.payload).toEqual(publicPayload);
		expectNoPrivateFields(normalizeEvent(event, null));
	});

	test("the queued wake event omits command action, priority, body, counts and nested extras", () => {
		const directive = {
			id: "steer-public-71",
			targetSessionId: session.session_id,
			action: "pause" as const,
			priority: "high" as const,
			...privateFields,
		};
		const event = steeringQueuedEvent(directive);
		expect(event.payload).toEqual({
			action: "steering.queued",
			directive_id: directive.id,
			session_id: session.session_id,
			non_blocking: true,
		});
		const stored = normalizeEvent(event, null);
		expect(stored.payload).toEqual(defined(event.payload, "queued event payload"));
		expect(stored.payload).not.toHaveProperty("priority");
		expect(stored.payload).not.toHaveProperty("directive_action");
		expectNoPrivateFields(stored);
	});
});

describe("historical event payload compatibility", () => {
	test("generic historical append does not retroactively apply the new live-producer allowlist", () => {
		const payload = {
			action: "docs.steering",
			steering: "historically-published-direction-71",
			planning_hash: "d4".repeat(32),
			directive_count: 7,
			nested: { body: "historically-published-body-71" },
		};
		const stored = normalizeEvent({
			surface: "omp",
			kind: "note",
			session_id: "historical-session-71",
			summary: "historical caller-controlled payload",
			payload,
		}, null);
		expect(stored.session_id).toBe("historical-session-71");
		expect(stored.payload).toEqual(payload);
	});
});

describe("chain leaves and the anchored head (D73-02, D73-03)", () => {
	const H10 = Date.UTC(2026, 8, 26, 10);
	const hashOf = (text: string): string => sha256Hex(text);
	const leaf = (seq: number, eventId: string, hash: string = hashOf(eventId)): StoredLeaf => ({
		graph_id: "graph-a",
		session_id: "s",
		seq,
		event_id: eventId,
		hash,
	});
	const link = (id: string, prev: string | null = null): ChainLink => ({ id, hash: hashOf(id), storedHash: hashOf(id), prev });
	const headOf = (stored: StoredLeaf[]) => {
		const head = headRecordsFromLeaves(stored, H10)?.[0];
		if (head === undefined) throw new Error("the leaves form no head");
		return head;
	};

	const ids = ["evt_1", "evt_2", "evt_3", "evt_4"];
	const leaves = ids.map((id, seq) => leaf(seq, id));
	const head = headOf(leaves);
	const intact = ids.map((id) => link(id));

	test("an intact chain agrees with its anchored head", () => {
		expect(compareToAnchoredHead(intact, leaves, head)).toEqual({ ok: true });
	});

	test("changing any stored event id changes the leaves root, so the leaves no longer reproduce the head", () => {
		for (const seq of [0, 1, 2]) {
			const forged = leaves.map((stored) => (stored.seq === seq ? { ...stored, event_id: "evt_forged" } : stored));
			expect(headOf(forged).leavesRootHex).not.toBe(head.leavesRootHex);
			expect(compareToAnchoredHead(intact, forged, head)).toMatchObject({ ok: false, kind: "stored-leaves-mismatch" });
		}
	});

	test("a deleted middle event is first-missing at the deleted id", () => {
		const without = intact.filter((event) => event.id !== "evt_2");
		expect(compareToAnchoredHead(without, leaves, head)).toEqual({ ok: false, kind: "first-missing", eventId: "evt_2" });
	});

	test("a truncated tail is first-missing at the first absent event", () => {
		const truncated = intact.filter((event) => event.id !== "evt_3" && event.id !== "evt_4");
		expect(compareToAnchoredHead(truncated, leaves, head)).toEqual({ ok: false, kind: "first-missing", eventId: "evt_3" });
	});

	test("an edited payload is first-differing at the edited event", () => {
		const edited = intact.map((event) => (event.id === "evt_2" ? { ...event, hash: hashOf("evt_2 edited") } : event));
		expect(compareToAnchoredHead(edited, leaves, head)).toEqual({ ok: false, kind: "first-differing", eventId: "evt_2" });
	});

	test("a row whose stored hash no longer matches its content is first-differing at that row", () => {
		const rewritten = intact.map((event) => (event.id === "evt_3" ? { ...event, storedHash: hashOf("evt_3 rewritten") } : event));
		expect(compareToAnchoredHead(rewritten, leaves, head)).toEqual({ ok: false, kind: "first-differing", eventId: "evt_3" });
	});

	test("an event past the stored end is first-differing", () => {
		const extended = [...intact, link("evt_5", hashOf("evt_4"))];
		expect(compareToAnchoredHead(extended, leaves, head)).toEqual({ ok: false, kind: "first-differing", eventId: "evt_5" });
	});

	test("two rows under one id are first-differing at that id", () => {
		expect(compareToAnchoredHead([...intact, link("evt_2")], leaves, head)).toEqual({ ok: false, kind: "first-differing", eventId: "evt_2" });
	});

	test("in a later-hour slice a middle payload edit names that event, not an intact successor", () => {
		// evt_a0 sorts before evt_m1 and its prev points at the edited event's old hash: an order built from changed hashes would start there.
		const sliceLeaves = [leaf(0, "evt_m1"), leaf(1, "evt_m2"), leaf(2, "evt_a0")];
		const sliceHead = headOf(sliceLeaves);
		const sliceEvents: ChainLink[] = [
			{ id: "evt_m1", hash: hashOf("evt_m1"), storedHash: hashOf("evt_m1"), prev: hashOf("previous hour") },
			{ id: "evt_m2", hash: hashOf("evt_m2 edited"), storedHash: hashOf("evt_m2"), prev: hashOf("evt_m1") },
			{ id: "evt_a0", hash: hashOf("evt_a0"), storedHash: hashOf("evt_a0"), prev: hashOf("evt_m2") },
		];
		expect(compareToAnchoredHead(sliceEvents, sliceLeaves, sliceHead)).toEqual({ ok: false, kind: "first-differing", eventId: "evt_m2" });
	});

	test("a leaf with an empty event id is no head and does not throw", () => {
		const blank = leaves.map((stored) => (stored.seq === 3 ? { ...stored, event_id: "" } : stored));
		expect(() => headRecordsFromLeaves(blank, H10)).not.toThrow();
		expect(headRecordsFromLeaves(blank, H10)).toBeNull();
		expect(compareToAnchoredHead(intact, blank, head)).toMatchObject({ ok: false, kind: "stored-leaves-mismatch" });
	});
});

describe("envelope v1: validation", () => {
	test("a well-formed envelope passes through untouched", () => {
		const checked = checkEnvelope({ ...base, dataset: "main", seq: 3, doc_id: "doc_abc123" });
		expect(checked.ok).toBe(true);
		if (checked.ok) expect(checked.input).toEqual({ ...base, dataset: "main", seq: 3, doc_id: "doc_abc123" });
	});

	test("malformed envelopes are refused with the structured reason, never thrown", () => {
		const cases: Array<[unknown, string]> = [
			[null, "event must be an object"],
			[[], "event must be an object"],
			["nope", "event must be an object"],
			[{ ...base, surface: "nope" }, "unknown surface: nope"],
			[{ ...base, kind: "nope" }, "unknown kind: nope"],
			[{ ...base, summary: "" }, "summary is required"],
			[{ ...base, ts: "not-a-time" }, "invalid ts: not-a-time"],
			[{ ...base, seq: Number.NaN }, "seq must be a finite number when given"],
			[{ ...base, step: "3" }, "step must be a finite number when given"],
			[{ ...base, dataset: 7 }, "dataset must be a string when given"],
			[{ ...base, doc_id: "short" }, "doc_id must be 8-128 characters from A-Z a-z 0-9 . _ : - when given"],
			[{ ...base, actor: "robot" }, "unknown actor: robot"],
			[{ ...base, idempotency_key: 7 }, "idempotency_key must be a string"],
			[{ ...base, payload: "flat" }, "payload must be an object when given"],
		];
		for (const [value, reason] of cases) {
			let checked: EnvelopeCheck | undefined;
			expect(() => (checked = checkEnvelope(value))).not.toThrow();
			expect(checked).toEqual({ ok: false, reason });
		}
	});

	test("the refusal reasons are the texts normalizeEvent throws", () => {
		for (const value of [{ ...base, surface: "nope" }, { ...base, kind: "nope" }, { ...base, summary: "" }]) {
			const checked = checkEnvelope(value);
			expect(checked.ok).toBe(false);
			if (!checked.ok) expect(() => normalizeEvent(value as EventInput, null)).toThrow(checked.reason);
		}
	});
});

describe("envelope v1: idempotency key", () => {
	test("an explicit key wins; doc_id:seq fills in; otherwise null", () => {
		expect(envelopeIdempotencyKey({ idempotency_key: "key_12345", doc_id: "doc_abc123", seq: 2 })).toBe("key_12345");
		expect(envelopeIdempotencyKey({ doc_id: "doc_abc123", seq: 2 })).toBe("doc_abc123:2");
		expect(envelopeIdempotencyKey({ doc_id: "doc_abc123", seq: 2.9 })).toBe("doc_abc123:2");
		expect(envelopeIdempotencyKey({ doc_id: "doc_abc123" })).toBeNull();
		expect(envelopeIdempotencyKey({ seq: 2 })).toBeNull();
		expect(envelopeIdempotencyKey({})).toBeNull();
	});

	test("a replay of the same doc_id and seq shares the key, so the second write is a no-op", () => {
		const first = envelopeIdempotencyKey({ doc_id: "doc_rep123", seq: 9 });
		const replay = envelopeIdempotencyKey({ doc_id: "doc_rep123", seq: 9, idempotency_key: undefined });
		expect(first).toBe(replay);
		expect(envelopeIdempotencyKey({ doc_id: "doc_rep123", seq: 10 })).not.toBe(first);
	});
});

describe("envelope v1: stored fields", () => {
	test("dataset is redacted and capped like repo; seq truncates; arrived_ts is server-stamped", () => {
		const before = Date.now();
		const event = normalizeEvent({ ...base, dataset: "main", seq: 4.7, ts: "2020-01-01T00:00:00.000Z" }, null);
		expect(event.dataset).toBe("main");
		expect(event.seq).toBe(4);
		const arrived = Date.parse(event.arrived_ts ?? "");
		expect(Number.isNaN(arrived)).toBe(false);
		expect(arrived).toBeGreaterThanOrEqual(before);
		// The stamp is the server's clock, not the collector's `ts`.
		expect(event.arrived_ts).not.toBe("2020-01-01T00:00:00.000Z");

		const dirty = normalizeEvent({ ...base, dataset: "sk-ant-000000000000000000000000000000000000000000", seq: Number.NaN }, null);
		expect(dirty.dataset).toBe(REDACTED);
		expect(dirty.seq).toBeNull();
	});

	test("a stored line from before the envelope parses with the new fields absent-as-null", () => {
		const event = normalizeEvent(base, null);
		const { dataset: _droppedDataset, seq: _droppedSeq, arrived_ts: _droppedArrived, ...oldLine } = JSON.parse(JSON.stringify(event)) as Record<string, unknown>;
		const parsed = parseStoredLine(JSON.stringify(oldLine), StoredEvent);
		expect(parsed).not.toBeNull();
		expect(parsed).toMatchObject({ dataset: null, seq: null, arrived_ts: null });
	});

	test("a stored line carrying the envelope round-trips its values", () => {
		const event = normalizeEvent({ ...base, dataset: "main", seq: 12 }, null);
		const parsed = parseStoredLine(JSON.stringify(event), StoredEvent);
		expect(parsed?.dataset).toBe("main");
		expect(parsed?.seq).toBe(12);
		expect(parsed?.arrived_ts).toBe(event.arrived_ts);
	});
});

describe("envelope v1: out-of-order and fork", () => {
	test("an arrival older than the tip is accepted and flagged late; the write path never reorders", () => {
		const tip = "2026-11-01T00:00:00.000Z";
		expect(isLateArrival("2026-10-01T00:00:00.000Z", tip)).toBe(true);
		expect(isLateArrival(tip, tip)).toBe(false);
		expect(isLateArrival("2026-12-01T00:00:00.000Z", tip)).toBe(false);
		expect(isLateArrival("2026-10-01T00:00:00.000Z", null)).toBe(false);
		expect(isLateArrival("not-a-time", tip)).toBe(false);
		// Acceptance: the event still normalises — lateness is a read-time flag.
		expect(normalizeEvent({ ...base, ts: "2026-10-01T00:00:00.000Z" }, "prev-hash").ts).toBe("2026-10-01T00:00:00.000Z");
	});

	test("a fork keeps both branches and flags the second claimant", () => {
		const a = normalizeEvent({ ...base, summary: "branch a" }, null);
		const b = normalizeEvent({ ...base, summary: "branch b", seq: 1 }, a.hash);
		const c = normalizeEvent({ ...base, summary: "branch c", seq: 2 }, a.hash);
		const rows = [a, b, c];
		expect(detectForks(rows)).toEqual([c]);
		// Both branches are kept: nothing is removed or rewritten.
		expect(rows).toHaveLength(3);
		expect(inChainOrder(rows)).toHaveLength(3);
		expect(detectForks([a, b])).toEqual([]);
	});

	test("fork resolution is a new event naming the fork, never a mutation", () => {
		const a = normalizeEvent({ ...base, summary: "branch a" }, null);
		const b = normalizeEvent({ ...base, summary: "branch b", seq: 1 }, a.hash);
		const resolution = normalizeEvent(
			{ ...base, kind: "note", summary: "fork resolved", payload: { fork_hashes: [b.hash], resolves: a.hash } },
			b.hash,
		);
		expect(a.hash).not.toBe(resolution.hash);
		expect(b.hash).not.toBe(resolution.hash);
		expect(resolution.payload["fork_hashes"] as string[]).toEqual([b.hash]);
	});
});
