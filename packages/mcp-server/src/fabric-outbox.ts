/**
 * The dataplane's transactional outbox (v117 phase 112, MF2).
 *
 * A producer that changes state and must announce it on the bus enqueues the
 * announcement inside the same transaction as the change. `enqueue(tx, …)`
 * commits or rolls back with that change, so a crash cannot leave the state
 * written with its announcement lost, nor announce a change that never landed.
 * A relay then calls `drainOnce`: it claims pending rows with
 * `FOR UPDATE SKIP LOCKED`, publishes each through the injected `publish` with
 * its dedupe key as the message id, and marks it published. Rows are never
 * deleted; a published row keeps its `published_at`.
 *
 * Delivery is at least once. A drain whose mark fails rolls the whole batch
 * back, so the next drain republishes the same messages under the same dedupe
 * key. Consumers apply each key once (`fabric-consumer.ts`), which is what makes
 * the redelivery harmless.
 *
 * The store is a port with two adapters: `PostgresFabricStore` over Bun SQL (the
 * index's TimescaleDB, table `fabric_outbox`, migration step 65) and
 * `MemoryFabricStore` for tests. `publish` is injected; this module imports no
 * transport.
 *
 * A store transaction is not re-entrant: work passed to `transaction` must not
 * open another transaction on the same store. A drain holds its batch's
 * transaction while it publishes, so a `publish` that consumes or enqueues must
 * use its own store handle (a separate connection in production).
 */
import type { SQL } from "bun";
import { redact } from "./redact.ts";

/** An open transaction on one store. Opaque to callers; each adapter accepts only its own. */
export type FabricTx = object;

/** What a producer enqueues. `payload` must serialise to JSON, as `jsonb` requires. */
export interface OutboxMessage {
	dedupeKey: string;
	subject: string;
	payload: unknown;
}

/** A pending row as a store hands it to the relay. The payload stays JSON text until the relay parses it. */
export interface PendingRow {
	id: number;
	dedupeKey: string;
	subject: string;
	payloadJson: string;
	attempts: number;
}

/** One dead-lettered message: the consumer gave up on `dedupeKey` after `attempts` tries. */
export interface DeadLetter {
	consumer: string;
	dedupeKey: string;
	attempts: number;
	error: string;
	failedAt: number;
	/** Where the message came from and its body as JSON text, when the consumer was given them: what a redrive publishes. */
	subject?: string;
	payloadJson?: string;
}

/** A position in the dead letter list: the letter after which the next page starts. */
export type DeadLetterCursor = Pick<DeadLetter, "failedAt" | "consumer" | "dedupeKey">;

/** The storage port both modules use. Millisecond timestamps come from the caller's clock, never from the database. */
export interface FabricStore {
	transaction<T>(work: (tx: FabricTx) => Promise<T>): Promise<T>;
	/** Inserts unless `dedupeKey` is already present. Resolves true when a row was inserted. */
	insertOutbox(tx: FabricTx, message: StoredMessage): Promise<boolean>;
	/** Oldest-first pending rows, locked for the transaction and skipping rows another drain holds. */
	claimPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]>;
	/**
	 * Oldest-first pending rows WITHOUT locking them. Claim-time shedding peeks through the backlog to find admitted
	 * rows without row-locking every shed row it pages past; only the admitted rows found are then locked, by id.
	 * Optional: a store that cannot peek keeps the older claim-and-filter paging (bounded by the drain deadline).
	 */
	peekPending?(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]>;
	/** Locks only these pending rows (skipping any another drain now holds or already published), in id order. */
	claimPendingByIds?(tx: FabricTx, ids: readonly number[]): Promise<PendingRow[]>;
	markPublished(tx: FabricTx, id: number, publishedAt: number): Promise<void>;
	/** Counts one failed publish and stores its (already redacted) error. The row stays pending. */
	recordPublishFailure(tx: FabricTx, id: number, error: string): Promise<void>;
	/**
	 * Records a shed deferral's (already redacted) error WITHOUT bumping `attempts`: a shed row was never
	 * attempted, so repeated shed recordings must not inflate the publish-attempt counter (F-2). Optional for
	 * legacy stores; the relay falls back to `recordPublishFailure` when absent.
	 */
	recordShedDeferral?(tx: FabricTx, id: number, error: string): Promise<void>;
	/** Records that `consumer` applied `dedupeKey`. Resolves false when it already had. */
	claimConsumed(tx: FabricTx, consumer: string, dedupeKey: string, consumedAt: number): Promise<boolean>;
	/** Writes one dead letter per `(consumer, dedupeKey)`; a second failure of the same message replaces its attempts, error and time. */
	writeDeadLetter(tx: FabricTx, letter: DeadLetter): Promise<void>;
	/** Committed dead letters, oldest failure first, at most `limit`, strictly after `after`. */
	listDeadLetters(limit: number, after?: DeadLetterCursor): Promise<DeadLetter[]>;
	/** The committed dead letter of one message, or null. */
	deadLetter(consumer: string, dedupeKey: string): Promise<DeadLetter | null>;
	/** Which of these dedupe keys the outbox already holds, published or not. Rejects when the store cannot answer: the caller reads that as a failure, never as "none". */
	existingKeys(keys: readonly string[]): Promise<Set<string>>;
	/** The unpublished row count and the creation time of the oldest one. Rejects when the store cannot answer: the caller reads that as a failure, never as zero. */
	pendingLag(): Promise<PendingLag>;
	/** Pending row counts by subject, when the adapter can split the backlog (the shed gate's authoritative depth). */
	pendingSubjectCounts?(): Promise<ReadonlyMap<string, number>>;
	/** How many messages consumers have dead-lettered. Rejects when the store cannot answer: the caller reads that as a failure, never as zero. */
	deadLetterCount(): Promise<number>;
}

