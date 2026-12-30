/** Observability surface of the Continuum data plane (CF-OBSERVABILITY-01..12). */
import type { FeatureModule } from "../../engine/types.ts";
import { CAPTURE_MODULES } from "./capture.ts";
import { METRIC_CARDINALITY } from "./cardinality.ts";
import { COST_MODULES } from "./cost.ts";
import { dropLedgerModule } from "./drops.ts";
import { RECALL_MODULES } from "./recall.ts";
import { flightRecorderModule } from "./recorder.ts";
import { ROLLUP_MODULES } from "./rollups.ts";
import { samplingModule } from "./sampling.ts";
import { STUCK_MODULES } from "./stuck.ts";
import { TRACE_MODULES } from "./trace.ts";
import { turnTraceModule } from "./turns.ts";

export const OBSERVABILITY_MODULES: readonly FeatureModule[] = [
	...TRACE_MODULES,
	samplingModule(),
	...ROLLUP_MODULES,
	...CAPTURE_MODULES,
	dropLedgerModule(),
	turnTraceModule(),
	...RECALL_MODULES,
	...STUCK_MODULES,
	...COST_MODULES,
	flightRecorderModule(),
	METRIC_CARDINALITY.module,
];
