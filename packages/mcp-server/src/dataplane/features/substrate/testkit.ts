/** Test doubles for the substrate features: the database, the ledger and the clock, at their client boundaries. */
import type { SQL } from "bun";
import type { EventInput, SubstrateEvent, Surface } from "../../../types.ts";
import type { Substrate } from "../../../service.ts";
import { stub } from "../../../test-support.ts";
import type { Actor } from "../../engine/types.ts";

export const OPERATOR: Actor = { surface: "omp", isOperator: true, isServer: false };
export const OPERATOR_TWO: Actor = { surface: "codex", isOperator: true, isServer: false };
export const SURFACE: Actor = { surface: "cursor", isOperator: false, isServer: false };

export interface Clock {
	readonly now: () => Date;
	advance(ms: number): void;
	at(offsetMs?: number): string;
}

export function clock(start = "2026-12-01T00:00:00.000Z"): Clock {
	let time = Date.parse(start);
	return {
		now: () => new Date(time),
		advance: (ms) => {
			time += ms;
		},
		at: (offsetMs = 0) => new Date(time + offsetMs).toISOString(),
	};
}

/** A database that answers each statement from `answer`; its text has `?` where a value is bound. */
export function fakeSql(answer: (text: string, values: readonly unknown[]) => readonly unknown[]): SQL {
	const run = async (strings: TemplateStringsArray, ...values: unknown[]) => answer(strings.join("?"), values);
	return stub<SQL>(Object.assign(run, { unsafe: async (text: string) => answer(text, []) }));
}

let sequence = 0;

export function ledgerEvent(action: string, ts: string, payload: Record<string, unknown>, surface: Surface = "substrate"): SubstrateEvent {
	sequence += 1;
	return {
		id: `event-${sequence}`,
		ts,
		surface,
		session_id: null,
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: null,
		branch: null,
		actor: "agent",
		kind: "note",
		summary: action,
		payload,
		action,
		hash: `hash-${sequence}`,
		prev: null,
	};
}

/** A service that only records the events emitted through it. */
export function recordingSubstrate(emitted: EventInput[]): Partial<Substrate> {
	const emit = async (input: EventInput) => {
		emitted.push(input);
		return { event: ledgerEvent(input.action ?? "", input.ts ?? "2026-12-01T00:00:00.000Z", input.payload ?? {}, input.surface), stored: true };
	};
	return stub<Substrate>({ emit });
}

export function named(events: readonly EventInput[], action: string): EventInput[] {
	return events.filter((event) => event.action === action);
}