/** The outbox's backlog: unpublished rows, and the creation time (epoch ms) of the oldest, null when none is pending. */
export interface PendingLag {
	pending: number;
	oldestCreatedAt: number | null;
}

/** An enqueue ready for storage: the payload is already JSON text. */
export interface StoredMessage {
	dedupeKey: string;
	subject: string;
	payloadJson: string;
	createdAt: number;
}

/** Publishes one message. `msgId` is the dedupe key; the bus keeps it to suppress a repeat. */
export type Publish = (subject: string, payload: unknown, msgId: string) => Promise<void>;

export interface FabricOutboxOptions {
	/** Epoch milliseconds. Defaults to `Date.now`. */
	clock?: () => number;
}

export interface DrainOptions {
	publish: Publish;
	/** Rows claimed per drain. Defaults to {@link DEFAULT_DRAIN_BATCH}. */
	batch?: number;
	/** The whole drain's budget in milliseconds. Each publish gets what remains; a row not reached stays pending. */
	deadlineMs: number;
	/**
	 * Claim-time admission (shedding): when set, the drain pages past rows this rejects until the batch fills with
	 * admitted rows or the backlog ends, so rejected rows never crowd admitted ones out of a finite batch. Rejected
	 * rows are not attempted, not failed and stay pending. Unset: the first FIFO batch, exactly as before.
	 */
	admitSubject?: (subject: string) => boolean;
	/**
	 * Called once for every row `admitSubject` rejects while the drain scans for admitted rows, so the caller can
	 * count every deferral (the shed gate's counter) even though rejected rows are never claimed. Return the error
	 * text to record on the row (`recordPublishFailure`: attempts and last error, counted as failed), or undefined
	 * to count without recording. Recording is bounded to at most `batch` shed rows per drain and stops at the
	 * deadline: a recording write locks its row until commit, so recording the whole shed backlog would re-lock
	 * everything the peek just avoided locking — the scanned-past rows past the bound are counted, not written.
	 */
	onShed?: (row: PendingRow) => string | undefined;
}

export interface DrainReport {
	claimed: number;
	published: number;
	/** Publishes that threw or ran past the deadline. Each is recorded on its row. */
	failed: number;
	/**
	 * Rows shed at claim time (never attempted): counted separately so a shed-only drain does not read as failed.
	 * Required: `drainOnce` always sets it, so a report literal missing it fails to type-check instead of
	 * silently reading as zero sheds.
	 */
	shed: number;
	/** Claimed rows not attempted because the deadline had passed. They stay pending. */
	deferred: number;
}

export const DEFAULT_DRAIN_BATCH = 100;

export class FabricOutbox {
	private readonly store: FabricStore;
	private readonly clock: () => number;
	/**
	 * Persistent claim-time shed-scan cursor: the last examined row id of a scan a drain deadline interrupted, so the
	 * next drain resumes paging there instead of rescanning the whole shed backlog from the oldest row every drain
	 * (which can starve authoritative rows behind a large shed backlog indefinitely). Cleared once a scan reaches the
	 * end of the backlog; the next drain then starts from the oldest pending row again.
	 */
	private shedScanAfterId: number | undefined;

	constructor(store: FabricStore, options: FabricOutboxOptions = {}) {
		this.store = store;
		this.clock = options.clock ?? Date.now;
	}

	/** The unpublished backlog, read from the store. Rejects when the store cannot answer. */
	lag(): Promise<PendingLag> {
		return this.store.pendingLag();
	}

	/** Pending counts by subject, or null when the store cannot split the backlog. Rejects when a store that can, cannot answer. */
	async pendingBySubject(): Promise<ReadonlyMap<string, number> | null> {
		return this.store.pendingSubjectCounts === undefined ? null : this.store.pendingSubjectCounts();
	}

