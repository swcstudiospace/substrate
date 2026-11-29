/**
 * The claim mirror (MIRROR-02/03/05): a told-not-deciding writer that turns
 * main's final lease decisions into Linear state/label/comment writes and
 * Notion Agent/Linear-State writes.
 *
 * Wave 4 sole-fabric rule: the mirror defines no ordering, dedup or replay of
 * its own. Every mirror write carries the envelope (`doc_id`/`seq`, derived
 * per graph/node); ordering is server-clock arrival only, late rows are
 * flagged at read time and never reordered, and dedup/replay is the shared
 * `checkEnvelope`/`envelopeIdempotencyKey`/`isLateArrival`/`detectForks`
 * kernel from `./event.ts` — injected through `MirrorEnvelopeChecks` so the
 * pin cannot drift. I/O stays behind the existing Linear/Notion ports.
 *
 * The mirror never decides ownership and never throws: every tracker failure
 * comes back as a MirrorFailure for service.ts to record as one `mirror.failed`
 * warning per failed target. A failure never rolls a lease back. Calls for one
 * node serialize through an in-process per-graph_id/node_id chain so a
 * release's mirror cannot overtake its claim's.
 *
 * Swarm holders (D23-03) get exactly one Linear comment per transition and
 * nothing else — no state change, no label calls, no Notion request.
 *
 * The mirror never sees a lease id (D23-04): MirrorContext carries scalar refs
 * only, and comments carry surface, session, graph and node.
 *
 * A leaf module: imports only ./types.ts, ./config.ts (type-only), ./redact.ts,
 * ./event.ts (shared envelope kernel, pure) and the ./linear.ts + ./notion.ts
 * clients — never service.ts, index-store.ts or lease.ts.
 */
import type { SubstrateConfig } from "./config.ts";
import {
	firstStartedStateId,
	firstUnstartedStateId,
	inReviewStateId,
	type IssueContext,
	LinearClient,
} from "./linear.ts";
import { NotionClient, notionPageId, type PropertyValue } from "./notion.ts";
import { redact } from "./redact.ts";
import { type EdgeKind, type GraphEdge, type GraphView, isSwarmSurface, type Surface } from "./types.ts";
import {
	checkEnvelope,
	detectForks,
	envelopeIdempotencyKey,
	isLateArrival,
} from "./event.ts";
import type { EventInput } from "./types.ts";

/** The shared envelope kernel, injected so the mirror cannot drift off the sole fabric. */
export interface MirrorEnvelopeChecks {
	checkEnvelope(value: unknown): { ok: true; input: unknown } | { ok: false; reason: string };
	envelopeKey(input: Pick<EventInput, "idempotency_key" | "doc_id" | "seq">): string | null;
	isLateArrival(candidateTs: string, tipTs: string | null | undefined): boolean;
	detectForks<T extends { hash: string; prev: string | null }>(events: T[]): T[];
}

/** The write path's own kernel functions. Tests pass these explicitly; production uses them by default. */
export const mirrorEnvelopeChecks: MirrorEnvelopeChecks = {
	checkEnvelope: (value) => checkEnvelope(value),
	envelopeKey: (input) => envelopeIdempotencyKey(input),
	isLateArrival: (candidateTs, tipTs) => isLateArrival(candidateTs, tipTs),
	detectForks: (events) => detectForks(events),
};

/**
 * The writer-assigned document id for one node's mirror sequence. Sanitised
 * into the idempotency alphabet (`checkEnvelope` refuses anything else), so
 * the derived key (`doc_id:seq` via `envelopeIdempotencyKey`) replays as a
 * no-op on the shared path. Pure.
 */
export function mirrorDocumentId(graphId: string, nodeId: string): string {
	const raw = `mirror.${graphId}.${nodeId}`.replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 100);
	return raw.length >= 8 ? raw : raw.padEnd(8, "_");
}

