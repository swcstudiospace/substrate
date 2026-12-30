import { describe, expect, test } from "bun:test";
import type { ContextItem, ItemKind } from "../../../context-window/types.ts";
import type { SubstrateEvent } from "../../../types.ts";
import { MemoryFeatureStore } from "../../engine/memory-store.ts";
import { sessionsWindowPlane } from "../../hooks/sessions.ts";
import { clock, event, harness, omp, server, START, windowStore } from "./testkit.ts";
import { filterWindow, type SnapshotData } from "./window.ts";

const SCOPE = { surface: "omp" as const, sessionId: "s1" };
const CKPT = "ckpt_00000000000000000000000000";

function world() {
	const time = clock();
	const window = windowStore(() => time.now().getTime());
	const ledger: SubstrateEvent[] = [event({ session_id: "s1", ts: time.at(10), payload: { action: "session.checkpoint", ckpt_id: CKPT } })];
	const h = harness({ now: time.now, ledger, substrate: { contextWindowStore: () => window.store } });
	const context = { features: h.features, lock: h.lock, deps: { now: time.now, substrate: { contextWindowStore: () => window.store } } } as never;
	const append = (id: string, kind: ItemKind, seconds: number, text = id) => window.store.append(SCOPE, { id, kind, text, at: START + seconds * 1000, truncated: false });
	const rollback = (seconds: number) => event({ session_id: "s1", ts: time.at(seconds), payload: { action: "session.rollback", rollback_id: "rb_1", to_ckpt_id: CKPT } });
	const read = async () => (await filterWindow(context, "omp", "s1", await window.store.read(SCOPE).catch(() => [] as ContextItem[]))).items;
	const capture = async () => {
		const digest = await h.query(omp, "CF-SESSIONS-08", "window_digest", { session_id: "s1" });
		if (!digest.ok) throw new Error(digest.error);
		const made = await h.create<SnapshotData>(omp, "CF-SESSIONS-08", { session_id: "s1", trigger: "compaction", digest: (digest.result as { digest: string }).digest });
		if (!made.ok) throw new Error(made.error);
		return made.record.key;
	};
	const restore = (key: string, budget = 1000) => h.act<SnapshotData>(omp, "CF-SESSIONS-08", key, "restore", { budget_tokens: budget });
	return { time, window, ledger, h, context, append, rollback, read, capture, restore };
}

describe("rollback eviction", () => {
	test("Given output appended after a checkpoint, when the session rolls back to it, then context_window returns none of that output.", async () => {
		const w = world();
		await w.append("before", "output", 5);
		await w.append("after", "output", 20);
		w.time.advance(40);
		await w.h.observe(w.rollback(30));
		expect((await w.window.store.read(SCOPE)).map((item) => item.id)).toEqual(["before"]);
		expect((await w.h.features.list("CF-SESSIONS-06")).map((record) => record.state)).toEqual(["evicted"]);
	});

	test("Given an append lands after the rollback was committed, when eviction runs, then that new-timeline item is kept.", async () => {
		const w = world();
		await w.append("abandoned", "output", 20);
		await w.append("new-timeline", "output", 35);
		w.time.advance(40);
		await w.h.observe(w.rollback(30));
		expect((await w.read()).map((item) => item.id)).toEqual(["new-timeline"]);
	});

	test("Given Dragonfly is down at rollback time, when it returns, then the stale items are removed before they are served.", async () => {
		const w = world();
		await w.append("abandoned", "output", 20);
		w.time.advance(40);
		w.window.state.down = true;
		await w.h.observe(w.rollback(30));
		expect((await w.h.features.list("CF-SESSIONS-06")).map((record) => record.state)).toEqual(["pending"]);
		w.window.state.down = false;
		expect(await w.read()).toEqual([]);
		expect(await w.window.store.read(SCOPE)).toEqual([]);
	});
});

