/**
 * GSPL loop wave-plan wiring (Graph Engineering upgrade, unit 1): `planWavesGated`
 * makes the pure DAG wave planner (`loop-wave-plan.ts`) live behind
 * `SUBSTRATE_LOOP_WAVES` (toggle, default off), fail-open.
 *
 * With the flag off the call is inert: it plans nothing and never calls
 * `execute`, answering `{ planned: false, waves: [] }`. With the flag on it
 * answers the planner's waves as `{ planned: true, waves }`, and when an
 * `execute` is injected it runs each wave in order and carries the per-wave
 * results as `executed`. A cyclic graph never throws: the answer is
 * `{ planned: false, cycle }` naming the planner's cycle and `execute` is
 * not called.
 *
 * The flag parses like `config.ts`'s `toggleOn`: `1`, `true`, `yes` or `on`,
 * any case; anything else (unset included) is off.
 */
import { planWaves, type WaveEdge, type WaveNode } from "./loop-wave-plan.ts";

export type { WaveEdge, WaveNode };

/** The env flag that enables gated wave planning. Default off. */
export const LOOP_WAVES_ENV = "SUBSTRATE_LOOP_WAVES";

/** Whether gated wave planning is enabled under `env`, parsing like `config.ts`'s `toggleOn`: `1`, `true`, `yes` or `on`, any case; anything else (unset included) is off. */
export function isLoopWavesEnabled(env: Record<string, string | undefined> = process.env): boolean {
	return /^(1|true|yes|on)$/i.test(env.SUBSTRATE_LOOP_WAVES?.trim() ?? "");
}

/** What `planWavesGated` needs from its caller. */
export interface LoopWaveWireDeps {
	/** Env to read the flag from; `process.env` when omitted. */
	env?: Record<string, string | undefined>;
	/** Runs one wave; awaited in wave order when provided. Never called while the flag is off or the graph is cyclic. */
	execute?: (wave: string[]) => Promise<unknown>;
}

/** The gated wave-plan answer: off or a cycle plans nothing, on carries the planner's waves. */
export type PlanWavesGatedResult =
	| { planned: false; waves: [] }
	| { planned: false; cycle: string[] }
	| { planned: true; waves: string[][] }
	| { planned: true; waves: string[][]; executed: unknown[] };

/**
 * Plan `nodes`/`edges` into waves behind `SUBSTRATE_LOOP_WAVES`. Flag off →
 * `{ planned: false, waves: [] }` without planning. Flag on → the planner's
 * waves, running each through `deps.execute` in order when one is provided.
 * A cycle answers `{ planned: false, cycle }` and never throws.
 */
export async function planWavesGated(
	nodes: readonly WaveNode[],
	edges: readonly WaveEdge[],
	deps?: LoopWaveWireDeps,
): Promise<PlanWavesGatedResult> {
	const env = deps?.env ?? process.env;
	if (!isLoopWavesEnabled(env)) return { planned: false, waves: [] };
	const plan = planWaves(nodes, edges);
	if (!plan.ok) return { planned: false, cycle: plan.cycle };
	const execute = deps?.execute;
	if (execute === undefined) return { planned: true, waves: plan.waves };
	const executed: unknown[] = [];
	for (const wave of plan.waves) {
		executed.push(await execute(wave));
	}
	return { planned: true, waves: plan.waves, executed };
}
