/**
 * Named locks for invariants that span records (ADR 0033). With a database they are advisory locks on their own small
 * pool, so a holder's store queries never wait for a connection the lock itself has taken; without one they hold within
 * this process only.
 */
import type { SQL } from "bun";
import { AsyncLocalStorage } from "node:async_hooks";

export type Lock = <T>(name: string, fn: () => Promise<T>) => Promise<T>;

export interface Locks {
	readonly lock: Lock;
	close(): Promise<void>;
}

/** The part of a `SQL` pool the locks use. It must not be the store's pool. */
export type LockPool = Pick<SQL, "begin" | "end">;

interface Hold {
	readonly tx: SQL | null;
	readonly names: ReadonlySet<string>;
	/** False once `fn` returned: work it detached holds nothing. */
	open: boolean;
}

/**
 * One holder per name, in turn. A lock taken inside another reuses the outer holder's connection, and a name already
 * held runs at once, so nesting never waits on the pool. Two chains that nest the same names in opposite orders can
 * still wait on each other.
 */
export function createLocks(pool: LockPool | null = null): Locks {
	const turns = new Map<string, Promise<void>>();
	const holding = new AsyncLocalStorage<Hold>();

	const take = (tx: SQL, name: string) => tx`select pg_advisory_xact_lock(hashtextextended(${`dataplane:${name}`}::text, 0))`;

	const under = async <T>(tx: SQL | null, names: ReadonlySet<string>, fn: () => Promise<T>): Promise<T> => {
		const hold: Hold = { tx, names, open: true };
		try {
			return await holding.run(hold, fn);
		} finally {
			hold.open = false;
		}
	};

	/** Waits out this process's earlier holders of `name` first, so one name never occupies two pool connections. */
	const inTurn = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
		const previous = turns.get(name) ?? Promise.resolve();
		const { promise, resolve } = Promise.withResolvers<void>();
		const tail = previous.then(() => promise);
		turns.set(name, tail);
		await previous;
		try {
			return await fn();
		} finally {
			resolve();
			if (turns.get(name) === tail) turns.delete(name);
		}
	};

	const lock: Lock = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
		const current = holding.getStore();
		const outer = current?.open === true ? current : undefined;
		if (outer?.names.has(name) === true) return fn();
		return inTurn(name, async () => {
			if (outer !== undefined) {
				if (outer.tx !== null) await take(outer.tx, name);
				return under(outer.tx, new Set([...outer.names, name]), fn);
			}
			if (pool === null) return under(null, new Set([name]), fn);
			let result: { readonly value: T } | undefined;
			await pool.begin(async (tx: SQL) => {
				await take(tx, name);
				result = { value: await under(tx, new Set([name]), fn) };
			});
			if (result === undefined) throw new Error(`lock ${name}: the transaction ended without running`);
			return result.value;
		});
	};

	return { lock, close: async () => pool?.end() };
}
