/**
 * What the graph tools ask the ultrathink features: a claim is refused while its wave is held (CF-ULTRATHINK-02), its plan
 * moved to another host (12) or a cited file drifted (10); a completion is refused while a binding constraint (14) or an
 * acceptance criterion (15) is open. A feature that cannot answer refuses nothing.
 */
import type { FeatureEngine } from "../engine/engine.ts";
import type { FeatureId } from "../engine/types.ts";

/** Stands for "no commit named": only an open drift on the node blocks. */
const NO_COMMIT = "0".repeat(40);

export interface PlanPlace {
	readonly host?: string | undefined;
	readonly fence?: number | undefined;
}

async function ask<T>(engine: FeatureEngine, feature: FeatureId, name: string, input: unknown): Promise<T | null> {
	const answer = await engine.serverQuery(feature, name, input);
	return answer.ok ? (answer.result as T) : null;
}

/** Why the node may not be claimed, or null. */
export async function claimRefusal(engine: FeatureEngine | null, graphId: string, nodeId: string, place: PlanPlace = {}): Promise<string | null> {
	if (engine === null || !engine.runs("ultrathink")) return null;
	const [dispatch, fence, drift] = await Promise.all([
		ask<{ allowed: boolean; basis: string }>(engine, "CF-ULTRATHINK-02", "dispatch", { planSessionId: graphId, nodeId }),
		ask<{ allowed: boolean }>(engine, "CF-ULTRATHINK-12", "fence", { planSessionId: graphId, host: place.host ?? "unnamed", fence: place.fence ?? 0 }),
		ask<{ blocked: boolean }>(engine, "CF-ULTRATHINK-10", "node", { planSessionId: graphId, nodeId, headCommit: NO_COMMIT }),
	]);
	if (dispatch !== null && !dispatch.allowed && dispatch.basis !== "unknown-node") return "ultrathink-gate-held";
	if (fence?.allowed === false) return "ultrathink-fence-stale";
	return drift?.blocked === true ? "ultrathink-plan-drift" : null;
}

/** The open items that keep a node from closing, or null. */
export async function closureRefusal(engine: FeatureEngine | null, graphId: string, nodeId: string): Promise<string | null> {
	if (engine === null || !engine.runs("ultrathink")) return null;
	const input = { planSessionId: graphId, nodeId };
	const [constraints, evidence] = await Promise.all([
		ask<{ closable: boolean; open: { key: string; state: string }[] }>(engine, "CF-ULTRATHINK-14", "closure", input),
		ask<{ closable: boolean; open: { key: string; state: string }[] }>(engine, "CF-ULTRATHINK-15", "closure", input),
	]);
	const open = [...(constraints?.closable === false ? constraints.open.map((item) => `constraint ${item.key} is ${item.state}`) : []), ...(evidence?.closable === false ? evidence.open.map((item) => `criterion ${item.key} is ${item.state}`) : [])];
	return open.length === 0 ? null : open.slice(0, 8).join("; ");
}
