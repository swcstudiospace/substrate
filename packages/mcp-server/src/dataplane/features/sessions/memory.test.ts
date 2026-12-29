import { describe, expect, test } from "bun:test";
import { buildForgetEvent, forgetMarker } from "../../../memory-forget.ts";
import type { MemoryWriteRequest, SubstrateEvent } from "../../../types.ts";
import type { MemoryRow, ReinstatementData } from "./memory.ts";
import { clock, event, harness, omp, operator, type FakeSubstrate } from "./testkit.ts";

const RB1 = "rb_00000000000000000000000001";
const RB2 = "rb_00000000000000000000000002";
const CKPT = "ckpt_00000000000000000000000001";
const PRE = "ckpt_00000000000000000000000002";
const FORGET = `fg_${"a".repeat(26)}`;
const OTHER = `fg_${"b".repeat(26)}`;

const zero = { marked: 0, already_forgotten: 0, already_superseded: 0, missing: 0 };
const planes = { deleted: 0, absent: 0, pending: 0, skipped: 0 };

function note(forgetId: string, ids: string[], fields: { reason: "rollback" | "operator"; pending?: number; time: string }): SubstrateEvent {
	const pending = fields.pending ?? 0;
	const draft = buildForgetEvent({
		forget_id: forgetId,
		reason: fields.reason,
		actor: "agent",
		entry_count: ids.length,
		entry_ids: ids,
		counts: { ...zero, marked: ids.length },
		plane: { ...planes, pending, deleted: ids.length - pending },
		session_id: "s1",
		...(fields.reason === "rollback" ? { rollback_id: RB1 } : {}),
	});
	return event({ session_id: "s1", ts: fields.time, payload: { ...draft.payload } });
}

function world() {
	const time = clock();
	const rows = new Map<string, MemoryRow>();
	for (const id of ["mem_1", "mem_2"]) rows.set(id, { id, scope: "repo:app", kind: "fact", body: `text ${id}`, subject: id, writer: "omp", trust: "agent-claimed", ttl: "30d", session_id: "s1", graph_id: null, repo: null, superseded_by: forgetMarker(FORGET) });
	const writes: MemoryWriteRequest[] = [];
	const byKey = new Map<string, string>();
	const failures = { after: Number.POSITIVE_INFINITY, deny: null as string | null };
	const sql = ((strings: TemplateStringsArray, ...values: string[]) => {
		if (strings[0]?.includes("select id from memory_entries where scope")) {
			const [scope, kind, subject] = values;
			return Promise.resolve([...rows.values()].filter((row) => row.scope === scope && row.kind === kind && row.subject === subject && row.superseded_by === null));
		}
		const row = rows.get(values[0] ?? "");
		return Promise.resolve(row === undefined ? [] : [row]);
	}) as unknown;
	const writeMemory = (async (request: MemoryWriteRequest) => {
		const key = request.idempotency_key ?? "";
		if (failures.deny !== null) return { outcome: "rejected", verified_persisted: false, reason: failures.deny, remedy: "", idempotency_key: key, writer: "omp" };
		let id = byKey.get(key);
		if (id === undefined) {
			if (writes.length >= failures.after) throw new Error("crashed");
			writes.push(request);
			id = `new_${writes.length}`;
			byKey.set(key, id);
			const old = rows.get(request.source_event ?? "");
			if (old !== undefined) rows.set(id, { ...old, id, superseded_by: null });
		}
		return { outcome: "accepted", verified_persisted: true, reason: "ok", remedy: "", idempotency_key: key, writer: "omp", entry: { id } };
	}) as never;
	const ledger: SubstrateEvent[] = [
		event({ session_id: "s1", ts: time.at(1), payload: { action: "session.rollback", rollback_id: RB1, to_ckpt_id: CKPT, pre_restore_ckpt_id: PRE } }),
		note(FORGET, ["mem_1", "mem_2"], { reason: "rollback", time: time.at(2) }),
		event({ session_id: "s1", ts: time.at(3), payload: { action: "session.rollback", rollback_id: RB2, to_ckpt_id: PRE, pre_restore_ckpt_id: CKPT } }),
	];
	const h = harness({ now: time.now, ledger, sql: sql as never, substrate: { writeMemory } });
	const request = async () => {
		const made = await h.create<ReinstatementData>(omp, "CF-SESSIONS-13", { session_id: "s1", rollback_id: RB1, undo_rollback_id: RB2 });
		if (!made.ok) throw new Error(made.error);
		return made.record.key;
	};
	const approve = (key: string) => h.act(operator, "CF-SESSIONS-13", key, "approve");
	const state = async (key: string) => (await h.features.get("CF-SESSIONS-13", key))?.state;
	return { time, h, ledger, writes, rows, failures, request, approve, state };
}

describe("memory reinstatement", () => {
	test("Given an undone rollback, when reinstatement is approved, then recall serves the replacements with provenance naming the originals.", async () => {
		const w = world();
		const key = await w.request();
		expect((await w.approve(key)).ok).toBe(true);
		expect(await w.state(key)).toBe("reinstated");
		expect(w.writes.map((write) => [write.text, write.source_event])).toEqual([
			["text mem_1", "mem_1"],
			["text mem_2", "mem_2"],
		]);
	});

	test("Given one entry was also removed by a governed forget, when applied, then it is not restored.", async () => {
		const w = world();
		const key = await w.request();
		w.ledger.push(note(OTHER, ["mem_2"], { reason: "operator", time: w.time.at(4) }));
		await w.approve(key);
		expect(await w.state(key)).toBe("refused");
		expect(w.writes).toEqual([]);
	});

	test("Given a retry after a crash, when applied, then no entry is written twice.", async () => {
		const w = world();
		const key = await w.request();
		w.failures.after = 1;
		await w.approve(key);
		expect(await w.state(key)).toBe("approved");
		w.failures.after = Number.POSITIVE_INFINITY;
		await w.h.sweep();
		expect(await w.state(key)).toBe("reinstated");
		expect(w.writes.map((write) => write.source_event)).toEqual(["mem_1", "mem_2"]);
	});
});

