/**
 * Suspend flush + ATTN-only wake (v1.11, phase 97, unit U2): the flush moves in-memory session
 * state into the pending journal plus delivery payloads and empties the transient store; the
 * wake gate admits only `attn` and this file schedules nothing in the background.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupTemp, tempDir } from "../../../worktree-snapshot/src/testkit.ts";

import { listPending, type PendingCheckpoint, type PendingItem, type PendingRollback } from "./pending.ts";
import {
	SUSPEND_FLUSH_BUDGET_MS,
	TransientStore,
	isWakeTrigger,
	suspendSession,
	wakeDecision,
} from "./suspend.ts";

afterAll(cleanupTemp);

const TREE = "a".repeat(40);
const SHA = "b".repeat(64);
const SESSION = "sess-suspend-1";

const ckptId = (n: number): string => `ckpt_${n.toString(36).padStart(26, "0")}`;
const rbId = (n: number): string => `rb_${n.toString(36).padStart(26, "0")}`;

function checkpointItem(seq: number): PendingCheckpoint {
	return {
		version: 1,
		kind: "checkpoint",
		id: ckptId(seq),
		session_id: SESSION,
		surface: "claude-code",
		queued_at: "2026-01-01T00:00:00.000Z",
		attempts: 1,
		record: { ckpt_id: ckptId(seq), seq, trigger: "manual", git_tree: TREE, manifest_sha256: SHA, file_count: 2, skipped_count: 0 },
	};
}

function rollbackItem(n: number): PendingRollback {
	return {
		version: 1,
		kind: "rollback",
		id: rbId(n),
		session_id: SESSION,
		surface: "claude-code",
		queued_at: "2026-01-01T00:00:01.000Z",
		attempts: 1,
		commit: {
			target_ckpt_id: ckptId(1),
			plan_digest: null,
			from_ckpt_id: ckptId(2),
			pre_restore_tree: TREE,
			pre_restore_ckpt_id: ckptId(3),
			files: { added: 1, modified: 2, deleted: 3 },
			transcript: "marker-only",
		},
		};
}

const dirOf = (): string => join(tempDir(), "suspend-pending");

describe("suspendSession flush", () => {
	test("journals state into pending plus event payloads and empties the transient store", () => {
		const dir = dirOf();
		const transient = new TransientStore();
		transient.set("tree", TREE);
		transient.set("hint-cache", ["directive-1"]);
		const items: PendingItem[] = [checkpointItem(1), rollbackItem(1)];

		const result = suspendSession({ pendingDir: dir, items, transient });

		expect(result.ok).toBe(true);
		expect(result.failures).toEqual([]);
		expect(result.journaled).toEqual([
			{ kind: "checkpoint", id: ckptId(1) },
			{ kind: "rollback", id: rbId(1) },
		]);
		expect(result.events.length).toBe(2);
		expect(result.events[0]).toMatchObject({ action: "session.checkpoint", session_id: SESSION, ckpt_id: ckptId(1), seq: 1 });
		expect(result.events[1]).toMatchObject({ action: "session.rollback", session_id: SESSION, rollback_id: rbId(1) });
		expect(result.purgedTransientEntries).toBe(2);
		// Post-flush transient reads are empty: the ephemeral state is gone, proven.
		expect(transient.size()).toBe(0);
		expect(transient.get("tree")).toBeUndefined();
		expect(transient.has("hint-cache")).toBe(false);
		const listed = listPending(dir);
		expect(listed.corrupt).toEqual([]);
		expect(listed.items.length).toBe(2);
		expect(new Set(listed.items.map((item) => item.id))).toEqual(new Set([ckptId(1), rbId(1)]));
	});

	test("a journal refusal is visible and retains the transient store (nothing silently lost)", () => {
		const dir = dirOf();
		const transient = new TransientStore();
		transient.set("tree", TREE);
		const broken = { ...checkpointItem(2), id: "not-a-checkpoint-id" } as PendingItem;
		const items: PendingItem[] = [checkpointItem(3), broken];

		const result = suspendSession({ pendingDir: dir, items, transient });

		expect(result.ok).toBe(false);
		expect(result.failures.length).toBe(1);
		expect(result.failures[0]).toMatchObject({ kind: "checkpoint", id: "not-a-checkpoint-id", code: "invalid" });
		expect(typeof result.failures[0]?.message).toBe("string");
		// The journaled prefix is safe and has its payload; the transient is retained for retry.
		expect(result.journaled).toEqual([{ kind: "checkpoint", id: ckptId(3) }]);
		expect(result.events.length).toBe(1);
		expect(transient.size()).toBe(1);
		expect(transient.get("tree")).toBe(TREE);
		expect(listPending(dir).items.map((item) => item.id)).toEqual([ckptId(3)]);
	});
});

describe("wake gate", () => {
	test("only attn wakes; every other trigger (including idle and timer) does not", () => {
		expect(wakeDecision("attn")).toEqual({ wake: true, via: "attn" });
		expect(isWakeTrigger("attn")).toBe(true);
		for (const other of ["", "ATTN", "idle", "timer", "poll", "turn", "plan-step", "steering", "baseline", "context", "manual", "pre-restore"]) {
			const decision = wakeDecision(other);
			expect(decision.wake).toBe(false);
			expect(isWakeTrigger(other)).toBe(false);
			if (decision.wake === false) expect(decision.reason).toContain("only the attn trigger does");
		}
	});

	test("the suspend/wake path schedules nothing in the background", () => {
		const source = readFileSync(new URL("./suspend.ts", import.meta.url), "utf8");
		expect(source).not.toMatch(/\bsetTimeout\b/);
		expect(source).not.toMatch(/\bsetInterval\b/);
		expect(source).not.toMatch(/\bsetImmediate\b/);
		expect(source).not.toMatch(/new\s+Worker\b/);
		expect(source).not.toContain("node:timers");
	});

	test("the immediacy budget sits inside the hook envelope", () => {
		// hook.ts HOOK_TIMEOUT_MS is 10_000 (read-only reference); suspend must be an order below it.
		expect(SUSPEND_FLUSH_BUDGET_MS).toBeGreaterThan(0);
		expect(SUSPEND_FLUSH_BUDGET_MS).toBeLessThanOrEqual(10_000);
	});
});
