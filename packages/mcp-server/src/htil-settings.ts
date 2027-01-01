/**
 * HTIL escalation fabric switches (Substrate 40 F19, SPE-51527). Each is on (1, true, yes, on) or off; any other value is off, so a typo never
 * switches a behaviour on. With both off the bus behaves exactly as it did before F19.
 */
import { envFlag } from "./env-flag.ts";

export interface HtilSettings {
	/** `SUBSTRATE_HTIL_ESCALATION`: `htil_escalate` and the escalating `htil_sweep` are available. */
	escalation: boolean;
	/** `SUBSTRATE_HTIL_ROUTING`: a question may be routed (`route_to`), and only an operator or a routed surface may answer it, as the authenticated surface. */
	routing: boolean;
}

export function htilFromEnv(env: Record<string, string | undefined> = process.env): HtilSettings {
	return { escalation: envFlag(env.SUBSTRATE_HTIL_ESCALATION), routing: envFlag(env.SUBSTRATE_HTIL_ROUTING) };
}
