import { describe, expect, test } from "bun:test";
import {
	canonicalJson,
	type ChainLink,
	compareToAnchoredHead,
	headRecordsFromLeaves,
	eventHash,
	inChainOrder,
	InvalidEventError,
	LOOP_TRANSITION_ACTION,
	LoopTransitionRefusal,
	loopTransitionOrdering,
	normalizeEvent,
	normalizeIdentifier,
	sha256Hex,
	type SteeringSession,
	steeringSessionPayload,
	type StoredLeaf,
	verifyChain,
	typedFieldsOf,
	TYPED_FIELDS_MARKER,
} from "./event.ts";
import { rowToEvent } from "./service.ts";
import { DeadLetterStore, EventBuffer } from "./event-buffer.ts";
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
describe("loop.transition ingest (GSPL Phase 1, U2)", () => {
	const transitionPayload = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
		action: LOOP_TRANSITION_ACTION,
		graph_id: "ut-mz3k1q-8a1f2c3d",
		node_id: "n2",
		phase: "execute",
		from_state: "started",
		to_state: "started_review",
		correlation_id: "corr-1",
		actor: "agent",
		evidence_refs: ["evt_abc"],
		idempotency_key: "loop-key-01",
		wall_ts: "2026-09-01T00:00:00.000Z",
		seq: 3,
		schema_version: 1,
		...overrides,
	});
	const transitionInput = (overrides: Record<string, unknown> = {}): EventInput => ({
		...base,
		kind: "note",
		summary: "loop transition n2 started -> started_review",
		payload: transitionPayload(),
		...overrides,
	});

	test("a valid emitted transition is accepted with the marker absent", () => {
		const event = normalizeEvent(transitionInput(), null);
		expect(event.kind).toBe("note");
		expect(event.payload.action).toBe(LOOP_TRANSITION_ACTION);
		expect(event.payload.inferred).toBeUndefined();
		expect(event.payload.phase).toBe("execute");
		expect(event.payload.seq).toBe(3);
		expect(event.graph_id).toBe("ut-mz3k1q-8a1f2c3d");
		expect(event.node_id).toBe("n2");
		expect(event.hash).toMatch(/^[0-9a-f]{64}$/);
	});

	test("a valid inferred transition is accepted with the marker preserved", () => {
		const event = normalizeEvent(transitionInput({ payload: transitionPayload({ inferred: true }) }), null);
		expect(event.payload.inferred).toBe(true);
	});

	test("a ship-phase transition is accepted", () => {
		const event = normalizeEvent(transitionInput({ payload: transitionPayload({ phase: "ship" }) }), null);
		expect(event.payload.phase).toBe("ship");
		expect(event.hash).toMatch(/^[0-9a-f]{64}$/);
	});

	test("a malformed transition is refused and nothing is written", () => {
		const stored: SubstrateEvent[] = [];
		const emit = (input: EventInput): void => {
			stored.push(normalizeEvent(input, stored.at(-1)?.hash ?? null));
		};
		const { node_id: _dropped, ...withoutNode } = transitionPayload();
		expect(() => emit(transitionInput({ payload: withoutNode }))).toThrow(InvalidEventError);
		expect(() => emit(transitionInput({ payload: transitionPayload({ phase: "bogus" }) }))).toThrow(InvalidEventError);
		expect(() => emit(transitionInput({ payload: transitionPayload({ seq: -1 }) }))).toThrow(InvalidEventError);
		expect(stored).toHaveLength(0);
	});

	test("an unknown schema_version is refused typed", () => {
		let error: unknown;
		try {
			normalizeEvent(transitionInput({ payload: transitionPayload({ schema_version: 999 }) }), null);
		} catch (caught) {
			error = caught;
		}
		expect(error).toBeInstanceOf(InvalidEventError);
		expect(error).toBeInstanceOf(LoopTransitionRefusal);
		expect((error as LoopTransitionRefusal).rule).toBe("bad_schema_version");
		expect((error as LoopTransitionRefusal).path).toBe("schema_version");
	});
});

