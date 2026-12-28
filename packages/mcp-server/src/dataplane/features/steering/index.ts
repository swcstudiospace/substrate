/** Live session steering and the SpacetimeDB live layer: CF-STEERING-01..18. */
import type { FeatureModule } from "../../engine/types.ts";
import { BOUNDARY_MODULES } from "./boundary.ts";
import { CONTENTION_MODULES } from "./contention.ts";
import { CONTEXT_MODULES } from "./context.ts";
import { DELIVERY_MODULES } from "./delivery.ts";
import { DIRECTIVE_MODULES } from "./directive.ts";
import { EFFECT_MODULES } from "./effects.ts";
import { EXPORT_MODULES } from "./export.ts";
import { FANOUT_MODULES } from "./fanout.ts";
import { KILL_MODULES } from "./kill.ts";
import { LIVENESS_MODULES } from "./liveness.ts";
import { SUPERSEDE_MODULES } from "./supersede.ts";

export const STEERING_MODULES: readonly FeatureModule[] = [
	...DIRECTIVE_MODULES,
	...DELIVERY_MODULES,
	...EXPORT_MODULES,
	...BOUNDARY_MODULES,
	...EFFECT_MODULES,
	...SUPERSEDE_MODULES,
	...FANOUT_MODULES,
	...CONTENTION_MODULES,
	...LIVENESS_MODULES,
	...KILL_MODULES,
	...CONTEXT_MODULES,
];
