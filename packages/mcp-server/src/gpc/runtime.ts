/**
 * The continuum runtime (ADR 0028): the kernel fold over each graph's stored transitions, kept in agreement with the
 * Databend ledger and the JetStream flow. `shadow` records and reports; `enforce` also refuses, before anything is
 * appended, a transition the machine refuses or one that cannot be recorded because the ledger is down. A store behind
 * the history is caught up on the next sync; a store that disagrees with it is alerted and never rewritten.
 */
import { createHash } from "node:crypto";
import { SPAN_KIND, SPAN_STATUS, type ExportResult, type SpanRecord } from "@substrate/observability";
import { type ReceiptEvent, resolveEvidence } from "./evidence.ts";
import type { GpcFlow } from "./flow.ts";
import type { GpcHead, GpcLedger } from "./ledger.ts";
import { evidenceCandidates, foldGraph, GpcNodeFolder, orderTransitions, type GpcNodeFold, type GpcRecord, type GpcRefusal, type GpcTransition } from "./machine.ts";
import { compareHead, type GpcAgreement, type GpcStoreReading, worstAgreement } from "./reconcile.ts";
import type { GpcMode } from "./settings.ts";

export interface GpcHistory {
	transitions: GpcTransition[];
	truncated: boolean;
	/** Stored transitions the fold cannot read or must not fold under this graph, attributed to their node. */
	refusals?: Array<GpcRefusal & { node_id: string }>;
}

export interface GpcRuntimeDeps {
	mode: Exclude<GpcMode, "off">;
	/** Every stored transition of a graph; `truncated` when the read hit its cap. Rejects when the event ledger cannot be read. */
	history(graphId: string): Promise<GpcHistory>;
	receiptEvents(ids: string[]): Promise<ReceiptEvent[]>;
	ledger: GpcLedger;
	/** One page of the graphs with a recently stored transition, in id order after `after`; empty when there are no more. */
	recentGraphs(after: string): Promise<string[]>;
	/** Null while NATS is off; the flow then reads `unavailable`. */
	flow: GpcFlow | null;
	/** `ok: false` and a rejection both mean the spans were not taken: they are counted and offered again. */
	exportSpans?: ((spans: SpanRecord[]) => Promise<Pick<ExportResult, "ok">>) | undefined;
	log(line: string): void;
	/** A store holds a node's history differently; called once per node and store in a process's life. */
	alert(graphId: string, nodeId: string, store: "ledger" | "flow"): void;
	/** How often graphs whose last sync failed are tried again. */
	retryMs?: number | undefined;
}

export interface GpcRefused {
	/** The refused candidate's position in the list asked about. */
	index: number;
	code: string;
	detail: string;
}

export interface GpcNodeReport {
	node_id: string;
	state: string;
	hold_origin: string | null;
	node_seq: number;
	refusals: GpcRefusal[];
	ledger: GpcAgreement;
	/** The ledger's own head, sent when it contradicts the history. */
	ledger_head?: GpcHead;
	flow: GpcAgreement;
	agreement: GpcAgreement;
}

export interface GpcReport {
	graph_id: string;
	mode: GpcMode;
	truncated: boolean;
	agreement: GpcAgreement;
	nodes: GpcNodeReport[];
	/** The instant an as-of report folded to (GAP-T02); absent from a present report. */
	as_of?: string;
}

export interface GpcWindowReport {
	graph_id: string;
	mode: GpcMode;
	/** The caller-named window, as given; a null bound is open. */
	window: { since: string | null; until: string | null };
	truncated: boolean;
	/** Stored transitions whose `wall_ts` falls inside the window. */
	transitions_in_window: number;
	refusals: {
		/** Fold refusals inside the window, all codes. */
		total: number;
		/** The same refusals counted by refusal code. */
		by_code: Record<string, number>;
		/** The same refusals, per node. */
		by_node: Array<{ node_id: string; total: number; by_code: Record<string, number> }>;
		/**
		 * Refusals no window can hold: stored history refusals carry no transition time (the GAP-T02
		 * finding), so they are counted apart and never placed inside a window by guess.
		 */
		unattributed: number;
	};
	/** The present agreement view (the same readings `report` returns): overall, and counted per state. */
	agreement: GpcAgreement;
	nodes_by_agreement: Record<GpcAgreement, number>;
	nodes: Array<{ node_id: string; state: string; ledger: GpcAgreement; flow: GpcAgreement; agreement: GpcAgreement }>;
}

