/** The loops surface of the Continuum data plane: CF-LOOPS-01 to 17. */
import type { FeatureModule } from "../../engine/types.ts";
import { bindingModule } from "./binding.ts";
import { budgetChangeModule, budgetHoldModule, coverageModule } from "./budget.ts";
import { manifestModule } from "./checkpoint.ts";
import { certificationModule, driftModule, waiverModule } from "./conformance.ts";
import { dependencyModule } from "./dependency.ts";
import { foldModule } from "./fold.ts";
import { haltModule } from "./halt.ts";
import { anomalyModule, foreignModule } from "./integrity.ts";
import { objectiveModule } from "./objective.ts";
import { policyModule } from "./policy.ts";
import { retryModule } from "./retry.ts";
import { writebackModule } from "./writeback.ts";

export { budgetHoldGate, isLoosening, currentLimits, spendCoverage } from "./budget.ts";
export { resumeLoop } from "./checkpoint.ts";
export { certificationGrace, waiverFor } from "./conformance.ts";
export { dependencyHoldGate } from "./dependency.ts";
export { foldedHealth } from "./fold.ts";
export { rulingsFor } from "./integrity.ts";
export { effectiveLoopPolicy } from "./policy.ts";
export { retryHoldGate } from "./retry.ts";
export type { ClaimRequest, GateMode, GateVerdict } from "./shared.ts";

export const LOOPS_MODULES: readonly FeatureModule[] = [
	policyModule,
	haltModule,
	budgetChangeModule,
	budgetHoldModule,
	coverageModule,
	objectiveModule,
	foldModule,
	manifestModule,
	bindingModule,
	foreignModule,
	anomalyModule,
	retryModule,
	dependencyModule,
	certificationModule,
	waiverModule,
	driftModule,
	writebackModule,
];
