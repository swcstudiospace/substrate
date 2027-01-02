/** Sessions (CF-SESSIONS-01..17): shadowing, presence, context windows, briefings, checkpoints and capsules. */
import type { FeatureModule } from "../../engine/types.ts";
import { briefModules } from "./brief.ts";
import { capsuleModules } from "./capsule.ts";
import { checkpointModules } from "./checkpoint.ts";
import { memoryModules } from "./memory.ts";
import { presenceModules } from "./presence.ts";
import { replayModules } from "./replay.ts";
import { shadowModules } from "./shadow.ts";
import { windowModules } from "./window.ts";

export const SESSIONS_MODULES: readonly FeatureModule[] = [...shadowModules, ...presenceModules, ...windowModules, ...briefModules, ...checkpointModules, ...memoryModules, ...replayModules, ...capsuleModules];

export { briefReceiptMisses, noteBriefServed, resumeBrief } from "./brief.ts";
export { applyImport, archiveCapsule } from "./capsule.ts";
export { coverageLines } from "./checkpoint.ts";
export { contentionLines, focusHolders, publishFocus, retractFocus } from "./presence.ts";
export type { FocusData } from "./presence.ts";
export { observationLines, shadowGrantAllows } from "./shadow.ts";
export { filterWindow } from "./window.ts";
export type { EvictingContextStore, SessionPorts } from "./shared.ts";