describe("pinned context", () => {
	const pin = (w: ReturnType<typeof world>, slot: string, text: string) => w.h.create(omp, "CF-SESSIONS-07", { session_id: "s1", slot, text });
	const active = async (w: ReturnType<typeof world>) => (await w.h.features.list("CF-SESSIONS-07", { state: "active" })).length;

	test("Given 32 active pins, when another slot is pinned, then it is refused and none is dropped.", async () => {
		const w = world();
		for (let n = 0; n < 32; n += 1) expect((await pin(w, `slot-${n}`, `text ${n}`)).ok).toBe(true);
		expect((await pin(w, "slot-32", "one too many")).ok).toBe(false);
		expect(await active(w)).toBe(32);
	});

	test("Given a pin replaces a slot, when the window is read, then only the new text is returned.", async () => {
		const w = world();
		await pin(w, "rule", "use tabs");
		w.time.advance(1);
		await pin(w, "rule", "use spaces");
		expect((await w.read()).map((item) => item.text)).toEqual(["use spaces"]);
	});

	test("Given two replacements of one slot race, when both finish, then exactly one pin is active.", async () => {
		const w = world();
		await pin(w, "rule", "first");
		await Promise.all([pin(w, "rule", "second"), pin(w, "rule", "third")]);
		expect(await active(w)).toBe(1);
		expect(await w.read()).toHaveLength(1);
	});
});

describe("operator rollback", () => {
	test("rolling back another surface's checkpoint evicts that surface's window", async () => {
		const time = clock();
		const window = windowStore(() => time.now().getTime());
		const ledger = [event({ session_id: "s1", ts: time.at(10), payload: { action: "session.checkpoint", ckpt_id: CKPT } })];
		const h = harness({ now: time.now, ledger, config: { tokens: new Map([["t", "cursor"]]), operatorTokens: new Set(["t"]) }, substrate: { contextWindowStore: () => window.store } });
		await window.store.append(SCOPE, { id: "after", kind: "output", text: "x", at: START + 20_000, truncated: false });
		time.advance(40);
		await h.observe(event({ session_id: "s1", surface: "cursor", ts: time.at(30), payload: { action: "session.rollback", rollback_id: "rb_1", to_ckpt_id: CKPT } }));
		expect(await window.store.read(SCOPE)).toEqual([]);
	});
});

describe("pinning again", () => {
	test("text that was replaced or unpinned is served again when it is pinned again", async () => {
		const time = clock();
		const window = windowStore(() => time.now().getTime());
		const engine = server(new MemoryFeatureStore(), { contextWindowStore: () => window.store }, time.now);
		const plane = sessionsWindowPlane(() => engine);
		const pin = async (text: string) => {
			time.advance(1);
			expect(await plane.pin("omp", { session_id: "s1", slot: "goal", text })).toMatchObject({ ok: true });
		};
		const served = async () => (await plane.filter("omp", "s1", []))?.items.map((item) => item.text);
		await pin("A");
		await pin("B");
		await pin("A");
		expect(await served()).toEqual(["A"]);
		const [active] = await engine.features().list("CF-SESSIONS-07", { state: "active" });
		await engine.act(omp, "CF-SESSIONS-07", active?.key ?? "", "unpin");
		expect(await served()).toEqual([]);
		await pin("A");
		expect(await served()).toEqual(["A"]);
	});
});

describe("rehydration", () => {
	test("Given a compaction, when the Omp extension asks to restore, then pinned and steering items return within the budget, followed by the newest output that fits.", async () => {
		const w = world();
		await w.append("pin", "pinned", 1, "p".repeat(40));
		await w.append("steer", "steering", 2, "s".repeat(40));
		await w.append("old", "output", 3, "o".repeat(40));
		await w.append("new", "output", 4, "n".repeat(40));
		const restored = await w.restore(await w.capture(), 30);
		if (!restored.ok) throw new Error(restored.error);
		expect(restored.record.data.rehydration?.items.map((item) => item.id)).toEqual(["pin", "steer", "new"]);
		expect(restored.record.data.rehydration?.dropped).toBe(1);
	});

	test("Given a resume three days later, when restored, then the snapshot is served although the Dragonfly window expired.", async () => {
		const w = world();
		await w.append("out", "output", 1);
		const key = await w.capture();
		w.time.advance(3 * 86_400);
		expect(await w.window.store.read(SCOPE)).toEqual([]);
		const restored = await w.restore(key);
		if (!restored.ok) throw new Error(restored.error);
		expect(restored.record.data.rehydration).toMatchObject({ fromSnapshot: true, restored: 1 });
	});

	test("Given a snapshot taken before a rollback, when the rollback cuts earlier than its items, then it is not served.", async () => {
		const w = world();
		await w.append("after-checkpoint", "output", 20);
		const key = await w.capture();
		w.time.advance(40);
		await w.h.observe(w.rollback(30));
		expect((await w.restore(key)).ok).toBe(false);
		await w.h.sweep();
		expect((await w.h.features.get("CF-SESSIONS-08", key))?.state).toBe("discarded");
	});
});
