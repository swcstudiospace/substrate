/**
 * The in-memory `MemoryStore` the memory gate tests run against. Imported only by tests: a test that needs the fake imports it from here, never from
 * `memory-write.test.ts`, so Bun does not register that file's suites a second time inside the importing file's run.
 */
import { defined } from "./test-support.ts";
import { DERIVED_KEY_WINDOW_MS, IN_FLIGHT_TIMEOUT_MS, type ClaimResult, type MemoryStore, type NewMemoryEntry, type WriteRecord } from "./memory-write.ts";
import type { MemoryEntry, MemoryWriteResult, QuarantineReason } from "./types.ts";

const START = Date.parse("2026-09-30T00:00:00.000Z");


/**
 * An in-memory `MemoryStore`.
 *
 * It exists so that the decisions in `memory-write.ts` — which are the whole
 * point of the gate — are tested without a Postgres. It reproduces the two
 * behaviours the SQL is responsible for and the gate relies on: `claimWrite`'s
 * hand-over rules, and `insertEntry` retiring a predecessor atomically.
 */
export class FakeStore implements MemoryStore {
	clock = START;
	readonly rows = new Map<string, { entry: MemoryEntry; conflict_key: string | null }>();
	readonly writes = new Map<string, WriteRecord & { holder: string; claimed: number }>();
	private holders = 0;
	readonly quarantined: Array<NewMemoryEntry & { reason: QuarantineReason; detail: string }> = [];
	readonly reviews: Array<NewMemoryEntry & { reason: string; state: string; entry_id: string | null; created: number }> = [];

	/** Which of these entry ids a forget has marked. This fake never forgets, so the answer is always empty. */
	async forgottenEntryIds(_ids: readonly string[]): Promise<Set<string>> {
		return new Set();
	}

	/** Makes the read-back miss, which is the only way to reach `verified_persisted: false`. */
	hideFromReadBack = false;
	/** Makes the insert throw before writing anything, standing in for an index that is down. */
	failInsert: string | null = null;
	/**
	 * Writes the row and *then* throws — a connection lost during the commit.
	 *
	 * The case that makes "did it land?" unanswerable from the exception, and the reason
	 * the claim is held from the attempt rather than from the return.
	 */
	failAfterInsert: string | null = null;
	/** Makes the standing-entry lookup throw: a failure that is certainly before the insert. */
	failStanding: string | null = null;
	/** Makes the acknowledgement throw, standing in for a crash right after the commit. */
	failFinish: string | null = null;
	/** Makes the read throw, which must never be read as "the row is not there". */
	failReadEntry: string | null = null;
	/** A source fill that the store declines, so the gate cannot report it as saved. */
	failAttachSource = false;
	/**
	 * Makes resolving a parked proposal throw, after the entry has committed.
	 *
	 * The shape of the repeat-approval bug: a duplicate key on the reviews table was
	 * one way to reach it, and an outage is another. Either way the entry is in the
	 * index, so the caller must not be told the write failed.
	 */
	failReleaseReviews: string | null = null;
	/**
	 * Runs at the top of `insertEntry`, before its claim check.
	 *
	 * The real store does that check inside the insert's transaction and under the same
	 * row lock `claimWrite` takes, so a takeover either lands before the insert or after
	 * it and never halfway through. This hook is how a test puts one in the "before"
	 * position deliberately.
	 */
	onInsert: (() => Promise<void>) | null = null;
	/**
	 * Restores the hand-over rule from before a claim with no `request_hash` was treated
	 * as unidentified: it matched whoever asked, and its reservation went with it.
	 *
	 * The store no longer does that. The flag is how the gate's own check on a
	 * reservation it did not make — defence in depth, and unreachable through a store
	 * that keeps the rule — is still exercised.
	 */
	legacyClaimsMatchAnyAsk = false;

	entries(): MemoryEntry[] {
		return [...this.rows.values()].map((row) => row.entry);
	}

