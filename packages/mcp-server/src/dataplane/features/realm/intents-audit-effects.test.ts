import { describe, expect, test } from "bun:test";
import { create, daemon, digest, move, operator, refused, reviewer, rig, stateOf } from "./testkit.ts";

const claim = (member: string, pathPrefix: string) => ({ crewId: "crew", member, pathPrefix, mode: "write" });

describe("CF-REALM-07 crew path intent claims", () => {
	test("Given two write claims on overlapping prefixes, When issued together, Then one waits.", async () => {
		const r = rig();
		const [a, b] = await Promise.all([create(r, "CF-REALM-07", claim("m1", "src")), create(r, "CF-REALM-07", claim("m2", "src/a"))]);
		const states = [await stateOf(r, "CF-REALM-07", a.key), await stateOf(r, "CF-REALM-07", b.key)];
		expect(states.sort()).toEqual(["claimed", "waiting"]);
	});

	test("Given two members each waiting on the other, When detected, Then the newer claim is refused.", async () => {
		const r = rig();
		await create(r, "CF-REALM-07", claim("m1", "a"));
		await create(r, "CF-REALM-07", claim("m2", "b"));
		const waiting = await create(r, "CF-REALM-07", claim("m1", "b"));
		refused(await r.h.create(daemon, "CF-REALM-07", claim("m2", "a")), /deadlock/);
		expect(await stateOf(r, "CF-REALM-07", waiting.key)).toBe("waiting");
	});

	test("release promotes the waiter; only the crew leader revokes", async () => {
		const r = rig();
		await r.note("m1", "realm.crew.formed", { crewId: "crew" }, "claude-code");
		const a = await create(r, "CF-REALM-07", claim("m1", "src"));
		const b = await create(r, "CF-REALM-07", claim("m2", "src"));
		refused(await r.h.act(daemon, "CF-REALM-07", a.key, "revoke", {}), /leader/);
		await move(r, reviewer, "CF-REALM-07", a.key, "revoke");
		expect(await stateOf(r, "CF-REALM-07", b.key)).toBe("claimed");
	});
});

describe("CF-REALM-07 claim ownership", () => {
	test("a session end another surface wrote releases nothing", async () => {
		const r = rig();
		const held = await create(r, "CF-REALM-07", claim("m1", "src"));
		await r.event("session.end", "m1", "claude-code");
		expect(await stateOf(r, "CF-REALM-07", held.key)).toBe("claimed");
		await r.event("session.end", "m1");
		expect(await stateOf(r, "CF-REALM-07", held.key)).toBe("released");
	});
});

const damage = { projectId: "p1", sessionId: "s1", symptom: "truncated", lastGoodSeq: 10, headDigest: digest("a") };

describe("CF-REALM-08 unverifiable audit chain recovery", () => {
	test("Given an anchor covers events missing locally, When adjudicated, Then resealing is refused.", async () => {
		const r = rig();
		await r.note("s1", "realm.audit.anchored", { projectId: "p1", throughSeq: 14, root: digest("f") });
		const repair = await create(r, "CF-REALM-08", damage);
		await move(r, daemon, "CF-REALM-08", repair.key, "fence", { fencedAtSeq: 10 });
		await move(r, operator, "CF-REALM-08", repair.key, "open");
		const reseal = { confirmHeadDigest: digest("a"), newSegmentRoot: digest("b"), gapToSeq: 14 };
		refused(await r.h.act(operator, "CF-REALM-08", repair.key, "reseal", reseal), /anchor covers/);
		await move(r, operator, "CF-REALM-08", repair.key, "refuse", { note: "restore from backup" });
		expect(await stateOf(r, "CF-REALM-08", repair.key)).toBe("refused");
	});

	test("Given a crash after quarantine, When restarted, Then no new entry is appended to the damaged segment.", async () => {
		const r = rig();
		const repair = await create(r, "CF-REALM-08", damage);
		await move(r, daemon, "CF-REALM-08", repair.key, "fence", { fencedAtSeq: 10 });
		// The restarted daemon reports the same damage and reads back a fenced segment.
		const again = await create<{ fencedAtSeq: number }>(r, "CF-REALM-08", damage);
		expect(again.state).toBe("quarantined");
		expect(again.data.fencedAtSeq).toBe(10);
	});
});

