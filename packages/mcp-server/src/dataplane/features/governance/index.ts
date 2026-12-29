/** The governance surface of the Continuum data plane: CF-GOVERNANCE-01 to 16. */
import type { FeatureModule } from "../../engine/types.ts";
import { artefactModules } from "./artefact.ts";
import { boardModules } from "./board.ts";
import { cardModules } from "./cards.ts";
import { questionsOf, type GovernanceOptions } from "./common.ts";
import { completionModules } from "./completion.ts";
import { courtModules } from "./court.ts";
import { fixModules } from "./fixes.ts";
import { gateModules } from "./gates.ts";
import { handoffModules } from "./handoff.ts";
import { questionModules } from "./questions.ts";

export function governanceModules(options: GovernanceOptions = {}): readonly FeatureModule[] {
	const questions = questionsOf(options);
	return [...courtModules, ...gateModules(questions), ...questionModules(questions), ...boardModules, ...handoffModules, ...completionModules, ...artefactModules, ...fixModules, ...cardModules];
}

export const GOVERNANCE_MODULES: readonly FeatureModule[] = governanceModules();