/** The envelope one mirror write carries: the node's document and its per-document sequence. Pure. */
export function mirrorEnvelopeFor(graphId: string, nodeId: string, seq: number): { doc_id: string; seq: number } {
	return { doc_id: mirrorDocumentId(graphId, nodeId), seq: Math.trunc(seq) };
}

/** The envelope schema check on a mirror emission. Never throws, even for non-objects. Pure. */
export function checkMirrorEnvelope(value: unknown, checks: MirrorEnvelopeChecks = mirrorEnvelopeChecks): { ok: true; input: unknown } | { ok: false; reason: string } {
	return checks.checkEnvelope(value);
}

/** The idempotency key a mirror emission carries on the shared path. Pure. */
export function mirrorEnvelopeKey(
	input: Pick<EventInput, "idempotency_key" | "doc_id" | "seq">,
	checks: MirrorEnvelopeChecks = mirrorEnvelopeChecks,
): string | null {
	return checks.envelopeKey(input);
}

/** Whether a mirror row arrived late against the tip's server-stamped arrival. Read-time flag only. Pure. */
export function isMirrorLate(
	candidateArrivedTs: string,
	tipArrivedTs: string | null | undefined,
	checks: MirrorEnvelopeChecks = mirrorEnvelopeChecks,
): boolean {
	return checks.isLateArrival(candidateArrivedTs, tipArrivedTs);
}

/** One mirror row a read flags: the row untouched, plus whether it is late. */
export interface FlaggedMirrorRow<T> {
	row: T;
	late: boolean;
}

/**
 * Flag mirror rows late at read time against the tip's server-stamped
 * arrival. Order is preserved exactly — late rows stay where they arrived,
 * never reordered. Pure.
 */
export function flagLateMirrorRows<T extends { arrived_ts?: string | null | undefined }>(
	rows: readonly T[],
	tipArrivedTs: string | null | undefined,
	checks: MirrorEnvelopeChecks = mirrorEnvelopeChecks,
): Array<FlaggedMirrorRow<T>> {
	if (tipArrivedTs === null || tipArrivedTs === undefined) return rows.map((row) => ({ row, late: false }));
	return rows.map((row) => ({
		row,
		late: typeof row.arrived_ts === "string" && checks.isLateArrival(row.arrived_ts, tipArrivedTs),
	}));
}

/** The forked members among mirror rows sharing one document, in arrival order. Both branches kept. Pure. */
export function mirrorForkIds<T extends { id: string; hash: string; prev: string | null }>(
	rows: readonly T[],
	checks: MirrorEnvelopeChecks = mirrorEnvelopeChecks,
): string[] {
	return checks.detectForks([...rows]).map((row) => row.id);
}

/**
 * Stamp a mirror row's arrival from the server clock. Any caller-supplied
 * value is overwritten, never trusted. Pure.
 */
export function stampMirrorArrivedTs<T extends { arrived_ts?: string | null | undefined }>(
	row: T,
	nowMs: number = Date.now(),
): T {
	return { ...row, arrived_ts: new Date(nowMs).toISOString() };
}

/**
 * Lift a mirror success/failure note into a full `EventInput` on the shared
 * path: the node's envelope (`doc_id`/`seq`) plus the holder's session.
 * A caller-supplied `arrived_ts` is never carried — the server stamps it at
 * write. Pure.
 */
export function toMirrorEventInput(
	ctx: Pick<MirrorContext, "graphId" | "nodeId" | "holder">,
	envelope: { doc_id: string; seq: number },
	op: MirrorOp,
	target: "linear" | "notion",
	status: "ok" | "failed",
	summary: string,
): EventInput {
	return {
		surface: ctx.holder,
		kind: status === "ok" ? "note" : "warning",
		summary,
		session_id: `mirror:${ctx.graphId}:${ctx.nodeId}`,
		graph_id: ctx.graphId,
		node_id: ctx.nodeId,
		doc_id: envelope.doc_id,
		seq: envelope.seq,
		payload: { action: "mirror", target, op, status },
	};
}

