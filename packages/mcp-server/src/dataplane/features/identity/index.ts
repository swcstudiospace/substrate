/**
 * The identity surface of the Continuum data plane: CF-IDENTITY-01 to 16. {@link IDENTITY} holds the in-process gates
 * the server's doors call with the engine's server context.
 */
import type { FeatureModule } from "../../engine/types.ts";
import { AnonymousCalls, anonymousModule } from "./anonymous.ts";
import { attributionModule, Attributions, fabricRegistry, type RegistrySource } from "./attribution.ts";
import { AuditGaps, auditGapModule, type AuditSink } from "./audit-gaps.ts";
import { exposureModule, Exposures } from "./exposures.ts";
import { budgetModule, Budgets, elevationModule, writeGrantModule } from "./grants.ts";
import { CredentialUses, holderModule } from "./holders.ts";
import { AuthFailures, lockoutModule } from "./lockout.ts";
import { RuntimeRules, runtimeRulesModule } from "./runtime-rules.ts";
import { revocationModule, Revocations } from "./revocation.ts";
import { rotationModule } from "./rotation.ts";
import { defaultScreen, type Screen, screeningModule } from "./screening.ts";
import { forgetSeat, seatModule, type SeatPurge, Seats } from "./seats.ts";
import { shareModule } from "./shares.ts";
import { tenantModule } from "./tenants.ts";

export interface IdentityPorts {
	readonly registry?: RegistrySource;
	readonly audit?: AuditSink;
	readonly purge?: SeatPurge;
	readonly screen?: Screen;
}

export function createIdentity(ports: IdentityPorts = {}) {
	const gates = {
		attributions: new Attributions(),
		revocations: new Revocations(),
		uses: new CredentialUses(),
		anonymous: new AnonymousCalls(),
		failures: new AuthFailures(),
		budgets: new Budgets(),
		seats: new Seats(),
		exposures: new Exposures(),
		rules: new RuntimeRules(),
		gaps: new AuditGaps(ports.audit ?? null),
	};
	const modules: readonly FeatureModule[] = [
		attributionModule(gates.attributions, ports.registry ?? fabricRegistry),
		revocationModule(gates.revocations),
		rotationModule(),
		holderModule(gates.uses),
		anonymousModule(gates.anonymous),
		lockoutModule(gates.failures),
		elevationModule(),
		writeGrantModule(),
		shareModule(),
		seatModule(ports.purge ?? forgetSeat),
		screeningModule(ports.screen ?? defaultScreen),
		tenantModule(),
		budgetModule(gates.budgets),
		exposureModule(),
		runtimeRulesModule(gates.rules),
		auditGapModule(gates.gaps),
	];
	return { ...gates, modules };
}

/** The process's identity gates and modules. */
export const IDENTITY = createIdentity();
export const IDENTITY_MODULES: readonly FeatureModule[] = IDENTITY.modules;

export { elevationAllows, leaseGrants, noteGrantUse } from "./grants.ts";
export { screenMessages } from "./screening.ts";
export { activeShare, mayUseSharedRoom, shareHistory } from "./shares.ts";
export { meter, storedInIndex } from "./tenants.ts";
