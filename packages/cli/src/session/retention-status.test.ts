/**
 * `retention-status.ts`: the posture view reports depth/cap/near-full, unsynced counts, the oldest
 * unsynced age, and the last flush outcome — and proves it never writes (directory snapshots before
 * and after every read are identical, and no temp files remain).
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupTemp, tempDir } from "../../../worktree-snapshot/src/testkit.ts";
import { MAX_PENDING_ITEMS, type PendingCheckpoint, writePending } from "./pending.ts";
import {
	NEAR_FULL_AT,
	defaultReceiptPath,
	formatRetentionStatus,
	parseRetentionArgs,
	readFlushOutcome,
	readRetentionStatus,
	retentionStatusView,
} from "./retention-status.ts";

afterAll(cleanupTemp);
setDefaultTimeout(60_000);

const TREE = "a".repeat(40);
const SHA = "b".repeat(64);
const NOW_MS = Date.parse("2026-06-01T00:00:00.000Z");
const OLD_QUEUED = "2026-01-01T00:00:00.000Z";

/** Deterministically derive a valid checkpoint id (`/^ckpt_[0-9a-z]{26}$/`) from a friendly name, keeping the readable prefix. */
function ckptId(name: string): string {
	const base = name.replace(/^ckpt_/, "").toLowerCase().replace(/[^0-9a-z]/g, "") || "x";
	return `ckpt_${(base + "0".repeat(26)).slice(0, 26)}`;
}

function checkpoint(name: string, overrides: Partial<PendingCheckpoint> = {}): PendingCheckpoint {
	const id = ckptId(name);
	return {
		version: 1,
		kind: "checkpoint",
		id,
		session_id: "sess-1",
		surface: "claude-code",
		queued_at: OLD_QUEUED,
		attempts: 3,
		record: { ckpt_id: id, seq: 1, trigger: "manual", git_tree: TREE, manifest_sha256: SHA, file_count: 2, skipped_count: 0 },
		...overrides,
	};
}

/** Every file name and byte under a directory, or the bytes of one file, for the read-only proof. */
function snapshot(path: string): string {
	try {
		if (statSync(path).isDirectory()) {
			const names = readdirSync(path).sort();
			return JSON.stringify(names.map((name) => [name, readFileSync(join(path, name), "utf8")]));
		}
		return readFileSync(path, "utf8");
	} catch {
		return "(missing)";
	}

}

function readOnly(dir: string, receipt: string | undefined, fn: () => void): void {
	const before = snapshot(dir);
	const receiptBefore = receipt === undefined ? "(none)" : snapshot(receipt);
	fn();
	expect(snapshot(dir)).toBe(before);
	if (receipt !== undefined) expect(snapshot(receipt)).toBe(receiptBefore);
	expect(readdirSync(dir).some((name) => name.endsWith(".tmp"))).toBe(false);
}

describe("empty journal", () => {
	test("reports zeros, no oldest, and an unknown last flush", () => {
		const dir = join(tempDir(), "pending");
		const status = readRetentionStatus(dir, NOW_MS);
		expect(status.depth).toBe(0);
		expect(status.cap).toBe(MAX_PENDING_ITEMS);
		expect(status.cap).toBe(500);
		expect(status.nearFullAt).toBe(NEAR_FULL_AT);
		expect(status.nearFullAt).toBe(400);
		expect(status.nearFull).toBe(false);
		expect(status.full).toBe(false);
		expect(status.unsynced).toBe(0);
		expect(status.neverAttempted).toBe(0);
		expect(status.corrupt).toBe(0);
		expect(status.overflow).toBe(false);
		expect(status.oldest).toBeNull();
		expect(status.lastFlush.state).toBe("unknown");
		const view = retentionStatusView(status);
		for (const field of ["command", "depth", "cap", "nearFullAt", "nearFull", "full", "unsynced", "neverAttempted", "corrupt", "overflow", "oldest", "lastFlush"]) {
			expect(field in view).toBe(true);
		}
		const lines = formatRetentionStatus(status).join("\n");
		expect(lines).toContain("0/500");
		expect(lines).toContain("oldest unsynced: none");
		expect(lines).toContain("last flush: unknown");
	});
});

describe("seeded journal", () => {
	test("counts unsynced, finds the oldest age, and splits never-attempted", () => {
		const dir = join(tempDir(), "pending");
		writePending(dir, checkpoint("ckpt_aaa", { queued_at: "2026-05-01T00:00:00.000Z", attempts: 0 }));
		writePending(dir, checkpoint("ckpt_bbb", { queued_at: OLD_QUEUED, attempts: 3 }));
		writePending(dir, checkpoint("ckpt_ccc", { queued_at: "2026-02-01T00:00:00.000Z", attempts: 1 }));
		const status = readRetentionStatus(dir, NOW_MS);
		expect(status.depth).toBe(3);
		expect(status.unsynced).toBe(3);
		expect(status.neverAttempted).toBe(1);
		expect(status.oldest?.id).toBe(ckptId("ckpt_bbb"));
		expect(status.oldest?.queuedAt).toBe(OLD_QUEUED);
		expect(status.oldest?.ageMs).toBe(NOW_MS - Date.parse(OLD_QUEUED));
		expect(status.oldest?.attempts).toBe(3);
		const lines = formatRetentionStatus(status).join("\n");
		expect(lines).toContain("unsynced: 3 item(s), 1 never attempted");
		expect(lines).toContain(ckptId("ckpt_bbb"));
		expect(lines).toContain(OLD_QUEUED);
	});
});