export type MirrorOp = "claim" | "steal" | "release" | "expire" | "force" | "review" | "done" | "close";

/** A target that wrote cleanly for one op. Reported through `MirrorContext.report`, so the node's evidence shows each step that landed. `docId`/`seq` is the envelope the write carries on the shared ordered/dedup/replay path. */
export interface MirrorSuccess {
	target: "linear" | "notion";
	op: MirrorOp;
	docId?: string;
	seq?: number;
}

export interface MirrorContext {
	graphId: string;
	nodeId: string;
	/** New holder for claim/steal, departing holder for release/expire/force, completing holder for review/done/close. */
	holder: Surface;
	sessionId: string;
	/** The previous holder a steal takes the node from. */
	evictedHolder?: Surface;
	epoch: number;
	/** `linear_issue_id ?? linear_identifier`; null when the node has no Linear reference. */
	linearRef: string | null;
	notionPage: string | null;
	/** Told each target that wrote cleanly. Optional: a caller that does not need outcomes passes nothing. */
	report?: (success: MirrorSuccess) => void;
}

export interface MirrorFailure {
	target: "linear" | "notion";
	op: MirrorOp;
	reason: string;
}

const REASON_LIMIT = 300;

function reasonOf(cause: unknown): string {
	const message = cause instanceof Error ? cause.message : String(cause);
	return message.slice(0, REASON_LIMIT);
}

/** The exact-text comment body for one transition; idempotent by exact match. */
export function transitionComment(
	op: "claim" | "steal" | "release" | "expire" | "force" | "done" | "close",
	ctx: Pick<MirrorContext, "holder" | "sessionId" | "graphId" | "nodeId">,
): string {
	const where = `session ${ctx.sessionId} (graph ${ctx.graphId}, node ${ctx.nodeId})`;
	switch (op) {
		case "claim":
		case "steal":
			return `Claimed by ${ctx.holder} — ${where}`;
		case "release":
			return `Released by ${ctx.holder} — ${where}`;
		case "expire":
			return `Lease expired for ${ctx.holder} — ${where}`;
		case "force":
			return `Lease forced off ${ctx.holder} — ${where}`;
		case "done":
		case "close":
			return `Completed by ${ctx.holder} — ${where}`;
	}
}

/**
 * The Linear step of one transition. Returns the name of the Linear state just
 * set, or null when the transition sets no state (close/done) — the Notion
 * `Linear State` mirrors what substrate just set, so it is written only when a
 * state was set.
 */
type LinearStep = (linear: LinearClient) => Promise<string | null>;

/** The Notion values one transition wants, given its Linear outcome. */
type NotionWants = (linearOk: boolean, linearState: string | null) => Record<string, PropertyValue>;

function stateNameById(issue: IssueContext, stateId: string): string {
	return issue.team.states.find((s) => s.id === stateId)?.name ?? stateId;
}

/** One graph edge to mirror, read from the waiting node's side: `waitingNode` cannot proceed until `blockerNode` completes. */
export interface EdgeRelation {
	kind: EdgeKind;
	waitingNode: string;
	waitingRef: string | null;
	blockerNode: string;
	blockerRef: string | null;
}

/** What one edge did. `skipped` means a side has no tracker issue, so nothing was asked of Linear. `docId`/`seq` is the envelope the write carries; skipped/kept rows carry the next sequence without writing. */
export interface EdgeOutcome extends EdgeRelation {
	status: "created" | "existing" | "skipped" | "failed";
	reason?: string;
	docId?: string;
	seq?: number;
}

/**
 * The waiting and blocking node of one stored edge. `blocks` is written from the blocking side; `requires` and
 * `gated_by` from the waiting side.
 */
export function edgeSides(edge: Pick<GraphEdge, "from_node" | "to_node" | "kind">): { waiting: string; blocker: string } {
	return edge.kind === "blocks"
		? { waiting: edge.to_node, blocker: edge.from_node }
		: { waiting: edge.from_node, blocker: edge.to_node };
}

