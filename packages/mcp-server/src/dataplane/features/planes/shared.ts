/** Helpers the planes features share. */
import { createHash } from "node:crypto";
import type { EventInput, Surface } from "../../../types.ts";
import type { Actor, FeatureId, FeatureRecord, Outcome, ServerContext } from "../../engine/types.ts";

/**
 * Records under this prefix are a feature's own samples (runs, pages, measurements). The engine stores state only with a
 * move, so what a feature learns without moving its record is kept as further records under the same feature.
 */
export const SAMPLE = "~";

export const isSample = (record: Pick<FeatureRecord, "key">): boolean => record.key.startsWith(SAMPLE);

/** Every surface reads the records; only an operator sees the samples behind them. */
export const sharedRead = (actor: Actor, record: FeatureRecord): boolean => actor.isOperator || !isSample(record);

export const operatorRead = (actor: Actor): boolean => actor.isOperator;

export const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/** A record key part of bounded length: the text itself, or its digest. */
export const keyPart = (text: string): string => (text.length <= 180 ? text : sha(text));

/** The newest records of a key prefix, newest first. */
export function newest<D>(context: Pick<ServerContext, "features">, feature: FeatureId, keyPrefix: string, limit = 1): Promise<FeatureRecord<D>[]> {
	return context.features.list<D>(feature, { keyPrefix, limit });
}

/** Every record of a key prefix, newest first; the caller stops when it has read far enough back. */
export async function* newestFirst<D>(context: Pick<ServerContext, "features">, feature: FeatureId, keyPrefix: string): AsyncGenerator<FeatureRecord<D>> {
	let after: FeatureRecord<D> | undefined;
	for (;;) {
		const page: FeatureRecord<D>[] = await context.features.list<D>(feature, { keyPrefix, limit: 500, ...(after === undefined ? {} : { after }) });
		yield* page;
		if (page.length < 500) return;
		after = page.at(-1);
	}
}

/** The record a successful call returned; throws the refusal, so a sweep run counts it. */
export function stored<D>(outcome: Outcome<D>): FeatureRecord<D> {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome.record;
}

/** Runs `fn` for each item; one failing item does not stop the others, and the first failure is thrown at the end. */
export async function eachIsolated<T>(items: AsyncIterable<T> | Iterable<T>, fn: (item: T) => Promise<unknown>): Promise<void> {
	let failure: unknown;
	for await (const item of items) {
		try {
			await fn(item);
		} catch (cause) {
			failure ??= cause;
		}
	}
	if (failure !== undefined) throw failure;
}

/** Appends one server-composed event; throws when the ledger neither stored nor buffered it. */
export async function appendServer(context: Pick<ServerContext, "deps">, input: Omit<EventInput, "surface"> & { readonly surface?: Surface }): Promise<string> {
	const result = await context.deps.substrate.emit({ surface: "substrate", ...input }, { writer: "server" });
	if (!result.stored && result.buffered !== true) throw new Error(result.error ?? "the ledger did not store the event");
	return result.event.id;
}

/** An integer count from a database value. */
export const int = (value: unknown): number => {
	const n = Number(value);
	if (!Number.isFinite(n)) throw new Error("not a count");
	return n;
};

export const iso = (value: unknown): string => new Date(value instanceof Date || typeof value === "number" ? value : String(value)).toISOString();