/** A stored event's producing node, found through the graph's own record (GAP-T05). */
export interface GpcAttribution {
	node_id: string;
	/** The node's current folded state. */
	state: string;
	/** `evidence`: a transition of the node cites the event as a receipt, and the receipt resolves for the graph. */
	via: "evidence";
}

const RETRY_MS = 30_000;

function hex(input: string, length: number): string {
	return createHash("sha256").update(input).digest("hex").slice(0, length);
}

function refusedKeys(folds: ReadonlyMap<string, GpcNodeFold>): Set<string> {
	return new Set([...folds.values()].flatMap((fold) => fold.refusals.map((refusal) => refusal.key)));
}

/**
 * One span per attempt (a stretch in `active`) whose closing record is in `fresh`, so each attempt is exported once.
 * `gpc.attempt` is the stretch's ordinal in this fold at export time, not a stable identity: span identity is the
 * closing record (`spanId`), and an already-exported span is never re-exported under a renumbered attempt (see
 * `sync`). A retroactively inserted transition (e.g. a rework HOLD) can therefore reuse an attempt number an
 * earlier span already carried, with a different `spanId` and interval.
 */
export function attemptSpans(fold: GpcNodeFold, fresh: ReadonlySet<string>): SpanRecord[] {
	const spans: SpanRecord[] = [];
	let start: GpcRecord | null = null;
	let attempt = 0;
	for (const record of fold.records) {
		if (record.to_state === "active" && record.from_state !== "active") {
			start = record;
			attempt += 1;
		} else if (start !== null && record.from_state === "active") {
			if (fresh.has(record.id)) {
				spans.push({
					traceId: hex(`gpc:${fold.graph_id}`, 32),
					spanId: hex(`gpc:${record.id}`, 16),
					parentSpanId: null,
					name: "gpc.phase_attempt",
					kind: SPAN_KIND.internal,
					startEpochMs: Date.parse(start.at),
					endEpochMs: Math.max(Date.parse(record.at), Date.parse(start.at)),
					attributes: { "session.id": fold.graph_id, "gpc.graph_id": fold.graph_id, "gpc.node_id": fold.node_id, "gpc.attempt": attempt, "gpc.ended_by": record.event, "gpc.state": record.to_state },
					status: { code: record.to_state === "landed" ? SPAN_STATUS.ok : SPAN_STATUS.unset },
				});
			}
			start = null;
		}
	}
	return spans;
}

export class GpcRuntime {
	private readonly turns = new Map<string, Promise<unknown>>();
	private readonly queued = new Map<string, Promise<void>>();
	private readonly failed = new Set<string>();
	/** Each node's record ids confirmed on the flow; syncs still re-read the flow head rather than trusting it. */
	private readonly publishedIds = new Map<string, Set<string>>();
	private readonly exportedAttempts = new Set<string>();
	private readonly alerted = new Set<string>();
	private readonly counts = { refused: 0, recorded: 0, sync_failed: 0, diverged: 0, export_failed: 0 };
	private timer: ReturnType<typeof setInterval> | null = null;
	private reconciling: Promise<void> | null = null;
	private reconciled = false;
	private stopped = false;

	constructor(private readonly deps: GpcRuntimeDeps) {}

	get mode(): Exclude<GpcMode, "off"> {
		return this.deps.mode;
	}

	/** Reconciles the recently moved graphs once, and retries what failed (that pass included) on a timer. */
	start(): void {
		if (this.timer !== null) return;
		this.stopped = false;
		this.timer = setInterval(() => {
			for (const graphId of this.failed) this.noteStored(graphId);
			this.reconcile();
		}, this.deps.retryMs ?? RETRY_MS);
		this.timer.unref?.();
		this.reconcile();
	}

	/**
	 * `failed` is process memory, so a restart forgets which graphs were not recorded: every graph with a recent stored
	 * transition is synced again, one at a time. Listing the graphs is retried until it has succeeded once.
	 */
	private reconcile(): void {
		if (this.reconciled || this.reconciling !== null) return;
		// Deferred a microtask so `finally` can never run before the assignment.
		this.reconciling = Promise.resolve()
			.then(() => this.syncRecent())
			.then(
				() => {
					this.reconciled = !this.stopped;
				},
				(cause: unknown) => this.deps.log(`continuum: recent graphs not listed yet (${cause instanceof Error ? cause.name : "error"}); it is retried`),
			)
			.finally(() => {
				this.reconciling = null;
			});
	}

