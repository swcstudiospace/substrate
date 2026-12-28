/** The lakehouse surface of the data plane: CF-LAKEHOUSE-01..12. */
import type { FeatureModule } from "../../engine/types.ts";
import { contractModules } from "./contracts.ts";
import { driftModules } from "./drift.ts";
import { erasureModules } from "./erasure.ts";
import { expiryModules } from "./expiry.ts";
import { freshnessModules } from "./freshness.ts";
import { orphanModules } from "./orphans.ts";
import { parityModules } from "./parity.ts";
import { periodModules } from "./periods.ts";
import { receiptModules } from "./receipt-archive.ts";
import { scrubModules } from "./scrub.ts";
import { createPorts, type LakehouseOptions } from "./shared.ts";
import { storageModules } from "./storage.ts";
import { syncModules } from "./sync.ts";

export function lakehouseModules(options: LakehouseOptions = {}): readonly FeatureModule[] {
	const ports = createPorts(options);
	return [contractModules, receiptModules, expiryModules, orphanModules, periodModules, erasureModules, syncModules, freshnessModules, parityModules, scrubModules, driftModules, storageModules].flatMap((modules) => modules(ports));
}

export const LAKEHOUSE_MODULES: readonly FeatureModule[] = lakehouseModules();
