import { eventHash } from "../../../event.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import type { Actor } from "../../engine/types.ts";

export const agent = (surface: Surface): Actor => ({ surface, isOperator: false, isServer: false });
export const operator = (surface: Surface): Actor => ({ surface, isOperator: true, isServer: false });

export const T0 = Date.parse("2027-03-01T10:00:00.000Z");

export function clock(start: number = T0): { now: () => Date; advance: (ms: number) => void } {
	let time = start;
	return {
		now: () => new Date(time),
		advance: (ms) => {
			time += ms;
		},
	};
}

export function ledgerEvent(id: string, fields: Partial<Omit<SubstrateEvent, "id" | "hash">> = {}): SubstrateEvent {
	const event = {
		id,
		ts: new Date(T0).toISOString(),
		surface: "omp" as const,
		session_id: null,
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: null,
		branch: null,
		actor: "agent" as const,
		kind: "note" as const,
		summary: id,
		payload: {},
		prev: null,
		...fields,
	};
	return { ...event, hash: eventHash(event) };
}