/**
 * What one dropped edge did to its Linear relation. `kept`: another edge still holds the same pair. `skipped`: a side
 * has no tracker issue, or no relation exists in Linear. `docId`/`seq` is the envelope the write carries.
 */
export interface RelationRemoval {
	kind: EdgeKind;
	waitingNode: string;
	blockerNode: string;
	status: "removed" | "kept" | "skipped" | "failed";
	reason?: string;
	docId?: string;
	seq?: number;
}

export class Mirror {
	private readonly linear: LinearClient | null;
	private readonly notion: NotionClient | null;
	/** `graphId/nodeId` → tail of that node's execution chain. */
	private readonly chains = new Map<string, Promise<void>>();
	/** `docId` → next per-document sequence. The envelope's `seq`; a retry reuses its key, a new write takes the next. */
	private readonly seqs = new Map<string, number>();

	constructor(targets: { linear: LinearClient | null; notion?: NotionClient | null }) {
		this.linear = targets.linear;
		this.notion = targets.notion ?? null;
	}

	/**
	 * The envelope the next write for one node carries. Allocates the next
	 * per-document sequence; pure apart from the counter. Callers must not
	 * reorder around it: late rows are flagged at read time.
	 */
	envelopeFor(graphId: string, nodeId: string): { docId: string; seq: number } {
		const docId = mirrorDocumentId(graphId, nodeId);
		const seq = (this.seqs.get(docId) ?? 0) + 1;
		this.seqs.set(docId, seq);
		return { docId, seq };
	}

	/** Report one clean target write with its envelope. */
	private report(ctx: MirrorContext, target: "linear" | "notion", op: MirrorOp): void {
		const { docId, seq } = this.envelopeFor(ctx.graphId, ctx.nodeId);
		ctx.report?.({ target, op, docId, seq });
	}

	/**
	 * The envelope one edge write carries. Edge writes share the relations
	 * document: the per-document sequence is the dedup key, so a retried
	 * `relateEdges`/`removeEdges` batch replays as a no-op on the shared
	 * path while a new edge appends. Never reorders.
	 */
	edgeEnvelope(): { docId: string; seq: number } {
		const docId = mirrorDocumentId("graph-edges", "relations");
		const seq = (this.seqs.get(docId) ?? 0) + 1;
		this.seqs.set(docId, seq);
		return { docId, seq };
	}

	/** The startup log line's body, so a missing key shows once at boot rather than as a warning per claim. */
	describe(): string {
		return `linear ${this.linear ? "on" : "off"}, notion ${this.notion ? "on" : "off"}`;
	}

	/**
	 * Granted/reclaimed: first started state, `agent:<holder>` added, every
	 * `dispatch:*` and every other `agent:*` removed — one issueUpdate — then
	 * the exact-text claim comment (skipped when identical among the last 20).
	 * Notion sets Agent and Linear State. Never throws.
	 */
	claim(ctx: MirrorContext): Promise<MirrorFailure[]> {
		return this.serialized(ctx, () => {
			if (isSwarmSurface(ctx.holder)) return this.swarmOnly(ctx, "claim");
			return this.run(ctx, "claim", (linear) => this.claimLinear(linear, ctx), (linearOk, state) => ({
				Agent: ctx.holder,
				...(linearOk && state ? { "Linear State": state } : {}),
			}));
		});
	}

	/**
	 * Stolen: the same as a claim for the new holder, with `agent:<evicted>`
	 * removed and `agent:<new>` added in that single update plus the new
	 * session's own claim comment. Never throws.
	 */
	steal(ctx: MirrorContext): Promise<MirrorFailure[]> {
		return this.serialized(ctx, () => {
			if (isSwarmSurface(ctx.holder)) return this.swarmOnly(ctx, "steal");
			return this.run(ctx, "steal", (linear) => this.claimLinear(linear, ctx), (linearOk, state) => ({
				Agent: ctx.holder,
				...(linearOk && state ? { "Linear State": state } : {}),
			}));
		});
	}

