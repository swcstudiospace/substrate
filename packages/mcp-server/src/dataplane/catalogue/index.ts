/** The whole Continuum data plane feature catalogue (ADR 0033). */
import { COLLECTORS_FEATURES } from "./collectors.ts";
import { CORE_FEATURES } from "./core.ts";
import { CORPUS_FEATURES } from "./corpus.ts";
import { EVENTS_FEATURES } from "./events.ts";
import { GOVERNANCE_FEATURES } from "./governance.ts";
import { IDENTITY_FEATURES } from "./identity.ts";
import { INSIGHTS_FEATURES } from "./insights.ts";
import { LAKEHOUSE_FEATURES } from "./lakehouse.ts";
import { LEDGER_FEATURES } from "./ledger.ts";
import { LOOPS_FEATURES } from "./loops.ts";
import { MEMORY_FEATURES } from "./memory.ts";
import { OBSERVABILITY_FEATURES } from "./observability.ts";
import { OPERATIONS_FEATURES } from "./operations.ts";
import { PLANES_FEATURES } from "./planes.ts";
import { PLANNING_FEATURES } from "./planning.ts";
import { REALM_FEATURES } from "./realm.ts";
import { RECALL_FEATURES } from "./recall.ts";
import { SESSIONS_FEATURES } from "./sessions.ts";
import { SKILLS_FEATURES } from "./skills.ts";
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
	loops: LOOPS_FEATURES,
	planning: PLANNING_FEATURES,
	corpus: CORPUS_FEATURES,
	recall: RECALL_FEATURES,
	sessions: SESSIONS_FEATURES,
	skills: SKILLS_FEATURES,
	collectors: COLLECTORS_FEATURES,
	planes: PLANES_FEATURES,
	insights: INSIGHTS_FEATURES,
	identity: IDENTITY_FEATURES,
	governance: GOVERNANCE_FEATURES,
	operations: OPERATIONS_FEATURES,
} as const satisfies Record<FeatureSurface, readonly unknown[]>;

export const FEATURES = Object.values(FEATURES_BY_SURFACE).flat();