describe("near-full and full", () => {
	test("warns at 400, stays quiet at 399", () => {
		const dir = join(tempDir(), "pending");
		for (let n = 0; n < NEAR_FULL_AT - 1; n++) {
			writePending(dir, checkpoint(`ckpt_n${n.toString().padStart(4, "0")}`, { record: { ckpt_id: ckptId(`ckpt_n${n.toString().padStart(4, "0")}`), seq: n + 1, trigger: "manual", git_tree: TREE, manifest_sha256: SHA, file_count: 1, skipped_count: 0 } }));
		}
		const below = readRetentionStatus(dir, NOW_MS);
		expect(below.depth).toBe(NEAR_FULL_AT - 1);
		expect(below.nearFull).toBe(false);
		expect(formatRetentionStatus(below).join("\n")).toContain("status: ok");
		writePending(dir, checkpoint("ckpt_top", { record: { ckpt_id: ckptId("ckpt_top"), seq: 99999, trigger: "manual", git_tree: TREE, manifest_sha256: SHA, file_count: 1, skipped_count: 0 } }));
		const at = readRetentionStatus(dir, NOW_MS);
		expect(at.depth).toBe(NEAR_FULL_AT);
		expect(at.nearFull).toBe(true);
		expect(at.full).toBe(false);
		expect(formatRetentionStatus(at).join("\n")).toContain("warning: the pending journal is near-full");
	});

	test("reports full plus corrupt files without deleting them", () => {
		const dir = join(tempDir(), "pending");
		mkdirSync(dir, { recursive: true });
		for (let n = 0; n < MAX_PENDING_ITEMS; n++) writeFileSync(join(dir, `junk-${n.toString().padStart(3, "0")}.json`), n === 0 ? "{oops" : '{"kind":"nope"}');
		const status = readRetentionStatus(dir, NOW_MS);
		expect(status.depth).toBe(MAX_PENDING_ITEMS);
		expect(status.full).toBe(true);
		expect(status.unsynced).toBe(0);
		expect(status.corrupt).toBe(MAX_PENDING_ITEMS);
		const lines = formatRetentionStatus(status).join("\n");
		expect(lines).toContain("warning: the pending journal is full");
		expect(lines).toContain("corrupt journal file(s) skipped, not deleted");
		// The corrupt files are still there: the read deleted nothing.
		expect(readdirSync(dir)).toHaveLength(MAX_PENDING_ITEMS);
	});
});

describe("last flush outcome", () => {
	test("missing receipt reads as unknown", () => {
		expect(readFlushOutcome(undefined)).toEqual({ state: "unknown", detail: "no flush receipt yet" });
		expect(readFlushOutcome(join(tempDir(), "absent.json")).state).toBe("unknown");
	});

	test("a recorded receipt is surfaced with its counts", () => {
		const dir = join(tempDir(), "pending");
		const receipt = defaultReceiptPath(dir);
		// The default receipt lives beside the journal dir, never inside it (so it never counts toward the cap).
		expect(receipt.startsWith(dir + "/")).toBe(false);
		writeFileSync(receipt, JSON.stringify({ version: 1, outcome: "ok", at: "2026-11-30T10:00:00.000Z", delivered: 12, failed: 0, remaining: 3 }));
		const status = readRetentionStatus(dir, NOW_MS, receipt);
		expect(status.lastFlush.state).toBe("ok");
		expect(status.lastFlush.delivered).toBe(12);
		expect(formatRetentionStatus(status).join("\n")).toContain("last flush: ok at 2026-11-30T10:00:00.000Z (12 delivered, 0 failed, 3 remaining)");
	});

	test("malformed receipts read as unknown, never throw", () => {
		const dir = tempDir();
		const bad = join(dir, "bad.json");
		writeFileSync(bad, "{oops");
		expect(readFlushOutcome(bad).state).toBe("unknown");
		const wrong = join(dir, "wrong.json");
		writeFileSync(wrong, JSON.stringify({ version: 1, outcome: "vaporized" }));
		expect(readFlushOutcome(wrong)).toEqual({ state: "unknown", detail: "the flush receipt has an unknown outcome" });
	});
});

describe("read-only proof", () => {
	test("no read writes anywhere, inside the journal or beside it", () => {
		const dir = join(tempDir(), "pending");
		writePending(dir, checkpoint("ckpt_aaa", { attempts: 0 }));
		writePending(dir, checkpoint("ckpt_bbb", { attempts: 2 }));
		const receipt = defaultReceiptPath(dir);
		writeFileSync(receipt, JSON.stringify({ version: 1, outcome: "partial", delivered: 1, failed: 1, remaining: 2 }));
		readOnly(dir, receipt, () => {
			const status = readRetentionStatus(dir, NOW_MS, receipt);
			retentionStatusView(status);
			formatRetentionStatus(status);
			readFlushOutcome(receipt);
			readFlushOutcome(join(tempDir(), "missing.json"));
			parseRetentionArgs([]);
			parseRetentionArgs(["--json"]);
		});
	});
});

describe("argument grammar", () => {
	test("accepts nothing or --json, refuses the rest", () => {
		expect(parseRetentionArgs([])).toEqual({ json: false });
		expect(parseRetentionArgs(["--json"])).toEqual({ json: true });
		expect("error" in parseRetentionArgs(["--verbose"])).toBe(true);
	});
});

describe("no background machinery", () => {
	test("the module starts no timers, daemons, or units", () => {
		const source = readFileSync(new URL("./retention-status.ts", import.meta.url), "utf8");
		for (const banned of ["setInterval", "setTimeout", "setImmediate", "queueMicrotask", "Worker", "systemd", "spawnSync", "spawn("]) {
			expect(source).not.toContain(banned);
		}
	});
});
