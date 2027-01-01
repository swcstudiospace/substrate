/** Accepted memory audit events, on time and late: the ledger's proof that an entry was attested. */
import { type FeatureDeps, WALK_MAX, walkLedger, writerOf } from "../../engine/types.ts";

class TruncatedRead extends Error {}

/**
 * Entry id to audit event id, for writes audited around `[from, to]` and every late attestation since `from`. An event a
 * client door stamped as its own is not the server's audit. Throws when a read is cut short, so absence is never guessed.
 */
export async function auditedEntries(deps: Pick<FeatureDeps, "ledger">, from: string, to: string, max: number = WALK_MAX): Promise<Map<string, string>> {
	const entries = new Map<string, string>();
	const since = new Date(Date.parse(from) - 60_000).toISOString();
	const until = new Date(Date.parse(to) + 3_600_000).toISOString();
	const filters = [
		{ kind: "note" as const, since, until },
		{ kind: "warning" as const, since, until },
		{ action: "planes.attestation.recorded", since },
	];
	for (const filter of filters) {
		let read = 0;
		for await (const event of walkLedger(deps, filter, max)) {
			read += 1;
			const writer = writerOf(event);
			const id = event.payload["entry_id"];
			if ((writer === null || writer === "server") && event.payload["outcome"] === "accepted" && typeof id === "string") entries.set(id, event.id);
		}
		if (read >= max) throw new TruncatedRead("the ledger read is truncated");
	}
	return entries;
}

/**
 * {@link auditedEntries} for rows ordered by creation. A span too busy to read whole is halved; a single row's own window
 * is read to its end, so a busy ledger slows a page down and never stalls it.
 */
export async function auditedRows(deps: Pick<FeatureDeps, "ledger">, rows: readonly { readonly id: string; readonly at: string }[]): Promise<Map<string, string>> {
	const first = rows[0];
	const last = rows.at(-1);
	if (first === undefined || last === undefined) return new Map();
	try {
		return await auditedEntries(deps, first.at, last.at, rows.length === 1 ? Number.POSITIVE_INFINITY : WALK_MAX);
	} catch (cause) {
		if (!(cause instanceof TruncatedRead)) throw cause;
	}
	const half = Math.ceil(rows.length / 2);
	return new Map([...(await auditedRows(deps, rows.slice(0, half))), ...(await auditedRows(deps, rows.slice(half)))]);
}
