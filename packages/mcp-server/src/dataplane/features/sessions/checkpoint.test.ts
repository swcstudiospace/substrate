import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnRunner } from "../../../../../worktree-snapshot/src/index.ts";
import { createCheckpoint } from "../../../../../cli/src/session/checkpoint.ts";
import { pruneCheckpoints, type PlaneCall } from "../../../../../cli/src/session/prune.ts";
import type { SubstrateEvent } from "../../../types.ts";
import { coverageLines } from "./checkpoint.ts";
import { clock, event, harness, omp } from "./testkit.ts";

const ckpt = (n: number) => `ckpt_${String(n).repeat(26)}`;

function world() {
	const time = clock();
	const ledger: SubstrateEvent[] = [];
	const h = harness({ now: time.now, ledger });
	const record = async (value: SubstrateEvent) => {
		ledger.push(value);
		await h.observe(value);
	};
	const checkpoint = (n: number) => record(event({ session_id: "s1", ts: time.at(0), payload: { action: "session.checkpoint", ckpt_id: ckpt(n), seq: n, git_tree: "a".repeat(40) } }));
	return { time, h, record, checkpoint };
}

describe("checkpoint retention", () => {
	test("Given a session's only checkpoint is old, when swept, then it is not marked due.", async () => {
		const w = world();
		await w.checkpoint(1);
		w.time.advance(30 * 86_400);
		await w.h.sweep();
		expect((await w.h.features.list("CF-SESSIONS-11")).map((record) => record.state)).toEqual(["retained"]);
	});

	test("Given a hold is placed while the CLI prune runs, when the CLI asks before deleting, then the held ref is kept.", async () => {
		const w = world();
		const worktree = mkdtempSync(join(tmpdir(), "prune-"));
		const run = spawnRunner;
		await run(["git", "-C", worktree, "init", "-q"]);
		await Bun.write(join(worktree, "a.txt"), "one");
		const pinned = await createCheckpoint({
			worktree,
			sessionId: "s1",
			trigger: "manual",
			surface: "omp",
			client: { recordCheckpoint: async () => ({ ok: true, value: { ckpt_id: "", event_id: "evt_x", stored: true } }) } as never,
			now: w.time.now,
			randomBytes: (length) => new Uint8Array(length),
		});
		const { ckpt_id: id, ref } = pinned.checkpoint;
		await w.record(event({ session_id: "s1", ts: w.time.at(0), payload: { action: "session.checkpoint", ckpt_id: id, seq: 1, git_tree: "a".repeat(40) } }));
		await w.checkpoint(2);
		w.time.advance(30 * 86_400);
		await w.h.sweep();
		const due = await w.h.features.list("CF-SESSIONS-11", { state: "due" });
		expect(due).toHaveLength(1);
		let held = false;
		const call: PlaneCall = async (_tool, args) => {
			// The hold lands after the server marked the checkpoint due and before the CLI deletes.
			if (!held) {
				held = true;
				await w.h.act(omp, "CF-SESSIONS-11", due[0]?.key ?? "", "hold", { reason: "bisecting" });
			}
			if (args["key"] === undefined) return { ok: true, records: due };
			return { ok: true, record: await w.h.features.get("CF-SESSIONS-11", String(args["key"])) };
		};
		const result = await pruneCheckpoints({ worktree, run, now: w.time.now, call });
		expect(result).toEqual({ pruned: [], kept: [id], failed: [] });
		expect((await run(["git", "-C", worktree, "rev-parse", "--verify", "-q", ref])).code).toBe(0);
		rmSync(worktree, { recursive: true, force: true });
	});
});

describe("checkpoint coverage", () => {
	const edit = (w: ReturnType<typeof world>) => w.record(event({ session_id: "s1", kind: "file.edit", ts: w.time.at(1) }));
	const state = async (w: ReturnType<typeof world>) => (await w.h.features.list("CF-SESSIONS-12"))[0]?.state;

	test("Given a session records edits and no checkpoint, when the threshold passes, then its next brief says it has no rollback point.", async () => {
		const w = world();
		for (let n = 0; n < 5; n += 1) await edit(w);
		expect(await state(w)).toBe("uncovered");
		const lines = await coverageLines({ features: w.h.features, lock: w.h.lock } as never, "omp", "s1");
		expect(lines[0]).toContain("no rollback point");
	});

	test("coverage stops counting at the threshold", async () => {
		const w = world();
		for (let n = 0; n < 8; n += 1) await edit(w);
		await w.h.sweep();
		const [line] = await coverageLines({ features: w.h.features, lock: w.h.lock } as never, "omp", "s1");
		expect(line).toContain("5 or more file changes");
	});

	test("Given a checkpoint synced late from offline, when stored, then the session returns to covered.", async () => {
		const w = world();
		for (let n = 0; n < 5; n += 1) await edit(w);
		// Taken offline before the edits were seen, stored now.
		await w.record(event({ session_id: "s1", ts: w.time.at(500), payload: { action: "session.checkpoint", ckpt_id: ckpt(1), seq: 1, git_tree: "a".repeat(40), taken_at_ms: 1 } }));
		expect(await state(w)).toBe("covered");
	});
});
