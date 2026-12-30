/** The sessions surface (CF-SESSIONS-01..17) on the server's own paths. Everything here is inert while it is not running. */
import type { WindowPlane } from "../../context-window/tool.ts";
import type { Surface } from "../../types.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { contentionLines, coverageLines, filterWindow, observationLines } from "../features/sessions/index.ts";

export function sessionsRun(engine: FeatureEngine | null): engine is FeatureEngine {
	return engine?.runs("sessions") === true;
}

const PINS = "CF-SESSIONS-07";

export function sessionsWindowPlane(engine: () => FeatureEngine | null): WindowPlane {
	return {
		async filter(surface, sessionId, items) {
			const running = engine();
			return sessionsRun(running) ? filterWindow(running.serverContext(), surface, sessionId, items) : null;
		},
		pin(surface, input) {
			const running = engine();
			if (!sessionsRun(running)) return null;
			return pinContext(running, surface, input);
		},
	};
}

/** Pins through the ledger; a replayed pin that is no longer active is pinned again, so a success is always served. */
async function pinContext(engine: FeatureEngine, surface: Surface, input: unknown) {
	const actor = { surface, isOperator: false, isServer: false };
	let outcome = await engine.create(actor, PINS, input);
	let duplicate = outcome.ok && outcome.replayed;
	if (outcome.ok && outcome.record.state !== "active") {
		outcome = await engine.act(actor, PINS, outcome.record.key, "repin");
		duplicate = false;
	}
	return outcome.ok ? { ok: true as const, duplicate } : { ok: false as const, reason: outcome.code, error: outcome.error };
}

/** The observation, rollback-point and contention lines of one session's brief and session context. */
export async function sessionNoteLines(engine: FeatureEngine | null, surface: Surface, sessionId: string): Promise<string[]> {
	if (!sessionsRun(engine)) return [];
	const context = engine.serverContext();
	const lines = await Promise.all([observationLines(context, surface, sessionId), coverageLines(context, surface, sessionId), contentionLines(context, surface, sessionId)]);
	return lines.flat();
}
