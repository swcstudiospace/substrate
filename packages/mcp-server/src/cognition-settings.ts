/**
 * The v1.18 phase 121 cognition switches (NF16-NF20), read once at boot. Every value defaults off; off is byte-identical to v1.17.
 * A bad mode value refuses boot, naming the variable only.
 */
import { type PlaneMode, parsePlaneMode } from "./planes/plane-kit.ts";

export interface CognitionSettings {
	/** `SUBSTRATE_RETAIN_CLASS`: off, shadow (classify and count) or enforce (add the `class:` tag on retain). */
	retainClass: PlaneMode;
	/** `SUBSTRATE_CONSOLIDATE`: off, shadow (plan summaries) or enforce (observe them to the Nexus; the only v1.18 Nexus write). */
	consolidate: PlaneMode;
	/** `SUBSTRATE_PLAN_HINT=on`: a granted claim carries what the Nexus knows about the node. */
	planHint: boolean;
	/** `SUBSTRATE_CALIBRATION=on`: feedback verdicts are scored against the bandit's belief. Needs the bandit and feedback on. */
	calibration: boolean;
	/** `SUBSTRATE_REINFORCE=on`: the due-for-reinforcement list is computed (read-only). */
	reinforce: boolean;
}

const on = (raw: string | undefined): boolean => (raw?.trim().toLowerCase() ?? "") === "on";

export function loadCognitionSettings(env: Record<string, string | undefined>): CognitionSettings {
	return {
		retainClass: parsePlaneMode("SUBSTRATE_RETAIN_CLASS", env.SUBSTRATE_RETAIN_CLASS),
		consolidate: parsePlaneMode("SUBSTRATE_CONSOLIDATE", env.SUBSTRATE_CONSOLIDATE),
		planHint: on(env.SUBSTRATE_PLAN_HINT),
		calibration: on(env.SUBSTRATE_CALIBRATION),
		reinforce: on(env.SUBSTRATE_REINFORCE),
	};
}