	standing(): MemoryEntry[] {
		return this.entries().filter((entry) => !entry.superseded_by);
	}

	/** What a brief would carry: every standing entry, whatever its scope. */
	async memoryForBrief(): Promise<MemoryEntry[]> {
		return this.standing();
	}

	/** The brief's graph reads, empty for a store that holds only memories. */
	async getGraph(): Promise<null> {
		return null;
	}

	async openGraphs(): Promise<never[]> {
		return [];
	}

	async claimWrite(input: {
		key: string;
		explicit: boolean;
		entryHash: string;
		requestHash?: string;
		entryId: string;
	}): Promise<ClaimResult> {
		const existing = this.writes.get(input.key);
		const age = existing ? this.clock - existing.claimed : 0;
		const inFlight = existing?.outcome === "in-flight";
		// An in-flight claim is only handed over to a retry of the same request, because
		// that hand-over inherits the previous attempt's reserved `entry_id` — see the real
		// store. A claim raised without a `requestHash` stands in for one written before the
		// column existed: its identity is unknown, not a match for everyone, so it is handed
		// over only where doing so can strand nothing — when the row it reserved does not
		// exist yet, or already holds this write's content.
		const reservedHash = existing?.entry_id ? this.rows.get(existing.entry_id)?.entry.entry_hash : undefined;
		const reservationIsOurs =
			this.legacyClaimsMatchAnyAsk || reservedHash === undefined || reservedHash === input.entryHash;
		const sameAsk = Boolean(existing?.request_hash) && existing?.request_hash === input.requestHash;
		const legacyRecoverable = !existing?.request_hash && reservationIsOurs;
		// A claim raised straight from a test may carry no `requestHash`; the gate always
		// sends one. It stands for "this hand-over is the same request's", which is how a
		// test puts a takeover in a deliberate position — a seam in the fake, not a rule.
		const raisedByTest = input.requestHash === undefined;
		const free =
			!existing ||
			// A refused attempt wrote nothing, so re-asking is allowed a fresh answer.
			(existing.outcome !== "accepted" && !inFlight) ||
			(inFlight &&
				age >= IN_FLIGHT_TIMEOUT_MS &&
				(sameAsk || legacyRecoverable || raisedByTest) &&
				reservationIsOurs) ||
			(existing.outcome === "accepted" && !existing.explicit && age >= DERIVED_KEY_WINDOW_MS);
		if (!free) return { claimed: false, existing: { ...defined(existing, "existing claim") } };

		const holder = `hold_${++this.holders}`;
		const tookOverFrom = inFlight ? (existing?.entry_id ?? null) : null;
		this.writes.set(input.key, {
			idempotency_key: input.key,
			explicit: input.explicit,
			outcome: "in-flight",
			// Reserved: the row this attempt will insert, recorded before it exists. An
			// in-flight claim's reservation is kept rather than replaced — it may point at a
			// row that already exists, and overwriting it would orphan that row.
			entry_id: tookOverFrom ?? input.entryId,
			entry_hash: input.entryHash,
			request_hash: input.requestHash ?? null,
			holder,
			claimed: this.clock,
		});
		return { claimed: true, holder, tookOverFrom };
	}

	async finishWrite(
		key: string,
		holder: string,
		outcome: MemoryWriteResult["outcome"],
		entryId: string | null,
	): Promise<void> {
		if (this.failFinish) throw new Error(this.failFinish);
		const record = this.writes.get(key);
		// Fenced: a claim that was taken over is no longer this holder's to finish.
		if (record?.holder !== holder) return;
		this.writes.set(key, { ...record, outcome, entry_id: entryId, claimed: this.clock });
	}

	async releaseWrite(key: string, holder: string): Promise<void> {
		const record = this.writes.get(key);
		if (record?.holder === holder && record.outcome === "in-flight") this.writes.delete(key);
	}