	/** Released: first unstarted state, every `agent:*` removed — one issueUpdate, no comment. Never throws. */
	release(ctx: MirrorContext): Promise<MirrorFailure[]> {
		return this.serialized(ctx, () => {
			if (isSwarmSurface(ctx.holder)) return this.swarmOnly(ctx, "release");
			return this.run(ctx, "release", (linear) => this.clearLinear(linear, ctx), (linearOk, state) => ({
				Agent: null,
				...(linearOk && state ? { "Linear State": state } : {}),
			}));
		});
	}

	/** Expired: the same tracker effect as a release. Never throws. */
	expire(ctx: MirrorContext): Promise<MirrorFailure[]> {
		return this.serialized(ctx, () => {
			if (isSwarmSurface(ctx.holder)) return this.swarmOnly(ctx, "expire");
			return this.run(ctx, "expire", (linear) => this.clearLinear(linear, ctx), (linearOk, state) => ({
				Agent: null,
				...(linearOk && state ? { "Linear State": state } : {}),
			}));
		});
	}

	/** Forced: the same tracker effect as a release. Never throws. */
	force(ctx: MirrorContext): Promise<MirrorFailure[]> {
		return this.serialized(ctx, () => {
			if (isSwarmSurface(ctx.holder)) return this.swarmOnly(ctx, "force");
			return this.run(ctx, "force", (linear) => this.clearLinear(linear, ctx), (linearOk, state) => ({
				Agent: null,
				...(linearOk && state ? { "Linear State": state } : {}),
			}));
		});
	}

	/** To In Review on Linear, ahead of the connector's DoD gate. Never throws. */
	review(ctx: MirrorContext): Promise<MirrorFailure[]> {
		return this.serialized(ctx, () =>
			this.run(
				ctx,
				"review",
				async (linear) => {
					const issue = await this.linearIssue(linear, ctx);
					const stateId = inReviewStateId(issue);
					await linear.updateIssue(issue.id, { stateId });
					return stateNameById(issue, stateId);
				},
				(linearOk, state) => {
					const wants: Record<string, PropertyValue> = {};
					if (linearOk && state) wants["Linear State"] = state;
					return wants;
				},
			),
		);
	}

	/**
	 * After the connector's gate has moved the issue to Done. Linear needs no
	 * call — the connector already made it — so this records completion on the
	 * Notion row: Status, Linear State and Completed only. Never throws.
	 */
	done(ctx: MirrorContext): Promise<MirrorFailure[]> {
		return this.serialized(ctx, () => {
			if (isSwarmSurface(ctx.holder)) return this.swarmOnly(ctx, "done");
			return this.run(ctx, "done", null, () => ({
				Status: "Done",
				"Linear State": "Done",
				Completed: new Date().toISOString().slice(0, 10),
			}));
		});
	}

	/**
	 * Forced or other-state completion: `agent:*` removed and Notion Agent
	 * cleared, Linear's state left alone — only the connector ever moves an
	 * issue to Done. Never throws.
	 */
	close(ctx: MirrorContext): Promise<MirrorFailure[]> {
		return this.serialized(ctx, () => {
			if (isSwarmSurface(ctx.holder)) return this.swarmOnly(ctx, "close");
			return this.run(
				ctx,
				"close",
				async (linear) => {
					const issue = await this.linearIssue(linear, ctx);
					await linear.updateIssue(issue.id, {
						removedLabelIds: issue.labels.filter((l) => l.name.startsWith("agent:")).map((l) => l.id),
					});
					return null;
				},
			() => ({ Agent: null }),
			);
		});
	}

