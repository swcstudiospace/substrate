/** Ledger events and actors for the observability tests. */
import { createHash } from "node:crypto";
import type { SubstrateEvent } from "../../../types.ts";
import { type Actor, WRITER_FIELD, type Writer } from "../../engine/types.ts";

export const OMP: Actor = { surface: "omp", isOperator: false, isServer: false };
export const OPERATOR: Actor = { surface: "omp", isOperator: true, isServer: false };
export const START = Date.parse("2026-03-01T12:00:00.000Z");

export const at = (offsetSeconds: number): string => new Date(START + offsetSeconds * 1000).toISOString();

export function clock(): { now: () => Date; advance: (seconds: number) => void } {
	let current = START;
	return {
		now: () => new Date(current),
		advance: (seconds) => {
			current += seconds * 1000;
		},
	};
}

/** A ledger event as the server stores one: stamped as written by its surface, unless `writer` says otherwise (null: unstamped). */
export function event(id: string, overrides: Partial<SubstrateEvent> & { readonly writer?: Writer | null } = {}): SubstrateEvent {
	const { writer, payload, ...rest } = overrides;
	const stamp = writer === undefined ? (rest.surface ?? "omp") : writer;
	return {
		id,
		ts: at(0),
		surface: "omp",
		session_id: "s1",
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: null,
		branch: null,
		actor: "agent",
		kind: "note",
		summary: id,
		hash: createHash("sha256").update(id).digest("hex"),
		prev: null,
		...rest,
		payload: { ...payload, ...(stamp === null ? {} : { [WRITER_FIELD]: stamp }) },
	};
}

export function receipt(callId: string, options: { offset?: number; outcome?: string; ms?: number; seq?: number; session?: string; output?: string } = {}): SubstrateEvent {
	const offset = options.offset ?? 0;
	return event(`ev-${callId}`, {
		kind: "tool.call",
		ts: at(offset),
		session_id: options.session ?? "s1",
		payload: {
			action: "tool.receipt",
			call_id: callId,
			tool: "bash",
			outcome: options.outcome ?? "ok",
			started_at: at(offset),
			duration_ms: options.ms ?? 10,
			args_digest: "a".repeat(64),
			args_keys: [],
			...(options.seq === undefined ? {} : { call_seq: options.seq }),
			...(options.output === undefined ? {} : { output: options.output }),
		},
	});
}
