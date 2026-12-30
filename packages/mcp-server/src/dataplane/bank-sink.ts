/**
 * Retains ledger events into their ct2 leaf banks, and accepted memory writes into their leaf, its area and the top
 * bank (`SUBSTRATE_BANK_TREE`). Derived and
 * fail-open: nothing here blocks or fails a request. `shadow` only counts; `enforce` retains through a bounded queue
 * that drops and counts what does not fit. Content the redactor would change never leaves, and neither does anything
 * only some surfaces may read: the tree banks are readable by every surface.
 *
 * `admit` is asked before each retain (CF-MEMORY-21): a saturated bank takes governed memory only. `replay` and
 * `missing` rebuild and check what the bounded queue dropped, from ledger events (CF-OBSERVABILITY-06).
 */
import { retainDocumentId, retainJoinKeys } from "../memory-retain.ts";
import { ensureBank, forgetEnsuredBank, getDocument, retainMemories, type FetchLike, type HindsightConfig, type RetainItem } from "../planes/hindsight.ts";
import { redact } from "../redact.ts";
import { isGuestSurface, type MemoryEntry, type SubstrateEvent } from "../types.ts";
import { routeEvent, routeMemory } from "./bank-router.ts";
import { bankLineage, treeBankName, type BankKey } from "./bank-tree.ts";
import { receiptId } from "./contracts.ts";
import { captureOf } from "./receipts.ts";

export type BankTreeMode = "off" | "shadow" | "enforce";

export interface BankSinkOptions {
	mode: Exclude<BankTreeMode, "off">;
	/** Null while Hindsight is not configured. */
	config: () => HindsightConfig | null;
	prefix: string;
	fetchImpl?: FetchLike;
	/** A guest instance never sends bytes to the plane. */
	vmGuest?: boolean;
	/**
	 * Whether a source is readable by only some surfaces; a null scope is a ledger event. An `agent:` memory is always
	 * withheld.
	 */
	restricted?: (scope: string | null, repo: string | null) => boolean;
	/** Whether `bank` takes an item of `kind` now. A refusal is counted by whoever refuses; a throw admits. */
	admit?: (bank: string, kind: string) => Promise<boolean>;
	/** The most retains waiting at once. */
	capacity?: number;
	concurrency?: number;
	retainTimeoutMs?: number;
}

export interface BankSinkCounts {
	/** Bank retains the routing asked for, in either mode. */
	routed: number;
	retained: number;
	failed: number;
	/** Bank retains routed under `enforce` and not queued: the queue was full or Hindsight is not configured. */
	dropped: number;
	/** Items withheld whole: the redactor would change them, or not every surface may read their source. */
	refused: number;
}

interface Job {
	config: HindsightConfig;
	bank: string;
	item: RetainItem;
}

/** What a replay did: banks written, writes that failed, and copies a bank's admission refused. */
export interface BankReplayResult {
	retained: number;
	failed: number;
	shed: number;
}

export class BankSink {
	private readonly tally: BankSinkCounts = { routed: 0, retained: 0, failed: 0, dropped: 0, refused: 0 };
	/** Keyed by bank and document, so a newer version replaces a waiting one and one document is never sent twice at once. */
	private readonly pending = new Map<string, Job>();
	private readonly inflight = new Set<string>();
	private waiters: Array<() => void> = [];

	constructor(private readonly options: BankSinkOptions) {}

	event(event: SubstrateEvent): void {
		const leaves = routeEvent(event);
		if (leaves.length === 0) return;
		if (this.options.restricted?.(null, event.repo) === true) {
			this.withhold(event.surface);
			return;
		}
		this.route(leaves, null, event.surface, this.eventItem(event));
	}

	/**
	 * Retains the ledger events' items again, past the bounded queue, one at a time. A replay replaces documents by id, so
	 * it adds none twice. Null when nothing would be sent (`shadow`, or no Hindsight): no replay happened.
	 */
	async replay(events: readonly SubstrateEvent[]): Promise<BankReplayResult | null> {
		const config = this.options.mode === "enforce" ? this.options.config() : null;
		if (config === null) return null;
		const result: BankReplayResult = { retained: 0, failed: 0, shed: 0 };
		for (const job of this.replayJobs(config, events)) {
			const outcome = await this.send(job);
			result[outcome] += 1;
		}
		return result;
	}

	/** How many bank copies of these events Hindsight does not hold, leaving out what admission refuses; null when unknown. */
	async missing(events: readonly SubstrateEvent[]): Promise<number | null> {
		const config = this.options.mode === "enforce" ? this.options.config() : null;
		if (config === null) return null;
		let missing = 0;
		try {
			for (const { bank, item } of this.replayJobs(config, events)) {
				const found = await getDocument(config, bank, item.document_id ?? "", this.options.fetchImpl);
				if (!found.ok) return null;
				if (found.value === null && (await this.admitted(bank, item))) missing += 1;
			}
		} catch {
			return null;
		}
		return missing;
	}

	/** One job per bank copy the live path would have queued. */
	private replayJobs(config: HindsightConfig, events: readonly SubstrateEvent[]): Job[] {
		const jobs: Job[] = [];
		for (const event of events) {
			const leaves = routeEvent(event);
			if (leaves.length === 0 || this.silent(event.surface) || this.options.restricted?.(null, event.repo) === true) continue;
			const item = this.eventItem(event);
			if (!this.clean(item)) continue;
			for (const target of leaves) jobs.push(this.job(config, target, null, event.surface, item));
		}
		return jobs;
	}

