import { describe, expect, test } from "bun:test";
import { confinementSchema, policyDigestOf } from "./policy-epochs.ts";
import { activate, create, daemon, digest, move, operator, refused, reviewer, rig, stateOf } from "./testkit.ts";

const write = { sessionId: "s1", path: "src/a.ts", beforeDigest: digest("a"), afterDigest: digest("b"), rule: "review src", writerSurface: "codex" };

async function approved() {
	const r = rig();
	const held = await create(r, "CF-REALM-01", write);
	await move(r, reviewer, "CF-REALM-01", held.key, "claim");
	await move(r, reviewer, "CF-REALM-01", held.key, "accept");
	return { r, key: held.key };
}

describe("CF-REALM-01 held mutation review", () => {
	test("Given the file changes after approval, When applying, Then it is marked stale and left alone.", async () => {
		const { r, key } = await approved();
		refused(await r.h.act(daemon, "CF-REALM-01", key, "apply", { observedDigest: digest("c") }), /changed/);
		await move(r, daemon, "CF-REALM-01", key, "markStale", { observedDigest: digest("c") });
		expect(await stateOf(r, "CF-REALM-01", key)).toBe("stale");
		refused(await r.h.act(daemon, "CF-REALM-01", key, "apply", { observedDigest: digest("a") }));
	});

	test("Given the daemon restarts between approval and apply, When recovering, Then the write is applied once or found already applied.", async () => {
		const { r, key } = await approved();
		const first = await move(r, daemon, "CF-REALM-01", key, "apply", { observedDigest: digest("b") });
		const again = await r.h.act(daemon, "CF-REALM-01", key, "apply", { observedDigest: digest("b") });
		expect(first.state).toBe("applied");
		expect(again.ok && again.replayed).toBe(true);
	});

	test("the writer cannot review its own write, and an unclaimed write lapses", async () => {
		const r = rig();
		const held = await create(r, "CF-REALM-01", { ...write, reviewSeconds: 60 });
		refused(await r.h.act(daemon, "CF-REALM-01", held.key, "claim", {}));
		r.tick(61);
		await r.h.sweep();
		expect(await stateOf(r, "CF-REALM-01", held.key)).toBe("rejected");
	});
});

describe("CF-REALM-01 review rights", () => {
	test("the agent that wrote cannot approve its change with its own token", async () => {
		const r = rig();
		const held = await create(r, "CF-REALM-01", { ...write, writerSurface: reviewer.surface });
		refused(await r.h.act(reviewer, "CF-REALM-01", held.key, "claim", {}), /own change/);
	});

	test("a write of unknown authorship is reviewed only by an operator", async () => {
		const r = rig();
		const { writerSurface: _unknown, ...anonymous } = write;
		const held = await create(r, "CF-REALM-01", anonymous);
		refused(await r.h.act(reviewer, "CF-REALM-01", held.key, "claim", {}), /operator/);
		await move(r, operator, "CF-REALM-01", held.key, "claim");
		expect(await stateOf(r, "CF-REALM-01", held.key)).toBe("under_review");
	});

	test("approved writes are listed without their diff, only to their daemon", async () => {
		const r = rig();
		const held = await create(r, "CF-REALM-01", { ...write, diff: "secret-free body" });
		await move(r, reviewer, "CF-REALM-01", held.key, "claim");
		await move(r, reviewer, "CF-REALM-01", held.key, "accept");
		const mine = await r.h.query(daemon, "CF-REALM-01", "approved", { sessionId: "s1" });
		expect(mine.ok && mine.result).toEqual([expect.objectContaining({ key: held.key })]);
		expect(JSON.stringify(mine.ok && mine.result)).not.toContain("secret-free body");
		const other = await r.h.query({ surface: "codex", isOperator: false, isServer: false }, "CF-REALM-01", "approved", { sessionId: "s1" });
		expect(other.ok && other.result).toEqual([]);
	});

	test("a lapsed change can be asked again", async () => {
		const r = rig();
		const first = await create(r, "CF-REALM-01", { ...write, reviewSeconds: 60 });
		r.tick(61);
		await r.h.sweep();
		const second = await create(r, "CF-REALM-01", { ...write, generation: 1 });
		expect(second.key).not.toBe(first.key);
		expect(second.state).toBe("staged");
	});
});