	private async syncRecent(): Promise<void> {
		let after = "";
		while (!this.stopped) {
			const graphs = await this.deps.recentGraphs(after);
			const last = graphs.at(-1);
			if (last === undefined) return;
			for (const graphId of graphs) {
				if (this.stopped) return;
				await this.queue(graphId);
			}
			after = last;
		}
	}

	stop(): void {
		this.stopped = true;
		if (this.timer !== null) clearInterval(this.timer);
		this.timer = null;
	}

	/** Runs `work` after every earlier turn of this graph, so a check and its append cannot interleave with another's. */
	turn<T>(graphId: string, work: () => Promise<T>): Promise<T> {
		const run = (this.turns.get(graphId) ?? Promise.resolve()).then(work);
		const settled = run.then(
			() => {},
			() => {},
		);
		this.turns.set(graphId, settled);
		void settled.then(() => {
			if (this.turns.get(graphId) === settled) this.turns.delete(graphId);
		});
		return run;
	}

	/** Resolves when every queued turn of every graph has run. For shutdown and tests. */
	async idle(): Promise<void> {
		while (this.reconciling !== null || this.turns.size > 0) await Promise.all([this.reconciling, ...this.turns.values()]);
	}

	/** Resolves when this graph's queued turns have run; other graphs' turns never block it. For the request path. */
	async idleGraph(graphId: string): Promise<void> {
		for (;;) {
			const turn = this.turns.get(graphId);
			if (turn === undefined) return;
			await turn;
		}
	}

	stats(): { mode: GpcMode; refused: number; recorded: number; sync_failed: number; diverged: number; export_failed: number; awaiting_retry: number } {
		return { mode: this.deps.mode, ...this.counts, awaiting_retry: this.failed.size };
	}

	private refuse(index: number, code: string, detail: string): GpcRefused {
		this.counts.refused += 1;
		return { index, code, detail };
	}

	/** A receipt is never assumed: an unreadable lookup resolves nothing. */
	private async resolve(graphId: string, transitions: readonly GpcTransition[]): Promise<Set<string>> {
		try {
			return await resolveEvidence(graphId, evidenceCandidates(transitions), (ids) => this.deps.receiptEvents(ids));
		} catch {
			return new Set();
		}
	}

