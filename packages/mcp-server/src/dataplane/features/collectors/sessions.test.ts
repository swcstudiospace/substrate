/** Acceptance of CF-COLLECTORS-05 to 08. */
import { expect, test } from "bun:test";
import { parseManifest, SourceLease, submitManifest } from "../../../../../collectors/src/plane.ts";
import { withoutSuppressed } from "./index.ts";
import { grok, muse, omp, operator, planeOf, setup, type Setup } from "./testkit.ts";

async function watched(s: Setup) {
	const lease = new SourceLease(planeOf(s, omp), "h1", "herdr", "sock");
	await lease.tick();
	s.ledger.push(s.event("omp", { kind: "session.start", session_id: "herdr:t1:x", payload: { runtime: "herdr", host: "h1", reporter: "omp" } }));
	const made = await s.harness.create(omp, "CF-COLLECTORS-05", { host: "h1", collector: "herdr", instanceId: lease.instanceId, sessionId: "herdr:t1:x" });
	if (!made.ok) throw new Error(made.error);
	const snapshot = async () => {
		s.time.advance(5);
		await lease.tick();
		await s.harness.observe(s.event("omp", { payload: { action: "collector.session.snapshot", host: "h1", collector: "herdr", instanceId: lease.instanceId, sessions: [] } }));
	};
	const ends = async () => {
		const answer = await s.harness.query(operator, "CF-COLLECTORS-06", "events", { sessionId: "herdr:t1:x" });
		return answer.ok ? (answer.result as { events: { kind: string; payload: { reconciled?: boolean } }[] }).events.filter((event) => event.kind === "session.end") : [];
	};
	const state = async () => (await s.harness.features.get("CF-COLLECTORS-05", "herdr:t1:x"))?.state;
	return { snapshot, ends, state };
}

test("Given the herdr state file is lost while a pane exits, when the next snapshots omit that session, then one session.end marked reconciled is appended.", async () => {
	const s = setup();
	const { snapshot, ends, state } = await watched(s);
	await snapshot();
	expect(await state()).toBe("suspect");
	await snapshot();
	await snapshot();
	expect(await state()).toBe("closed");
	expect((await ends()).map((event) => event.payload.reconciled)).toEqual([true]);
});

test("Given the real session.end arrives during the sweep, when both race, then only one end is recorded.", async () => {
	const s = setup();
	const { snapshot, ends, state } = await watched(s);
	await snapshot();
	await snapshot();
	await Promise.all([s.harness.observe(s.event("omp", { kind: "session.end", session_id: "herdr:t1:x" })), snapshot()]);
	expect(await state()).toBe("ended");
	expect(await ends()).toHaveLength(1);
});

const inTree = (s: Setup, session: string) => s.event("grok-build", { session_id: session, repo: "acme/app", branch: "main" });

test("Given one herdr session and one grok session overlap in one worktree, when the sweep runs, then they are linked and a session query returns both event sets.", async () => {
	const s = setup();
	s.ledger.push(inTree(s, "herdr:t1:x"), inTree(s, "native-1"));
	await s.harness.sweep();
	const link = await s.harness.features.get("CF-COLLECTORS-06", "herdr:t1:x|native-1");
	expect(link?.state).toBe("linked");
	const answer = await s.harness.query(grok, "CF-COLLECTORS-06", "events", { sessionId: "native-1" });
	const sessions = answer.ok ? (answer.result as { events: { session_id: string }[] }).events.map((event) => event.session_id) : [];
	expect(new Set(sessions)).toEqual(new Set(["herdr:t1:x", "native-1"]));
});

test("Given two native sessions overlap the same pane, when the sweep runs, then nothing is linked automatically.", async () => {
	const s = setup();
	s.ledger.push(inTree(s, "herdr:t1:x"), inTree(s, "native-1"), inTree(s, "native-2"));
	await s.harness.sweep();
	expect((await s.harness.features.list("CF-COLLECTORS-06")).map((record) => record.state)).toEqual(["proposed", "proposed"]);
});

const sha = (digit: string) => digit.repeat(40);
const log = (digits: readonly string[]) => digits.map((digit) => `\0${sha(digit)}\0${"2026-01-09T12:00:00+00:00"}\0change ${digit}\n\nsrc/a.ts\n`).join("");
/** The commit events of one sha and where its gap record ended. */
async function commits(s: Setup, digit: string) {
	const record = await s.harness.features.get("CF-COLLECTORS-07", `acme/app|${sha(digit)}`);
	return { state: record?.state, found: s.ledger.filter((event) => event.kind === "commit" && sha(digit).startsWith(String(event.payload["sha"]))).length };
}

