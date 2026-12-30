import type { FeatureModule } from "../../engine/types.ts";
import { artefacts } from "./artefacts.ts";
import { auditRepair } from "./audit-repair.ts";
import { budgetRaises } from "./budgets.ts";
import { effects } from "./effects.ts";
import { egressTickets } from "./egress.ts";
import { execControl } from "./exec-control.ts";
import { forkRaces } from "./fork-race.ts";
import { heldWrites } from "./held-writes.ts";
import { pathIntents } from "./path-intents.ts";
import { policyEpochs } from "./policy-epochs.ts";
import { secretLeases } from "./secret-leases.ts";
import { services } from "./services.ts";

export const REALM_MODULES: readonly FeatureModule[] = [
	heldWrites,
	execControl,
	policyEpochs,
	egressTickets,
	secretLeases,
	services,
	pathIntents,
	auditRepair,
	effects,
	budgetRaises,
	forkRaces,
	artefacts,
];
