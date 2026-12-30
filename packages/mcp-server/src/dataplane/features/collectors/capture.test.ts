/** Acceptance of CF-COLLECTORS-01 to 04. */
import { appendFileSync, mkdtempSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { guardedPass, resendRange, type PlaneDuties } from "../../../../../collectors/src/grok.ts";
import { installedCursorStop } from "../../../../../collectors/src/muse.ts";
import { flagSensitive, FormatDrift, httpPlane, SourceLease } from "../../../../../collectors/src/plane.ts";
import type { loadConfig } from "../../../config.ts";
import { actor, grok, grokFixture, muse, operator, omp, planeOf, setup, toolLine, type Setup } from "./testkit.ts";

let restore: (() => void) | null = null;
afterEach(() => {
	restore?.();
	restore = null;
});

const TS = "2026-01-09T12:00:00.000Z";
const holdInput = (body: Record<string, unknown>) => ({ host: "h1", collector: "herdr", idempotencyKey: "key-00000001", status: 400, error: "unknown kind", body: { surface: "omp", summary: "kept", ts: TS, ...body } });
const redrivenOf = async (s: Setup) => (await s.harness.query(operator, "CF-COLLECTORS-06", "events", { sessionId: "s-refused" }));

test("Given an event refused for an unknown kind, when a release accepts that kind and it is redriven, then the ledger holds it once with its original ts.", async () => {
	const s = setup();
	const held = await s.harness.create(omp, "CF-COLLECTORS-01", holdInput({ kind: "note", session_id: "s-refused" }));
	if (!held.ok) throw new Error(held.error);
	await s.harness.act(operator, "CF-COLLECTORS-01", held.record.key, "validate");
	const redriven = await s.harness.act(operator, "CF-COLLECTORS-01", held.record.key, "redrive");
	expect(redriven.ok && redriven.record.state).toBe("redriven");
	const answer = await redrivenOf(s);
	const events = answer.ok ? (answer.result as { events: { ts: string; surface: string }[] }).events : [];
	expect(events.map((event) => [event.ts, event.surface])).toEqual([[TS, "omp"]]);
});

test("Given two operators redrive one record at once, when both calls race, then one append happens and the other call replays.", async () => {
	const s = setup();
	const held = await s.harness.create(omp, "CF-COLLECTORS-01", holdInput({ kind: "note", session_id: "s-refused" }));
	if (!held.ok) throw new Error(held.error);
	await s.harness.act(operator, "CF-COLLECTORS-01", held.record.key, "validate");
	const second = actor("hermes", true);
	const both = await Promise.all([operator, second].map((who) => s.harness.act(who, "CF-COLLECTORS-01", held.record.key, "redrive")));
	expect(both.filter((outcome) => outcome.ok)).toHaveLength(1);
	// The same operator asking again replays.
	const again = await s.harness.act(both[0]?.ok === true ? operator : second, "CF-COLLECTORS-01", held.record.key, "redrive");
	expect(again.ok && again.replayed).toBe(true);
	const answer = await redrivenOf(s);
	expect(answer.ok && (answer.result as { events: unknown[] }).events.length).toBe(1);
});

test("Given a body that still fails validation, when redrive is asked, then it is refused and the record stays held.", async () => {
	const s = setup();
	const held = await s.harness.create(omp, "CF-COLLECTORS-01", holdInput({ kind: "not-a-kind" }));
	if (!held.ok) throw new Error(held.error);
	expect((await s.harness.act(operator, "CF-COLLECTORS-01", held.record.key, "validate")).ok).toBe(false);
	expect((await s.harness.act(operator, "CF-COLLECTORS-01", held.record.key, "redrive")).ok).toBe(false);
	expect((await s.harness.features.get("CF-COLLECTORS-01", held.record.key))?.state).toBe("held");
});

const idempotent = () => setup({ config: { eventIdempotency: "accept" } satisfies Partial<ReturnType<typeof loadConfig>> });

async function requested(s: Setup, sourceId: string, toOffset: number) {
	const made = await s.harness.create(operator, "CF-COLLECTORS-02", { host: "h1", collector: "grok", sourceId, fromOffset: 0, toOffset, reason: "outage" });
	if (!made.ok) throw new Error(made.error);
	return made.record.key;
}

test("Given an offset range lost in an outage, when it is rescanned, then only the missing events are added.", async () => {
	const lines = [toolLine("a"), toolLine("b"), toolLine("c")];
	const fixture = grokFixture(lines);
	restore = fixture.restore;
	// The first line arrived before the outage.
	await resendRange({ sourceId: fixture.log, fromOffset: 0, toOffset: (lines[0]?.length ?? 0) + 1 });
	expect(fixture.posted.size).toBe(1);
	const resent = await resendRange({ sourceId: fixture.log, fromOffset: 0, toOffset: statSync(fixture.log).size });
	expect(typeof resent === "string" ? 0 : resent.keys.length).toBe(3);
	expect(fixture.posted.size).toBe(3);
});

test("Given the log was truncated meanwhile, when the collector claims the request, then it ends unavailable and no offset is moved.", async () => {
	const fixture = grokFixture([toolLine("a")]);
	restore = fixture.restore;
	const size = statSync(fixture.log).size;
	const s = idempotent();
	const key = await requested(s, fixture.log, size);
	truncateSync(fixture.log, 0);
	const lease = new SourceLease(planeOf(s, grok), "h1", "grok", "root");
	await lease.tick();
	expect((await s.harness.act(grok, "CF-COLLECTORS-02", key, "claim", { instanceId: lease.instanceId })).ok).toBe(true);
	const resent = await resendRange({ sourceId: fixture.log, fromOffset: 0, toOffset: size });
	expect(resent).toBe("truncated");
	const ended = await s.harness.act(grok, "CF-COLLECTORS-02", key, "unavailable", { instanceId: lease.instanceId, problem: "truncated" });
	expect(ended.ok && ended.record.state).toBe("unavailable");
	expect(fixture.posted.size).toBe(0);
});

test("Given a collector that dies after claiming, when its lease expires and a successor claims, then the range is sent once.", async () => {
	const s = idempotent();
	const key = await requested(s, "log", 100);
	const first = new SourceLease(planeOf(s, grok), "h1", "grok", "root");
	await first.tick();
	await s.harness.act(grok, "CF-COLLECTORS-02", key, "claim", { instanceId: first.instanceId });
	s.time.advance(61);
	const successor = new SourceLease(planeOf(s, grok), "h1", "grok", "root");
	expect(await successor.tick()).toBe("held");
	const report = { linesRead: 1, keys: [], refused: 0 };
	expect((await s.harness.act(grok, "CF-COLLECTORS-02", key, "report", { instanceId: first.instanceId, ...report })).ok).toBe(false);
	expect((await s.harness.act(grok, "CF-COLLECTORS-02", key, "report", { instanceId: successor.instanceId, ...report })).ok).toBe(true);
	expect(await first.tick(Date.now() + 61_000)).toBe("refused");
});

const duties = (s: Setup): PlaneDuties => {
	const plane = planeOf(s, grok);
	return { plane, lease: new SourceLease(plane, "h1", "grok", "root"), drift: new FormatDrift("grok") };
};

test("Given a deleted offsets file, when the collector starts, then it resumes from the mirrored positions instead of the end of each log.", async () => {
	const fixture = grokFixture([toolLine("old")]);
	restore = fixture.restore;
	const s = setup();
	const running = duties(s);
	await guardedPass({}, false, running);
	await running.lease.release();
	appendFileSync(fixture.log, `${toolLine("while-down")}\n`);
	// The offsets file is gone: the new process starts with none.
	await guardedPass({}, false, duties(s));
	expect([...fixture.posted.values()].map((body) => (body["payload"] as { tool_call_id: string }).tool_call_id)).toEqual(["while-down"]);
	expect((await s.harness.features.get("CF-COLLECTORS-03", "h1|grok"))?.state).toBe("current");
});

test("Given a stale instance reports older positions, when the report arrives, then stored positions do not move backwards.", async () => {
	const s = setup();
	const plane = planeOf(s, grok);
	await s.harness.create(grok, "CF-COLLECTORS-03", { host: "h1", collector: "grok", instanceId: "a", generation: 1, positions: { log: "100" } });
	await plane.report("collector.checkpoint.report", { host: "h1", collector: "grok", instanceId: "stale", positions: { log: "50" } });
	const record = await s.harness.features.get<{ positions: Record<string, string> }>("CF-COLLECTORS-03", "h1|grok");
	expect(record?.state).toBe("regressed");
	expect(record?.data.positions).toEqual({ log: "100" });
});

test("Given a watch process is running, when a timer starts a second pass, then the second is refused and emits nothing.", async () => {
	const fixture = grokFixture([toolLine("a")]);
	restore = fixture.restore;
	const s = setup();
	await guardedPass({}, false, duties(s));
	appendFileSync(fixture.log, `${toolLine("b")}\n`);
	expect(await guardedPass({ [fixture.log]: 0 }, false, duties(s))).toBeNull();
	expect(fixture.posted.size).toBe(0);
});

test("Given two instances acquire at once, when both calls race, then exactly one holds the lease.", async () => {
	const s = setup();
	const made = await s.harness.create(grok, "CF-COLLECTORS-04", { host: "h1", collector: "grok", sourceRoot: "root" });
	if (!made.ok) throw new Error(made.error);
	const both = await Promise.all(["a", "b"].map((instanceId) => s.harness.act(grok, "CF-COLLECTORS-04", made.record.key, "acquire", { instanceId })));
	expect(both.filter((outcome) => outcome.ok)).toHaveLength(1);
});

test("Given a stalled holder wakes after takeover, when it renews with the old fence, then it is refused and stops.", async () => {
	const s = setup();
	const stalled = new SourceLease(planeOf(s, grok), "h1", "grok", "root");
	expect(await stalled.tick()).toBe("held");
	s.time.advance(61);
	expect(await new SourceLease(planeOf(s, grok), "h1", "grok", "root").tick()).toBe("held");
	expect(await stalled.tick(Date.now() + 61_000)).toBe("refused");
});

test("a body events_emit would refuse its surface is never held", async () => {
	const s = setup({ substrate: { scopedWriteRefusal: async (_route, _surface, target) => (target.repo === "acme/secret" ? { ok: false, status: 403, body: { error: "repo-not-granted", problem: "not granted" } } : null) } });
	const reserved = await s.harness.create(omp, "CF-COLLECTORS-01", holdInput({ kind: "note", payload: { action: "loop.htil.answer" } }));
	const foreign = await s.harness.create(omp, "CF-COLLECTORS-01", { ...holdInput({ kind: "note", repo: "acme/secret" }), idempotencyKey: "key-00000002" });
	expect([reserved.ok, foreign.ok]).toEqual([false, false]);
});

test("a rescan whose lines were refused is never verified, and another collector cannot claim it", async () => {
	const s = idempotent();
	const key = await requested(s, "log", 100);
	const lease = new SourceLease(planeOf(s, grok), "h1", "grok", "root");
	const other = new SourceLease(planeOf(s, muse), "h1", "grok", "other-root");
	await lease.tick();
	await other.tick();
	expect((await s.harness.act(muse, "CF-COLLECTORS-02", key, "claim", { instanceId: other.instanceId })).ok).toBe(false);
	await s.harness.act(grok, "CF-COLLECTORS-02", key, "claim", { instanceId: lease.instanceId });
	await s.harness.act(grok, "CF-COLLECTORS-02", key, "report", { instanceId: lease.instanceId, linesRead: 1, keys: [], refused: 1 });
	await s.harness.sweep();
	expect((await s.harness.features.get("CF-COLLECTORS-02", key))?.state).toBe("reported");
	s.time.advance(901);
	await s.harness.sweep();
	expect((await s.harness.features.get("CF-COLLECTORS-02", key))?.state).toBe("incomplete");
});

test("a source another surface named first is still leased to its collector once free", async () => {
	const s = setup();
	const squatter = new SourceLease(planeOf(s, omp), "h1", "grok", "root");
	await squatter.tick();
	await squatter.release();
	expect(await new SourceLease(planeOf(s, grok), "h1", "grok", "root").tick()).toBe("held");
});

test("a position a report advanced stays on the record, and a restore stuck on a closed source can be accepted", async () => {
	const s = setup();
	const plane = planeOf(s, grok);
	await s.harness.create(grok, "CF-COLLECTORS-03", { host: "h1", collector: "grok", instanceId: "a", generation: 1, positions: { log: "10", gone: "5" } });
	await plane.report("collector.checkpoint.report", { host: "h1", collector: "grok", instanceId: "a", positions: { log: "90" } });
	expect((await s.harness.features.get<{ positions: Record<string, string> }>("CF-COLLECTORS-03", "h1|grok"))?.data.positions).toEqual({ log: "90", gone: "5" });
	const lease = new SourceLease(plane, "h1", "grok", "root");
	await lease.tick();
	await s.harness.act(grok, "CF-COLLECTORS-03", "h1|grok", "regress", { positions: {}, fresh: true });
	await s.harness.act(grok, "CF-COLLECTORS-03", "h1|grok", "fetch", { instanceId: lease.instanceId });
	const accepted = await s.harness.act(operator, "CF-COLLECTORS-03", "h1|grok", "accept", { positions: { log: "90" }, reason: "pane closed" });
	expect(accepted.ok && accepted.record.state).toBe("current");
});

test("a server with the data plane off leaves the collector running unleased", async () => {
	const before = globalThis.fetch;
	const off = { ok: false, code: "dataplane.disabled", error: "off" };
	globalThis.fetch = (async () => Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(off) }] } })) as unknown as typeof fetch;
	try {
		const plane = httpPlane("grok-build", { SUBSTRATE_DATAPLANE: "on" });
		if (plane === null) throw new Error("no plane");
		expect(await new SourceLease(plane, "h1", "grok", "root").tick()).toBe("unleased");
		expect(await flagSensitive(plane, "db1", "c1", 1)).toBe(true);
	} finally {
		globalThis.fetch = before;
	}
});

test("the attested Cursor stop hook is the script hooks.json runs", () => {
	const root = mkdtempSync(join(tmpdir(), "collectors-cursor-"));
	try {
		writeFileSync(join(root, "hooks.json"), JSON.stringify({ hooks: { stop: [{ command: "bun /opt/old/cursor-stop.ts >/dev/null 2>&1 || true" }] } }));
		expect(installedCursorStop({ SUBSTRATE_CURSOR_ROOT: root })).toBe("/opt/old/cursor-stop.ts");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
