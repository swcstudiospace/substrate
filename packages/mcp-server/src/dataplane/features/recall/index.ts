/** The recall surface of the data plane: CF-RECALL-01 to 17. */
import type { FeatureModule } from "../../engine/types.ts";
import { decisionModule } from "./decisions.ts";
import { episodeModule, goldenModule } from "./golden.ts";
import { reinforceModule, reverifyModule } from "./memory.ts";
import { checkpointModule, mixModule } from "./mix.ts";
import { attentionModule, capabilityModule } from "./nexus.ts";
import { packModule } from "./pack.ts";
import { baselineModule, generationModule, parityModule, probeModule } from "./planes.ts";
import { fallbackModule, warmModule } from "./prefetch.ts";
import { servedModule } from "./served.ts";

export { runGolden } from "./golden.ts";
export { reinforcementLines } from "./memory.ts";
export { promotedMix } from "./mix.ts";
export { attentionForSteering, nexusGate } from "./nexus.ts";
export { packForBrief } from "./pack.ts";
export { currentGeneration, peerAdmitted, planeLags } from "./planes.ts";
export { composeFallback, consumeWarm } from "./prefetch.ts";
export { recordServedSet } from "./served.ts";
export type { RecallPorts } from "./shared.ts";

export const RECALL_MODULES: readonly FeatureModule[] = [
	servedModule,
	goldenModule,
	episodeModule,
	mixModule,
	checkpointModule,
	warmModule,
	fallbackModule,
	packModule,
	probeModule,
	baselineModule,
	parityModule,
	generationModule,
	reverifyModule,
	decisionModule,
	capabilityModule,
	reinforceModule,
	attentionModule,
];