	/**
	 * The first candidate the continuum refuses when appended, in order, after the stored history; null when all of them
	 * may be recorded. A candidate is refused when adding it produces a refusal the history did not have, its own or a
	 * recorded transition it would invalidate. A candidate already stored is a replay.
	 */
	async refusal(graphId: string, candidates: readonly GpcTransition[], batchReceipts?: ReadonlySet<string>): Promise<GpcRefused | null> {
		const heads = await this.deps.ledger.heads(graphId);
		if (!heads.ok) return this.refuse(0, "ledger-unavailable", `the continuum ledger did not answer (${heads.reason}); phase work waits until it does`);
		let history: GpcHistory;
		try {
			history = await this.deps.history(graphId);
		} catch {
			return this.refuse(0, "history-unreadable", "the stored transitions could not be read");
		}
		if (history.truncated) return this.refuse(0, "history-truncated", "the graph's history is longer than one read can verify");
		const stored = new Set(history.transitions.map((transition) => transition.key));
		const resolved = await this.resolve(graphId, [...history.transitions, ...candidates]);
		// Receipts an atomic batch writes before its landing resolve for that landing, though not yet stored.
		if (batchReceipts !== undefined) for (const ref of batchReceipts) resolved.add(ref);
		const ordered = orderTransitions(history.transitions);
		// Incremental folding (one actor per node) is valid only while each candidate follows its node's tail in
		// writer order; an out-of-order candidate falls back to refolding, which re-sorts.
		const tail = new Map<string, GpcTransition>();
		for (const transition of ordered) tail.set(transition.node_id, transition);
		const before = (a: GpcTransition, b: GpcTransition) => a.seq - b.seq || a.wall_ts.localeCompare(b.wall_ts) || a.key.localeCompare(b.key);
		let incremental = true;
		for (const candidate of candidates) {
			if (stored.has(candidate.key)) continue;
			const last = tail.get(candidate.node_id);
			if (last !== undefined && before(candidate, last) < 0) incremental = false;
			tail.set(candidate.node_id, candidate);
		}
		if (!incremental) {
			const accepted = [...history.transitions];
			let refused = refusedKeys(foldGraph(graphId, accepted, resolved));
			for (const [index, candidate] of candidates.entries()) {
				if (stored.has(candidate.key)) continue;
				const folds = foldGraph(graphId, [...accepted, candidate], resolved);
				const found = [...folds.values()].flatMap((fold) => fold.refusals).find((refusal) => !refused.has(refusal.key));
				if (found !== undefined) return this.refuse(index, found.code, found.key === candidate.key ? found.detail : `it would invalidate the recorded transition ${found.key}: ${found.detail}`);
				accepted.push(candidate);
				stored.add(candidate.key);
				refused = refusedKeys(folds);
			}
			return null;
		}
		const folders = new Map<string, GpcNodeFolder>();
		for (const transition of ordered) {
			let folder = folders.get(transition.node_id);
			if (folder === undefined) {
				folder = new GpcNodeFolder(graphId, transition.node_id, resolved);
				folders.set(transition.node_id, folder);
			}
			folder.apply(transition);
		}
		for (const [index, candidate] of candidates.entries()) {
			if (stored.has(candidate.key)) continue;
			let folder = folders.get(candidate.node_id);
			if (folder === undefined) {
				folder = new GpcNodeFolder(graphId, candidate.node_id, resolved);
				folders.set(candidate.node_id, folder);
			}
			const added = folder.apply(candidate);
			if (added.length > 0) {
				const found = added[0] as GpcRefusal;
				return this.refuse(index, found.code, found.key === candidate.key ? found.detail : `it would invalidate the recorded transition ${found.key}: ${found.detail}`);
			}
			stored.add(candidate.key);
		}
		return null;
	}

	/** Queues a sync of one graph; several stored transitions before it starts share it. */
	noteStored(graphId: string): void {
		void this.queue(graphId);
	}

	/** The graph's pending sync, queued if none is; it never rejects. */
	private queue(graphId: string): Promise<void> {
		let pending = this.queued.get(graphId);
		if (pending === undefined) {
			pending = this.turn(graphId, () => {
				this.queued.delete(graphId);
				return this.sync(graphId);
			}).catch((cause: unknown) => this.syncFailed(graphId, cause instanceof Error ? cause.name : "error"));
			this.queued.set(graphId, pending);
		}
		return pending;
	}

	private syncFailed(graphId: string, reason: string): void {
		this.counts.sync_failed += 1;
		this.failed.add(graphId);
		this.deps.log(`continuum: graph ${graphId} not recorded yet (${reason}); it is retried`);
	}