	/** How many messages consumers have dead-lettered. Rejects when the store cannot answer. */
	deadLetterCount(): Promise<number> {
		return this.store.deadLetterCount();
	}

	/** Which of these dedupe keys the outbox already holds (G2's sweep). Rejects when the store cannot answer. */
	existing(keys: readonly string[]): Promise<Set<string>> {
		return this.store.existingKeys(keys);
	}

	/** Opens a transaction on the outbox's store, for a producer to group its own writes with `enqueue`. */
	transaction<T>(work: (tx: FabricTx) => Promise<T>): Promise<T> {
		return this.store.transaction(work);
	}

	/** Enqueues `message` inside `tx`. Resolves false when `dedupeKey` is already queued, so a retried producer enqueues once. */
	async enqueue(tx: FabricTx, message: OutboxMessage): Promise<boolean> {
		if (message.dedupeKey === "" || message.subject === "") throw new TypeError("fabric outbox: dedupeKey and subject must be non-empty");
		const payloadJson = JSON.stringify(message.payload);
		if (payloadJson === undefined) throw new TypeError("fabric outbox: payload must be JSON-serializable");
		return this.store.insertOutbox(tx, {
			dedupeKey: message.dedupeKey,
			subject: message.subject,
			payloadJson,
			createdAt: this.clock(),
		});
	}

