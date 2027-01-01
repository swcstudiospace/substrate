import { describe, expect, test } from "bun:test";
import type { SubstrateEvent } from "../../../types.ts";
import type { ReplayData } from "./replay.ts";
import { clock, codex, event, harness, omp } from "./testkit.ts";

const CKPT = "ckpt_00000000000000000000000001";

function session() {
	const first = event({ session_id: "s1", summary: "edited a.ts" });
	const checkpoint = event({ session_id: "s1", summary: "checkpoint", payload: { action: "session.checkpoint", ckpt_id: CKPT, seq: 1 } }, first);
	const later = event({ session_id: "s1", summary: "after" }, checkpoint);
	return [first, checkpoint, later];
}

async function replay(ledger: SubstrateEvent[]) {
	const h = harness({ now: clock().now, ledger });
	const made = await h.create<ReplayData>(omp, "CF-SESSIONS-15", { session_id: "s1", ckpt_id: CKPT, chain_head_hash: ledger.at(-1)?.hash ?? "" });
	if (!made.ok) throw new Error(made.error);
	return h.features.get<ReplayData>("CF-SESSIONS-15", made.record.key);
}

describe("checkpoint replay", () => {
	test("Given a recorded checkpoint, when replayed, then the actions up to it are returned in chain order with the chain head.", async () => {
		const ledger = session();
		const record = await replay(ledger);
		expect(record?.state).toBe("ready");
		expect(record?.data.actions.map((entry) => entry.summary)).toEqual(["edited a.ts", "checkpoint"]);
		expect(record?.data.chainHeadHash).toBe(ledger[1]?.hash ?? "");
	});

	test("Given a tampered or missing event, when replayed, then it is refused naming where the chain breaks.", async () => {
		const [first, checkpoint, later] = session();
		if (first === undefined || checkpoint === undefined || later === undefined) throw new Error("no session");
		const tampered = await replay([{ ...first, summary: "something else" }, checkpoint, later]);
		expect(tampered?.state).toBe("refused");
		expect(tampered?.data.brokenAt).toBe(first.id);
		const missing = await replay([checkpoint, later]);
		expect(missing?.state).toBe("refused");
		expect(missing?.data.brokenAt).toBe(checkpoint.id);
	});
});

describe("replay authorization", () => {
	test("a checkpoint another surface recorded into the session does not open it", async () => {
		const [first, checkpoint] = session();
		if (first === undefined || checkpoint === undefined) throw new Error("no session");
		const planted = event({ session_id: "s1", surface: "codex", payload: { action: "session.checkpoint", ckpt_id: "ckpt_00000000000000000000000002", seq: 2 } }, checkpoint);
		const h = harness({ now: clock().now, ledger: [first, checkpoint, planted] });
		const ask = (who: typeof omp, ckpt: string) => h.create<ReplayData>(who, "CF-SESSIONS-15", { session_id: "s1", ckpt_id: ckpt, chain_head_hash: planted.hash });
		const intruder = await ask(codex, "ckpt_00000000000000000000000002");
		if (!intruder.ok) throw new Error(intruder.error);
		expect(intruder.record.state).toBe("refused");
		expect(intruder.record.data.actions).toEqual([]);
		expect(await h.query(codex, "CF-SESSIONS-15", "chain_head", { session_id: "s1" })).toEqual({ ok: true, result: { chain_head_hash: null } });
		// The intruder's request for the owner's chain head does not take the owner's record.
		await ask(codex, CKPT);
		const own = await ask(omp, CKPT);
		expect(own.ok && own.record.state).toBe("ready");
	});
});
