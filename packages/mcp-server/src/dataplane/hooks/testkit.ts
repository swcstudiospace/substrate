/** The real engine over the in-memory store, with the service parts a hook test needs. */
import { loadConfig, type SubstrateConfig } from "../../config.ts";
import type { Substrate } from "../../service.ts";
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
		return { event: input as unknown as SubstrateEvent, stored: true };
	};
	const service = { emit, scopedRepoRefusal: async () => null, ...substrate } as unknown as Substrate;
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