	/**
	 * Publishes one batch of pending rows and marks each published. A publish that throws or outlasts the remaining budget
	 * is recorded on its row (attempts, last_error) and the drain moves on. The mark is the one step that must not fail
	 * silently: if it throws, the batch rolls back and the error rejects this call, so the rows publish again next drain.
	 */
	async drainOnce(options: DrainOptions): Promise<DrainReport> {
		const batch = options.batch ?? DEFAULT_DRAIN_BATCH;
		if (!Number.isInteger(batch) || batch < 1) throw new RangeError("fabric outbox: batch must be a positive integer");
		const deadline = this.clock() + options.deadlineMs;
		return this.store.transaction(async (tx) => {
			let rows: PendingRow[];
			// Shed rows scanned past, with the error the caller wants recorded on each (undefined: count only).
			const shed: Array<{ id: number; error: string | undefined }> = [];
			const noteShed = (row: PendingRow): void => {
				shed.push({ id: row.id, error: options.onShed?.(row) });
			};
			if (options.admitSubject === undefined) {
				this.shedScanAfterId = undefined;
				rows = await this.store.claimPending(tx, batch);
			} else if (this.store.peekPending !== undefined && this.store.claimPendingByIds !== undefined) {
				// Peek (no row locks) past shed rows until the batch fills with admitted rows, the backlog ends, or the
				// deadline passes — a shed backlog behind a finite batch must not lock every row it pages past, and the
				// scan must stay inside the drain budget. Only admitted ids are claimed (locked) page by page: a claim
				// that shrinks under SKIP LOCKED (another drain holds some ids) keeps paging within this drain instead
				// of silently publishing a short batch with no retry.
				rows = [];
				// Resume from the persistent cursor a deadline-interrupted scan left behind (F-2): paging always from
				// the oldest row would rescan the same shed backlog to the same deadline point on every drain and
				// never reach authoritative rows behind it.
				let afterId = this.shedScanAfterId;
				let reachedEnd = false;
				let firstAdmittedId: number | undefined;
				// Shed rows after the whole scan's first admitted row are held until the scan's outcome is known:
				// a deadline-interrupted scan persists firstAdmittedId-1, so the next drain rescans them and
				// counting them now would count them again there (in report.shed and via onShed).
				const heldShed: PendingRow[] = [];
				while (rows.length < batch && this.clock() < deadline) {
					const page = await this.store.peekPending(tx, batch, afterId);
					if (page.length === 0) {
						reachedEnd = true;
						break;
					}
					const previousAfterId = afterId;
					// Advance only past rows actually examined: when the batch fills mid-page, the remaining page rows
					// are unexamined, and a claim that then shrinks under SKIP LOCKED must re-peek them in this drain
					// rather than publish a short batch with them skipped until the next drain.
					let examinedAfterId = previousAfterId;
					// Cursor before the first admitted row of this page: if the deadline passes before
					// those admitted ids are claimed, the persistent cursor must not skip past them (F-3).
					let cursorBeforeFirstAdmitted = previousAfterId;
					const admittedIds: number[] = [];
					for (const row of page) {
						if (previousAfterId !== undefined && row.id <= previousAfterId) continue;
						if (rows.length + admittedIds.length >= batch) break;
						examinedAfterId = row.id;
						if (options.admitSubject(row.subject)) {
							firstAdmittedId ??= row.id;
							admittedIds.push(row.id);
						} else if (firstAdmittedId === undefined) {
							noteShed(row);
							cursorBeforeFirstAdmitted = row.id;
						} else heldShed.push(row);
					}
					const claimedInTime = this.clock() < deadline;
					afterId = claimedInTime || admittedIds.length === 0 ? examinedAfterId : cursorBeforeFirstAdmitted;
					if (claimedInTime && admittedIds.length > 0) rows.push(...(await this.store.claimPendingByIds(tx, admittedIds)));
					// A peek that ignores afterId returns the same page forever: stop instead of re-shedding it until the deadline.
					// A deadline-expired page is not stuck — the scan stops on the clock and keeps its resume cursor.
					if (claimedInTime && previousAfterId !== undefined && (afterId === undefined || afterId <= previousAfterId)) {
						reachedEnd = true;
						break;
					}
					if (page.length < batch && afterId === page[page.length - 1]?.id) {
						reachedEnd = true;
						break;
					}
				}
				if (reachedEnd || this.clock() < deadline) {
					for (const row of heldShed) noteShed(row);
				}
				// Persist the cursor only when the deadline interrupted the scan mid-backlog; reaching the end (or
				// filling the batch in time) clears it so the next drain starts from the oldest pending row again.
				// A deadline-interrupted scan resumes before the first admitted row of the whole scan, not just the
				// last page's: rows claimed from earlier pages are deferred unpublished, and a cursor past them
				// would publish newer rows before them on the next drain (F-1).
				this.shedScanAfterId = reachedEnd || this.clock() < deadline ? undefined : firstAdmittedId !== undefined ? firstAdmittedId - 1 : afterId;
			} else {
				// Store without peek: claim-and-filter paging, still bounded by the deadline the old loop ignored.
				rows = [];
				let afterId = this.shedScanAfterId;
				let reachedEnd = false;
				let firstAdmittedId: number | undefined;
				const heldShed: PendingRow[] = [];
				while (rows.length < batch && this.clock() < deadline) {
					const page = await this.store.claimPending(tx, batch, afterId);
					if (page.length === 0) {
						reachedEnd = true;
						break;
					}
					const previousAfterId = afterId;
					afterId = page[page.length - 1]?.id;
					for (const row of page) {
						if (previousAfterId !== undefined && row.id <= previousAfterId) continue;
						if (rows.length >= batch) break;
						if (options.admitSubject(row.subject)) {
							firstAdmittedId ??= row.id;
							rows.push(row);
						} else if (firstAdmittedId === undefined) noteShed(row);
						else heldShed.push(row);
					}
					// A store on the pre-afterId claimPending(tx, limit) signature ignores afterId and hands back the
					// same first page: stop after it instead of re-shedding/re-claiming those rows until the deadline
					// (admitted rows past that first page are unreachable through such a store in this drain).
					if (previousAfterId !== undefined && (afterId === undefined || afterId <= previousAfterId)) {
						reachedEnd = true;
						break;
					}
					if (page.length < batch) {
						reachedEnd = true;
						break;
					}
				}
				if (reachedEnd || this.clock() < deadline) {
					for (const row of heldShed) noteShed(row);
				}
				// Deadline-interrupted: resume before the first admitted row rather than past claimed-but-unpublished rows (F-3).
				this.shedScanAfterId = reachedEnd || this.clock() < deadline ? undefined : firstAdmittedId !== undefined ? firstAdmittedId - 1 : afterId;
			}
			// `shed` counts every row shed at claim time — count-only sheds and sheds past the recording
			// bound included — so consumers never undercount deferrals. Recording (below) is the bounded part.
			const report: DrainReport = { claimed: rows.length, published: 0, failed: 0, shed: shed.length, deferred: 0 };
			// Record the shed error on scanned-past rows the caller named one for, at most `batch` per drain and
			// only inside the deadline (each write row-locks until commit; see DrainOptions.onShed).
			let shedRecorded = 0;
			for (const entry of shed) {
				// Recording stops at the deadline (see DrainOptions.onShed): rows counted as shed during a scan
				// that outlived the deadline stay counted but unrecorded, never costing batch extra round-trips
				// past the drain budget.
				if (this.clock() >= deadline) break;
				if (shedRecorded >= batch) break;
				if (entry.error === undefined) continue;
				// Peeked shed ids are unlocked: re-claim (SKIP LOCKED) before recording, so a row a concurrent
				// drain published or holds since the peek is skipped rather than stamped or blocked on.
				if (this.store.peekPending !== undefined && this.store.claimPendingByIds !== undefined) {
					const claimed = await this.store.claimPendingByIds(tx, [entry.id]);
					if (claimed.length === 0) continue;
				}
				// Shed deferral, not a publish attempt: record without bumping `attempts` (F-2).
				if (this.store.recordShedDeferral !== undefined) await this.store.recordShedDeferral(tx, entry.id, redact(entry.error));
				else await this.store.recordPublishFailure(tx, entry.id, redact(entry.error));
				// Shed deferrals are not publish failures: no publish was attempted, so they must not inflate
				// `failed` (which status/lastPassOk consume) — they already count under `shed` above.
				shedRecorded++;
			}
			for (const row of rows) {
				const remaining = deadline - this.clock();
				if (remaining <= 0) {
					report.deferred++;
					continue;
				}
				try {
					await withDeadline(options.publish(row.subject, JSON.parse(row.payloadJson), row.dedupeKey), remaining);
				} catch (cause) {
					// A shed error (wrap path) was never attempted: record it without bumping attempts (F-2).
					const isShed = cause instanceof Error && (cause as { code?: unknown }).code === "shed-derived";
					if (isShed && this.store.recordShedDeferral !== undefined) await this.store.recordShedDeferral(tx, row.id, redact(cause.message));
					else await this.store.recordPublishFailure(tx, row.id, redact(cause instanceof Error ? cause.message : String(cause)));
					// A wrapped shed was never attempted, like a claim-time shed: count under `shed`, not `failed`,
					// so a shed-only drain does not read as failed (which status/lastPassOk consume).
					if (isShed) report.shed += 1;
					else report.failed++;
					continue;
				}
				await this.store.markPublished(tx, row.id, this.clock());
				report.published++;
			}
			return report;
		});
	}
}

