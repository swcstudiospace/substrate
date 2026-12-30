/** The real engine over the in-memory store, with the service parts a hook test needs. */
import { loadConfig, type SubstrateConfig } from "../../config.ts";
import type { Substrate } from "../../service.ts";
import { stub } from "../../test-support.ts";
import type { EventInput, SubstrateEvent } from "../../types.ts";
import { FeatureEngine } from "../engine/engine.ts";
import { MemoryFeatureStore } from "../engine/memory-store.ts";
import type { FeatureId, FeatureModule } from "../engine/types.ts";

export interface HookWorld {
	readonly engine: FeatureEngine;
	/** Events the engine and the hooks emitted, in order. */
	readonly emitted: EventInput[];
	/** What `deps.ledger` serves; push to it. */
	readonly ledger: SubstrateEvent[];
	/** Puts a record straight into the store, in the state a test needs. */
	seed(feature: FeatureId, key: string, state: string, data: unknown): Promise<void>;
}

export function hookWorld(modules: readonly FeatureModule[], substrate: Partial<Substrate> = {}, config: Partial<SubstrateConfig> = {}): HookWorld {
	const emitted: EventInput[] = [];
	const ledger: SubstrateEvent[] = [];
	const settings: SubstrateConfig = { ...loadConfig({}), dataplane: { enabled: true, surfaces: null, runners: new Set() }, ...config };
	const emit = async (input: EventInput) => {
		emitted.push(input);
		const event: SubstrateEvent = {
			id: `evt_hook_${emitted.length}`,
			ts: input.ts ?? new Date().toISOString(),
			surface: input.surface,
			session_id: input.session_id ?? null,
			graph_id: input.graph_id ?? null,
			node_id: input.node_id ?? null,
			linear_identifier: input.linear_identifier ?? null,
			step: input.step ?? null,
			repo: input.repo ?? null,
			branch: input.branch ?? null,
			actor: input.actor ?? "agent",
			kind: input.kind,
			summary: input.summary,
			payload: input.payload ?? {},
			...(input.action === undefined ? {} : { action: input.action }),
			hash: "",
			prev: null,
		};
		return { event, stored: true };
	};
	const service = stub<Substrate>({ emit, scopedRepoRefusal: async () => null, ...substrate });
	const store = new MemoryFeatureStore();
	const engine = new FeatureEngine({
		modules,
		store,
		deps: { substrate: service, config: settings, sql: null, ledger: async (filter) => ledger.filter((event) => filter.action === undefined || (event.action ?? event.payload["action"]) === filter.action), now: () => new Date() },
		emit,
	});
	const seed = async (feature: FeatureId, key: string, state: string, data: unknown): Promise<void> => {
		const at = new Date().toISOString();
		await store.insert({ feature, key, state, version: 1, owner: "substrate", repo: null, data, createdAt: at, updatedAt: at }, { feature, key, version: 1, action: "create", from: null, to: state, actor: "substrate", inputDigest: null, event: null, at });
	};
	return { engine, emitted, ledger, seed };
}
