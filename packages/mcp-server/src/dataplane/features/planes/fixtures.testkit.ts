import type { SubstrateConfig } from "../../../config.ts";
import type { EmitOptions, Substrate } from "../../../service.ts";
import { stub } from "../../../test-support.ts";
import type { EventInput, SubstrateEvent } from "../../../types.ts";
import type { SQL } from "bun";
import { testHarness } from "../../engine/testing.ts";
import type { Actor, FeatureId, FeatureModule, FeatureRecord, Outcome, TestHarness } from "../../engine/types.ts";
import type { PlanesPort } from "./port.ts";

export const OPERATOR: Actor = { surface: "claude-code", isOperator: true, isServer: false };
export const SECOND: Actor = { surface: "omp", isOperator: true, isServer: false };
export const THIRD: Actor = { surface: "hermes", isOperator: true, isServer: false };
export const START = Date.parse("2026-03-02T12:00:00.000Z");
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function ledgerEvent(id: string, at: number, over: Partial<SubstrateEvent> = {}): SubstrateEvent {
	return {
		id,
		ts: new Date(at).toISOString(),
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
		payload: {},
		hash: id,
		prev: null,
		...over,
	};
}

export interface World {
	readonly h: TestHarness;
	readonly ledger: SubstrateEvent[];
	/** What modules appended themselves. */
	readonly appended: EventInput[];
	now(): number;
	advance(ms: number): void;
}

export interface WorldOptions {
	readonly port?: PlanesPort;
	readonly substrate?: object;
	readonly sql?: SQL;
	readonly config?: Partial<SubstrateConfig>;
	readonly ledger?: SubstrateEvent[];
	/** Called after an append is stored; a throw loses the response. */
	readonly afterAppend?: () => void;
}

export function world(modules: readonly FeatureModule[], options: WorldOptions = {}): World {
	let at = START;
	const ledger = options.ledger ?? [];
	const appended: EventInput[] = [];
	const emit = async (input: EventInput, emitOptions: EmitOptions = {}) => {
		appended.push(input);
		const event = ledgerEvent(`appended-${appended.length}`, at, {
			surface: input.surface,
			kind: input.kind,
			session_id: input.session_id ?? null,
			graph_id: input.graph_id ?? null,
			node_id: input.node_id ?? null,
			summary: input.summary,
			payload: { ...input.payload, ...(emitOptions.writer === undefined ? {} : { substrate_writer: emitOptions.writer }) },
		});
		ledger.push(event);
		options.afterAppend?.();
		return { event, stored: true };
	};
	const substrate = stub<Substrate>({ emit, planesPort: () => options.port ?? {}, ...options.substrate });
	const h = testHarness(modules, {
		now: () => new Date(at),
		ledger,
		substrate,
		...(options.sql === undefined ? {} : { sql: options.sql }),
		...(options.config === undefined ? {} : { config: options.config }),
	});
	return {
		h,
		ledger,
		appended,
		now: () => at,
		advance: (ms) => {
			at += ms;
		},
	};
}

/** A tagged-template database: `answer` gets the statement's text and values. */
export function fakeSql(answer: (text: string, values: readonly unknown[]) => unknown[]): SQL {
	const sql = (first: unknown, ...values: unknown[]) =>
		Array.isArray(first) && "raw" in first ? Promise.resolve(answer((first as string[]).join("?"), values)) : first;
	return stub<SQL>(sql);
}

export function record<D>(outcome: Outcome<D>): FeatureRecord<D> {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome.record;
}

export async function read<D>(h: TestHarness, feature: FeatureId, key: string): Promise<FeatureRecord<D>> {
	const found = await h.features.get<D>(feature, key);
	if (found === null) throw new Error(`no record ${feature} ${key}`);
	return found;
}

export const actions = (h: TestHarness): string[] => h.emitted.map((event) => event.action ?? "");