/** Rejects `work` once `ms` has passed. The loser is not cancelled; its outcome is ignored, and the consumer's dedupe absorbs a late success. */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
	const { promise, resolve, reject } = Promise.withResolvers<T>();
	const timer = setTimeout(() => reject(new Error(`publish deadline of ${ms}ms exceeded`)), ms);
	work.then(
		(value) => {
			clearTimeout(timer);
			resolve(value);
		},
		(cause: unknown) => {
			clearTimeout(timer);
			reject(cause);
		},
	);
	return promise;
}

/** One committed row, as the in-memory store reports it. */
export interface OutboxRecord {
	id: number;
	dedupeKey: string;
	subject: string;
	payload: unknown;
	publishedAt: number | null;
	attempts: number;
	lastError: string | null;
}

interface MemoryRow {
	id: number;
	dedupeKey: string;
	subject: string;
	payloadJson: string;
	createdAt: number;
	publishedAt: number | null;
	attempts: number;
	lastError: string | null;
}

interface MemoryState {
	rows: Map<number, MemoryRow>;
	idByKey: Map<string, number>;
	nextId: number;
	consumed: Map<string, number>;
	deadLetters: Map<string, DeadLetter>;
}

class MemoryTx {
	readonly state: MemoryState;

	constructor(state: MemoryState) {
		this.state = state;
	}
}

function memoryTx(tx: FabricTx): MemoryTx {
	if (!(tx instanceof MemoryTx)) throw new TypeError("fabric store: transaction does not belong to the in-memory store");
	return tx;
}

function memoryRow(state: MemoryState, id: number): MemoryRow {
	const row = state.rows.get(id);
	if (!row) throw new Error(`fabric outbox: no row ${id}`);
	return row;
}

/**
 * The in-memory adapter. A transaction works on a copy of the committed state and replaces it only when `work` resolves,
 * so a throw discards every write in it. Transactions run one at a time, which stands in for the row locks.
 */
export class MemoryFabricStore implements FabricStore {
	private committed: MemoryState = { rows: new Map(), idByKey: new Map(), nextId: 1, consumed: new Map(), deadLetters: new Map() };
	private queue: Promise<void> = Promise.resolve();

	transaction<T>(work: (tx: FabricTx) => Promise<T>): Promise<T> {
		const run = this.queue.then(async () => {
			const staged = structuredClone(this.committed);
			const result = await work(new MemoryTx(staged));
			this.committed = staged;
			return result;
		});
		this.queue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	async insertOutbox(tx: FabricTx, message: StoredMessage): Promise<boolean> {
		const { state } = memoryTx(tx);
		if (state.idByKey.has(message.dedupeKey)) return false;
		const id = state.nextId++;
		state.rows.set(id, {
			id,
			dedupeKey: message.dedupeKey,
			subject: message.subject,
			payloadJson: message.payloadJson,
			createdAt: message.createdAt,
			publishedAt: null,
			attempts: 0,
			lastError: null,
		});
		state.idByKey.set(message.dedupeKey, id);
		return true;
	}

	async claimPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
		const { state } = memoryTx(tx);
		return [...state.rows.values()]
			.filter((row) => row.publishedAt === null && (afterId === undefined || row.id > afterId))
			.sort((a, b) => a.id - b.id)
			.slice(0, limit)
			.map((row) => ({ id: row.id, dedupeKey: row.dedupeKey, subject: row.subject, payloadJson: row.payloadJson, attempts: row.attempts }));
	}

