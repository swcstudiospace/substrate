import type { SubstrateConfig } from "../../../config.ts";
import { FABRIC_SUBJECT_PREFIX } from "../../../planes/nats.ts";
import type { Substrate } from "../../../service.ts";
import type { EventInput, SubstrateEvent } from "../../../types.ts";
import type { Actor, FeatureId, FeatureModule, FeatureRecord, Outcome, TestHarness } from "../../engine/types.ts";
import { testHarness } from "../../engine/testing.ts";
import { FakeBroker } from "./fake-broker.testkit.ts";

export const OPERATOR: Actor = { surface: "claude-code", isOperator: true, isServer: false };
export const OMP: Actor = { surface: "omp", isOperator: false, isServer: false };
export const START = Date.parse("2026-01-01T12:00:00.000Z");
export const SUBJECT = `${FABRIC_SUBJECT_PREFIX}demo.thing.changed`;
export const config = {
	fabricDataplane: { nats: "enforce", natsUrl: null, natsStream: null } as SubstrateConfig["fabricDataplane"],
	eventOutbox: { enabled: true, sweepS: 300 },
};

export function ledgerEvent(id: string, offsetMs: number, over: Partial<SubstrateEvent> = {}): SubstrateEvent {
	return {
		id,
		ts: new Date(START + offsetMs).toISOString(),
		surface: "omp",
		session_id: "s1",
		graph_id: "g1",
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
	readonly broker: FakeBroker;
	readonly emitted: EventInput[];
	readonly posts: { to: unknown }[];
	advance(ms: number): void;
}

export function world(modules: (broker: FakeBroker) => readonly FeatureModule[], ledger: readonly SubstrateEvent[] = [], overrides: Partial<SubstrateConfig> = {}): World {
	let at = START;
	const now = () => new Date(at);
	const broker = new FakeBroker(now);
	const emitted: EventInput[] = [];
	const posts: { to: unknown }[] = [];
	const substrate: Partial<Substrate> = {
		emit: (async (input: EventInput) => {
			emitted.push(input);
			return { stored: true, event: ledgerEvent(`emitted-${emitted.length}`, 0) };
		}) as Substrate["emit"],
		roomPost: (async (_caller: unknown, input: { to?: unknown }) => {
			posts.push({ to: input.to });
			return { status: 200, body: { ok: true } };
		}) as Substrate["roomPost"],
		queryEvents: (async (input: { since?: string; until?: string; after?: string; limit?: number; graph_id?: string; session_id?: string }) => {
			const after = input.after?.split("|")[1];
			const inWindow = ledger
				.filter((event) => event.ts >= (input.since ?? "") && event.ts <= (input.until ?? "9999"))
				.filter((event) => (input.graph_id === undefined || event.graph_id === input.graph_id) && (input.session_id === undefined || event.session_id === input.session_id))
				.sort((a, b) => a.ts.localeCompare(b.ts));
			const events = inWindow.slice(after === undefined ? 0 : inWindow.findIndex((event) => event.id === after) + 1).slice(0, input.limit ?? 100);
			const last = events.at(-1);
			return { events, count: events.length, truncated: events.length >= (input.limit ?? 100), ...(last === undefined ? {} : { next_cursor: `${last.ts}|${last.id}` }) };
		}) as Substrate["queryEvents"],
	};
	const h = testHarness(modules(broker), { now, ledger, substrate, config: { ...config, ...overrides } });
	return {
		h,
		broker,
		emitted,
		posts,
		advance: (ms) => {
			at += ms;
		},
	};
}

/** The record an outcome carries; a refusal fails the test with its reason. */
export function record<D>(outcome: Outcome<D>): FeatureRecord<D> {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome.record;
}

export async function read<D>(h: TestHarness, feature: FeatureId, key: string): Promise<FeatureRecord<D>> {
	const found = await h.features.get<D>(feature, key);
	if (found === null) throw new Error(`no record ${feature} ${key}`);
	return found;
}
