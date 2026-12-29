/** Helpers shared by the identity features: digests, newest-first walks, recorder coverage and ledger notes. */
import { z } from "zod";
import { operatorSurfaces, type SubstrateConfig } from "../../../config.ts";
import { sha256Hex } from "../../../event.ts";
import type { Surface } from "../../../types.ts";
import { WALK_MAX, type Actor, type FeatureId, type FeatureRecord, type ServerContext } from "../../engine/types.ts";

const PAGE = 500;
/** Sighting and use recorders write one coverage beat per bucket. */
export const BEAT_MS = 5 * 60_000;

export const DIGEST = z.string().regex(/^[0-9a-f]{64}$/);
export const NO_INPUT = z.object({}).default({});
export const SHORT = z.string().min(1).max(128);
export const NOTE = z.string().min(1).max(500);
export const WHEN = z.iso.datetime({ offset: true });

export const digestOf = (value: string): string => sha256Hex(value);

export const message = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause)).slice(0, 300);

export const ownOrOperator = (actor: Actor, surface: string | null | undefined): boolean => actor.isOperator || actor.surface === surface;

/** Whether the actor is an operator by configuration (or the server): approvals never count a temporary elevation. */
export const configuredOperator = (config: SubstrateConfig, actor: Actor): boolean => actor.isServer || operatorSurfaces(config).has(actor.surface);

/** The surface a configured token digest authenticates as, or null when no configured token has that digest. */
export function configuredSurface(config: SubstrateConfig, digest: string): Surface | null {
	for (const [token, surface] of config.tokens) if (digestOf(token) === digest) return surface;
	return null;
}

/** Every record under `keyPrefix`, most recently updated first. */
export async function* newest<D>(context: Pick<ServerContext, "features">, feature: FeatureId, keyPrefix: string, max: number = WALK_MAX): AsyncGenerator<FeatureRecord<D>> {
	let after: FeatureRecord<D> | undefined;
	for (let seen = 0; seen < max; ) {
		const page: FeatureRecord<D>[] = await context.features.list<D>(feature, { keyPrefix, order: "newest", limit: PAGE, ...(after === undefined ? {} : { after }) });
		for (const record of page) {
			yield record;
			seen += 1;
		}
		if (page.length < PAGE) return;
		after = page.at(-1);
	}
}

/** A note of a catalogue event that no record move carries. Best effort: the decision it describes is already made. */
export async function note(context: ServerContext, action: string, summary: string, payload: Record<string, unknown>, surface: Surface = "substrate"): Promise<void> {
	try {
		await context.deps.substrate.emit({ surface, kind: "note", summary, action, payload: { ...payload, action } }, { writer: "server" });
	} catch (cause) {
		process.stderr.write(`[substrate] identity event ${action} not stored: ${message(cause)}\n`);
	}
}

export const BEAT = z.object({ kind: z.literal("beat"), bucket: z.number().int().nonnegative() });
export const keyOfBeat = (input: z.infer<typeof BEAT>): string => `beat:${input.bucket}`;

/** Records that the recorder of `feature` was alive and flushed in the current bucket. */
export async function beat(context: ServerContext, feature: FeatureId): Promise<void> {
	await context.features.create(feature, { kind: "beat", bucket: Math.floor(context.deps.now().getTime() / BEAT_MS) });
}

/** Whether every whole bucket between `sinceMs` and now holds a beat: a missing one means sightings may have been lost. */
export async function covered(context: ServerContext, feature: FeatureId, sinceMs: number): Promise<boolean> {
	const first = Math.floor(sinceMs / BEAT_MS) + 1;
	const last = Math.floor(context.deps.now().getTime() / BEAT_MS) - 1;
	if (last < first) return true;
	const missing = new Set<number>();
	for (let bucket = first; bucket <= last; bucket += 1) missing.add(bucket);
	for await (const record of newest<{ bucket: number }>(context, feature, "beat:", missing.size + PAGE)) {
		missing.delete(record.data.bucket);
		if (missing.size === 0 || record.data.bucket < first) break;
	}
	return missing.size === 0;
}
