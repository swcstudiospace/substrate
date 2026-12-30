/** Core (CF-CORE-01..16): run, phase and record lifecycles of the data plane catalogue. */
import type { FeatureModule } from "../../engine/types.ts";
import { anchorModules } from "./anchor.ts";
import { breakerModules } from "./breaker.ts";
import { budgetModules } from "./budget.ts";
import { controlModules } from "./control.ts";
import { deliveryModules } from "./delivery.ts";
import { hitlModules } from "./hitl.ts";
import { leaseModules } from "./lease.ts";
import { outboxModules } from "./outbox.ts";
import { planningModules } from "./planning.ts";
import { rollbackModules } from "./rollback.ts";
import { windowModules } from "./windows.ts";

export const CORE_MODULES: readonly FeatureModule[] = [
	...controlModules,
	...leaseModules(),
	...hitlModules,
	...rollbackModules,
	...anchorModules(),
	...planningModules(),
	...breakerModules,
	...outboxModules,
	...deliveryModules(),
	...windowModules,
	...budgetModules,
];
