/** The substrate surface of the data plane catalogue: CF-SUBSTRATE-01..12. */
import type { FeatureModule } from "../../engine/types.ts";
import { AUTHORITY_MODULE } from "./authority.ts";
import { backfillModule } from "./backfill.ts";
import { CLAIM_MODULE, deadlineModule } from "./calls.ts";
import { COMPLETENESS_MODULE } from "./completeness.ts";
import { derivedQueueModule } from "./derived-queue.ts";
import { flagFingerprintModule, PROMOTION_MODULE } from "./flags.ts";
import { MIGRATION_MODULE, releaseModule } from "./release.ts";
import { CONTRACT_MODULE, QUARANTINE_MODULE } from "./tools.ts";

export const SUBSTRATE_MODULES: readonly FeatureModule[] = [
	AUTHORITY_MODULE,
	PROMOTION_MODULE,
	flagFingerprintModule(),
	QUARANTINE_MODULE,
	CONTRACT_MODULE,
	CLAIM_MODULE,
	deadlineModule(),
	derivedQueueModule(),
	MIGRATION_MODULE,
	releaseModule(),
	backfillModule(),
	COMPLETENESS_MODULE,
];

export { runBackfill } from "./backfill.ts";
export { openBudget, runIdempotent } from "./calls.ts";
export { composeWithCompleteness } from "./completeness.ts";
export { drainDerivedWrites, enqueueDerivedWrite } from "./derived-queue.ts";
export { effectiveEnforcement } from "./flags.ts";
export { negotiateContract, quarantineFor } from "./tools.ts";
