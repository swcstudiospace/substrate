/**
 * The server's own feed into the context window (CDP-160-04): receipt summaries, recall results and delivered steering
 * directives. Derived writes: nothing here blocks or fails the request that produced them, and past `capacity` appends
 * in flight the rest are dropped and counted. With the window off or unconfigured nothing is built or written.
 */
import { isSurfaceName } from "../repo-scope.ts";
import { isGuestSurface, type Surface } from "../types.ts";
import { APPEND_INPUT, contextWindowFor, type ContextWindow } from "./tool.ts";
import type { SubstrateConfig } from "../config.ts";
import type { ItemKind } from "./types.ts";

export const FEED_CAPACITY = 500;

export interface FedItem {
	/** A repeat of one key in a session is ignored. Default: a hash of kind and text. Not named `id`, so a hit's own id is never taken. */
	key?: string;
	text: string;
}

export class WindowFeed {
	private readonly inflight = new Set<Promise<void>>();
	private lost = 0;

	constructor(
		private readonly config: SubstrateConfig,
		private readonly capacity = FEED_CAPACITY,
	) {}

	/** False while there is no window to write to. */
	get on(): boolean {
		return contextWindowFor(this.config).backingStore() !== null;
	}

	/** Appends the items to the window of `(surface, sessionId)`. A guest has no window; an unusable session id is skipped. */
	add(surface: string | null, sessionId: unknown, kind: Exclude<ItemKind, "pinned">, items: readonly FedItem[]): void {
		if (!this.on || !isSurfaceName(surface) || isGuestSurface(surface)) return;
		for (const { key, text } of items) {
			const input = APPEND_INPUT.safeParse({ session_id: sessionId, kind, text, id: key });
			if (input.success) this.send(surface, input.data);
		}
	}

	/** Appends not stored: the queue was full or the store did not answer. */
	dropped(): number {
		return this.lost;
	}

	/** Resolves once the appends started so far have settled. */
	async idle(): Promise<void> {
		await Promise.all(this.inflight);
	}

	private send(surface: Surface, input: Parameters<ContextWindow["append"]>[1]): void {
		if (this.inflight.size >= this.capacity) {
			this.lost += 1;
			return;
		}
		const run: Promise<void> = contextWindowFor(this.config)
			.append(surface, input)
			.then(
				(result) => {
					if (!result.ok || result.degraded) this.lost += 1;
				},
				() => {
					this.lost += 1;
				},
			)
			.finally(() => this.inflight.delete(run));
		this.inflight.add(run);
	}
}
