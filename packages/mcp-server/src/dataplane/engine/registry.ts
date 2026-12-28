/**
 * Every Continuum data plane feature module (ADR 0033), by catalogue surface. `conformance.test.ts` holds this list
 * to the catalogue.
 */
import { CORE_MODULES } from "../features/core/index.ts";
import { EVENTS_MODULES } from "../features/events/index.ts";
import { LAKEHOUSE_MODULES } from "../features/lakehouse/index.ts";
import { LEDGER_MODULES } from "../features/ledger/index.ts";
import { MEMORY_MODULES } from "../features/memory/index.ts";
import { OBSERVABILITY_MODULES } from "../features/observability/index.ts";
import { REALM_MODULES } from "../features/realm/index.ts";
import { STEERING_MODULES } from "../features/steering/index.ts";
import { SUBSTRATE_MODULES } from "../features/substrate/index.ts";
import { SWARM_MODULES } from "../features/swarm/index.ts";
import { THREADS_MODULES } from "../features/threads/index.ts";
import { ULTRATHINK_MODULES } from "../features/ultrathink/index.ts";
import type { FeatureModule } from "./types.ts";

export const FEATURE_MODULES: readonly FeatureModule[] = [
	...ULTRATHINK_MODULES,
	...SWARM_MODULES,
	...SUBSTRATE_MODULES,
	...REALM_MODULES,
	...CORE_MODULES,
	...MEMORY_MODULES,
	...THREADS_MODULES,
	...STEERING_MODULES,
	...LEDGER_MODULES,
	...EVENTS_MODULES,
	...OBSERVABILITY_MODULES,
	...LAKEHOUSE_MODULES,
];