	async deleteEntry(entryId: string): Promise<boolean> {
		let hasSuccessor = false;
		for (const row of this.rows.values()) {
			if (row.entry.supersedes === entryId) {
				hasSuccessor = true;
				break;
			}
		}
		let removed = false;
		for (const [key, row] of [...this.rows]) {
			if (row.entry.id !== entryId) continue;
			this.rows.delete(key);
			removed = true;
		}
		if (!removed) return false;
		if (!hasSuccessor) {
			for (const row of this.rows.values()) {
				if (row.entry.superseded_by === entryId) {
					row.entry = { ...row.entry, superseded_by: null as unknown as string };
				}
			}
		}
		for (const record of this.writes.values()) {
			if (record.entry_id === entryId) {
				record.outcome = "conflict";
				record.entry_id = null;
			}
		}
		return true;
	}

	async restoreWrite(key: string, holder: string, reserved: { entryId: string; entryHash: string }): Promise<void> {
		const record = this.writes.get(key);
		if (record?.holder !== holder || record.outcome !== "in-flight") return;
		this.writes.set(key, {
			...record,
			entry_id: reserved.entryId,
			entry_hash: reserved.entryHash,
			// This attempt has no right to speak for the write that reserved the row, so it
			// leaves no identity behind and no holder anyone has. Backdated like the real
			// store's, so the write that owns the claim can take it back now rather than
			// after another timeout.
			request_hash: null,
			holder: `hold_${++this.holders}`,
			claimed: this.clock - IN_FLIGHT_TIMEOUT_MS - 1,
		});
	}

	async standingEntry(conflictKey: string): Promise<MemoryEntry | null> {
		if (this.failStanding) throw new Error(this.failStanding);
		const found = [...this.rows.values()]
			.filter((row) => row.conflict_key === conflictKey && !row.entry.superseded_by)
			.sort((a, b) => b.entry.version - a.entry.version);
		return found[0]?.entry ?? null;
	}

	async insertEntry(
		row: NewMemoryEntry,
		claim: { key: string; holder: string },
	): Promise<
		{ ok: true; entry: MemoryEntry } | { ok: false; reason: "standing-moved" | "claim-lost" | "standing-exists" }
	> {
		if (this.onInsert) await this.onInsert();
		if (this.failInsert) throw new Error(this.failInsert);
		// Fenced, like the real store: an attempt whose claim was taken over does not get
		// to write its row. Enforced here too, or the one thing this check exists to stop
		// passes in the tests and fails only against Postgres.
		const owner = this.writes.get(claim.key);
		if (owner?.holder !== claim.holder || owner.outcome !== "in-flight") {
			return { ok: false, reason: "claim-lost" };
		}
		// Same order as the real store, which retires the predecessor before it inserts:
		// a predecessor somebody else already replaced is `standing-moved`, whatever the
		// insert would have met. Checked before the conflict key, or a rewrite that lost
		// to another rewrite reads here as the identity race Postgres never reports for it.
		if (row.supersedes) {
			const predecessor = this.rows.get(row.supersedes);
			if (!predecessor || predecessor.entry.superseded_by) return { ok: false, reason: "standing-moved" };
		}
		// `memory_standing_idx` is a unique partial index in the real store, so the fake
		// enforces it too. Otherwise a row that should never have carried a conflict key
		// passes here and fails only against Postgres. The predecessor is excluded because
		// the real store has already retired it by the time its insert meets the index.
		//
		// Refused rather than thrown, because that is what the real store does: the
		// insert declines under `on conflict … do nothing` and the transaction rolls
		// back, retire included — which is why nothing here is mutated before both
		// checks pass. A throw here would be the bug this refusal replaced — the gate
		// cannot tell a rolled-back statement from a committed one, so it keeps the
		// loser's key in flight for a race the loser could have retried at once.
		if (row.conflict_key) {
			const clash = [...this.rows.values()].find(
				(held) => held.conflict_key === row.conflict_key && !held.entry.superseded_by && held.entry.id !== row.supersedes,
			);
			if (clash) return { ok: false, reason: "standing-exists" };
		}
		if (row.supersedes) {
			const predecessor = this.rows.get(row.supersedes);
			if (predecessor) predecessor.entry = { ...predecessor.entry, superseded_by: row.id };
		}
		const entry: MemoryEntry = {
			id: row.id,
			scope: row.scope,
			kind: row.kind,
			text: row.text,
			writer: row.writer,
			actor: row.actor,
			trust: row.trust,
			ttl: row.ttl,
			created: new Date(this.clock).toISOString(),
			version: row.version,
			entry_hash: row.entry_hash,
			needs_reverification: false,
			...(row.subject ? { subject: row.subject } : {}),
			...(row.source_event ? { source_event: row.source_event } : {}),
			...(row.session_id ? { session_id: row.session_id } : {}),
			...(row.graph_id ? { graph_id: row.graph_id } : {}),
			...(row.repo ? { repo: row.repo } : {}),
			...(row.supersedes ? { supersedes: row.supersedes } : {}),
			...(row.reverify_after ? { reverify_after: row.reverify_after } : {}),
			...(row.idempotency_key ? { idempotency_key: row.idempotency_key } : {}),
		};
		this.rows.set(row.id, { entry, conflict_key: row.conflict_key });
		// The row is in. Throwing now is a connection lost after the commit: the caller
		// gets an exception and the entry exists anyway.
		if (this.failAfterInsert) throw new Error(this.failAfterInsert);
		return { ok: true, entry };
	}

