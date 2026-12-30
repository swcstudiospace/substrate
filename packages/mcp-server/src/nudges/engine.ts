/**
 * The pure ranking engine of phase 169 (NG-169-01): session signals in, at most three nudges out. Signal strings come from
 * other sessions and the Nexus, so each is redacted, flattened to one line and clipped before it reaches a model. A peer
 * whose session id `context_peek` would refuse is dropped, since that id is copied into the nudge unquoted.
 */
import { PEEK_INPUT } from "../context-window/peek.ts";
import { redact } from "../redact.ts";
import type { Nudge, NudgeSignals } from "./types.ts";

export const NUDGE_LIMIT = 3;
const WHY_QUOTE_MAX = 80;
const QUERY_MAX = 200;
/** A publish replaces the whole board entry and the engine does not hold all of it, so no nudge offers the call itself. */
const REPUBLISH = "presence_publish replaces your whole entry, so send every item, file, your intent and any steering_session_id with it";

function clean(text: string, max: number): string {
	const line = redact(text).replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
	return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The defined entries of `args`. */
function filled(args: Record<string, string | undefined>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(args)) if (value !== undefined && value !== "") out[key] = value;
	return out;
}

/** The peers a nudge may name, in the order one is preferred: most shared files first, then session id, so the same peers in any order name the same one. */
export function rankPeers(peers: NudgeSignals["peers"]): NudgeSignals["peers"][number][] {
	return peers.filter((peer) => PEEK_INPUT.shape.target_session_id.safeParse(peer.session_id).success).sort((a, b) => b.files.length - a.files.length || compare(a.session_id, b.session_id));
}

function candidates(signals: NudgeSignals): Nudge[] {
	const { steeringSessionId, repo, driftingItem } = signals;
	const goal = clean(signals.sessionGoal ?? "", QUERY_MAX);
	const found: Nudge[] = [];

	if (signals.unreadNotices > 0) {
		found.push({ id: "steering-unread", tool: "steering_list", args: filled({ session_id: steeringSessionId }), why: `${signals.unreadNotices} unread steering or room notice(s) are queued for this session`, priority: 100 });
	}

	if (driftingItem !== undefined) {
		found.push({
			id: `work-drifting:${driftingItem.id}`,
			tool: "presence_who",
			args: filled({ repo }),
			why: `work item "${clean(driftingItem.text, WHY_QUOTE_MAX)}" has not changed for a while; read your entry, then publish its current state (${REPUBLISH})`,
			priority: 90,
		});
	}

	const peers = rankPeers(signals.peers);
	const [peer] = peers;
	if (peer !== undefined) {
		const overlap = peer.files.length;
		const who = clean(peer.surface, WHY_QUOTE_MAX);
		found.push({
			id: `peer:${peer.session_id}`,
			tool: "context_peek",
			args: { target_session_id: peer.session_id },
			why: overlap > 0 ? `${who} is live on ${overlap} of your files (${clean(peer.files.map((file) => JSON.stringify(file)).join(", "), WHY_QUOTE_MAX)})` : `${who} is live on this repo (${peers.length} peer(s))`,
			priority: overlap > 0 ? 80 : 40,
		});
	}

	// CF-SWARM-20 create is open to any surface; the inputs the signals cannot know (task, host) are named in `why`.
	const shared = [...new Set(peers.flatMap((other) => other.files))].sort(compare);
	if (signals.regionClaims && shared.length > 0) {
		found.push({
			id: "region-claim",
			tool: "dataplane_act",
			args: { feature: "CF-SWARM-20", action: "create" },
			why: `before editing files a peer also has, claim them; input {taskId, sessionId, host, repo, regions: [{pathPrefix, mode: "write"}], ttlSeconds}; shared: ${clean(shared.map((file) => JSON.stringify(file)).join(", "), WHY_QUOTE_MAX)}`,
			priority: 75,
		});
	}

	const [handoff] = signals.openHandoffs.map((open) => open.graph_id).sort(compare);
	if (handoff !== undefined) {
		found.push({ id: `handoff-open:${handoff}`, tool: "coord_handoff_list", args: { graph_id: handoff }, why: `${signals.openHandoffs.length} open handoff(s) wait to be picked up`, priority: 70 });
	}

	if (!signals.hasWorkBoard) {
		found.push({
			id: "work-board-missing",
			tool: "presence_who",
			args: filled({ repo }),
			why: `this session has published no work items, so peers cannot see its work board; read your entry, then publish your items (${REPUBLISH})`,
			priority: 60,
		});
	}

	// Earliest due first; undated commitments last.
	const [commitment] = [...signals.andaCommitments].sort((a, b) => Number(a.due === undefined) - Number(b.due === undefined) || compare(a.due ?? "", b.due ?? "") || compare(a.title, b.title));
	if (commitment !== undefined) {
		const due = commitment.due === undefined ? "" : ` (due ${clean(commitment.due, WHY_QUOTE_MAX)})`;
		found.push({
			id: `commitment:${clean(commitment.title, WHY_QUOTE_MAX)}`,
			tool: "memory_recall",
			args: filled({ query: clean(commitment.title, QUERY_MAX), repo }),
			why: `the Nexus holds an open commitment "${clean(commitment.title, WHY_QUOTE_MAX)}"${due}`,
			priority: 55,
		});
	}

	if (!signals.recalledRecently) {
		// Recall needs a question; without a goal the brief is the call that needs none.
		if (goal !== "") found.push({ id: "recall-missing", tool: "memory_recall", args: filled({ query: goal, repo }), why: "no memory recall yet for this goal", priority: 50 });
		else found.push({ id: "recall-missing", tool: "memory_brief", args: filled({ repo }), why: "no memory recall yet in this session", priority: 50 });
	}

	if (signals.andaEntities.length > 0) {
		const entities = clean(signals.andaEntities.join(", "), QUERY_MAX);
		found.push({ id: "goal-entities", tool: "memory_recall", args: filled({ query: entities, repo }), why: `the Nexus links this goal to ${clean(entities, WHY_QUOTE_MAX)}`, priority: 30 });
	}

	return found;
}

/** Ranked nudges, highest priority first, one per tool, never more than `NUDGE_LIMIT`. */
export function proposeNudges(signals: NudgeSignals, limit: number = NUDGE_LIMIT): Nudge[] {
	const max = Math.min(limit, NUDGE_LIMIT);
	const out: Nudge[] = [];
	const tools = new Set<string>();
	for (const nudge of candidates(signals).sort((a, b) => b.priority - a.priority)) {
		if (out.length >= max) break;
		if (tools.has(nudge.tool)) continue;
		tools.add(nudge.tool);
		out.push(nudge);
	}
	return out;
}