	/** Brings the ledger and the flow up to the history, then exports the attempts that ended. */
	private async sync(graphId: string): Promise<void> {
		let history: GpcHistory;
		try {
			history = await this.deps.history(graphId);
		} catch {
			return this.syncFailed(graphId, "history-unreadable");
		}
		const folds = foldGraph(graphId, history.transitions, await this.resolve(graphId, history.transitions));
		const heads = await this.deps.ledger.heads(graphId);
		if (!heads.ok) return this.syncFailed(graphId, `ledger ${heads.reason}`);
		// Offer every record by id, not only those past the ledger head: an out-of-order transition accepted between
		// recorded ones shifts later records' node_seq without changing their ids, so a seq filter would re-offer
		// the shifted (already stored) tail and never the inserted middle. The ledger drops ids it already holds.
		const pending = [...folds.values()].flatMap((fold) => fold.records);
		const appended = await this.deps.ledger.append(pending);
		if (!appended.ok) return this.syncFailed(graphId, `ledger ${appended.reason}`);
		this.counts.recorded += appended.value.length;
		const added = new Set(appended.value);
		// Export before the heads/flow steps below, which can fail after the append: on retry these ids are
		// already known, so gating on newly appended ids would lose the ended attempts — including the shifted
		// attempt an inserted transition creates, whose closing record is already stored. Gate on attempts
		// already exported in this process instead, so each (closing record, attempt, start) exports once.
		// Keyed by the closing record (spanId) alone: a refold can change an attempt's number/start, and re-exporting
		// the same spanId with a new interval would duplicate it. Marked only after the exporter accepts, so a
		// refused or rejected export is retried on the next sync instead of being lost behind an in-process set.
		const spans = [...folds.values()]
			.flatMap((fold) => attemptSpans(fold, new Set(fold.records.map((record) => record.id))))
			.filter((span) => !this.exportedAttempts.has(`${graphId}\0${span.spanId}`));
		if (spans.length > 0 && this.deps.exportSpans !== undefined) {
			const accepted = await this.deps.exportSpans(spans).then(
				(result) => result.ok,
				() => false,
			);
			if (accepted) {
				for (const span of spans) this.exportedAttempts.add(`${graphId}\0${span.spanId}`);
			} else {
				this.counts.export_failed += 1;
				this.deps.log(`continuum: graph ${graphId} attempt spans not exported; retried on next sync`);
			}
		} else {
			for (const span of spans) this.exportedAttempts.add(`${graphId}\0${span.spanId}`);
		}
		for (const fold of folds.values()) {
			const mine: GpcHead = { node_seq: fold.records.length, state: fold.state };
			if (compareHead(mine, heads.value.get(fold.node_id) ?? null) === "diverged") this.divergence(graphId, fold.node_id, "ledger");
			if (this.deps.flow === null) continue;
			const key = `${graphId}\0${fold.node_id}`;
			// Re-read the flow head on every sync: a primed cache would miss messages lost since, and divergences arising after it.
			const head = await this.deps.flow.head(graphId, fold.node_id);
			// An unparseable last message is diverged, not blocking: publish the valid records past it (they supersede it as head) instead of wedging sync forever.
			if (!head.ok && head.reason !== "bad-message") return this.syncFailed(graphId, `flow ${head.reason}`);
			if (!head.ok) this.divergence(graphId, fold.node_id, "flow");
			if (head.ok && compareHead(mine, head.value) === "diverged") this.divergence(graphId, fold.node_id, "flow");
			const after = head.ok ? (head.value?.node_seq ?? 0) : 0;
			// Publish from the first record this process has not confirmed on the flow (or past the flow head),
			// whichever is earlier: an inserted transition's records sit below the head's seq, and the shifted
			// records after them must be republished so the subject's last message is again the fold's tail.
			let known = this.publishedIds.get(key);
			if (!head.ok || head.value === null) known = undefined;
			// A fresh process has confirmed nothing: an agreeing head with nothing newly recorded means the flow holds the
			// node, so the boot reconcile does not publish every history again.
			else if (known === undefined && compareHead(mine, head.value) === "agreed" && !fold.records.some((record) => added.has(record.id))) known = new Set(fold.records.map((record) => record.id));
			const firstMissing = fold.records.findIndex((record) => !(known?.has(record.id) ?? false));
			const start = Math.min(firstMissing < 0 ? fold.records.length : firstMissing, after);
			const toPublish = fold.records.slice(start);
			const sent = await this.deps.flow.publish(toPublish);
			if (!sent.ok) {
				this.publishedIds.delete(key);
				return this.syncFailed(graphId, `flow ${sent.reason}`);
			}
			const confirmed = known ?? new Set<string>();
			for (const record of toPublish) confirmed.add(record.id);
			this.publishedIds.set(key, confirmed);
		}
		this.failed.delete(graphId);
	}

	private divergence(graphId: string, nodeId: string, store: "ledger" | "flow"): void {
		const key = `${store}\0${graphId}\0${nodeId}`;
		if (this.alerted.has(key)) return;
		this.alerted.add(key);
		this.counts.diverged += 1;
		this.deps.alert(graphId, nodeId, store);
	}

