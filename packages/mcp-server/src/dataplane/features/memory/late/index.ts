/** CF-MEMORY-15..28. */
import type { FeatureModule } from "../../../engine/types.ts";
import { asofModule } from "./asof.ts";
import { type BankAdmission, bankAdmission, capacityModule } from "./capacity.ts";
import { conflictModules } from "./conflicts.ts";
import { corroborationModule } from "./corroboration.ts";
import { edgeModule } from "./edges.ts";
import { exposureModule } from "./exposure.ts";
import { identityModule } from "./identity.ts";
import { mirrorModule } from "./mirror.ts";
import { outcomeModule } from "./outcomes.ts";
import { rebuildModule } from "./rebuild.ts";
import { replayModule } from "./replay.ts";
import { defaultPorts, type LatePorts } from "./shared.ts";
import { trustModule } from "./trust.ts";
import { warningModule } from "./warnings.ts";

export function createLateModules(ports: LatePorts, admission: BankAdmission = bankAdmission()): readonly FeatureModule[] {
	return [
		trustModule,
		corroborationModule,
		...conflictModules(ports),
		identityModule,
		mirrorModule(ports),
		capacityModule(ports, admission),
		edgeModule(ports),
		outcomeModule,
		replayModule(ports),
		rebuildModule(ports),
		asofModule(ports),
		exposureModule(ports),
		warningModule(ports),
	];
}

/** The process's CF-MEMORY-21 admission: what `BankSink` consults before retaining. */
export const BANK_ADMISSION: BankAdmission = bankAdmission();

export const LATE_MODULES: readonly FeatureModule[] = createLateModules(defaultPorts, BANK_ADMISSION);