	private eventItem(event: SubstrateEvent): Omit<RetainItem, "tags"> {
		const capture = captureOf(event);
		const action = event.action ?? event.payload["action"];
		const content =
			capture === null
				? `${typeof action === "string" ? action : event.kind}: ${event.summary}`
				: `tool ${capture.tool} ${capture.outcome} (${capture.duration_ms}ms); args: ${capture.args_keys.join(", ") || "none"}. ${capture.summary ?? event.summary}`;
		const metadata: Record<string, string> = {
			surface: event.surface,
			kind: event.kind,
			scope: event.repo ? `repo:${event.repo}` : "global",
			source: event.id,
			source_event: event.id,
			created: event.ts,
		};
		if (event.repo) metadata.repo = event.repo;
		if (event.session_id) metadata.session_id = event.session_id;
		if (event.graph_id) metadata.graph_id = event.graph_id;
		if (event.node_id) metadata.node_id = event.node_id;
		// A replayed capture of one call is one document.
		const documentId = capture !== null && event.session_id !== null ? receiptId(event.surface, event.session_id, capture.call_id) : event.id;
		return {
			content,
			context: `ledger ${event.kind}`,
			metadata,
			document_id: `ct2_${documentId}`,
			timestamp: event.ts,
		};
	}

	memory(entry: MemoryEntry, writer: string): void {
		if (entry.scope.trim().toLowerCase().startsWith("agent:") || this.options.restricted?.(entry.scope, entry.repo ?? null) === true) {
			this.withhold(writer);
			return;
		}
		const leaf = routeMemory(entry);
		const metadata: Record<string, string> = {
			surface: writer,
			scope: entry.scope,
			kind: entry.kind,
			source: entry.id,
			source_event: entry.id,
			entry_id: entry.id,
			created: entry.created,
			...retainJoinKeys(entry),
		};
		if (entry.subject) metadata.subject = entry.subject;
		if (entry.repo) metadata.repo = entry.repo;
		// Promoted up the tree under one document id, so a replay replaces every copy.
		this.route(bankLineage(leaf), leaf, writer, {
			content: entry.text,
			context: `memory ${entry.kind} at ${entry.scope}`,
			metadata,
			document_id: `ct2_${retainDocumentId(entry, entry.id)}`,
		});
	}

	counts(): BankSinkCounts {
		return { ...this.tally };
	}

	/** Resolves once nothing waits or is in flight. */
	idle(): Promise<void> {
		if (this.pending.size === 0 && this.inflight.size === 0) return Promise.resolve();
		return new Promise((resolve) => this.waiters.push(resolve));
	}

	/** A guest's item is nobody's to count. */
	private silent(surface: string): boolean {
		return this.options.vmGuest === true || isGuestSurface(surface);
	}

	private withhold(surface: string): void {
		if (!this.silent(surface)) this.tally.refused += 1;
	}

	/** `leaf` tags every copy of a promoted item; null tags each copy with its own bank, itself a leaf. */
	private route(banks: readonly BankKey[], leaf: BankKey | null, surface: string, item: Omit<RetainItem, "tags">): void {
		if (this.silent(surface)) return;
		if (!this.clean(item)) {
			this.tally.refused += 1;
			return;
		}
		this.tally.routed += banks.length;
		if (this.options.mode !== "enforce") return;
		const config = this.options.config();
		if (config === null) {
			this.tally.dropped += banks.length;
			return;
		}
		for (const target of banks) {
			const job = this.job(config, target, leaf, surface, item);
			const key = `${job.bank}/${item.document_id}`;
			if (!this.pending.has(key) && this.pending.size >= (this.options.capacity ?? 500)) {
				this.tally.dropped += 1;
				continue;
			}
			this.pending.set(key, job);
		}
		this.pump();
	}

	/** Whether the redactor would leave the item as it is. */
	private clean(item: Omit<RetainItem, "tags">): boolean {
		return [item.content, ...Object.values(item.metadata ?? {})].every((text) => redact(text) === text);
	}

	private job(config: HindsightConfig, target: BankKey, leaf: BankKey | null, surface: string, item: Omit<RetainItem, "tags">): Job {
		return { config, bank: treeBankName(this.options.prefix, target), item: { ...item, tags: [`surface:${surface}`, `leaf:${leaf ?? target}`] } };
	}

	private async admitted(bank: string, item: RetainItem): Promise<boolean> {
		try {
			return (await this.options.admit?.(bank, item.metadata?.kind ?? "")) !== false;
		} catch {
			return true;
		}
	}

	private pump(): void {
		for (const [key, job] of this.pending) {
			if (this.inflight.size >= (this.options.concurrency ?? 2)) return;
			if (this.inflight.has(key)) continue;
			this.pending.delete(key);
			this.inflight.add(key);
			void this.send(job).finally(() => {
				this.inflight.delete(key);
				this.pump();
				if (this.pending.size > 0 || this.inflight.size > 0) return;
				for (const resolve of this.waiters.splice(0)) resolve();
			});
		}
	}

	private async send({ config, bank, item }: Job): Promise<keyof BankReplayResult> {
		if (!(await this.admitted(bank, item))) return "shed";
		try {
			const ensured = await ensureBank(config, bank, this.options.fetchImpl);
			const sent = ensured.ok ? await retainMemories(config, bank, [item], this.options.fetchImpl, this.options.retainTimeoutMs) : ensured;
			if (sent.ok) {
				this.tally.retained += 1;
				return "retained";
			}
			if (sent.error.status === 404) forgetEnsuredBank(config, bank);
			this.tally.failed += 1;
		} catch {
			this.tally.failed += 1;
		}
		return "failed";
	}
}
