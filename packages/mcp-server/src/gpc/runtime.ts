/**
 * The continuum runtime (ADR 0028): the kernel fold over each graph's stored transitions, kept in agreement with the
 * Databend ledger and the JetStream flow. `shadow` records and reports; `enforce` also refuses, before anything is
 * appended, a transition the machine refuses or one that cannot be recorded because the ledger is down. A store behind
 * the history is caught up on the next sync; a store that disagrees with it is alerted and never rewritten.
 */
import { createHash } from "node:crypto";
import { SPAN_KIND, SPAN_STATUS, type SpanRecord } from "@substrate/observability";
import { EVENT_REF, type ReceiptEvent } from "./evidence.ts";
import type { GpcFlow } from "./flow.ts";
import type { GpcHead, GpcLedger } from "./ledger.ts";
import { evidenceCandidates, foldGraph, GpcNodeFolder, orderTransitions, type GpcNodeFold, type GpcRecord, type GpcRefusal, type GpcTransition } from "./machine.ts";
import { compareHead, type GpcAgreement, type GpcStoreReading, worstAgreement } from "./reconcile.ts";
import type { GpcMode } from "./settings.ts";

export interface GpcHistory {
	transitions: GpcTransition[];
	truncated: boolean;
	/** Stored transitions the fold cannot read or must not fold under this graph, attributed to their node; `null` node_id is unattributable and handled at graph level, never as a node. */
	refusals?: Array<GpcRefusal & { node_id: string | null }>;
}

export interface GpcRuntimeDeps {
	mode: Exclude<GpcMode, "off">;
	/** Every stored transition of a graph; `truncated` when the read hit its cap. Rejects when the event ledger cannot be read. */
	history(graphId: string): Promise<GpcHistory>;
	/** Graphs with stored transitions, enumerated at startup so a restart between storage and sync heals lagging graphs. */
	graphs?: (() => Promise<readonly string[]>) | undefined;
	receiptEvents(ids: string[]): Promise<ReceiptEvent[]>;
	ledger: GpcLedger;
	/** Null while NATS is off; the flow then reads `unavailable`. */
	flow: GpcFlow | null;
	exportSpans?: ((spans: SpanRecord[]) => Promise<unknown>) | undefined;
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
	flow: GpcAgreement;
	agreement: GpcAgreement;
}

export interface GpcReport {
	graph_id: string;
	mode: GpcMode;
	truncated: boolean;
	agreement: GpcAgreement;
	/** Stored transitions with no readable node_id: reported at graph level, never as a phantom node. */
	graph_refusals: GpcRefusal[];
	nodes: GpcNodeReport[];
}

const RETRY_MS = 30_000;

function hex(input: string, length: number): string {
	return createHash("sha256").update(input).digest("hex").slice(0, length);
}

function refusalSignature(refusal: GpcRefusal): string {
	return JSON.stringify([refusal.key, refusal.code, refusal.from_state, refusal.to_state, refusal.detail]);
}
function refusedSignatures(folds: ReadonlyMap<string, GpcNodeFold>): Set<string> {
	return new Set([...folds.values()].flatMap((fold) => fold.refusals.map(refusalSignature)));
}
function sameTransition(a: GpcTransition, b: GpcTransition): boolean {
	return a.key === b.key && a.graph_id === b.graph_id && a.node_id === b.node_id && a.from_state === b.from_state && a.to_state === b.to_state && a.actor === b.actor && a.wall_ts === b.wall_ts && a.seq === b.seq && a.evidence_refs.length === b.evidence_refs.length && a.evidence_refs.every((ref, index) => ref === b.evidence_refs[index]);
}

