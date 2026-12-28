import type { FeatureModule } from "../../engine/types.ts";
import { amendmentModule } from "./amendment.ts";
import { assumptionModule, followUpModule } from "./assumption.ts";
import { handoffModule, overlapModule } from "./coordination.ts";
import { driftModule, specModule } from "./drift.ts";
import { evidenceModule } from "./evidence.ts";
import { compensationModule, waveGateModule } from "./gate.ts";
import { calibrationModule, contestModule } from "./judging.ts";
import { ceilingModule, promptQueueModule } from "./queue.ts";
import { constraintModule, findingModule } from "./review.ts";
import { erasureModule, trackerModule } from "./tracker.ts";

export const ULTRATHINK_MODULES: readonly FeatureModule[] = [
	amendmentModule,
	waveGateModule,
	assumptionModule,
	promptQueueModule,
	ceilingModule,
	overlapModule,
	contestModule,
	specModule,
	trackerModule,
	driftModule,
	calibrationModule,
	handoffModule,
	findingModule,
	constraintModule,
	evidenceModule,
	erasureModule,
	compensationModule,
	followUpModule,
];
