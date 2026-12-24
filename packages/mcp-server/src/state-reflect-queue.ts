/**
 * STATE reflect documents waiting for the docs plane. A planning pass only rebuilds a page that changed, so a document
 * the plane could not take yet (a `retryable` outcome) is kept here and offered again on a later pass. Bounded in size
 * and attempts, and every drop is logged: delayed, or reported, never silently lost. In memory only: a restart forgets
 * it, and the page is offered again when it next changes.
 */
import type { StateIngestOutcome, StateReflectDocument } from "./state-ingest.ts";

/** The most documents held; the oldest goes first. */
export const STATE_REFLECT_QUEUE_MAX = 256;
/** The most passes one document is offered on. */
export const STATE_REFLECT_MAX_ATTEMPTS = 30;

interface Waiting {
	doc: StateReflectDocument;
	attempts: number;
}

export class StateReflectQueue {
	private readonly waiting = new Map<string, Waiting>();

	constructor(
		private readonly ingest: (doc: StateReflectDocument) => Promise<StateIngestOutcome>,
		private readonly log: (line: string) => void,
	) {}

	get size(): number {
		return this.waiting.size;
	}

	/** Queue `doc`; a newer version of the same name replaces the one waiting. */
	add(doc: StateReflectDocument): void {
		this.waiting.set(doc.name, { doc, attempts: 0 });
		while (this.waiting.size > STATE_REFLECT_QUEUE_MAX) {
			const oldest = this.waiting.keys().next().value;
			if (oldest === undefined) break;
			this.waiting.delete(oldest);
			this.log(`[substrate] state reflect dropped ${oldest} — queue full\n`);
		}
	}

	/** Offer the waiting documents oldest first. A retryable outcome for one document does not block the rest: a 409 lookup/deletion stall is per-document, not plane-wide busy. Never throws. */
	async flush(): Promise<void> {
		for (const [name, entry] of [...this.waiting]) {
			if (this.waiting.get(name) !== entry) continue;
			let reason: string;
			let retry = false;
			try {
				const outcome = await this.ingest(entry.doc);
				if (outcome.ok) {
					if (this.waiting.get(name) === entry) this.waiting.delete(name);
					continue;
				}
				reason = outcome.reason;
				retry = outcome.retryable === true;
			} catch (cause) {
				reason = cause instanceof Error ? cause.name : "error";
			}
			entry.attempts += 1;
			const kept = retry && entry.attempts < STATE_REFLECT_MAX_ATTEMPTS;
			if (!kept && this.waiting.get(name) === entry) this.waiting.delete(name);
			this.log(`[substrate] state reflect ${kept ? "waiting" : "failed"} ${name} — ${reason}\n`);
			// Keep going: one document's retryable stall (lookup/deletion per-document) must not starve the rest.
		}
	}
}