describe("reinstatement limits", () => {
	test("an unrelated bulk forget does not refuse it", async () => {
		const w = world();
		const key = await w.request();
		const others = Array.from({ length: 60 }, (_, n) => `other_${n}`);
		const draft = buildForgetEvent({ forget_id: OTHER, reason: "operator", actor: "agent", entry_count: 60, entry_ids: others.slice(0, 50), counts: { ...zero, marked: 60 }, plane: { ...planes, deleted: 60 }, session_id: "s2" });
		w.ledger.push(event({ session_id: "s2", ts: w.time.at(4), payload: { ...draft.payload } }));
		await w.approve(key);
		expect(await w.state(key)).toBe("reinstated");
	});

	test("a decision written since the rollback is kept, not superseded by the old text", async () => {
		const w = world();
		const old = w.rows.get("mem_1");
		if (old === undefined) throw new Error("no row");
		w.rows.set("mem_1", { ...old, kind: "decision" });
		w.rows.set("mem_new", { ...old, id: "mem_new", kind: "decision", body: "newer", superseded_by: null });
		const key = await w.request();
		await w.approve(key);
		expect(await w.state(key)).toBe("reinstated");
		expect(w.writes.map((write) => write.source_event)).toEqual(["mem_2"]);
	});

	test("a replacement the write gate denies refuses it with the reason", async () => {
		const w = world();
		const key = await w.request();
		w.failures.deny = "review.required";
		await w.approve(key);
		const record = await w.h.features.get<ReinstatementData>("CF-SESSIONS-13", key);
		expect(record?.state).toBe("refused");
		expect(record?.data.refusal).toContain("review.required");
	});

	test("the owner requests it after an operator ran the rollback", async () => {
		const time = clock();
		const ledger = [
			event({ session_id: "s1", surface: "cursor", ts: time.at(1), payload: { action: "session.rollback", rollback_id: RB1, to_ckpt_id: CKPT, pre_restore_ckpt_id: PRE } }),
			event({ session_id: "s1", surface: "cursor", ts: time.at(2), payload: { ...buildForgetEvent({ forget_id: FORGET, reason: "rollback", actor: "human", entry_count: 1, entry_ids: ["mem_1"], counts: { ...zero, marked: 1 }, plane: { ...planes, deleted: 1 }, session_id: "s1", rollback_id: RB1 }).payload } }),
		];
		const sql = () => Promise.resolve([{ writer: "omp", superseded_by: forgetMarker(FORGET) }]);
		const h = harness({ now: time.now, ledger, sql: sql as never, config: { tokens: new Map([["t", "cursor"]]), operatorTokens: new Set(["t"]) } });
		const made = await h.create<ReinstatementData>(omp, "CF-SESSIONS-13", { session_id: "s1", rollback_id: RB1, undo_rollback_id: RB2 });
		expect(made.ok && made.record.data.entryIds).toEqual(["mem_1"]);
	});
});

describe("plane deletions", () => {
	function deletion() {
		const time = clock();
		const documents = new Set(["mem_1"]);
		const state = { down: true, deletions: 0 };
		const ledger: SubstrateEvent[] = [];
		const memoryForget: NonNullable<FakeSubstrate["memoryForget"]> = async () => {
			if (!state.down) {
				for (const id of documents) {
					documents.delete(id);
					state.deletions += 1;
				}
			}
			const pending = documents.size;
			return {
				forget_id: FORGET,
				marker: forgetMarker(FORGET),
				reason: "rollback",
				at: time.at(0),
				entry_count: 1,
				counts: { ...zero, marked: 1 },
				plane: { ...planes, pending, deleted: 1 - pending },
				plane_pending: pending,
				entries: [],
				ledger: { emitted: false, reason: "not recorded by this fake" },
			};
		};
		const h = harness({ now: time.now, ledger, substrate: { memoryForget } });
		const open = async () => {
			const pending = note(FORGET, ["mem_1"], { reason: "rollback", pending: 1, time: time.at(0) });
			ledger.push(pending);
			await h.observe(pending);
		};
		return { time, h, state, documents, open };
	}

	test("Given the client is gone and Hindsight recovers, when the sweep runs, then the documents are deleted and the record completes.", async () => {
		const w = deletion();
		await w.open();
		await w.h.sweep();
		expect((await w.h.features.get("CF-SESSIONS-14", FORGET))?.state).toBe("pending");
		w.state.down = false;
		w.time.advance(120);
		await w.h.sweep();
		expect(w.documents.size).toBe(0);
		expect((await w.h.features.get("CF-SESSIONS-14", FORGET))?.state).toBe("completed");
	});

	test("Given the client's sync and the sweep resend together, when both run, then the deletion happens once and one completion is recorded.", async () => {
		const w = deletion();
		await w.open();
		w.state.down = false;
		await Promise.all([w.h.features.act("CF-SESSIONS-14", FORGET, "complete"), w.h.features.act("CF-SESSIONS-14", FORGET, "complete")]);
		expect(w.state.deletions).toBe(1);
		expect(w.h.emitted.filter((entry) => entry.action === "sessions.plane-deletion.completed")).toHaveLength(1);
	});
});
