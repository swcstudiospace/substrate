/**
 * STATE reflect documents waiting for the docs plane. A planning pass only rebuilds a page that changed, so a document
 * the plane could not take yet (a `retryable` outcome) is kept here and offered again on a later pass. Bounded in size
 * and attempts, and every drop is logged: delayed, or reported, never silently lost. In memory only: a restart forgets
 * it, and the page is offered again when it next changes.
 */
import { createHash } from "node:crypto";
import { documentName } from "./planes/lightrag.ts";
import type { StateIngestOutcome, StateReflectDocument } from "./state-ingest.ts";

/**
 * The document name one page's reflect copy is stored under. The flattened key alone is not an identity (`a/b` and
 * `a__b` read the same), so a digest of the key follows it: a 409 can then only ever replace this page's copy.
 */
export function stateReflectDocumentName(pageKey: string): string {
	const digest = createHash("sha256").update(pageKey).digest("hex").slice(0, 16);
	return `state-reflect:${documentName(pageKey)}:${digest}`;
}

/** The most documents held; the oldest goes first. */
export const STATE_REFLECT_QUEUE_MAX = 256;
/** The most times one document is offered. */
export const STATE_REFLECT_MAX_ATTEMPTS = 30;
/** The least time between two offers of one document, so a burst of planning passes cannot use up its attempts. */
export const STATE_REFLECT_RETRY_MS = 60_000;

interface Waiting {
	doc: StateReflectDocument;
	attempts: number;
	/** Epoch ms before which it is not offered again. */
	notBefore: number;
}

export class StateReflectQueue {
	private readonly waiting = new Map<string, Waiting>();

	constructor(
		private readonly ingest: (doc: StateReflectDocument) => Promise<StateIngestOutcome>,
		private readonly log: (line: string) => void,
		private readonly now: () => number = Date.now,
	) {}

	get size(): number {
		return this.waiting.size;
	}

	/**
	 * Queue `doc`; it replaces the one waiting under its name. The retry gap stands, because it protects the plane;
	 * the attempts start again only when the content changed.
	 */
	add(doc: StateReflectDocument): void {
		const held = this.waiting.get(doc.name);
		const attempts = held !== undefined && held.doc.content === doc.content ? held.attempts : 0;
		this.waiting.set(doc.name, { doc, attempts, notBefore: held?.notBefore ?? 0 });
		while (this.waiting.size > STATE_REFLECT_QUEUE_MAX) {
			const oldest = this.waiting.keys().next().value;
			if (oldest === undefined) break;
			this.waiting.delete(oldest);
			this.log(`[substrate] state reflect dropped ${oneLine(oldest)} — queue full\n`);
		}
	}

	/**
	 * Offer the due documents oldest first. A busy pipeline ends the pass, since it is busy for every document; a
	 * stall on one document (old copy not gone yet) does not hold up the rest. Never throws. True when nothing is
	 * left waiting and nothing was given up in this pass.
	 */
	async flush(): Promise<boolean> {
		let complete = true;
		for (const [name, entry] of [...this.waiting]) {
			if (this.waiting.get(name) !== entry || this.now() < entry.notBefore) continue;
			let reason: string;
			let retry = false;
			let busy = false;
			try {
				const outcome = await this.ingest(entry.doc);
				if (outcome.ok) {
					if (this.waiting.get(name) === entry) this.waiting.delete(name);
					continue;
				}
				reason = outcome.reason;
				retry = outcome.retryable === true;
				busy = outcome.busy === true;
			} catch (cause) {
				reason = cause instanceof Error ? cause.name : "error";
			}
			// A newer version arrived while this one was in flight: its result says nothing about that one.
			if (this.waiting.get(name) !== entry) {
				if (busy) return false;
				continue;
			}
			entry.attempts += 1;
			entry.notBefore = this.now() + STATE_REFLECT_RETRY_MS;
			const kept = retry && entry.attempts < STATE_REFLECT_MAX_ATTEMPTS;
			if (!kept) {
				this.waiting.delete(name);
				complete = false;
			}
			this.log(`[substrate] state reflect ${kept ? "waiting" : "failed"} ${oneLine(name)} — ${oneLine(reason)}\n`);
			if (busy) return false;
		}
		return complete && this.waiting.size === 0;
	}
}

/** Names come from paths and reasons from the plane: neither may start a log line of its own. */
function oneLine(text: string): string {
	return text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ");
}
