/** The collectors surface of the Continuum data plane: CF-COLLECTORS-01 to 17. */
import type { FeatureModule } from "../../engine/types.ts";
import { captureModules } from "./capture.ts";
import { hostModules } from "./hosts.ts";
import { memoryModules } from "./memory.ts";
import { sessionModules } from "./sessions.ts";
import { transcriptModules } from "./transcripts.ts";

export { recallHold } from "./memory.ts";
export { suppressedEventIds, withoutSuppressed } from "./sessions.ts";

export const COLLECTORS_MODULES: readonly FeatureModule[] = [...captureModules, ...sessionModules, ...transcriptModules, ...memoryModules, ...hostModules];
