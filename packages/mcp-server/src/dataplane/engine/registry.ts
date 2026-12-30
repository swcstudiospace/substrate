/**
 * Every Continuum data plane feature module (ADR 0033), by catalogue surface. `conformance.test.ts` holds this list
 * to the catalogue.
 */
import { COLLECTORS_MODULES } from "../features/collectors/index.ts";
import { CORE_MODULES } from "../features/core/index.ts";
import { CORPUS_MODULES } from "../features/corpus/index.ts";
import { EVENTS_MODULES } from "../features/events/index.ts";
import { GOVERNANCE_MODULES } from "../features/governance/index.ts";
import { IDENTITY_MODULES } from "../features/identity/index.ts";
import { INSIGHTS_MODULES } from "../features/insights/index.ts";
import { LAKEHOUSE_MODULES } from "../features/lakehouse/index.ts";
import { LEDGER_MODULES } from "../features/ledger/index.ts";
import { LOOPS_MODULES } from "../features/loops/index.ts";
import { MEMORY_MODULES } from "../features/memory/index.ts";
import { OBSERVABILITY_MODULES } from "../features/observability/index.ts";
import { OPERATIONS_MODULES } from "../features/operations/index.ts";
import { PLANES_MODULES } from "../features/planes/index.ts";
import { PLANNING_MODULES } from "../features/planning/index.ts";
import { REALM_MODULES } from "../features/realm/index.ts";
import { RECALL_MODULES } from "../features/recall/index.ts";
import { SESSIONS_MODULES } from "../features/sessions/index.ts";
import { SKILLS_MODULES } from "../features/skills/index.ts";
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
	...LOOPS_MODULES,
	...PLANNING_MODULES,
	...CORPUS_MODULES,
	...RECALL_MODULES,
	...SESSIONS_MODULES,
	...SKILLS_MODULES,
	...COLLECTORS_MODULES,
	...PLANES_MODULES,
	...INSIGHTS_MODULES,
	...IDENTITY_MODULES,
	...GOVERNANCE_MODULES,
	...OPERATIONS_MODULES,
];
