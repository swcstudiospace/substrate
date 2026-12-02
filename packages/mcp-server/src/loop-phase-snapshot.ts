/**
 * GSPL loop phase snapshot (FSM enhancement C3): serialize a phase snapshot to
 * a JSON string and restore it, so a snapshot can be persisted or shipped and
 * later folded back in via `replayFromSnapshot` (loop-replay-fast.ts).
 *
 * A snapshot is `{ version, state, cursor, capturedAt }`, where `state` is the
 * per-node phase map (`nodeState` in replay terms), `cursor` is the replay
 * position the snapshot was taken at (the last applied seq, -1 when nothing
 * was applied), and `capturedAt` is the caller-supplied capture timestamp.
 *
 * Pure and deterministic: `snapshotState` serializes with node ids sorted, so
 * the same snapshot always yields the same string regardless of the order the
 * phase map was built in; it never reads the clock, the filesystem, or the
 * network. `capturedAt` is caller data, not a clock read — pass a fixed
 * timestamp and the string is byte-for-byte reproducible.
 *
 * `restoreSnapshot` validates every field against `PhaseSnapshotSchema` and
 * throws a typed `SnapshotError` on any corruption (unparseable JSON, wrong
 * snapshot version, missing or mistyped field, a cursor that is not an integer
 * seq). A snapshot that does not restore is never half-applied: restore either
 * returns `{ state, cursor }` whole or throws.
 */
import { z } from "zod";

/** The snapshot format version this module writes and restores. */
export const SNAPSHOT_VERSION = 1;

/** The cursor of a snapshot taken before any event was applied. */
export const SNAPSHOT_INITIAL_CURSOR = -1;

/** The snapshot wire shape: version, phase map, replay position, capture time. */
export const PhaseSnapshotSchema = z.object({
	version: z.literal(SNAPSHOT_VERSION),
	state: z.record(z.string(), z.string()),
	cursor: z.number().int().min(SNAPSHOT_INITIAL_CURSOR),
	capturedAt: z.string().min(1),
});

export type PhaseSnapshot = z.infer<typeof PhaseSnapshotSchema>;

/** The input shape snapshotState consumes: a snapshot without its version. */
const PhaseSnapshotInputSchema = z.object({
	state: z.record(z.string(), z.string()),
	cursor: z.number().int().min(SNAPSHOT_INITIAL_CURSOR),
	capturedAt: z.string().min(1),
});

/** A phase snapshot as snapshotState consumes it. */
export interface PhaseSnapshotInput {
	/** Latest phase per node id. */
	state: Record<string, string>;
	/** Replay position at capture: the last applied seq, or -1 before any event. */
	cursor: number;
	/** Caller-supplied capture timestamp (e.g. an ISO string); never read from a clock here. */
	capturedAt: string;
}

/** What restoreSnapshot returns: the phase map and the replay position. */
export interface RestoredSnapshot {
	state: Record<string, string>;
	cursor: number;
}

/**
 * Thrown by restoreSnapshot (and by snapshotState on invalid input) when a
 * snapshot is corrupt. `code` is the stable machine-readable reason; `message`
 * names the offending field.
 */
export class SnapshotError extends Error {
	readonly code = "corrupt-snapshot" as const;

	constructor(message: string) {
		super(message);
		this.name = "SnapshotError";
	}
}

function parseSnapshot(candidate: unknown, where: string): PhaseSnapshot {
	const parsed = PhaseSnapshotSchema.safeParse(candidate);
	if (!parsed.success) {
		const field = parsed.error.issues[0]?.path.join(".") ?? "payload";
		throw new SnapshotError(`corrupt snapshot in ${where}: field \`${field}\` is invalid`);
	}
	return parsed.data;
}

/**
 * Serialize a phase snapshot to its JSON string form. Node ids serialize in
 * sorted order, so the output is deterministic for a given snapshot. Throws
 * SnapshotError when the input could not be restored back (bad cursor,
 * non-string phase, missing timestamp), so an unrestorable snapshot is never
 * written. The input is not mutated.
 */
export function snapshotState(input: PhaseSnapshotInput): string {
	const parsed = PhaseSnapshotInputSchema.safeParse(input);
	if (!parsed.success) {
		const field = parsed.error.issues[0]?.path.join(".") ?? "payload";
		throw new SnapshotError(`corrupt snapshot in snapshotState input: field \`${field}\` is invalid`);
	}
	const state: Record<string, string> = {};
	for (const nodeId of Object.keys(parsed.data.state).sort()) {
		state[nodeId] = parsed.data.state[nodeId] as string;
	}
	return JSON.stringify(
		parseSnapshot(
			{ version: SNAPSHOT_VERSION, state, cursor: parsed.data.cursor, capturedAt: parsed.data.capturedAt },
			"snapshotState output",
		),
	);
}

/**
 * Parse and validate a snapshot JSON string, returning `{ state, cursor }`.
 * Every field is checked; any corruption — unparseable JSON, a non-object
 * payload, an unknown snapshot version, a missing or mistyped field — throws
 * SnapshotError. The returned state is a fresh object on every call, so
 * mutating it cannot corrupt a snapshot held elsewhere.
 */
export function restoreSnapshot(json: string): RestoredSnapshot {
	if (typeof json !== "string") {
		throw new SnapshotError("corrupt snapshot: payload must be a JSON string");
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		throw new SnapshotError("corrupt snapshot: payload is not valid JSON");
	}
	const snapshot = parseSnapshot(parsed, "restoreSnapshot");
	return { state: { ...snapshot.state }, cursor: snapshot.cursor };
}
