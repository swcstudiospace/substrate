/**
 * The per-(surface, session) context window: the items it holds and the store that keeps them.
 */
import type { Surface } from "../types.ts";

/** Item kinds in assembly priority order: the earlier kind is kept first when the budget is short. */
export const ITEM_KINDS = ["pinned", "steering", "recall", "output"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export interface ContextItem {
	id: string;
	kind: ItemKind;
	/** Redacted before it was stored. */
	text: string;
	/** Epoch milliseconds of the append. */
	at: number;
	/** The text was cut to the item bound. */
	truncated: boolean;
}

export interface Scope {
	surface: Surface;
	sessionId: string;
}

export type AppendOutcome = "stored" | "duplicate";

/**
 * A window is addressed by surface and session id together, so the same session id under two surfaces names two
 * windows. Both methods throw when the backing store cannot answer; the caller reports a degraded window.
 */
export interface ContextStore {
	append(scope: Scope, item: ContextItem): Promise<AppendOutcome>;
	/** Items grouped by kind in {@link ITEM_KINDS} order, each kind oldest first. */
	read(scope: Scope): Promise<ContextItem[]>;
	/** Deletes the named items of one window, so each can be appended again; the number removed. */
	remove(scope: Scope, ids: readonly string[]): Promise<number>;
}
