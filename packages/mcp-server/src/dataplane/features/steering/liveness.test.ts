import { describe, expect, test } from "bun:test";
import type { LivenessData } from "./liveness.ts";
import { ok, operator, sid, world, type World } from "./testkit.ts";

const A = sid("a");

async function tracked(w: World): Promise<void> {
	w.session(A);
	w.presence.push({ session_id: A, published_at: w.iso() });
	ok(await w.harness.create(operator, "CF-STEERING-15", { session_id: A }));
}

const view = async (w: World) => await w.harness.features.get<LivenessData>("CF-STEERING-15", A);

describe("CF-STEERING-15", () => {
	test("Given presence stale and lease valid, then the session shows quiet, not live.", async () => {
		const w = world();
		await tracked(w);
		w.advance(121_000);
		await w.harness.sweep();
		expect((await view(w))?.state).toBe("quiet");
	});

	test("Given an out-of-order older heartbeat, then the verdict does not regress.", async () => {
		const w = world();
		const older = w.event({ session_id: A, ts: w.iso(-60_000) });
		await tracked(w);
		const proof = (await view(w))?.data.lastProofAt;
		w.advance(121_000);
		await w.harness.sweep();
		await w.harness.observe(older);
		const record = await view(w);
		expect(record?.state).toBe("quiet");
		expect(record?.data.lastProofAt).toBe(proof);
	});
});

async function streaming(w: World): Promise<string> {
	w.session(A);
	ok(await w.harness.create(operator, "CF-STEERING-16", { session_id: A, from_sequence: 0 }));
	const key = `${A}:omp:0`;
	ok(await w.harness.act(operator, "CF-STEERING-16", key, "start"));
	w.advance(1000);
	return key;
}

const poll = (w: World) => w.harness.query(operator, "CF-STEERING-16", "poll", { session_id: A, from_sequence: 0 });

describe("CF-STEERING-16", () => {
	test("Given a secret in tool arguments, then it never appears in the tail.", async () => {
		const w = world();
		await streaming(w);
		const secret = `ghp_${"a1B2".repeat(9)}`;
		w.ledger.push(w.receipt(A, "bash", { command: `deploy --token ${secret}` }, `deploy --token ${secret}`));
		const tail = await poll(w);
		expect(tail).toMatchObject({ ok: true, result: { open: true, entries: [{ tool: "bash", args_keys: ["command"] }] } });
		expect(JSON.stringify(tail)).not.toContain(secret);
	});

	test("Given a slow reader, then the dropped count is shown and the agent is not slowed.", async () => {
		const w = world();
		const key = await streaming(w);
		for (let index = 0; index < 150; index += 1) w.ledger.push(w.receipt(A, "read", { index }, `read file ${index}`, index));
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-16", key))?.state).toBe("lagging");
		expect(await poll(w)).toMatchObject({ ok: true, result: { dropped: 50 } });
		// The reader's state is all that moved: no step of the agent waits on this subscription.
		expect((await w.harness.query(operator, "CF-STEERING-07", "check", { session_id: A, tool: "edit" }))).toMatchObject({ ok: true, result: { allowed: true } });
	});
});
