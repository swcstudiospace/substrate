import type { FeatureModule } from "../../engine/types.ts";
import { EARLY_MODULES } from "./early/index.ts";
import { LATE_MODULES } from "./late/index.ts";

export const THREADS_MODULES: readonly FeatureModule[] = [...EARLY_MODULES, ...LATE_MODULES];