	/** Same page as `claimPending`; the in-memory store holds no row locks, so peek and claim read alike. */
	async peekPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
		const { state } = memoryTx(tx);
		return [...state.rows.values()]
			.filter((row) => row.publishedAt === null && (afterId === undefined || row.id > afterId))
			.sort((a, b) => a.id - b.id)
			.slice(0, limit)
			.map((row) => ({ id: row.id, dedupeKey: row.dedupeKey, subject: row.subject, payloadJson: row.payloadJson, attempts: row.attempts }));
	}

	async claimPendingByIds(tx: FabricTx, ids: readonly number[]): Promise<PendingRow[]> {
		const { state } = memoryTx(tx);
		const wanted = new Set(ids);
		return [...state.rows.values()]
			.filter((row) => row.publishedAt === null && wanted.has(row.id))
			.sort((a, b) => a.id - b.id)
			.map((row) => ({ id: row.id, dedupeKey: row.dedupeKey, subject: row.subject, payloadJson: row.payloadJson, attempts: row.attempts }));
	}

	async existingKeys(keys: readonly string[]): Promise<Set<string>> {
		return new Set(keys.filter((key) => this.committed.idByKey.has(key)));
	}

	async markPublished(tx: FabricTx, id: number, publishedAt: number): Promise<void> {
		memoryRow(memoryTx(tx).state, id).publishedAt = publishedAt;
	}

	async recordPublishFailure(tx: FabricTx, id: number, error: string): Promise<void> {
		const row = memoryRow(memoryTx(tx).state, id);
		if (row.publishedAt !== null) return;
		row.attempts++;
		row.lastError = error;
	}

	async recordShedDeferral(tx: FabricTx, id: number, error: string): Promise<void> {
		const row = memoryRow(memoryTx(tx).state, id);
		if (row.publishedAt !== null) return;
		row.lastError = error;
	}

	async claimConsumed(tx: FabricTx, consumer: string, dedupeKey: string, consumedAt: number): Promise<boolean> {
		const { state } = memoryTx(tx);
		const key = JSON.stringify([consumer, dedupeKey]);
		if (state.consumed.has(key)) return false;
		state.consumed.set(key, consumedAt);
		return true;
	}

	async writeDeadLetter(tx: FabricTx, letter: DeadLetter): Promise<void> {
		const { state } = memoryTx(tx);
		const key = JSON.stringify([letter.consumer, letter.dedupeKey]);
		const held = state.deadLetters.get(key);
		state.deadLetters.set(key, held === undefined ? letter : { ...held, attempts: letter.attempts, error: letter.error, failedAt: letter.failedAt });
	}

	async pendingSubjectCounts(): Promise<ReadonlyMap<string, number>> {
		const counts = new Map<string, number>();
		for (const row of this.committed.rows.values()) {
			if (row.publishedAt !== null) continue;
			counts.set(row.subject, (counts.get(row.subject) ?? 0) + 1);
		}
		return counts;
	}

	async pendingLag(): Promise<PendingLag> {
		let pending = 0;
		let oldestCreatedAt: number | null = null;
		for (const row of this.committed.rows.values()) {
			if (row.publishedAt !== null) continue;
			pending += 1;
			if (oldestCreatedAt === null || row.createdAt < oldestCreatedAt) oldestCreatedAt = row.createdAt;
		}
		return { pending, oldestCreatedAt };
	}

	/** Committed rows in id order, for tests. Reads the last committed state, never an open transaction's. */
	outboxRows(): OutboxRecord[] {
		return [...this.committed.rows.values()]
			.sort((a, b) => a.id - b.id)
			.map((row) => ({
				id: row.id,
				dedupeKey: row.dedupeKey,
				subject: row.subject,
				payload: JSON.parse(row.payloadJson) as unknown,
				publishedAt: row.publishedAt,
				attempts: row.attempts,
				lastError: row.lastError,
			}));
	}

	async deadLetterCount(): Promise<number> {
		return this.committed.deadLetters.size;
	}

	/** Committed dead letters, for tests. */
	deadLetters(): DeadLetter[] {
		return [...this.committed.deadLetters.values()];
	}

	async listDeadLetters(limit: number, after?: DeadLetterCursor): Promise<DeadLetter[]> {
		return this.deadLetters()
			.filter((letter) => after === undefined || compareDeadLetters(letter, after) > 0)
			.sort(compareDeadLetters)
			.slice(0, limit);
	}

	async deadLetter(consumer: string, dedupeKey: string): Promise<DeadLetter | null> {
		return this.deadLetters().find((letter) => letter.consumer === consumer && letter.dedupeKey === dedupeKey) ?? null;
	}
}

