/**
 * Token-budgeted assembly of a context window. Pure and deterministic: the same items and budget give the
 * same answer.
 */
import { ITEM_KINDS, type ContextItem, type ItemKind } from "./types.ts";

/** Characters per token of the estimate. No tokenizer is loaded, so every count is an estimate. */
const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
	return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export interface AssembledItem {
	id: string;
	kind: ItemKind;
	text: string;
	at: number;
	truncated: boolean;
	tokens: number;
}

export interface DroppedItem {
	id: string;
	kind: ItemKind;
	tokens: number;
	/** `over-budget`: larger than the whole budget. `budget`: it did not fit what higher priority left. */
	reason: "budget" | "over-budget";
}

export interface Assembly {
	items: AssembledItem[];
	dropped: DroppedItem[];
	used_tokens: number;
	budget_tokens: number;
	/** Token counts are estimated from character length. */
	estimated: true;
}

/**
 * Fills the budget kind by kind in {@link ITEM_KINDS} order, newest first within a kind, and returns each
 * kind oldest first. Recent output stays contiguous: once one output does not fit, every older one is
 * dropped too. `items` holds each kind oldest first.
 */
export function assemble(items: readonly ContextItem[], budgetTokens: number): Assembly {
	const kept: AssembledItem[] = [];
	const dropped: DroppedItem[] = [];
	let used = 0;
	for (const kind of ITEM_KINDS) {
		const chosen: AssembledItem[] = [];
		let cut = false;
		for (let i = items.length - 1; i >= 0; i--) {
			const item = items[i];
			if (item === undefined || item.kind !== kind) continue;
			const tokens = estimateTokens(item.text);
			if (!cut && used + tokens <= budgetTokens) {
				used += tokens;
				chosen.push({ id: item.id, kind, text: item.text, at: item.at, truncated: item.truncated, tokens });
				continue;
			}
			if (kind === "output") cut = true;
			dropped.push({ id: item.id, kind, tokens, reason: tokens > budgetTokens ? "over-budget" : "budget" });
		}
		for (let i = chosen.length - 1; i >= 0; i--) kept.push(chosen[i] as AssembledItem);
	}
	return { items: kept, dropped, used_tokens: used, budget_tokens: budgetTokens, estimated: true };
}