/** One span per attempt (a stretch in `active`) whose closing record is in `fresh`, so each attempt is exported once. */
export function attemptSpans(fold: GpcNodeFold, fresh: ReadonlySet<string>): SpanRecord[] {
	const spans: SpanRecord[] = [];
	let start: GpcRecord | null = null;
	let attempt = 0;
	for (const record of fold.records) {
		if (record.to_state === "active" && record.from_state !== "active") {
			start = record;
			attempt += 1;
		} else if (start !== null && record.from_state === "active") {
			if (fresh.has(record.id) && Number.isFinite(Date.parse(start.at)) && Number.isFinite(Date.parse(record.at))) {
				spans.push({
					traceId: hex(`gpc:${fold.graph_id}`, 32),
					spanId: hex(`gpc:${record.id}:${attempt}:${start.at}:${record.at}`, 16),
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
	private readonly queued = new Set<string>();
	private readonly failed = new Set<string>();
	/** Each node's last step confirmed on the flow; bookkeeping only — syncs re-read the flow head rather than trusting it. */
	private readonly published = new Map<string, number>();
	private readonly publishedIds = new Map<string, Set<string>>();
	private readonly exportedAttempts = new Set<string>();
	private readonly exportSeeded = new Set<string>();
	private readonly alerted = new Set<string>();
	private readonly counts = { refused: 0, recorded: 0, sync_failed: 0, diverged: 0 };
	private timer: ReturnType<typeof setInterval> | null = null;

	constructor(private readonly deps: GpcRuntimeDeps) {}

	get mode(): Exclude<GpcMode, "off"> {
		return this.deps.mode;
	}

	start(): void {
		if (this.timer !== null) return;
		this.timer = setInterval(() => {
			for (const graphId of this.failed) this.noteStored(graphId);
		}, this.deps.retryMs ?? RETRY_MS);
		this.timer.unref?.();
		if (this.deps.graphs !== undefined) {
			void this.deps.graphs().then((graphIds) => { for (const graphId of graphIds) this.resync(graphId); }).catch(() => this.deps.log("continuum: startup graph enumeration failed; lagging graphs heal on their next stored transition or resync"));
		}
	}

	stop(): void {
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
		while (this.turns.size > 0) await Promise.all(this.turns.values());
	}

	/** Resolves when this graph's queued turns have run; other graphs' turns never block it. For the request path. */
	async idleGraph(graphId: string): Promise<void> {
		for (;;) {
			const turn = this.turns.get(graphId);
			if (turn === undefined) return;
			await turn;
		}
	}

	stats(): { mode: GpcMode; refused: number; recorded: number; sync_failed: number; diverged: number; awaiting_retry: number } {
		return { mode: this.deps.mode, ...this.counts, awaiting_retry: this.failed.size };
	}

	private refuse(index: number, code: string, detail: string): GpcRefused {
		this.counts.refused += 1;
		return { index, code, detail };
	}

	/** A receipt is never assumed, and only an earlier receipt resolves: an unreadable lookup resolves nothing, and a receipt stored after the landing citing it does not retrospectively legitimize it. */
	private async resolve(graphId: string, transitions: readonly GpcTransition[]): Promise<Set<string>> {
		const byId = new Map<string, string>();
		for (const ref of evidenceCandidates(transitions)) {
			const id = EVENT_REF.exec(ref)?.[1];
			if (id !== undefined) byId.set(id, ref);
		}
		if (byId.size === 0) return new Set();
		let events: ReceiptEvent[];
		try {
			events = await this.deps.receiptEvents([...byId.keys()]);
		} catch {
			return new Set();
		}
		const resolved = new Set<string>();
		for (const event of events) {
			if (event.graph_id !== graphId || event.action === "loop.transition") continue;
			const ref = byId.get(event.id);
			if (ref === undefined) continue;
			// Only an earlier receipt resolves: a receipt stored after the landing citing it does not
			// retrospectively legitimize it. Compare the receipt's store seq (else its ts) against the
			// citing transition; with neither signal, fall back to citation alone (older fakes/tests).
			const earlier = transitions.filter((t) => t.evidence_refs.includes(ref)).some((t) => {
				if (typeof event.seq === "number" && Number.isFinite(event.seq)) return event.seq <= t.seq;
				const receiptMs = event.ts === undefined ? Number.NaN : Date.parse(event.ts);
				const wallMs = Date.parse(t.wall_ts);
				if (Number.isFinite(receiptMs) && Number.isFinite(wallMs)) return receiptMs <= wallMs;
				return true;
			});
			if (earlier) resolved.add(ref);
		}
		return resolved;
	}

	/**
	 * The first candidate the continuum refuses when appended, in order, after the stored history; null when all of them
	 * may be recorded. A candidate is refused when adding it produces a refusal the history did not have, its own or a
	 * recorded transition it would invalidate. A candidate already stored is a replay.
	 */
	async refusal(graphId: string, candidates: readonly GpcTransition[], batchReceipts?: ReadonlySet<string> | ReadonlyArray<ReadonlySet<string> | undefined>): Promise<GpcRefused | null> {
		const heads = await this.deps.ledger.heads(graphId);
		if (!heads.ok) return this.refuse(0, "ledger-unavailable", `the continuum ledger did not answer (${heads.reason}); phase work waits until it does`);
		let history: GpcHistory;
		try {
			history = await this.deps.history(graphId);
		} catch {
			return this.refuse(0, "history-unreadable", "the stored transitions could not be read");
		}
		if (history.truncated) return this.refuse(0, "history-truncated", "the graph's history is longer than one read can verify");
		// Unattributable refusals (node_id null/"") are graph-level: reported by report(), never matched to a candidate node.
		for (const [index, candidate] of candidates.entries()) {
			const storedRefusal = (history.refusals ?? []).find((r) => r.node_id !== null && r.node_id !== "" && r.node_id === candidate.node_id);
			if (storedRefusal !== undefined) return this.refuse(index, storedRefusal.code, `stored transition ${storedRefusal.key} for this node cannot be folded (${storedRefusal.detail}); a later transition cannot be judged against the readable history alone`);
		}
		const known = new Map<string, GpcTransition>();
		for (const transition of history.transitions) if (!known.has(transition.key)) known.set(transition.key, transition);
		const replayStatus = (candidate: GpcTransition): "replay" | "conflict" | "new" => {
			const previous = known.get(candidate.key);
			return previous === undefined ? "new" : sameTransition(previous, candidate) ? "replay" : "conflict";
		};
		const resolved = await this.resolve(graphId, [...history.transitions, ...candidates]);
		// Receipts an atomic batch writes before its landing resolve for that landing, though not yet stored.
		// Per-candidate sets (the batch path) apply only to their candidate; a plain set (legacy callers) applies to all.
		let batchAdded = new Set<string>();
		const applyBatchReceipts = (index: number) => {
			for (const ref of batchAdded) resolved.delete(ref);
			batchAdded = new Set();
			const refs = Array.isArray(batchReceipts) ? batchReceipts[index] : batchReceipts;
			if (refs !== undefined) for (const ref of refs) if (!resolved.has(ref)) { resolved.add(ref); batchAdded.add(ref); }
		};
		const ordered = orderTransitions(history.transitions);
		// Incremental folding (one actor per node) is valid only while each candidate follows its node's tail in
		// writer order; an out-of-order candidate falls back to refolding, which re-sorts.
		const tail = new Map<string, GpcTransition>();
		for (const transition of ordered) tail.set(transition.node_id, transition);
		const before = (a: GpcTransition, b: GpcTransition) => a.seq - b.seq || a.wall_ts.localeCompare(b.wall_ts) || a.key.localeCompare(b.key);
		let incremental = true;
		for (const [index, candidate] of candidates.entries()) {
			const status = replayStatus(candidate);
			if (status === "conflict") return this.refuse(index, "duplicate-key", `idempotency key ${candidate.key} is already stored for a different transition`);
			if (status === "replay") continue;
			const last = tail.get(candidate.node_id);
			if (last !== undefined && before(candidate, last) < 0) incremental = false;
			tail.set(candidate.node_id, candidate);
		}
		if (!incremental) {
			const accepted = [...history.transitions];
			let refused = refusedSignatures(foldGraph(graphId, accepted, resolved));
			for (const [index, candidate] of candidates.entries()) {
				const status = replayStatus(candidate);
				if (status === "conflict") return this.refuse(index, "duplicate-key", `idempotency key ${candidate.key} is already stored for a different transition`);
				if (status === "replay") continue;
				applyBatchReceipts(index);
				const folds = foldGraph(graphId, [...accepted, candidate], resolved);
				const found = [...folds.values()].flatMap((fold) => fold.refusals).find((refusal) => !refused.has(refusalSignature(refusal)));
				if (found !== undefined) return this.refuse(index, found.code, found.key === candidate.key ? found.detail : `it would invalidate the recorded transition ${found.key}: ${found.detail}`);
				accepted.push(candidate);
				known.set(candidate.key, candidate);
				refused = refusedSignatures(folds);
			}
			return null;
		}
		const folders = new Map<string, GpcNodeFolder>();
		for (const transition of ordered) {
			let folder = folders.get(transition.node_id);
			if (folder === undefined) folders.set(transition.node_id, (folder = new GpcNodeFolder(graphId, transition.node_id, resolved)));
			folder.apply(transition);
		}
		for (const [index, candidate] of candidates.entries()) {
			const status = replayStatus(candidate);
			if (status === "conflict") return this.refuse(index, "duplicate-key", `idempotency key ${candidate.key} is already stored for a different transition`);
			if (status === "replay") continue;
			applyBatchReceipts(index);
			let folder = folders.get(candidate.node_id);
			if (folder === undefined) folders.set(candidate.node_id, (folder = new GpcNodeFolder(graphId, candidate.node_id, resolved)));
			const added = folder.apply(candidate);
			if (added.length > 0) {
				const found = added[0] as GpcRefusal;
				return this.refuse(index, found.code, found.key === candidate.key ? found.detail : `it would invalidate the recorded transition ${found.key}: ${found.detail}`);
			}
			known.set(candidate.key, candidate);
		}
		return null;
	}

	/** Queues a sync of one graph; several stored transitions before it starts share it. */
	noteStored(graphId: string): void {
		if (this.queued.has(graphId)) return;
		this.queued.add(graphId);
		void this.turn(graphId, () => {
			this.queued.delete(graphId);
			return this.sync(graphId);
		}).catch((cause: unknown) => this.syncFailed(graphId, cause instanceof Error ? cause.name : "error"));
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
		if (history.truncated && this.deps.mode === "enforce") return this.syncFailed(graphId, "history-truncated");
		// Shadow refuses nothing: record the readable prefix and leave `truncated` visible via report(), rather than failing every sync forever.
		if (history.truncated) this.deps.log(`continuum: graph ${graphId} history truncated; recording the readable prefix in shadow`);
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
		// Export before the heads/flow steps below, which can fail after the append: on retry these ids are
		// already known, so gating on newly appended ids would lose the ended attempts — including the shifted
		// attempt an inserted transition creates, whose closing record is already stored. Gate on attempts
		// already exported in this process instead, so each (closing record, attempt, start) exports once.
		// Keyed by closing record plus attempt number and interval: a refold that shifts an attempt's start/number
		// is a distinct corrected interval and must export once, while an unchanged span never re-exports.
		// Marked only after the exporter resolves, so a rejected export is retried on the next sync.
		const exportKey = (span: SpanRecord): string => `${graphId}\0${span.spanId}\0${String(span.attributes["gpc.attempt"] ?? "")}\0${span.startEpochMs}\0${span.endEpochMs}`;
		const allSpans = [...folds.values()].flatMap((fold) => attemptSpans(fold, new Set(fold.records.map((record) => record.id))));
		// First sync of this process for the graph: attempts whose closing record was already in the ledger
		// before this append were exported by an earlier process; seed them so a restart does not re-export.
		if (!this.exportSeeded.has(graphId)) {
			const freshKeys = new Set([...folds.values()].flatMap((fold) => attemptSpans(fold, new Set(appended.value))).map(exportKey));
			for (const span of allSpans) if (!freshKeys.has(exportKey(span))) this.exportedAttempts.add(exportKey(span));
			this.exportSeeded.add(graphId);
		}
		const spans = allSpans.filter((span) => !this.exportedAttempts.has(exportKey(span)));
		if (spans.length > 0 && this.deps.exportSpans !== undefined) {
			try {
				await this.deps.exportSpans(spans);
				for (const span of spans) this.exportedAttempts.add(exportKey(span));
			} catch {
				return this.syncFailed(graphId, "span-export");
			}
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
			// A diverged flow head is left as-is and merely reported, on a cold cache as on a warm one: never republish over it.
			if (head.ok && compareHead(mine, head.value) === "diverged") { this.divergence(graphId, fold.node_id, "flow"); continue; }
			const after = head.ok ? (head.value?.node_seq ?? 0) : 0;
			// Publish from the first record this process has not confirmed on the flow (or past the flow head),
			// whichever is earlier: an inserted transition's records sit below the head's seq, and the shifted
			// records after them must be republished so the subject's last message is again the fold's tail.
			let known = this.publishedIds.get(key);
			if (!head.ok || head.value === null) known = undefined;
			const firstMissing = fold.records.findIndex((record) => !(known?.has(record.id) ?? false));
			const start = Math.min(firstMissing < 0 ? fold.records.length : firstMissing, after);
			const toPublish = fold.records.slice(start);
			const sent = await this.deps.flow.publish(toPublish);
			if (!sent.ok) {
				this.published.delete(key);
				this.publishedIds.delete(key);
				return this.syncFailed(graphId, `flow ${sent.reason}`);
			}
			const confirmed = known ?? new Set<string>();
			for (const record of toPublish) confirmed.add(record.id);
			this.publishedIds.set(key, confirmed);
			this.published.set(key, Math.max(after, mine.node_seq));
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

	/** Queues a fresh sync of one graph from seq 0 of the flow's publish cache: the repair path for a lagging store. */
	resync(graphId: string): void {
		for (const key of [...this.published.keys()]) if (key.startsWith(`${graphId}\0`)) this.published.delete(key);
		for (const key of [...this.publishedIds.keys()]) if (key.startsWith(`${graphId}\0`)) this.publishedIds.delete(key);
		this.noteStored(graphId);
	}

	/**
	 * Each node's state from its history, and whether the ledger and the flow agree with it. Pure: a read never
	 * repairs, publishes or records — `resync` (or the next stored transition) does. Rejects when the history cannot
	 * be read.
	 */
	async report(graphId: string): Promise<GpcReport> {
		const history = await this.deps.history(graphId);
		const folds = foldGraph(graphId, history.transitions, await this.resolve(graphId, history.transitions));
		const graphRefusals: GpcRefusal[] = [];
		for (const { node_id, ...refusal } of history.refusals ?? []) {
			if (node_id === null || node_id === "") { graphRefusals.push(refusal); continue; }
			const fold = folds.get(node_id);
			if (fold !== undefined) fold.refusals.push(refusal);
			else folds.set(node_id, { graph_id: graphId, node_id, state: "proposed", hold_origin: null, records: [], refusals: [refusal] });
		}
		// Read-only: never create the ledger's database/table from a report, and never sync, record, publish or alert here.
		const heads = await this.deps.ledger.heads(graphId, { ensure: false });
		// Flow heads are read concurrently, each bounded: a slow getMessage on one node must not serially stall a
		// read-only report for every node behind it.
		const nodes: GpcNodeReport[] = await Promise.all([...folds.values()].sort((a, b) => a.node_id.localeCompare(b.node_id)).map(async (fold) => {
			const mine: GpcHead = { node_seq: fold.records.length, state: fold.state };
			const ledger = compareHead(mine, heads.ok ? (heads.value.get(fold.node_id) ?? null) : "unavailable");
			let flowHead: GpcStoreReading = "unavailable";
			if (this.deps.flow !== null) {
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
			// A graph awaiting sync retry may expose a partially published batch; that is lagging, not diverged.
			const flowAgreement = compareHead(mine, flowHead);
			const flow = this.failed.has(graphId) && flowAgreement === "diverged" ? "lagging" as const : flowAgreement;
			return { node_id: fold.node_id, state: fold.state, hold_origin: fold.hold_origin, node_seq: fold.records.length, refusals: fold.refusals, ledger, flow, agreement: worstAgreement([ledger, flow]) };
		}));
		return { graph_id: graphId, mode: this.deps.mode, truncated: history.truncated, agreement: worstAgreement(nodes.map((node) => node.agreement)), graph_refusals: graphRefusals, nodes };
	}
}