test("Given a branch updated by a merge, when the manifest is submitted, then the unlogged commits are backfilled once each.", async () => {
	const s = setup();
	await submitManifest(planeOf(s, muse), parseManifest(log(["a", "b"]), "acme/app", "main"), new Set());
	await s.harness.sweep();
	await s.harness.sweep();
	await s.harness.sweep();
	for (const digit of ["a", "b"]) {
		const record = await s.harness.features.get("CF-COLLECTORS-07", `acme/app|${sha(digit)}`);
		// Backfilled once: the next sweep leaves it there.
		expect(record).toMatchObject({ state: "backfilled", version: 3 });
	}
});

test("Given the post-commit hook delivers while backfill runs, when both race, then one commit event counts and the record ends present.", async () => {
	const s = setup();
	await submitManifest(planeOf(s, muse), parseManifest(log(["c"]), "acme/app", "main"), new Set());
	await s.harness.sweep();
	// The hook delivers after the backfill has started and before it looks at the ledger again.
	const backfill = s.harness.features.act("CF-COLLECTORS-07", `acme/app|${sha("c")}`, "backfill");
	s.ledger.push(s.event("cursor", { kind: "commit", repo: "acme/app", ts: "2026-01-09T12:00:00.000Z", payload: { sha: sha("c").slice(0, 7) } }));
	await backfill.catch(() => undefined);
	await s.harness.sweep();
	await s.harness.sweep();
	expect(await commits(s, "c")).toEqual({ state: "present", found: 1 });
});

const call = (s: Setup, id?: string) => s.event("grok-build", { kind: "tool.call", session_id: "s1", summary: "read", ts: "2026-01-09T23:00:00.000Z", payload: { tool: "read", ...(id === undefined ? {} : { tool_call_id: id }) } });

test("Given a grok backfill repeats logged lines, when the sweep runs, then the brief counts each call once and both rows remain.", async () => {
	const s = setup();
	s.ledger.push(call(s), call(s));
	await s.harness.sweep();
	expect((await s.harness.features.list("CF-COLLECTORS-08")).map((record) => record.state)).toEqual(["confirmed"]);
	expect(await withoutSuppressed(s.harness.features, s.ledger)).toHaveLength(1);
	expect(s.ledger).toHaveLength(2);
});

test("Given two real calls with different tool call ids in one millisecond, when compared, then they are marked distinct.", async () => {
	const s = setup();
	s.ledger.push(call(s, "one"), call(s, "two"));
	await s.harness.sweep();
	expect((await s.harness.features.list("CF-COLLECTORS-08")).map((record) => record.state)).toEqual(["distinct"]);
	expect(await withoutSuppressed(s.harness.features, s.ledger)).toHaveLength(2);
});

test("a surface cannot register, and so end, a session another surface's collector started", async () => {
	const s = setup();
	const lease = new SourceLease(planeOf(s, grok), "h1", "herdr", "mine");
	await lease.tick();
	s.ledger.push(s.event("omp", { kind: "session.start", session_id: "herdr:t1:x", payload: { runtime: "herdr", host: "h1", reporter: "omp" } }));
	s.time.advance(1);
	s.ledger.push(s.event("grok-build", { kind: "session.start", session_id: "herdr:t1:x", payload: { runtime: "herdr", host: "h1", reporter: "grok-build" } }));
	const made = await s.harness.create(grok, "CF-COLLECTORS-05", { host: "h1", collector: "herdr", instanceId: lease.instanceId, sessionId: "herdr:t1:x" });
	expect(made.ok).toBe(false);
});

test("a copy arriving after the group is confirmed, and a backfilled old line, are both suppressed", async () => {
	const s = setup();
	s.ledger.push(call(s), call(s));
	await s.harness.sweep();
	s.ledger.push(call(s));
	await s.harness.sweep();
	expect(await withoutSuppressed(s.harness.features, s.ledger)).toHaveLength(1);
	const old = () => s.event("grok-build", { kind: "tool.call", session_id: "s2", summary: "read", ts: "2026-01-02T00:00:00.000Z", payload: { tool: "read" } });
	const first = old();
	const copy = old();
	s.ledger.push(first, copy);
	await s.harness.observe(copy);
	expect(await withoutSuppressed(s.harness.features, [first, copy])).toHaveLength(1);
});
