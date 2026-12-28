/** The whole Continuum data plane feature catalogue (ADR 0033). */
import { CORE_FEATURES } from "./core.ts";
import { EVENTS_FEATURES } from "./events.ts";
import { LAKEHOUSE_FEATURES } from "./lakehouse.ts";
import { LEDGER_FEATURES } from "./ledger.ts";
import { MEMORY_FEATURES } from "./memory.ts";
import { OBSERVABILITY_FEATURES } from "./observability.ts";
import { REALM_FEATURES } from "./realm.ts";
import { STEERING_FEATURES } from "./steering.ts";
import { SUBSTRATE_FEATURES } from "./substrate.ts";
import { SWARM_FEATURES } from "./swarm.ts";
import { THREADS_FEATURES } from "./threads.ts";
import { ULTRATHINK_FEATURES } from "./ultrathink.ts";
import type { FeatureSurface } from "./spec.ts";

export const FEATURES_BY_SURFACE = {
	ultrathink: ULTRATHINK_FEATURES,
	swarm: SWARM_FEATURES,
	substrate: SUBSTRATE_FEATURES,
	realm: REALM_FEATURES,
	core: CORE_FEATURES,
	memory: MEMORY_FEATURES,
	threads: THREADS_FEATURES,
	steering: STEERING_FEATURES,
	ledger: LEDGER_FEATURES,
	events: EVENTS_FEATURES,
	observability: OBSERVABILITY_FEATURES,
	lakehouse: LAKEHOUSE_FEATURES,
} as const satisfies Record<FeatureSurface, readonly unknown[]>;

export const FEATURES = Object.values(FEATURES_BY_SURFACE).flat();
