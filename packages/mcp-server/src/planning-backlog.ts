/**
 * Which pending `.planning/` pages one refresh pass sends.
 *
 * The docs plane refuses a whole ingest call when any page in it fails a gate, and a refused page stays pending. Taking
 * the pending pages in scan order let refused ones hold the head of the queue for good: every pass sent them again and the
 * rest of the backlog never got a turn. A selection keeps the pass moving:
 *
 * - each page goes through the ingest gates before it is batched, so a refused page never takes its batch down with it,
 *   and the verdict is remembered until the page's content changes;
 * - a page the plane failed (a timeout, an outage) goes behind the pages that have failed less often, until its content
 *   changes, so an edited STATE.md is not held back by what happened to an earlier version of it;
 * - among pages with the same history, the urgent ones go first.
 *
 * The memory is the process's own: a restart forgets it and the first pass gates again, which costs time and nothing else.
 */
import { createHash } from "node:crypto";
import type { PlanningPage } from "./docs-ingest.ts";
import { planningPageKey } from "./planning-hash-store.ts";

/** Pages gated between yields, so a long run of refusals never holds the event loop. */
const GATE_YIELD_EVERY = 64;

export interface PlanningSelectionRules {
	/** Most pages one selection returns. */
	limit: number;
	/** Most pages one selection puts through the gates; the rest wait for the next pass. */
	maxGated: number;
	/** The reason the plane would refuse this page, or undefined when it may be sent. */
	gate(page: PlanningPage): string | undefined;
	/** Whether this page goes ahead of others with the same failure history. */
	urgent(page: PlanningPage): boolean;
}

export interface PlanningSelection {
	/** The pages to send, in send order. */
	selected: PlanningPage[];
	/** Keys the gates refused for the first time at their current content. */
	newlyRefused: ReadonlySet<string>;
	/** The first-time refusals counted by reason. */
	newRefusalReasons: ReadonlyMap<string, number>;
	/** Pending pages held back because the gates refused their current content, the new ones included. */
	refused: number;
	/** Pending pages neither refused nor selected. */
	waiting: number;
}

function contentKey(page: PlanningPage): string {
	return createHash("sha256").update(page.body).digest("hex");
}

export class PlanningBacklog {
	/** Page key -> hash of the content the gates refused. */
	readonly #refused = new Map<string, string>();
	/** Page key -> the content the plane failed and in how many consecutive passes. */
	readonly #failures = new Map<string, { content: string; count: number }>();

	/** The pages of `pending` this pass sends. Entries for pages that are no longer pending are forgotten. */
	async select(pending: readonly PlanningPage[], rules: PlanningSelectionRules): Promise<PlanningSelection> {
		const keyed = pending.map((page) => ({ page, key: planningPageKey(page.checkout, page.path) }));
		this.#forgetAllBut(new Set(keyed.map((entry) => entry.key)));
		const ordered = keyed
			.map((entry) => ({ ...entry, failures: this.#failureCount(entry.key, entry.page), rank: rules.urgent(entry.page) ? 0 : 1 }))
			.sort((a, b) => a.failures - b.failures || a.rank - b.rank);

		const selected: PlanningPage[] = [];
		const newlyRefused = new Set<string>();
		const newRefusalReasons = new Map<string, number>();
		let refused = 0;
		let waiting = 0;
		let gated = 0;
		for (const { page, key } of ordered) {
			const known = this.#refused.get(key);
			if (known !== undefined && known === contentKey(page)) {
				refused++;
				continue;
			}
			if (selected.length >= rules.limit || gated >= rules.maxGated) {
				waiting++;
				continue;
			}
			if (++gated % GATE_YIELD_EVERY === 0) await new Promise<void>((resolve) => setImmediate(resolve));
			const reason = rules.gate(page);
			if (reason === undefined) {
				this.#refused.delete(key);
				selected.push(page);
				continue;
			}
			this.#refused.set(key, contentKey(page));
			newlyRefused.add(key);
			newRefusalReasons.set(reason, (newRefusalReasons.get(reason) ?? 0) + 1);
			refused++;
		}
		return { selected, newlyRefused, newRefusalReasons, refused, waiting };
	}

	/** The plane took this page. */
	stored(page: PlanningPage): void {
		this.#failures.delete(planningPageKey(page.checkout, page.path));
	}

	/** The plane failed this page: it goes behind the pages that have failed less often. */
	failed(page: PlanningPage): void {
		const key = planningPageKey(page.checkout, page.path);
		this.#failures.set(key, { content: contentKey(page), count: this.#failureCount(key, page) + 1 });
	}

	/** How often the plane has failed this page as it stands. */
	#failureCount(key: string, page: PlanningPage): number {
		const failure = this.#failures.get(key);
		return failure !== undefined && failure.content === contentKey(page) ? failure.count : 0;
	}

	#forgetAllBut(keys: ReadonlySet<string>): void {
		for (const map of [this.#refused, this.#failures]) {
			for (const key of map.keys()) if (!keys.has(key)) map.delete(key);
		}
	}
}
