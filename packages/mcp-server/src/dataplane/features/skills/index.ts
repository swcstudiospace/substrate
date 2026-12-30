/** The skills surface of the Continuum data plane: CF-SKILLS-01 to 17. */
import type { FeatureModule } from "../../engine/types.ts";
import { fleetModules } from "./fleet.ts";
import { intakeModules } from "./intake.ts";
import { lendingModules } from "./lending.ts";
import { lessonModules } from "./lessons.ts";
import { miningModule } from "./mining.ts";
import { type Embedder, liveEmbedder, proposalModules } from "./proposals.ts";
import { reviewModules } from "./review.ts";
import { type LibraryPort, liveLibrary } from "./shared.ts";

export { recalledLoanLines, withLendGrants } from "./lending.ts";

export function skillsModules(library: LibraryPort, embedder: Embedder): readonly FeatureModule[] {
	return [
		...proposalModules(library, embedder),
		...intakeModules(library),
		...reviewModules(library),
		...fleetModules(library),
		miningModule(library),
		...lendingModules,
		...lessonModules,
	];
}

export const SKILLS_MODULES: readonly FeatureModule[] = skillsModules(liveLibrary, liveEmbedder);
