/** The events surface of the Continuum data plane: CF-EVENTS-01 to 10. */
import type { FeatureModule } from "../../engine/types.ts";
import { type BrokerSource, liveBroker } from "./broker.ts";
import { causalityModule } from "./causality.ts";
import { deadLetterModule } from "./dead-letter.ts";
import { gapModule } from "./gap.ts";
import { type LagAdmission, lagAdmission, lagModule, policyModule } from "./health.ts";
import { replayModule } from "./replay.ts";
import { schemaModule } from "./schema.ts";
import { triggerModule } from "./triggers.ts";
import { upcastModule } from "./upcast.ts";
import { viewModule } from "./views.ts";

export function eventsModules(broker: BrokerSource, admission: LagAdmission = lagAdmission()): readonly FeatureModule[] {
	return [
		schemaModule(broker),
		gapModule(broker),
		replayModule(broker),
		deadLetterModule(broker),
		policyModule(broker),
		causalityModule(),
		upcastModule(broker),
		lagModule(broker, admission),
		viewModule(broker, admission),
		triggerModule(),
	];
}

/** The process's lag admission: what optional producers outside the feature engine consult. */
export const EVENTS_ADMISSION: LagAdmission = lagAdmission();

export const EVENTS_MODULES: readonly FeatureModule[] = eventsModules(liveBroker(), EVENTS_ADMISSION);
