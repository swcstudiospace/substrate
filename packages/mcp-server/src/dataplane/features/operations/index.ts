/** Operations (CF-OPERATIONS-01..16): deploys, rollback, alerts, scheduled jobs, backup proof and disk of the substrate host. */
import type { FeatureModule } from "../../engine/types.ts";
import { alertModules, type DeliveryPorts } from "./alerts.ts";
import { backupModules } from "./backup.ts";
import { bakeModules, localRestarts, type HostRestarts } from "./bake.ts";
import { deployModules, runningRelease } from "./deploy.ts";
import { diskModules } from "./disk.ts";
import { hostModules } from "./host.ts";

export interface OperationsPorts extends DeliveryPorts {
	/** The commit of the release the server runs from. */
	readonly releaseCommit: () => string | null;
	/** The release units' restart count on the host the server runs on. */
	readonly hostRestarts: HostRestarts;
}

export function operationsModules(ports: Partial<OperationsPorts> = {}): readonly FeatureModule[] {
	return [
		...deployModules(ports.releaseCommit ?? runningRelease),
		...bakeModules(ports.hostRestarts ?? localRestarts),
		// The maintenance sweep runs before the alert sweep, so a window that just ended holds nothing.
		...alertModules({ fetch: ports.fetch ?? fetch, sleep: ports.sleep ?? Bun.sleep }),
		...hostModules(),
		...backupModules,
		...diskModules,
	];
}

export const OPERATIONS_MODULES: readonly FeatureModule[] = operationsModules();