	/**
	 * An approved repair of one node's ledger history: `supplement` appends the records the ledger is missing,
	 * `supersede` appends the whole fold again so the head is read from it alone. No row is rewritten or deleted.
	 */
	appendHistory(graphId: string, nodeId: string, method: "supplement" | "supersede" = "supplement"): Promise<{ ok: boolean; error?: string }> {
		return this.turn(graphId, async () => {
			let history: GpcHistory;
			try {
				history = await this.deps.history(graphId);
			} catch {
				return { ok: false, error: "the stored transitions could not be read" };
			}
			if (history.truncated) return { ok: false, error: "the graph's history is longer than one read can verify" };
			const fold = foldGraph(graphId, history.transitions, await this.resolve(graphId, history.transitions)).get(nodeId);
			if (fold === undefined) return { ok: false, error: "the history holds no transition of this node" };
			const done = method === "supersede" ? await this.deps.ledger.supersede(graphId, nodeId, fold.records) : await this.deps.ledger.append(fold.records);
			if (!done.ok) return { ok: false, error: `ledger ${done.reason}` };
			this.alerted.delete(`ledger\0${graphId}\0${nodeId}`);
			return { ok: true };
		});
	}

	/** Queues a fresh sync of one graph from seq 0 of the flow's publish cache: the repair path for a lagging store. */
	resync(graphId: string): void {
		for (const key of [...this.published.keys()]) if (key.startsWith(`${graphId}\0`)) this.published.delete(key);
		for (const key of [...this.publishedIds.keys()]) if (key.startsWith(`${graphId}\0`)) this.publishedIds.delete(key);
		this.noteStored(graphId);
	}

