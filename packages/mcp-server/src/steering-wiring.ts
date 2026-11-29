/**
 * Steering write targeting on the sole-fabric decision table (wave 4, T5 plane adoption).
 *
 * A steering write targets a repository and, when it steers work on a graph, that graph — but the lease side of the
 * join is the target *session*, whose recorded repository lives in the live-session registry, not in a graph row.
 * This module resolves that join and then delegates to `authorizeEnvelopeTarget`, the pure form of the service's
 * `scopedWriteRefusal`, so no branch of the decision table is copied here: same inputs decide the same gate.
 *
 * The target session id rides the envelope's graph slot. Both slots mean the same thing to the table — "the
 * already-recorded owner, resolved through its own registry" — so the table's branches apply unchanged:
 * a named repository carries the grant (an unrecorded session is allowed, since the lease side still refuses unknown
 * sessions without reading anything); a recorded session under another repository is a mismatch; with no repository
 * the session's recorded repository is the target; with neither the write is refused.
 *
 * A new file is justified because the join names a steering concept (target session plus named repository) that
 * belongs to no existing module: inlining it into `session-context.ts` or `session-rollback.ts` would cross
 * lifecycle concerns, and inlining the branches at each steering call-site would fork the table.
 */
import { authorizeEnvelopeTarget, type RepoGate, type RepoScope } from "./repo-scope.ts";
import type { Surface } from "./types.ts";

/** What a steering write targets: the repository it steers and the live session it steers. */
export interface SteeringTarget {
	readonly repo?: string | null | undefined;
	readonly target_session_id?: string | null | undefined;
}

/**
 * The repository gate for a steering write: which repository it routes to, and whether `surface` may write it.
 * `resolveSessionRepo` reads the live-session registry for the target session's recorded repository (null when the
 * session is unknown, names no repository, or cannot be read). Pure: the only I/O is the caller's lookup.
 */
export function authorizeSteeringTarget(
	scope: RepoScope,
	surface: Surface | null,
	target: SteeringTarget,
	resolveSessionRepo: (sessionId: string) => string | null,
): RepoGate {
	return authorizeEnvelopeTarget(
		scope,
		surface,
		{ repo: target.repo, graph_id: target.target_session_id },
		resolveSessionRepo,
	);
}