const effect = (callSeq: number, compensator: string | null) => ({
	sessionId: "s1",
	callSeq,
	effect: `effect ${String(callSeq)}`,
	effectDigest: digest("e"),
	compensator,
});

describe("CF-REALM-08 resealing", () => {
	test("only the segment the daemon prepared reseals a case", async () => {
		const r = rig();
		const repair = await create(r, "CF-REALM-08", damage);
		await move(r, daemon, "CF-REALM-08", repair.key, "fence", { fencedAtSeq: 10 });
		await move(r, operator, "CF-REALM-08", repair.key, "open");
		const reseal = { confirmHeadDigest: digest("a"), newSegmentRoot: digest("b"), gapToSeq: 12 };
		refused(await r.h.act(operator, "CF-REALM-08", repair.key, "reseal", reseal), /not prepared/);
		await r.note("s1", "realm.audit.prepared", { record: repair.key, ...reseal });
		refused(await r.h.act(operator, "CF-REALM-08", repair.key, "reseal", { ...reseal, newSegmentRoot: digest("c") }), /not prepared/);
		await move(r, operator, "CF-REALM-08", repair.key, "reseal", reseal);
		expect(await stateOf(r, "CF-REALM-08", repair.key)).toBe("resealed");
	});

	test("two sessions whose chains cannot be read get a case each", async () => {
		const r = rig();
		const unreadable = { projectId: "p1", symptom: "unreadable", lastGoodSeq: 0, headDigest: digest("0") };
		const first = await create(r, "CF-REALM-08", { ...unreadable, sessionId: "s1" });
		const second = await create(r, "CF-REALM-08", { ...unreadable, sessionId: "s2" });
		expect(second.key).not.toBe(first.key);
	});
});

describe("CF-REALM-09 external effect journal and compensation", () => {
	test("a call that changed nothing is voided and leaves the rollback plan", async () => {
		const r = rig();
		const push = await create(r, "CF-REALM-09", effect(3, "git-push"));
		const sealed = await create(r, "CF-REALM-09", effect(4, null));
		await move(r, daemon, "CF-REALM-09", push.key, "void", { why: "the push failed" });
		await move(r, daemon, "CF-REALM-09", sealed.key, "void", { why: "the push failed" });
		const plan = await r.h.query(daemon, "CF-REALM-09", "plan", { sessionId: "s1", toSeq: 1 });
		expect(plan.ok && plan.result).toMatchObject({ effects: [], stopsAt: null });
	});

	test("Given an irreversible effect in range, When rollback is planned, Then it is listed before anything runs.", async () => {
		const r = rig();
		const kept = await create(r, "CF-REALM-09", effect(3, "delete-branch"));
		const sent = await create(r, "CF-REALM-09", effect(2, null));
		const plan = await r.h.query(daemon, "CF-REALM-09", "plan", { sessionId: "s1", toSeq: 1 });
		expect(plan.ok && plan.result).toMatchObject({ irreversible: [{ key: sent.key }], stopsAt: 2 });
		expect(await stateOf(r, "CF-REALM-09", kept.key)).toBe("recorded");
		expect(await stateOf(r, "CF-REALM-09", sent.key)).toBe("irreversible");
	});

	test("Given a crash during compensation, When resumed, Then the compensator receives the same idempotency token.", async () => {
		const r = rig();
		const made = await create<{ token: string }>(r, "CF-REALM-09", effect(3, "delete-branch"));
		await move(r, daemon, "CF-REALM-09", made.key, "reach", { toSeq: 1 });
		await move(r, daemon, "CF-REALM-09", made.key, "approve");
		const resumed = await create<{ token: string }>(r, "CF-REALM-09", effect(3, "delete-branch"));
		expect(resumed.state).toBe("undoing");
		expect(resumed.data.token).toBe(made.data.token);
		await move(r, daemon, "CF-REALM-09", made.key, "fail", { token: made.data.token, why: "timeout" });
		const retried = await move<{ token: string }>(r, operator, "CF-REALM-09", made.key, "retry", { attempt: 2 });
		expect(retried.data.token).toBe(made.data.token);
	});
});