	/**
	 * Each node's state from its history, and whether the ledger and the flow agree with it. Pure: a read never
	 * repairs, publishes or records — the next stored transition or the boot reconcile does. Rejects when the history cannot
	 * be read.
	 *
	 * With `at` (GAP-T02) the report is the as-of view: only transitions whose `wall_ts` is at or before the
	 * instant are folded, and the ledger is read as of the same instant (`headsAt`). Two readings have no as-of
	 * form and say so rather than borrowing the present: the flow keeps only each node's latest message, so its
	 * leg reads `unavailable`; and stored history refusals carry no transition time, so they are merged only
	 * into the present view.
	 */
	async report(graphId: string, at?: string): Promise<GpcReport> {
		const history = await this.deps.history(graphId);
		const asOf = at !== undefined;
		const transitions = asOf ? history.transitions.filter((transition) => transition.wall_ts <= (at as string)) : history.transitions;
		const folds = foldGraph(graphId, transitions, await this.resolve(graphId, transitions));
		if (!asOf) {
			for (const { node_id, ...refusal } of history.refusals ?? []) {
				const fold = folds.get(node_id);
				if (fold !== undefined) fold.refusals.push(refusal);
				else folds.set(node_id, { graph_id: graphId, node_id, state: "proposed", hold_origin: null, records: [], refusals: [refusal] });
			}
		}
		// Read-only: never create the ledger's database/table from a report, and never sync, record, publish or alert here.
		const heads = asOf ? await this.deps.ledger.headsAt(graphId, at as string, { ensure: false }) : await this.deps.ledger.heads(graphId, { ensure: false });
		// Flow heads are read concurrently, each bounded: a slow getMessage on one node must not serially stall a
		// read-only report for every node behind it.
		const nodes: GpcNodeReport[] = await Promise.all([...folds.values()].sort((a, b) => a.node_id.localeCompare(b.node_id)).map(async (fold) => {
			const mine: GpcHead = { node_seq: fold.records.length, state: fold.state };
			const head = heads.ok ? (heads.value.get(fold.node_id) ?? null) : "unavailable";
			const ledger = compareHead(mine, head);
			let flowHead: GpcStoreReading = "unavailable";
			if (this.deps.flow !== null && !asOf) {
				let timer: ReturnType<typeof setTimeout> | undefined;
				try {
					const timeout = new Promise<{ ok: false; reason: string }>((resolve) => { timer = setTimeout(() => resolve({ ok: false, reason: "timeout" }), 2_000); timer.unref?.(); });
					const read = await Promise.race([this.deps.flow.head(graphId, fold.node_id), timeout]);
					if (read.ok) flowHead = read.value;
				} catch {
					flowHead = "unavailable";
				} finally {
					if (timer !== undefined) clearTimeout(timer);
				}
			}
			const flow = compareHead(mine, flowHead);
			const contradicting = ledger === "diverged" && head !== null && head !== "unavailable" ? { ledger_head: head } : {};
			return { node_id: fold.node_id, state: fold.state, hold_origin: fold.hold_origin, node_seq: fold.records.length, refusals: fold.refusals, ledger, ...contradicting, flow, agreement: worstAgreement([ledger, flow]) };
		}));
		return { graph_id: graphId, mode: this.deps.mode, truncated: history.truncated, agreement: worstAgreement(nodes.map((node) => node.agreement)), nodes, ...(asOf ? { as_of: at as string } : {}) };
	}
	/**
	 * The enforce-readiness view (GAP-T04): refusal counts by code and the ledger/flow agreement state of
	 * one graph over a caller-named window — the aggregate the `SUBSTRATE_GPC=enforce` decision reads.
	 * A fold refusal is attributed to the transition that produced it, so a window holds exactly the
	 * refusals whose transition time falls inside it; stored history refusals carry no transition time
	 * and are counted apart as `unattributed`, never placed in a window by guess. The agreement leg is
	 * the present view — agreement is a state of the stores now, not a fold — and is the same reading
	 * `report` returns. Pure: a read never repairs, publishes or records.
	 */
	async windowReport(graphId: string, window: { since?: string; until?: string } = {}): Promise<GpcWindowReport> {
		const history = await this.deps.history(graphId);
		const folds = foldGraph(graphId, history.transitions, await this.resolve(graphId, history.transitions));
		const inWindow = (wallTs: string): boolean => (window.since === undefined || wallTs >= window.since) && (window.until === undefined || wallTs <= window.until);
		const byTime = new Map(history.transitions.map((transition) => [transition.key, transition.wall_ts]));
		const byCode: Record<string, number> = {};
		const perNode = new Map<string, { total: number; by_code: Record<string, number> }>();
		let total = 0;
		for (const fold of folds.values()) {
			for (const refusal of fold.refusals) {
				const wallTs = byTime.get(refusal.key);
				if (wallTs === undefined || !inWindow(wallTs)) continue;
				total += 1;
				byCode[refusal.code] = (byCode[refusal.code] ?? 0) + 1;
				const node = perNode.get(fold.node_id) ?? { total: 0, by_code: {} };
				node.total += 1;
				node.by_code[refusal.code] = (node.by_code[refusal.code] ?? 0) + 1;
				perNode.set(fold.node_id, node);
			}
		}
		const present = await this.report(graphId);
		const nodesByAgreement: Record<GpcAgreement, number> = { agreed: 0, lagging: 0, diverged: 0, unavailable: 0 };
		for (const node of present.nodes) nodesByAgreement[node.agreement] = (nodesByAgreement[node.agreement] ?? 0) + 1;
		return {
			graph_id: graphId,
			mode: this.deps.mode,
			window: { since: window.since ?? null, until: window.until ?? null },
			truncated: history.truncated,
			transitions_in_window: history.transitions.filter((transition) => inWindow(transition.wall_ts)).length,
			refusals: {
				total,
				by_code: byCode,
				by_node: [...perNode.entries()].map(([node_id, counts]) => ({ node_id, total: counts.total, by_code: counts.by_code })).sort((a, b) => a.node_id.localeCompare(b.node_id)),
				unattributed: (history.refusals ?? []).length,
			},
			agreement: present.agreement,
			nodes_by_agreement: nodesByAgreement,
			nodes: present.nodes.map((node) => ({ node_id: node.node_id, state: node.state, ledger: node.ledger, flow: node.flow, agreement: node.agreement })),
		};
	}

	/**
	 * The node a stored event produced, where the graph's own record says so (GAP-T05): a node one of
	 * whose transitions cites the event as a receipt, where the receipt resolves for this graph (the
	 * event is a stored event of the graph and not itself a transition — the `resolveEvidence` rule).
	 * Null when no node's record cites it: an uncited event has no producing node the continuum can name.
	 */
	async attributeEvent(graphId: string, eventId: string): Promise<GpcAttribution | null> {
		const history = await this.deps.history(graphId);
		const ref = `event:${eventId}`;
		const resolved = await this.resolve(graphId, history.transitions);
		if (!resolved.has(ref)) return null;
		const folds = foldGraph(graphId, history.transitions, resolved);
		for (const transition of history.transitions) {
			if (!transition.evidence_refs.includes(ref)) continue;
			const fold = folds.get(transition.node_id);
			if (fold !== undefined) return { node_id: transition.node_id, state: fold.state, via: "evidence" };
		}
		return null;
	}
}
