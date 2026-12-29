/**
 * The window's bounds, and the in-process store used by tests. Production uses `dragonfly-store.ts`.
 */
import { ITEM_KINDS, type AppendOutcome, type ContextItem, type ContextStore, type ItemKind, type Scope } from "./types.ts";

/** Longest stored item, in characters. A longer one is cut and marked `truncated`. */
export const MAX_ITEM_CHARS = 16_000;
/** Longest text an append accepts at all, so redaction never scans an unbounded input. */
export const MAX_INPUT_CHARS = 200_000;
/** Each kind is bounded on its own, so a burst of output never evicts a pinned item. */
export const KIND_MAXLEN: Readonly<Record<ItemKind, number>> = { pinned: 32, steering: 64, recall: 64, output: 256 };
/** A session's window expires this long after its last append. */
export const WINDOW_TTL_S = 86_400;

interface Session {
	items: Record<ItemKind, ContextItem[]>;
	ids: Set<string>;
	expiresAt: number;
}

export class MemoryContextStore implements ContextStore {
	private readonly sessions = new Map<string, Session>();

	constructor(private readonly now: () => number = Date.now) {}

	async append(scope: Scope, item: ContextItem): Promise<AppendOutcome> {
		const expiresAt = this.now() + WINDOW_TTL_S * 1000;
		let session = this.live(scope);
		if (session === undefined) {
			session = { items: { pinned: [], steering: [], recall: [], output: [] }, ids: new Set(), expiresAt };
			this.sessions.set(key(scope), session);
		}
		session.expiresAt = expiresAt;
		if (session.ids.has(item.id)) return "duplicate";
		session.ids.add(item.id);
		const list = session.items[item.kind];
		list.push(item);
		if (list.length > KIND_MAXLEN[item.kind]) list.shift();
		return "stored";
	}

	async read(scope: Scope): Promise<ContextItem[]> {
		const session = this.live(scope);
		return session === undefined ? [] : ITEM_KINDS.flatMap((kind) => session.items[kind]);
	}

	async remove(scope: Scope, ids: readonly string[]): Promise<number> {
		const session = this.live(scope);
		if (session === undefined) return 0;
		const gone = new Set(ids);
		let removed = 0;
		for (const kind of ITEM_KINDS) {
			const kept = session.items[kind].filter((item) => !gone.has(item.id));
			removed += session.items[kind].length - kept.length;
			session.items[kind] = kept;
		}
		for (const id of gone) session.ids.delete(id);
		return removed;
	}

	private live(scope: Scope): Session | undefined {
		const session = this.sessions.get(key(scope));
		return session !== undefined && session.expiresAt > this.now() ? session : undefined;
	}
}

function key(scope: Scope): string {
	return `${scope.surface}\n${scope.sessionId}`;
}
