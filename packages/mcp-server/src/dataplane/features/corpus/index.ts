/** Corpus (CF-CORPUS-01..17): what the corpus holds, what it refused, removed or still owes, and how fresh it is. */
import type { FeatureModule } from "../../engine/types.ts";
import { deleteModules } from "./deletes.ts";
import { digestGapModules } from "./digest-gap.ts";
import { disputeNeardupModules } from "./dispute-neardup.ts";
import { driftExtractModules } from "./drift-extract.ts";
import { jobMigrationModules } from "./jobs-migration.ts";
import { refusalRescanModules } from "./refusal-rescan.ts";
import { regressionRootModules } from "./regression-root.ts";
import { skipSyncModules } from "./skip-sync.ts";

export type { CorpusHost } from "./host.ts";
export { oweDelete } from "./deletes.ts";
export { adjustFeedback, demotedCopies, recordReport } from "./dispute-neardup.ts";
export { driftBaseline } from "./drift-extract.ts";
export { afterIngest, gateIngest, notePlan } from "./hooks.ts";
export { acceptRefresh } from "./jobs-migration.ts";

export const CORPUS_MODULES: readonly FeatureModule[] = [
	...driftExtractModules,
	...deleteModules,
	...refusalRescanModules(),
	...digestGapModules,
	...disputeNeardupModules,
	...skipSyncModules,
	...regressionRootModules,
	...jobMigrationModules,
];
