/** Memory features CF-MEMORY-01..14: the bank hierarchy, promotion, recall, delivery, forgetting and consolidation. */
import type { FeatureModule } from "../../../engine/types.ts";
import { consolidationModules } from "./consolidation.ts";
import { forgetModules } from "./forget.ts";
import { hierarchyModule } from "./hierarchy.ts";
import { deliveryModule, lineageModule } from "./lineage.ts";
import { promotionModules } from "./promotion.ts";
import { budgetModule, fusionModule } from "./ranking.ts";
import { recallModules } from "./recall.ts";
import { secretRewriteModule } from "./secret-rewrite.ts";
import { planeFor, type EarlyOptions } from "./shared.ts";

export type { EarlyOptions } from "./shared.ts";

export function createEarlyMemoryModules(options: EarlyOptions = {}): FeatureModule[] {
	const plane = planeFor(options);
	return [
		hierarchyModule(plane),
		...promotionModules(plane),
		...recallModules(plane),
		budgetModule(),
		fusionModule(plane),
		lineageModule(plane),
		deliveryModule(plane),
		...forgetModules(plane),
		secretRewriteModule(plane),
		...consolidationModules(plane),
	];
}

export const EARLY_MODULES: readonly FeatureModule[] = createEarlyMemoryModules();
