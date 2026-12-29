/**
 * The `SUBSTRATE_STEERING_ANONYMOUS` setting (ADR 0036). A leaf with no imports, so the steering inbox's settings loader and the
 * server's config can both read it without pulling in the HTTP layer.
 */
export const STEERING_ANONYMOUS_ENV = "SUBSTRATE_STEERING_ANONYMOUS";

/** `off` refuses anonymous steering; `local` admits this host; `tailnet` also admits a direct peer on a Tailscale address. */
export const STEERING_ANONYMOUS_MODES = ["off", "local", "tailnet"] as const;
export type SteeringAnonymousMode = (typeof STEERING_ANONYMOUS_MODES)[number];

/** Unset or blank is `off`. Anything else that is not a mode is null, for the caller to refuse at boot. */
export function steeringAnonymousMode(raw: string | undefined): SteeringAnonymousMode | null {
	const value = raw?.trim().toLowerCase() ?? "";
	if (value === "") return "off";
	return (STEERING_ANONYMOUS_MODES as readonly string[]).includes(value) ? (value as SteeringAnonymousMode) : null;
}
