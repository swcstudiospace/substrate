import { describe, expect, test } from "bun:test";
import { decideFence } from "../../../lease-fence.ts";
import type { KillData } from "./kill.ts";
import { ok, operator, second, sid, world, type NodeLease, type World } from "./testkit.ts";

const A = sid("a");

async function approved(w: World): Promise<NodeLease> {
	w.session(A);
	const held: NodeLease = { graphId: "ut-graph-00000000", nodeId: "n1", sessionId: A, lease: { lease_id: "l1", surface: "claude-code", session_id: A, claimed_at: w.iso(), heartbeat_at: w.iso(), expires_at: w.iso(3_600_000), epoch: 3 } };
	w.leases.push(held);
	ok(await w.harness.create(operator, "CF-STEERING-17", { directive_id: "k1", session_id: A, reason: "runaway" }));
	const own = await w.harness.act(operator, "CF-STEERING-17", "k1", "approve");
	expect(own.ok).toBe(false);
	ok(await w.harness.act(second, "CF-STEERING-17", "k1", "approve"));
	await w.harness.sweep();
	return held;
}

const writes = (w: World, held: NodeLease, epoch: number) =>
	decideFence(held.lease, { epoch, lease_id: "l1" }, { surface: "claude-code", session_id: A }, w.clock.ms).ok;

describe("CF-STEERING-17", () => {
	test("Given an approved kill, then lease epochs advance and the old holder's writes are refused.", async () => {
		const w = world();
		const held = await approved(w);
		expect(writes(w, held, 3)).toBe(true);
		w.advance(31_000);
		await w.harness.sweep();
		const record = await w.harness.features.get<KillData>("CF-STEERING-17", "k1");
		expect(record?.state).toBe("terminated");
		expect(record?.data.revokedLeaseEpochs).toEqual([3]);
		expect(writes(w, held, 3)).toBe(false);
		// The next claim of the released node takes the next epoch, and the old one stays refused.
		held.lease = { ...held.lease, lease_id: "l2", surface: "cursor", session_id: sid("b"), expires_at: w.iso(60_000), epoch: 4 };
		expect(writes(w, held, 3)).toBe(false);
	});

	test("Given the session closes during grace, then the order completes without error.", async () => {
		const w = world();
		await approved(w);
		w.sessions.delete(A);
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-17", "k1"))?.state).toBe("terminated");
	});
});