describe("CF-REALM-02 running exec steering", () => {
	test("Given stop then a late resume with a lower sequence, When applied, Then the process stays stopped.", async () => {
		const r = rig();
		const exec = await create(r, "CF-REALM-02", { sessionId: "s1", execId: "e1" });
		await move(r, daemon, "CF-REALM-02", exec.key, "pause", { seq: 3 });
		await move(r, daemon, "CF-REALM-02", exec.key, "frozen", { processStates: ["T"] });
		refused(await r.h.act(daemon, "CF-REALM-02", exec.key, "resume", { seq: 2, processStates: ["S"] }), /not newer/);
		await move(r, daemon, "CF-REALM-02", exec.key, "stop", { seq: 5 });
		refused(await r.h.act(daemon, "CF-REALM-02", exec.key, "resume", { seq: 4, processStates: ["S"] }));
		expect(await stateOf(r, "CF-REALM-02", exec.key)).toBe("terminating");
	});

	test("Given the daemon crashes while paused, When it returns, Then the exec is adopted or reported lost, never silently thawed.", async () => {
		const r = rig();
		const exec = await create(r, "CF-REALM-02", { sessionId: "s1", execId: "e1" });
		await move(r, daemon, "CF-REALM-02", exec.key, "pause", { seq: 2 });
		await move(r, daemon, "CF-REALM-02", exec.key, "frozen", { processStates: ["T", "T"] });
		// The returning daemon re-registers: it gets the paused record back, and cannot write it off as lost.
		expect((await create(r, "CF-REALM-02", { sessionId: "s1", execId: "e1" })).state).toBe("paused");
		refused(await r.h.act(daemon, "CF-REALM-02", exec.key, "lost", { why: "restart" }));
		refused(await r.h.act(daemon, "CF-REALM-02", exec.key, "resume", { seq: 2, processStates: ["S"] }), /not newer/);
		const running = await create(r, "CF-REALM-02", { sessionId: "s1", execId: "e2" });
		await move(r, daemon, "CF-REALM-02", running.key, "lost", { why: "not adoptable after restart" });
		expect(await stateOf(r, "CF-REALM-02", running.key)).toBe("lost");
	});

	test("a command whose freeze failed can still be stopped", async () => {
		const r = rig();
		const exec = await create(r, "CF-REALM-02", { sessionId: "s1", execId: "e1" });
		await move(r, daemon, "CF-REALM-02", exec.key, "pause", { seq: 1 });
		refused(await r.h.act(daemon, "CF-REALM-02", exec.key, "frozen", { processStates: ["D"] }), /not frozen/);
		await move(r, daemon, "CF-REALM-02", exec.key, "stop", { seq: 2 });
		expect(await stateOf(r, "CF-REALM-02", exec.key)).toBe("terminating");
	});

	test("a directive that did not come through the daemon is refused", async () => {
		const r = rig();
		const exec = await create(r, "CF-REALM-02", { sessionId: "s1", execId: "e1" });
		refused(await r.h.act(operator, "CF-REALM-02", exec.key, "pause", { seq: 1 }), /control socket/);
	});
});

function proposal(egressHosts: string[], epoch: number) {
	const confinement = confinementSchema.parse({ egressHosts });
	return { epoch, policyDigest: policyDigestOf(confinement), confinement, sessions: [{ sessionId: "s1", surface: "omp" }] };
}

describe("CF-REALM-03 live policy epoch rollout", () => {
	test("Given a narrowing epoch, When a session cannot apply it, Then that session refuses further writes.", async () => {
		const r = rig();
		await activate(r, { egressHosts: ["a.example", "b.example"] });
		const input = proposal(["a.example"], 2);
		const epoch = await create(r, "CF-REALM-03", input, operator);
		await move(r, operator, "CF-REALM-03", epoch.key, "approve");
		const payload = { epoch: 2, policyDigest: input.policyDigest };
		await r.note("s1", "realm.epoch.drained", payload);
		expect(await stateOf(r, "CF-REALM-03", epoch.key)).toBe("draining");
		await r.note("s1", "realm.epoch.failed", payload);
		expect(await stateOf(r, "CF-REALM-03", epoch.key)).toBe("rolled_back");
		const admits = await r.h.query(daemon, "CF-REALM-03", "admits", { sessionId: "s1" });
		expect(admits.ok && admits.result).toMatchObject({ writes: false, epoch: null });
	});

	test("Given two proposals for one epoch, When stored, Then one wins.", async () => {
		const r = rig();
		const outcomes = await Promise.all([
			r.h.create(operator, "CF-REALM-03", proposal(["a.example"], 7)),
			r.h.create(operator, "CF-REALM-03", proposal(["b.example"], 7)),
		]);
		const stored = await r.h.features.list("CF-REALM-03");
		expect(stored).toHaveLength(1);
		expect(outcomes.filter((o) => o.ok && !o.replayed)).toHaveLength(1);
	});

	test("a different proposal for an existing epoch is a conflict, never a replay", async () => {
		const r = rig();
		await create(r, "CF-REALM-03", proposal(["a.example"], 4), operator);
		const other = await r.h.create(operator, "CF-REALM-03", proposal(["b.example"], 4));
		expect(other.ok ? "ok" : other.code).toBe("dataplane.conflict");
	});

	test("an observation that only claims a surface does not count", async () => {
		const r = rig();
		const input = proposal(["a.example"], 1);
		const epoch = await create(r, "CF-REALM-03", input, operator);
		await move(r, operator, "CF-REALM-03", epoch.key, "approve");
		await r.note("s1", "realm.epoch.drained", { epoch: 1, policyDigest: input.policyDigest }, "omp", null);
		await r.note("s1", "realm.epoch.drained", { epoch: 1, policyDigest: input.policyDigest }, "omp", "claude-code");
		expect(await stateOf(r, "CF-REALM-03", epoch.key)).toBe("approved");
	});

	test("an observation from another surface does not count", async () => {
		const r = rig();
		const input = proposal(["a.example"], 1);
		const epoch = await create(r, "CF-REALM-03", input, operator);
		await move(r, operator, "CF-REALM-03", epoch.key, "approve");
		await r.note("s1", "realm.epoch.drained", { epoch: 1, policyDigest: input.policyDigest }, "claude-code");
		expect(await stateOf(r, "CF-REALM-03", epoch.key)).toBe("approved");
		refused(await r.h.act(reviewer, "CF-REALM-03", epoch.key, "withdraw", { why: "x" }));
	});
});