function compareDeadLetters(a: DeadLetterCursor, b: DeadLetterCursor): number {
	return a.failedAt - b.failedAt || (a.consumer === b.consumer ? 0 : a.consumer < b.consumer ? -1 : 1) || (a.dedupeKey === b.dedupeKey ? 0 : a.dedupeKey < b.dedupeKey ? -1 : 1);
}

interface DeadLetterRow {
	consumer: string;
	dedupe_key: string;
	attempts: number | string;
	error: string;
	failed_at: Date;
	subject: string | null;
	payload_json: string | null;
}

function deadLetterOf(row: DeadLetterRow): DeadLetter {
	return {
		consumer: row.consumer,
		dedupeKey: row.dedupe_key,
		attempts: Number(row.attempts),
		error: row.error,
		failedAt: row.failed_at.getTime(),
		...(row.subject === null ? {} : { subject: row.subject }),
		...(row.payload_json === null ? {} : { payloadJson: row.payload_json }),
	};
}

class PgTx {
	readonly sql: SQL;

	constructor(sql: SQL) {
		this.sql = sql;
	}
}

function pgSql(tx: FabricTx): SQL {
	if (!(tx instanceof PgTx)) throw new TypeError("fabric store: transaction does not belong to the Postgres store");
	return tx.sql;
}

/**
 * Wraps an open Bun SQL transaction as a {@link FabricTx} for {@link PostgresFabricStore}, so a producer that runs its own
 * statements on that transaction can enqueue in the same commit. The transaction must belong to the database the outbox's
 * store writes to: `enqueue` writes through this handle, not through the store's connection.
 */
export function postgresFabricTx(tx: SQL): FabricTx {
	return new PgTx(tx);
}

/** The Postgres adapter over Bun SQL. Tables: `fabric_outbox`, `fabric_consumed`, `fabric_dlq` (migration step 65). */
export class PostgresFabricStore implements FabricStore {
	private readonly sql: SQL;

	constructor(sql: SQL) {
		this.sql = sql;
	}

	transaction<T>(work: (tx: FabricTx) => Promise<T>): Promise<T> {
		return this.sql.begin(async (tx: SQL) => work(new PgTx(tx)));
	}

	async insertOutbox(tx: FabricTx, message: StoredMessage): Promise<boolean> {
		const rows = await pgSql(tx)`
			insert into fabric_outbox (dedupe_key, subject, payload, created_at)
			values (${message.dedupeKey}, ${message.subject}, ${message.payloadJson}::jsonb, ${new Date(message.createdAt)})
			on conflict (dedupe_key) do nothing
			returning id`;
		return rows.length === 1;
	}

