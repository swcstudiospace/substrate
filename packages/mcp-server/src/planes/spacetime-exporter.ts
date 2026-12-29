/**
 * The CF-STEERING-05 exporter: moves the control plane's `steering.export` seam rows (steering changes and finished
 * dispatches) into the durable stores. Each row is
 * claimed in the module, written through the feature (create, claim, commit) and only then completed in the module, so a
 * crash at any point replays into the same record.
 */
import { createHash } from "node:crypto";
import { spacetimeRequest, SPACETIME_DEADLINE_MS, type SpacetimeFetch, type SpacetimeTarget } from "./spacetime.ts";
import { spacetimeSql } from "./spacetime-control.ts";

const OUTBOX = "CF-STEERING-05";
const CLAIM_LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

/** A `steering.export` seam row as `operator_seam_exports` shows it. */
export interface SeamExport {
	requestId: number;
	payload: string;
	state: "pending" | "dispatched" | "done" | "failed";
	attempts: number;
	updatedAtMs: number;
}

export interface SeamPort {
	list(): Promise<SeamExport[]>;
	/** Throws when another exporter holds the row. */
	claim(requestId: number, attemptsSeen: number): Promise<void>;
	complete(requestId: number): Promise<void>;
	fail(requestId: number, attempt: number, error: string): Promise<void>;
}

export type FeatureReply = { ok: true; state: string; replayed: boolean } | { ok: false; code: string; error: string };

/** The data plane as an operator token reaches it. */
export interface FeaturePort {
	call(action: "create" | "claim" | "commit" | "replay", key: string | null, input: Record<string, unknown>): Promise<FeatureReply>;
}