	async readEntry(id: string): Promise<MemoryEntry | null> {
		if (this.failReadEntry) throw new Error(this.failReadEntry);
		if (this.hideFromReadBack) return null;
		return this.rows.get(id)?.entry ?? null;
	}

	async attachSource(id: string, sourceEvent: string): Promise<MemoryEntry | null> {
		if (this.failAttachSource) return null;
		const row = this.rows.get(id);
		if (!row) return null;
		const current = row.entry.source_event ?? null;
		if (current !== null && current !== sourceEvent) return null;
		if (current === null) row.entry = { ...row.entry, source_event: sourceEvent };
		return row.entry;
	}

	async quarantineEntry(row: NewMemoryEntry & { reason: QuarantineReason; detail: string }): Promise<string> {
		const existing = this.quarantined.find((held) => held.entry_hash === row.entry_hash);
		if (existing) return existing.id;
		this.quarantined.push(row);
		return row.id;
	}

	async enqueueReview(row: NewMemoryEntry & { reason: string }): Promise<string> {
		const existing = this.reviews.find((held) => held.entry_hash === row.entry_hash && held.state === "pending");
		if (existing) return existing.id;
		this.reviews.push({ ...row, state: "pending", entry_id: null, created: this.clock });
		return row.id;
	}

	async findQuarantineByHash(entryHash: string): Promise<string | null> {
		return this.quarantined.find((held) => held.entry_hash === entryHash)?.id ?? null;
	}

	async findPendingReviewByHash(entryHash: string): Promise<string | null> {
		return this.reviews.find((held) => held.entry_hash === entryHash && held.state === "pending")?.id ?? null;
	}

	async releaseReviews(entryHash: string, entryId: string): Promise<number> {
		if (this.failReleaseReviews) throw new Error(this.failReleaseReviews);
		const entry = this.rows.get(entryId);
		if (!entry) return 0;
		let released = 0;
		for (const review of this.reviews) {
			if (review.entry_hash !== entryHash || review.state !== "pending") continue;
			// The real store's conditions, because they are what stops an entry resolving
			// a proposal it does not answer — see `releaseReviews` there.
			if (review.created > Date.parse(entry.entry.created)) continue;
			if (review.ttl !== entry.entry.ttl) continue;
			review.state = "approved";
			review.entry_id = entryId;
			released++;
		}
		return released;
	}
}
