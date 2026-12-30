/** The insights surface of the Continuum data plane: CF-INSIGHTS-01 to 16. */
import type { FeatureModule } from "../../engine/types.ts";
import { cacheClassModule } from "./cache.ts";
import { calibrationModule } from "./calibration.ts";
import { digestModule } from "./digests.ts";
import { findingModule } from "./findings.ts";
import { bankHealthModule } from "./health.ts";
import { noticeModule } from "./notices.ts";
import { attainmentModule, ownerModule } from "./objectives.ts";
import { type InsightsPorts, LIVE_PORTS } from "./ports.ts";
import { rollupModule } from "./rollup.ts";
import { scanModule } from "./scan.ts";
import { subscriptionModule } from "./subscriptions.ts";
import { suggestionModule } from "./suggestions.ts";
import { thresholdModule } from "./thresholds.ts";
import { type Registered, unregisteredModule } from "./unregistered.ts";
import { watchModule } from "./watch.ts";
import { watermarkModule } from "./watermarks.ts";

export { recordCalibrationSample } from "./calibration.ts";
export { composeFindingNotices } from "./notices.ts";
export { ownedBreachLines } from "./objectives.ts";
export type { InsightsHost } from "./ports.ts";
export { activeSubscriptions, seedSubscriptions, subscriptionKey } from "./subscriptions.ts";
export { digestBatchFor } from "./watermarks.ts";

export function insightsModules(ports: InsightsPorts, registered?: Registered): readonly FeatureModule[] {
	return [
		watchModule(ports),
		findingModule(),
		thresholdModule(ports),
		digestModule(ports),
		scanModule(ports),
		calibrationModule(),
		bankHealthModule(ports),
		noticeModule(ports),
		subscriptionModule(),
		watermarkModule(ports),
		ownerModule(ports),
		rollupModule(ports),
		suggestionModule(ports),
		cacheClassModule(ports),
		unregisteredModule(registered),
		attainmentModule(ports),
	];
}

export const INSIGHTS_MODULES: readonly FeatureModule[] = insightsModules(LIVE_PORTS);
