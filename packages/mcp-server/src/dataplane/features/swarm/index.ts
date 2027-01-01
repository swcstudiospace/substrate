import type { FeatureModule } from "../../engine/types.ts";
import { fairShare } from "./admission.ts";
import { contractPin } from "./contract.ts";
import { transitionExport } from "./export.ts";
import { contextHandover } from "./handover.ts";
import { hitlRelay } from "./hitl.ts";
import { priorGraph } from "./priorgraph.ts";
import { regionLease } from "./regions.ts";
import { runRoot } from "./runroot.ts";

/** Swarm features whose records live in the data plane (CF-SWARM-03, 10-13, 18, 20, 22). */
export const SWARM_MODULES: readonly FeatureModule[] = [transitionExport, priorGraph, hitlRelay, contractPin, runRoot, contextHandover, regionLease, fairShare];