export interface ExportRound {
	exported: number;
	failed: number;
	/** Rows left alone: done, failed, or claimed by another exporter. */
	skipped: number;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** The create input of a row's record; throws when the payload is not an export. */
function exportInput(row: SeamExport): { input: Record<string, unknown>; hash: string } {
	const payload: unknown = JSON.parse(row.payload);
	if (!isObject(payload)) throw new Error("the export payload is not an object");
	const hash = createHash("sha256").update(row.payload).digest("hex");
	if (payload["export"] === "dispatch") {
		const { dispatch_id, session_id, surface, state, outcome_ref, outcome_hash } = payload;
		if (typeof dispatch_id !== "string" || typeof session_id !== "string" || typeof surface !== "string" || typeof state !== "string" || typeof outcome_ref !== "string" || typeof outcome_hash !== "string") {
			throw new Error("the export payload is missing a field");
		}
		return { hash, input: { request_id: row.requestId, payload_hash: hash, kind: "dispatch", dispatch: { dispatchId: dispatch_id, sessionId: session_id, surface, state, outcomeRef: outcome_ref, outcomeHash: outcome_hash } } };
	}
	const { export: kind, command_id, target_session_id, command_kind, state } = payload;
	if ((kind !== "directive" && kind !== "ack") || typeof command_id !== "string" || typeof target_session_id !== "string" || typeof command_kind !== "string" || typeof state !== "string") {
		throw new Error("the export payload is missing a field");
	}
	return { hash, input: { request_id: row.requestId, payload_hash: hash, kind, command: { commandId: command_id, targetSessionId: target_session_id, commandKind: command_kind, state } } };
}

function accepted(reply: FeatureReply, step: string): Extract<FeatureReply, { ok: true }> {
	if (!reply.ok) throw new Error(`${step} refused: ${reply.code}: ${reply.error}`);
	return reply;
}

/** Writes one claimed row durably. Returns only once the record is `done`. */
async function record(features: FeaturePort, row: SeamExport, attempt: number): Promise<void> {
	const { input, hash } = exportInput(row);
	const key = `${row.requestId}:${hash}`;
	let { state } = accepted(await features.call("create", null, input), "create");
	if (state === "done") return;
	// An operator replayed the seam row, so the record that gave up is replayed with it.
	if (state === "failed") state = accepted(await features.call("replay", key, { replay_id: `seam-${row.requestId}-${row.updatedAtMs}` }), "replay").state;
	if (state === "pending") accepted(await features.call("claim", key, { claim_id: `seam-${row.requestId}-${attempt}` }), "claim");
	accepted(await features.call("commit", key, { payload_hash: hash }), "commit");
}

/** One pass over every row that is due: pending ones, and claims whose lease has lapsed. */
export async function exportRound(seam: SeamPort, features: FeaturePort, now: () => number = Date.now): Promise<ExportRound> {
	const round: ExportRound = { exported: 0, failed: 0, skipped: 0 };
	for (const row of await seam.list()) {
		const due = row.state === "pending" || (row.state === "dispatched" && now() - row.updatedAtMs >= CLAIM_LEASE_MS);
		if (!due) {
			round.skipped += 1;
			continue;
		}
		try {
			await seam.claim(row.requestId, row.attempts);
		} catch {
			round.skipped += 1;
			continue;
		}
		// The module marks an exhausted row failed instead of claiming it.
		if (row.attempts >= MAX_ATTEMPTS) {
			round.failed += 1;
			continue;
		}
		const attempt = row.attempts + 1;
		try {
			await record(features, row, attempt);
			await seam.complete(row.requestId);
			round.exported += 1;
		} catch (error) {
			round.failed += 1;
			await seam.fail(row.requestId, attempt, error instanceof Error ? error.message : String(error));
		}
	}
	return round;
}

const EXPORT_STATES = ["pending", "dispatched", "done", "failed"] as const;

/** The seam over the module's HTTP API, with an operator identity's token. */
export function spacetimeSeam(target: SpacetimeTarget, send: SpacetimeFetch = fetch, deadlineMs = SPACETIME_DEADLINE_MS): SeamPort {
	const call = async (reducer: string, args: readonly unknown[]): Promise<void> => {
		const response = await spacetimeRequest(target, send, `/call/${reducer}`, JSON.stringify(args), deadlineMs);
		await response.body?.cancel();
	};
	return {
		list: async () =>
			(await spacetimeSql(target, send, "SELECT * FROM operator_seam_exports", deadlineMs))
				.map((row): SeamExport => {
					const state = EXPORT_STATES.find((candidate) => candidate === row["state"]);
					const payload = row["payload"];
					if (state === undefined || typeof payload !== "string") throw new Error("operator_seam_exports: unexpected row");
					return { requestId: Number(row["request_id"]), payload, state, attempts: Number(row["attempts"]), updatedAtMs: Number(row["updated_at_ms"]) };
				})
				.sort((a, b) => a.requestId - b.requestId),
		claim: (requestId, attemptsSeen) => call("claim_seam_export", [requestId, attemptsSeen]),
		complete: (requestId) => call("complete_seam_export", [requestId]),
		fail: (requestId, attempt, error) => call("fail_seam_export", [requestId, attempt, error.slice(0, 500)]),
	};
}

/** Reads a `dataplane_act` reply's text into a {@link FeatureReply}. */
export function featureReply(text: string): FeatureReply {
	const outcome: unknown = JSON.parse(text);
	if (isObject(outcome)) {
		const stored = outcome["record"];
		if (outcome["ok"] === true && isObject(stored) && typeof stored["state"] === "string") {
			return { ok: true, state: stored["state"], replayed: outcome["replayed"] === true };
		}
		const { code, error } = outcome;
		if (outcome["ok"] === false && typeof code === "string" && typeof error === "string") return { ok: false, code, error };
	}
	throw new Error("dataplane_act: unexpected reply");
}

/** Calls CF-STEERING-05 through `dataplane_act`; `callTool` returns the tool's text content. */
export function dataplaneFeatures(callTool: (name: string, args: Record<string, unknown>) => Promise<string>): FeaturePort {
	return {
		call: async (action, key, input) => featureReply(await callTool("dataplane_act", { feature: OUTBOX, action, input, ...(key === null ? {} : { key }) })),
	};
}