	async claimPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
		const rows = (await pgSql(tx)`
			select id, dedupe_key, subject, payload::text as payload_json, attempts
			from fabric_outbox
			where published_at is null and id > ${afterId ?? 0}
			order by id
			limit ${limit}
			for update skip locked`) as Array<{ id: number | string; dedupe_key: string; subject: string; payload_json: string; attempts: number | string }>;
		return rows.map((row) => ({
			id: Number(row.id),
			dedupeKey: row.dedupe_key,
			subject: row.subject,
			payloadJson: row.payload_json,
			attempts: Number(row.attempts),
		}));
	}

	/** The claim page without `for update`: shed rows scanned past stay unlocked until commit never happens for them. */
	async peekPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
		const rows = (await pgSql(tx)`
			select id, dedupe_key, subject, payload::text as payload_json, attempts
			from fabric_outbox
			where published_at is null and id > ${afterId ?? 0}
			order by id
			limit ${limit}`) as Array<{ id: number | string; dedupe_key: string; subject: string; payload_json: string; attempts: number | string }>;
		return rows.map((row) => ({
			id: Number(row.id),
			dedupeKey: row.dedupe_key,
			subject: row.subject,
			payloadJson: row.payload_json,
			attempts: Number(row.attempts),
		}));
	}

	/** Locks only the admitted ids from a peek; rows another drain holds or published since are skipped. */
	async claimPendingByIds(tx: FabricTx, ids: readonly number[]): Promise<PendingRow[]> {
		if (ids.length === 0) return [];
		const sql = pgSql(tx);
		const rows = (await sql`
			select id, dedupe_key, subject, payload::text as payload_json, attempts
			from fabric_outbox
			where published_at is null and id in ${sql([...ids])}
			order by id
			for update skip locked`) as Array<{ id: number | string; dedupe_key: string; subject: string; payload_json: string; attempts: number | string }>;
		return rows.map((row) => ({
			id: Number(row.id),
			dedupeKey: row.dedupe_key,
			subject: row.subject,
			payloadJson: row.payload_json,
			attempts: Number(row.attempts),
		}));
	}

	async existingKeys(keys: readonly string[]): Promise<Set<string>> {
		if (keys.length === 0) return new Set();
		const rows = (await this.sql`select dedupe_key from fabric_outbox where dedupe_key in ${this.sql([...keys])}`) as Array<{ dedupe_key: string }>;
		return new Set(rows.map((row) => row.dedupe_key));
	}

	async markPublished(tx: FabricTx, id: number, publishedAt: number): Promise<void> {
		await pgSql(tx)`update fabric_outbox set published_at = ${new Date(publishedAt)} where id = ${id}`;
	}

	async recordPublishFailure(tx: FabricTx, id: number, error: string): Promise<void> {
		await pgSql(tx)`update fabric_outbox set attempts = attempts + 1, last_error = ${error} where id = ${id} and published_at is null`;
	}

	async recordShedDeferral(tx: FabricTx, id: number, error: string): Promise<void> {
		await pgSql(tx)`update fabric_outbox set last_error = ${error} where id = ${id} and published_at is null`;
	}

	async claimConsumed(tx: FabricTx, consumer: string, dedupeKey: string, consumedAt: number): Promise<boolean> {
		const rows = await pgSql(tx)`
			insert into fabric_consumed (consumer, dedupe_key, consumed_at)
			values (${consumer}, ${dedupeKey}, ${new Date(consumedAt)})
			on conflict do nothing
			returning 1 as claimed`;
		return rows.length === 1;
	}

	async writeDeadLetter(tx: FabricTx, letter: DeadLetter): Promise<void> {
		await pgSql(tx)`
			insert into fabric_dlq (consumer, dedupe_key, attempts, error, failed_at, subject, payload)
			values (${letter.consumer}, ${letter.dedupeKey}, ${letter.attempts}, ${letter.error}, ${new Date(letter.failedAt)}, ${letter.subject ?? null}, ${letter.payloadJson ?? null}::jsonb)
			on conflict (consumer, dedupe_key) do update set attempts = excluded.attempts, error = excluded.error, failed_at = excluded.failed_at`;
	}

	async listDeadLetters(limit: number, after?: DeadLetterCursor): Promise<DeadLetter[]> {
		// The cursor compares at millisecond precision, which is what the writer stores.
		const rows = (await this.sql`
			select consumer, dedupe_key, attempts, error, failed_at, subject, payload::text as payload_json
			from fabric_dlq
			where (failed_at, consumer, dedupe_key) > (${new Date(after?.failedAt ?? 0)}, ${after?.consumer ?? ""}, ${after?.dedupeKey ?? ""})
			order by failed_at, consumer, dedupe_key
			limit ${limit}`) as DeadLetterRow[];
		return rows.map(deadLetterOf);
	}

	async deadLetter(consumer: string, dedupeKey: string): Promise<DeadLetter | null> {
		const rows = (await this.sql`
			select consumer, dedupe_key, attempts, error, failed_at, subject, payload::text as payload_json
			from fabric_dlq
			where consumer = ${consumer} and dedupe_key = ${dedupeKey}`) as DeadLetterRow[];
		const row = rows[0];
		return row === undefined ? null : deadLetterOf(row);
	}

	/**
	 * One statement over the pending rows: the count and the minimum `created_at`, so the oldest age is the true oldest even when
	 * enqueuer clocks are out of order (an id-order shortcut would understate it). The partial index `fabric_outbox_pending_idx`
	 * bounds the rows it reads; `created_at` is not in that index, so the minimum reads the heap for each pending row.
	 * The caller bounds this read with its deadline; a read that outlasts it is reported as failed, but the SQL is NOT cancelled
	 * on timeout: it runs to completion and its result is discarded.
	 */
	async pendingSubjectCounts(): Promise<ReadonlyMap<string, number>> {
		const rows = (await this.sql`
			select subject, count(*) as pending
			from fabric_outbox
			where published_at is null
			group by subject`) as Array<{ subject: string; pending: number | string }>;
		return new Map(rows.map((row) => [row.subject, Number(row.pending)]));
	}

	async deadLetterCount(): Promise<number> {
		const rows = (await this.sql`select count(*) as dead from fabric_dlq`) as Array<{ dead: number | string }>;
		const row = rows[0];
		if (row === undefined) throw new Error("dead letter count read returned no row");
		return Number(row.dead);
	}

	async pendingLag(): Promise<PendingLag> {
		const rows = (await this.sql`
			select count(*) as pending, min(created_at) as oldest
			from fabric_outbox
			where published_at is null`) as Array<{ pending: number | string; oldest: Date | null }>;
		const row = rows[0];
		if (row === undefined) throw new Error("pending lag read returned no row");
		return { pending: Number(row.pending), oldestCreatedAt: row.oldest === null ? null : row.oldest.getTime() };
	}
}
