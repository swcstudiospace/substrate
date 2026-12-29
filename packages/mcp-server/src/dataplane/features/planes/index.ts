/** The planes surface of the Continuum data plane: CF-PLANES-01 to 17. */
import type { FeatureModule } from "../../engine/types.ts";
import { chainModule } from "./chain.ts";
import { consolidationModule } from "./consolidation.ts";
import { embedModule, evictionModule, freshnessModule, fundingModule } from "./meters.ts";
import { mentalModelModule, versionPinModule } from "./probes.ts";
import { coverageModule, discrepancyModule } from "./reconcile.ts";
import { attestationModule, driftRepairModule, leaseRepairModule } from "./repair.ts";
import { restoreModule } from "./restore.ts";
import { deliveryRetentionModule, tableRetentionModule } from "./retention.ts";
import { PLANE_SUSPENSIONS, type PlaneSuspensions, suspensionModule } from "./suspension.ts";

export { readCopyRoutable } from "./meters.ts";
export type { PlanesPort, ScratchStore } from "./port.ts";
export { recordReconcileRun } from "./reconcile.ts";
export { PLANE_SUSPENSIONS, PlaneSuspensions } from "./suspension.ts";

export function planesModules(suspensions: PlaneSuspensions = PLANE_SUSPENSIONS): readonly FeatureModule[] {
	return [
		consolidationModule,
		suspensionModule(suspensions),
		discrepancyModule,
		leaseRepairModule,
		attestationModule,
		coverageModule,
		chainModule,
		driftRepairModule,
		deliveryRetentionModule,
		tableRetentionModule,
		versionPinModule,
		mentalModelModule,
		embedModule,
		restoreModule,
		evictionModule,
		fundingModule,
		freshnessModule,
	];
}

export const PLANES_MODULES: readonly FeatureModule[] = planesModules();