describe("loop.transition ordering through EventBuffer.applyTransition (GSPL Phase 1, U3 wiring)", () => {
	const transitionPayload = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
		action: LOOP_TRANSITION_ACTION,
		graph_id: "ut-mz3k1q-8a1f2c3d",
		node_id: "n2",
		phase: "plan",
		from_state: "discuss",
		to_state: "planned",
		correlation_id: "corr-1",
		actor: "agent",
		evidence_refs: ["evt_abc"],
		idempotency_key: "loop-key-01",
		wall_ts: "2026-09-01T00:00:00.000Z",
		seq: 1,
		schema_version: 1,
		...overrides,
	});
	const transitionInput = (overrides: Record<string, unknown> = {}): EventInput => ({
		...base,
		kind: "note",
		summary: "loop transition n2 discuss -> planned",
		payload: transitionPayload(),
		...overrides,
	});

	/**
	 * The composed flow the emit path runs: parse the caller's JSON, normalize
	 * (validate + chain) on the single ingest path, extract the ordering tuple,
	 * and pass the storage effect through `applyTransition`. The effect is the
	 * store; it runs only for applied deliveries.
	 */
	const deliver = (stored: SubstrateEvent[], buffer: EventBuffer, overrides: Record<string, unknown> = {}) => {
		const parsed = JSON.parse(JSON.stringify(transitionInput({ payload: transitionPayload(overrides) }))) as EventInput;
		const event = normalizeEvent(parsed, stored.at(-1)?.hash ?? null);
		const ordering = loopTransitionOrdering(event);
		if (ordering === null) throw new Error("transition event carried no ordering tuple");
		return buffer.applyTransition(ordering.graphId, ordering.seq, ordering.idempotencyKey, () => {
			stored.push(event);
			return event;
		});
	};
	const freshBuffer = () => new EventBuffer({ deadLetters: new DeadLetterStore() });

	test("in-order transitions are applied and the frontier advances", () => {
		const buffer = freshBuffer();
		const stored: SubstrateEvent[] = [];
		expect(deliver(stored, buffer, { seq: 1, idempotency_key: "loop-key-01" }).status).toBe("applied");
		expect(deliver(stored, buffer, { seq: 2, idempotency_key: "loop-key-02" }).status).toBe("applied");
		expect(deliver(stored, buffer, { seq: 3, idempotency_key: "loop-key-03" }).status).toBe("applied");
		expect(stored).toHaveLength(3);
		expect(buffer.lastSeqOf("ut-mz3k1q-8a1f2c3d")).toBe(3);
		expect(buffer.getGaps("ut-mz3k1q-8a1f2c3d")).toEqual([]);
	});

	test("a duplicate idempotency key no-ops without re-running the effect", () => {
		const buffer = freshBuffer();
		const stored: SubstrateEvent[] = [];
		expect(deliver(stored, buffer, { seq: 1, idempotency_key: "loop-key-01" }).status).toBe("applied");
		const replayed = deliver(stored, buffer, { seq: 1, idempotency_key: "loop-key-01" });
		expect(replayed.status).toBe("duplicate");
		expect(stored).toHaveLength(1);
		expect(buffer.lastSeqOf("ut-mz3k1q-8a1f2c3d")).toBe(1);
	});

	test("a gapped seq is flagged, not stored, and drains once the missing seq lands", () => {
		const buffer = freshBuffer();
		const stored: SubstrateEvent[] = [];
		expect(deliver(stored, buffer, { seq: 1, idempotency_key: "loop-key-01" }).status).toBe("applied");
		const gapped = deliver(stored, buffer, { seq: 3, idempotency_key: "loop-key-03" });
		expect(gapped.status).toBe("gapped");
		expect(stored).toHaveLength(1);
		const gaps = buffer.getGaps("ut-mz3k1q-8a1f2c3d");
		expect(gaps).toHaveLength(1);
		expect(gaps[0]?.kind).toBe("gap");
		expect(gaps[0]?.missing).toEqual([2]);
		expect(deliver(stored, buffer, { seq: 2, idempotency_key: "loop-key-02" }).status).toBe("applied");
		expect(stored).toHaveLength(3);
		expect(buffer.lastSeqOf("ut-mz3k1q-8a1f2c3d")).toBe(3);
	});

	test("a ship-phase transition flows through the same ordering gate", () => {
		const buffer = freshBuffer();
		const stored: SubstrateEvent[] = [];
		expect(deliver(stored, buffer, { phase: "ship", seq: 1, idempotency_key: "loop-key-01" }).status).toBe("applied");
		expect(stored[0]?.payload.phase).toBe("ship");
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

describe("event contract v2 typed fields (Phase 1)", () => {
	const typedBase = { surface: "omp" as const, kind: "note" as const, summary: "typed field probe", session_id: "s1" };
	const typedInput = {
		...typedBase,
		graph_id: "g1",
		node_id: "g1/execute",
		payload: { action: "gate.assessment", outcome: "passed", item: "task-7", phase: "execute", parent_node_id: "g1/phase" },
	};

	test("promotion derives fields from the payload and stamps the marker", () => {
		const event = normalizeEvent(typedInput, null, undefined, { typedFields: true });
		expect(event.action).toBe("gate.assessment");
		expect(event.outcome).toBe("passed");
		expect(event.item).toBe("task-7");
		expect(event.phase_id).toBe("execute");
		expect(event.parent_node_id).toBe("g1/phase");
		expect(event.trace_id).toBe("g1");
		expect(event.span_id).toBe("g1/execute");
		expect(event.payload[TYPED_FIELDS_MARKER]).toBe(true);
		expect(event.payload["action"]).toBe("gate.assessment");
	});

	test("explicit input fields win and are written back into the payload", () => {
		const event = normalizeEvent({ ...typedInput, action: "loop.transition", trace_id: "trace-9" }, null, undefined, { typedFields: true });
		expect(event.action).toBe("loop.transition");
		expect(event.trace_id).toBe("trace-9");
		expect(event.payload["action"]).toBe("loop.transition");
	});

	test("off by default: no fields, no marker", () => {
		const event = normalizeEvent(typedInput, null);
		expect(event.action).toBeUndefined();
		expect(event.payload[TYPED_FIELDS_MARKER]).toBeUndefined();
	});

	test("non-strings are omitted and long values are bounded", () => {
		const event = normalizeEvent({ ...typedBase, payload: { action: 42, outcome: "x".repeat(200) } }, null, undefined, { typedFields: true });
		expect(event.action).toBeUndefined();
		expect(event.outcome).toHaveLength(64);
		// Bounding applies to the typed field only: the payload value consumers read is not truncated by promotion.
		expect(String(event.payload.outcome)).toHaveLength(200);
	});

	test("typedFieldsOf is the shared derivation", () => {
		expect(typedFieldsOf({ action: "a.b", phase: "verify" }, {}, "g", "n")).toEqual({ action: "a.b", phase_id: "verify", trace_id: "g", span_id: "n" });
	});

	const rowOf = (event: ReturnType<typeof normalizeEvent>) => ({
		id: event.id,
		ts: new Date(event.ts).getTime(),
		surface: event.surface,
		session_id: event.session_id,
		graph_id: event.graph_id,
		node_id: event.node_id,
		linear_identifier: event.linear_identifier,
		step: event.step,
		repo: event.repo,
		branch: event.branch,
		actor: event.actor,
		kind: event.kind,
		summary: event.summary,
		payload: JSON.stringify(event.payload),
		hash: event.hash,
		prev: event.prev,
	});

	test("a promoted event round-trips through rowToEvent with its hash intact", () => {
		const event = normalizeEvent(typedInput, null, undefined, { typedFields: true });
		const restored = rowToEvent(rowOf(event));
		expect(restored.action).toBe("gate.assessment");
		expect(restored.trace_id).toBe("g1");
		const { hash, ...rest } = restored;
		expect(eventHash(rest)).toBe(hash);
	});

	test("a legacy event (no marker) reads with no typed fields and its hash verifies", () => {
		const event = normalizeEvent(typedInput, null);
		const restored = rowToEvent(rowOf(event));
		expect(restored.action).toBeUndefined();
		expect(restored.trace_id).toBeUndefined();
		const { hash, ...rest } = restored;
		expect(eventHash(rest)).toBe(hash);
	});

	test("a caller-supplied marker is stripped when promotion is off, so its hash verifies", () => {
		const event = normalizeEvent({ ...typedInput, payload: { ...typedInput.payload, [TYPED_FIELDS_MARKER]: true } }, null);
		expect(event.payload[TYPED_FIELDS_MARKER]).toBeUndefined();
		expect(event.action).toBeUndefined();
		expect(event.trace_id).toBeUndefined();
		const restored = rowToEvent(rowOf(event));
		expect(restored.trace_id).toBeUndefined();
		const { hash, ...rest } = restored;
		expect(eventHash(rest)).toBe(hash);
	});

	test("a pre-existing marker-bearing row hashed without typed fields reads with no typed fields", () => {
		const plain = normalizeEvent(typedInput, null);
		const forged: SubstrateEvent = { ...plain, payload: { ...plain.payload, [TYPED_FIELDS_MARKER]: true } };
		const { hash: _plainHash, ...plainRest } = forged;
		const stored: SubstrateEvent = { ...forged, hash: eventHash(plainRest) };
		const restored = rowToEvent(rowOf(stored));
		expect(restored.action).toBeUndefined();
		expect(restored.trace_id).toBeUndefined();
		const { hash, ...rest } = restored;
		expect(eventHash(rest)).toBe(hash);
	});

	test("empty or non-string higher-precedence candidates fall through to valid fallbacks", () => {
		expect(typedFieldsOf({ action: "payload.act", trace_id: 123, phase_id: "", phase: "verify" }, { action: "", trace_id: "" }, "g", "n")).toEqual({
			action: "payload.act",
			phase_id: "verify",
			trace_id: "g",
			span_id: "n",
		});
	});

	test("a marker-bearing row whose stored hash matches neither shape reads plain so verifyChain reports it", () => {
		const event = normalizeEvent(typedInput, null, undefined, { typedFields: true });
		// A reprojection that returns graph_id differently changes the trace_id fallback derivation.
		const restored = rowToEvent({ ...rowOf(event), graph_id: " g1 " });
		expect(restored.action).toBeUndefined();
		// F-2: distinct from a plain-forged row (which verifies): here verifyChain reports the hash mismatch.
		const result = verifyChain([restored]);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toContain("hash");
	});

	test("typed values are trimmed before storing, for explicit, payload and fallback candidates alike (F-3)", () => {
		expect(typedFieldsOf({ action: " x " }, { outcome: " y " }, " g ", " n ")).toEqual({ action: "x", outcome: "y", trace_id: "g", span_id: "n" });
		const event = normalizeEvent({ ...typedInput, action: " act.a " }, null, undefined, { typedFields: true });
		expect(event.action).toBe("act.a");
	});

	test("a non-plain-record payload is never rewritten with marker/writeback, on either branch (F-4/F-5)", () => {
		// (null never reaches the guard: normalizePayload maps it to {} upstream, a plain record.)
		for (const payload of [[1, 2], "raw"] as unknown[]) {
			const on = normalizeEvent({ ...typedBase, payload: payload as never }, null, undefined, { typedFields: true });
			expect(on.payload).toEqual(payload);
			expect(on.action).toBeUndefined();
			const off = normalizeEvent({ ...typedBase, payload: payload as never }, null);
			expect(off.payload).toEqual(payload);
		}
	});

	test("a whitespace-only explicit field does not win or truncate the payload value", () => {
		const event = normalizeEvent({ ...typedBase, outcome: "   ", payload: { outcome: "x".repeat(200) } }, null, undefined, { typedFields: true });
		expect(event.outcome).toHaveLength(64);
		expect(String(event.payload.outcome)).toHaveLength(200);
	});

	test("deterministic ids use cleaned explicit fields: beyond-bound, redacted-portion and empty differences collapse", () => {
		const at = "2026-12-20T00:00:00.000Z";
		const opts = { deterministicId: true, typedFields: true } as const;
		const baseInput = { ...typedInput, ts: at };
		const long = (tail: string) => normalizeEvent({ ...baseInput, outcome: `${"y".repeat(64)}${tail}` }, null, undefined, opts);
		expect(long("a").id).toBe(long("b").id);
		expect(normalizeEvent({ ...baseInput, action: "token=secret-one-value" }, null, undefined, opts).id).toBe(
			normalizeEvent({ ...baseInput, action: "token=secret-two-value" }, null, undefined, opts).id,
		);
		expect(normalizeEvent({ ...baseInput, action: "" }, null, undefined, opts).id).toBe(normalizeEvent(baseInput, null, undefined, opts).id);
	});

	test("stripping the marker and typed fields and recomputing one hash breaks the chain at the next event", () => {
		const first = normalizeEvent(typedInput, null, undefined, { typedFields: true });
		const second = normalizeEvent({ ...typedBase, summary: "next" }, first.hash);
		const { hash: _h, action: _a, outcome: _o, item: _i, phase_id: _p, parent_node_id: _pn, trace_id: _t, span_id: _s, ...rest } = first;
		const strippedPayload = { ...first.payload };
		delete strippedPayload[TYPED_FIELDS_MARKER];
		const strippedRest = { ...rest, payload: strippedPayload };
		const stripped: SubstrateEvent = { ...strippedRest, hash: eventHash(strippedRest) };
		expect(verifyChain([stripped, second]).ok).toBe(false);
	});

	test("deterministic ids are stable across the typedFields toggle only when no explicit typed fields are sent (F-1/F-8)", () => {
		const at = "2026-12-20T00:00:00.000Z";
		// Fallback-only trace/span (from graph/node) never enter the id: on and off agree, at the pre-v2 id.
		const onFallback = normalizeEvent({ ...typedInput, ts: at }, null, undefined, { deterministicId: true, typedFields: true });
		const offFallback = normalizeEvent({ ...typedInput, ts: at }, null, undefined, { deterministicId: true });
		expect(onFallback.id).toBe(offFallback.id);
		// F-1: with an explicit field, off ignores it exactly as pre-v2 (byte-identical off path), so on != off;
		// the off id equals the id of the same input with the explicit field absent.
		const on = normalizeEvent({ ...typedInput, ts: at, action: "act.a" }, null, undefined, { deterministicId: true, typedFields: true });
		const off = normalizeEvent({ ...typedInput, ts: at, action: "act.a" }, null, undefined, { deterministicId: true });
		expect(on.id).not.toBe(off.id);
		expect(off.id).toBe(offFallback.id);
	});

	test("a single-event (leaf) typed row stripped and rehashed passes local verifyChain — pinned limitation (F-7)", () => {
		const first = normalizeEvent(typedInput, null, undefined, { typedFields: true });
		const { hash: _h, action: _a, outcome: _o, item: _i, phase_id: _p, parent_node_id: _pn, trace_id: _t, span_id: _s, ...rest } = first;
		const strippedPayload = { ...first.payload };
		delete strippedPayload[TYPED_FIELDS_MARKER];
		const strippedRest = { ...rest, payload: strippedPayload };
		const stripped: SubstrateEvent = { ...strippedRest, hash: eventHash(strippedRest) };
		// No successor `prev` and no anchor in this check: detection needs the next event or an external anchor.
		expect(verifyChain([stripped])).toEqual({ ok: true });
	});

	test("deterministic ids differ when explicit typed fields differ under promotion", () => {
		const at = "2026-12-20T00:00:00.000Z";
		const opts = { deterministicId: true, typedFields: true } as const;
		const a = normalizeEvent({ ...typedInput, ts: at, action: "act.a", trace_id: "t-a" }, null, undefined, opts);
		const b = normalizeEvent({ ...typedInput, ts: at, action: "act.b", trace_id: "t-a" }, null, undefined, opts);
		const c = normalizeEvent({ ...typedInput, ts: at, action: "act.a", trace_id: "t-b" }, null, undefined, opts);
		expect(a.id).not.toBe(b.id);
		expect(a.id).not.toBe(c.id);
		expect(a.hash).not.toBe(b.hash);
	});
});
