/**
 * `substrate session prune` (CF-SESSIONS-11): deletes the local git refs of checkpoints the server marked due. Each
 * local checkpoint is asked about by its own record, just before its ref would be deleted, so other hosts' records
 * never crowd it out and a hold keeps it; a ref that cannot be deleted stays due.
 */
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import type { Clock, Runner } from "../../../worktree-snapshot/src/index.ts";
import { listLocalCheckpoints } from "./checkpoint.ts";

const FEATURE = "CF-SESSIONS-11";

/** One data plane tool call: the tool's outcome, or null when the server did not answer. */
export type PlaneCall = (tool: "dataplane_get" | "dataplane_act", args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;

export interface PruneResult {
	readonly pruned: string[];
	/** Held on the server, so the ref stays. */
	readonly kept: string[];
	readonly failed: { readonly ckptId: string; readonly reason: string }[];
}

interface DueRecord {
	readonly key: string;
	readonly state: string;
	readonly ckptId: string;
}

function dueRecord(value: unknown): DueRecord | null {
	if (value === null || typeof value !== "object") return null;
	const { key, state, data } = value as { key?: unknown; state?: unknown; data?: { ckptId?: unknown } };
	return typeof key === "string" && typeof state === "string" && typeof data?.ckptId === "string" ? { key, state, ckptId: data.ckptId } : null;
}

export async function pruneCheckpoints(params: { worktree: string; run: Runner; now: Clock; call: PlaneCall; host?: string }): Promise<PruneResult> {
	const result: PruneResult = { pruned: [], kept: [], failed: [] };
	const { checkpoints } = await listLocalCheckpoints({ worktree: params.worktree, run: params.run, now: params.now });
	for (const checkpoint of checkpoints) {
		const key = `${createHash("sha256").update(checkpoint.session_id).digest("hex").slice(0, 32)}|${checkpoint.ckpt_id}`;
		const asked = await params.call("dataplane_get", { feature: FEATURE, key });
		if (asked === null) throw new Error("the server did not answer about the local checkpoints");
		// No record (not yet observed, or another surface's) is not due.
		const due = dueRecord(asked["record"]);
		if (due?.state === "held") result.kept.push(due.ckptId);
		if (due?.state !== "due") continue;
		const deleted = await params.run(["git", "-C", params.worktree, "update-ref", "-d", checkpoint.ref]);
		if (deleted.code !== 0) {
			result.failed.push({ ckptId: due.ckptId, reason: "git could not delete the ref" });
			continue;
		}
		const reported = await params.call("dataplane_act", { feature: FEATURE, key: due.key, action: "pruned", input: { host: params.host ?? hostname() } });
		if (reported?.["ok"] === true) result.pruned.push(due.ckptId);
		else result.failed.push({ ckptId: due.ckptId, reason: "the ref was deleted but the server was not told" });
	}
	return result;
}