	/**
	 * The node's issue state as Linear has it now, or null when Linear is off
	 * or the node has no issue. A failed read throws rather than returning
	 * null: the DoD gate must tell "could not read" apart from "still open",
	 * so it never mirrors In Review onto an issue the connector may already
	 * have moved to Done. Its only reader is the gate, which refuses as
	 * unavailable on a throw.
	 */
	async linearState(ctx: Pick<MirrorContext, "linearRef">): Promise<{ name: string; type: string } | null> {
		if (!this.linear || !ctx.linearRef) return null;
		return this.linear.issueState(ctx.linearRef);
	}

	/**
	 * The node's Linear issue text for issue_get, or why it is unavailable.
	 * Never throws; a failure carries the error message only, never headers or
	 * the request.
	 */
	async issueText(
		node: Pick<MirrorContext, "linearRef">,
	): Promise<{ ok: true; identifier: string; title: string; description: string | null } | { ok: false; reason: string }> {
		if (!this.linear) return { ok: false, reason: "linear mirror off" };
		if (!node.linearRef) return { ok: false, reason: "node has no Linear issue reference" };
		try {
			return { ok: true, ...(await this.linear.issueText(node.linearRef)) };
		} catch (cause) {
			// Upstream text is untrusted and may carry a credential-shaped
			// fragment (a password-bearing URL in a GraphQL error, say), so the
			// reason MCP forwards is redacted before it is capped.
			return { ok: false, reason: `linear read failed: ${redact(reasonOf(cause))}` };
		}
	}


	/** One transition serialized behind earlier transitions for the same node. */
	private async serialized<T>(ctx: MirrorContext, fn: () => Promise<T>): Promise<T> {
		const key = `${ctx.graphId}/${ctx.nodeId}`;
		const prev = this.chains.get(key) ?? Promise.resolve();
		const { promise: gate, resolve: done } = Promise.withResolvers<void>();
		const tail = prev.then(() => gate);
		this.chains.set(key, tail);
		await prev;
		try {
			return await fn();
		} finally {
			done();
			if (this.chains.get(key) === tail) this.chains.delete(key);
		}
	}

	/** Swarm exception: exactly one comment, and nothing else. */
	private async swarmOnly(
		ctx: MirrorContext,
		op: "claim" | "steal" | "release" | "expire" | "force" | "done" | "close",
	): Promise<MirrorFailure[]> {
		if (!this.linear || !ctx.linearRef) return [];
		try {
			const issue = await this.linearIssue(this.linear, ctx);
			const body = transitionComment(op, ctx);
			if (!issue.comments.includes(body)) await this.linear.createComment(issue.id, body);
			this.report(ctx, "linear", op);
			return [];
		} catch (cause) {
			return [{ target: "linear", op, reason: reasonOf(cause) }];
		}
	}

	private async run(
		ctx: MirrorContext,
		op: MirrorOp,
		linearStep: LinearStep | null,
		notionWants: NotionWants,
	): Promise<MirrorFailure[]> {
		const failures: MirrorFailure[] = [];
		let linearOk = false;
		let linearState: string | null = null;
		if (this.linear && linearStep && ctx.linearRef) {
			try {
				linearState = await linearStep(this.linear);
				linearOk = true;
				this.report(ctx, "linear", op);
			} catch (cause) {
				if (cause instanceof ClaimCommentFailed) {
					// The state move landed and only the courtesy comment did
					// not: Notion must still show the state Linear now has,
					// with the comment failure kept as its own warning.
					linearState = cause.state;
					linearOk = true;
					failures.push({ target: "linear", op, reason: `comment failed: ${reasonOf(cause.cause)}` });
				} else {
					failures.push({ target: "linear", op, reason: reasonOf(cause) });
				}
			}
		}
		if (this.notion) {
			const wants = notionWants(linearOk, linearState);
			const failure = await this.notionStep(this.notion, ctx, wants);
			if (failure) failures.push({ target: "notion", op, reason: failure });
			else if (ctx.notionPage && Object.keys(wants).length > 0) this.report(ctx, "notion", op);
		}
		return failures;
	}

