/** The SpacetimeDB control plane as the steering features see it; absent while `SUBSTRATE_SPACETIME_CONTROL` is off. */
import type { SpacetimeControlPlane } from "../../../planes/spacetime-control.ts";
import type { Substrate } from "../../../service.ts";
import type { FeatureDeps } from "../../engine/types.ts";

export type ControlPlanePort = Pick<
	SpacetimeControlPlane,
	"publishDirective" | "advanceDirective" | "bindSubscriber" | "publishLiveness" | "appendTail" | "closeTail" | "steeringCommand" | "boardSession"
>;

export function controlOf(deps: FeatureDeps): ControlPlanePort | null {
	const host: Substrate & { readonly spacetimeControl?: ControlPlanePort | null } = deps.substrate;
	return host.spacetimeControl ?? null;
}
