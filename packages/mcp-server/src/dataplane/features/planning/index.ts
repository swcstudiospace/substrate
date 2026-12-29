/** Planning (CF-PLANNING-01..17): checkpoints, co-editing, programmes, templates, verdicts and the phase continuum. */
import type { FeatureModule } from "../../engine/types.ts";
import { blockerHolds } from "./blockers.ts";
import { changeSets } from "./changesets.ts";
import { checkpoints } from "./checkpoints.ts";
import { divergenceCases } from "./divergence.ts";
import { graphDocuments } from "./documents.ts";
import { verdictFindings } from "./findings.ts";
import { gateQuestions } from "./gates.ts";
import { holds } from "./holds.ts";
import { mergeSessions } from "./merge.ts";
import { receiptPolicies } from "./policy.ts";
import { positionJournal } from "./position.ts";
import { programmeBaselines, programmeGates } from "./programme.ts";
import { remoteCheckouts } from "./remote.ts";
import { sectionSeals } from "./seals.ts";
import { templateInstantiations, templateRevisions } from "./templates.ts";

export { planningWriteGate, type WriteGateResult } from "./holds.ts";
export { planningLandingRefusal, type Landing } from "./policy.ts";
export { programmeHeld, type ProgrammeFrontier } from "./programme.ts";
export { planningSealRefusal } from "./seals.ts";

export const PLANNING_MODULES: readonly FeatureModule[] = [
	checkpoints,
	holds,
	remoteCheckouts,
	positionJournal,
	mergeSessions,
	changeSets,
	sectionSeals,
	programmeGates,
	programmeBaselines,
	templateRevisions,
	templateInstantiations,
	blockerHolds,
	verdictFindings,
	receiptPolicies,
	divergenceCases,
	gateQuestions,
	graphDocuments,
];