	/**
	 * One shaped write on the node's Issue row: a single GET for the row's
	 * own property types, then one PATCH. At most one failure: unshapable
	 * properties are skipped and named together, and the rest are still sent.
	 */
	private async notionStep(
		notion: NotionClient,
		ctx: MirrorContext,
		wants: Record<string, PropertyValue>,
	): Promise<string | null> {
		if (Object.keys(wants).length === 0 || !ctx.notionPage) return null;
		const pageId = notionPageId(ctx.notionPage);
		if (!pageId) return `notion_page holds no Notion page id: ${ctx.notionPage.slice(0, 100)}`;

		try {
			const skipped = await notion.writeShaped(pageId, wants);
			return skipped.length ? skipped.join("; ").slice(0, REASON_LIMIT) : null;
		} catch (cause) {
			return reasonOf(cause);
		}
	}

	/** The issue behind a node; every Linear transition starts here. */
	private async linearIssue(linear: LinearClient, ctx: MirrorContext): Promise<IssueContext> {
		if (!ctx.linearRef) throw new Error("node has no Linear issue reference");
		return linear.issueContext(ctx.linearRef);
	}

	/**
	 * First started state (by type through the issue's own team),
	 * `agent:<holder>` added, every `dispatch:*` and every other `agent:*`
	 * removed — one issueUpdate — then the exact-text claim comment, skipped
	 * when an identical body is among the issue's last 20 comments. Returns the
	 * name of the state just set.
	 */
	private async claimLinear(linear: LinearClient, ctx: MirrorContext): Promise<string> {
		const issue = await this.linearIssue(linear, ctx);
		const stateId = firstStartedStateId(issue);
		const agentLabelId = await linear.ensureLabel(issue.team.id, `agent:${ctx.holder}`);
		const removedLabelIds = issue.labels
			.filter((l) => l.name.startsWith("dispatch:") || (l.name.startsWith("agent:") && l.name !== `agent:${ctx.holder}`))
			.map((l) => l.id);
		await linear.updateIssue(issue.id, { stateId, addedLabelIds: [agentLabelId], removedLabelIds });
		const body = transitionComment(ctx.evictedHolder ? "steal" : "claim", ctx);
		if (!issue.comments.includes(body)) {
			try {
				await linear.createComment(issue.id, body);
			} catch (cause) {
				throw new ClaimCommentFailed(stateNameById(issue, stateId), cause);
			}
		}
		return stateNameById(issue, stateId);
	}

	/** First unstarted state and every `agent:*` removed — one issueUpdate, no comment. */
	private async clearLinear(linear: LinearClient, ctx: MirrorContext): Promise<string> {
		const issue = await this.linearIssue(linear, ctx);
		const stateId = firstUnstartedStateId(issue);
		await linear.updateIssue(issue.id, {
			stateId,
			removedLabelIds: issue.labels.filter((l) => l.name.startsWith("agent:")).map((l) => l.id),
		});
		return stateNameById(issue, stateId);
	}

	/**
	 * Graph edges into Linear `blocks` relations. The blocking issue is the source, so the waiting issue is
	 * blocked by it. A relation that already exists in that direction is read, not written again. An edge with no
	 * tracker issue on either side is skipped. Each edge stands alone: a failure on one never stops the rest.
	 * Never throws.
	 */
	async relateEdges(edges: EdgeRelation[]): Promise<EdgeOutcome[]> {
		const outcomes: EdgeOutcome[] = [];
		for (const edge of edges) {
			const linear = this.linear;
			const { docId, seq } = this.edgeEnvelope();
			if (!linear || !edge.waitingRef || !edge.blockerRef) {
				outcomes.push({ ...edge, status: "skipped", docId, seq });
				continue;
			}
			try {
				const blocker = await linear.issueRelations(edge.blockerRef);
				const waiting = await linear.issueRelations(edge.waitingRef);
				if (blocker.relations.some((relation) => relation.type === "blocks" && relation.relatedIssueId === waiting.id)) {
					outcomes.push({ ...edge, status: "existing", docId, seq });
					continue;
				}
				await linear.createIssueRelation(blocker.id, waiting.id, "blocks");
				outcomes.push({ ...edge, status: "created", docId, seq });
			} catch (cause) {
				const reason = redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 300);
				outcomes.push({ ...edge, status: "failed", reason, docId, seq });
			}
		}
		return outcomes;
	}

	/**
	 * Take down the Linear `blocks` relations of edges a graph replace dropped. `view` is the graph as the replace left
	 * it: a pair that another edge still holds keeps its relation, since a Linear relation is one pair of issues. An
	 * edge with no tracker issue on either side, or with no relation in Linear, is skipped. Each edge stands alone: a
	 * failure on one never stops the rest. Never throws.
	 */
	async removeEdges(removed: GraphEdge[], view: Pick<GraphView, "nodes" | "edges">): Promise<RelationRemoval[]> {
		const byNode = new Map(view.nodes.map((node) => [node.node_id, node] as const));
		const trackerRef = (nodeId: string): string | null => {
			const node = byNode.get(nodeId);
			return node?.linear_issue_id ?? node?.linear_identifier ?? null;
		};
		const held = new Set(
			view.edges.map((edge) => {
				const { waiting, blocker } = edgeSides(edge);
				return JSON.stringify([blocker, waiting]);
			}),
		);
		const outcomes: RelationRemoval[] = [];
		for (const edge of removed) {
			const { waiting, blocker } = edgeSides(edge);
			const base = { kind: edge.kind, waitingNode: waiting, blockerNode: blocker };
			const { docId, seq } = this.edgeEnvelope();
			if (held.has(JSON.stringify([blocker, waiting]))) {
				outcomes.push({ ...base, status: "kept", docId, seq });
				continue;
			}
			const linear = this.linear;
			const waitingRef = trackerRef(waiting);
			const blockerRef = trackerRef(blocker);
			if (!linear || !waitingRef || !blockerRef) {
				outcomes.push({ ...base, status: "skipped", docId, seq });
				continue;
			}
			try {
				const blockerIssue = await linear.issueRelations(blockerRef);
				const waitingIssue = await linear.issueRelations(waitingRef);
				const matching = blockerIssue.relations.filter(
					(relation) => relation.type === "blocks" && relation.relatedIssueId === waitingIssue.id,
				);
				if (matching.length === 0) {
					outcomes.push({ ...base, status: "skipped", reason: "no Linear relation", docId, seq });
					continue;
				}
				for (const relation of matching) await linear.deleteIssueRelation(relation.id);
				outcomes.push({ ...base, status: "removed", docId, seq });
			} catch (cause) {
				const reason = redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 300);
				outcomes.push({ ...base, status: "failed", reason, docId, seq });
			}
		}
		return outcomes;
	}
}
	/**
	 * The claim comment did not land, but the state move it followed did.
	 * Carries the state name `run` must still mirror to Notion so a failed
	 * courtesy comment never hides a state Linear already has.
	 */

class ClaimCommentFailed extends Error {
	readonly state: string;
	override readonly cause: unknown;
	constructor(state: string, cause: unknown) {
		super(`claim comment failed after the state move to ${state}`);
		this.state = state;
		this.cause = cause;
	}
}

/** Production wiring: each target only when its API key is configured. */
export function createMirror(config: SubstrateConfig, fetchImpl?: typeof fetch): Mirror {
	const fetchOption = fetchImpl === undefined ? {} : { fetchImpl };
	return new Mirror({
		linear: config.linearApiKey
			? new LinearClient(config.linearApiKey, { ...fetchOption, endpoint: config.linearApiUrl })
			: null,
		notion: config.notionApiKey
			? new NotionClient(config.notionApiKey, {
					dataSourceId: config.notionTaskGraphDataSource,
					...fetchOption,
					baseUrl: config.notionApiUrl,
				})
			: null,
	});
}
