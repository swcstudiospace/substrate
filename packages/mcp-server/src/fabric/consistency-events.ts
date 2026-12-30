/**
 * What the phase 132 checks say when something is wrong (XFD-34, XFD-35, XFD-38): one `warning` event per finding, with
 * `payload.action` `consistency.finding`. `EVENT_KINDS` is closed, so this is an action and not a kind.
 *
 * A finding carries names, counts, ids and hashes. Never document text, a URL or an error message.
 *
 * The checks are report-only, so by default the events are part of the report and are written to the journal. With
 * `SUBSTRATE_CONSISTENCY_EVENTS=on` they are appended to the ledger as well.
 */
import type { NoteWriter } from "../cross-layer-reconcile.ts";
import { envFlag } from "../env-flag.ts";

export const CONSISTENCY_ACTION = "consistency.finding";
export const CONSISTENCY_EVENTS_ENV = "SUBSTRATE_CONSISTENCY_EVENTS";
/** Ids or hashes one event names. Its `count` is always exact. */
export const CONSISTENCY_EVENT_KEYS_MAX = 20;

export interface ConsistencyFinding {
	check: "verify" | "triple" | "reconcile" | "parity" | "forget";
	plane: string;
	/** A fixed word: `mismatch`, `diverged`, `failed`, `drift`, `survivor`, `skew`. */
	code: "mismatch" | "diverged" | "failed" | "drift" | "survivor" | "skew";
	count: number;
	/** Entry or document ids. */
	ids?: string[];
	hashes?: string[];
}

export interface ConsistencyEvent {
	surface: "substrate";
	kind: "warning";
	summary: string;
	payload: { action: typeof CONSISTENCY_ACTION; [key: string]: unknown } & ConsistencyFinding;
}

export function consistencyEvent(finding: ConsistencyFinding): ConsistencyEvent {
	const { ids, hashes, ...rest } = finding;
	return {
		surface: "substrate",
		kind: "warning",
		summary: `consistency ${finding.check}: ${finding.plane} ${finding.code} (${finding.count})`,
		payload: {
			action: CONSISTENCY_ACTION,
			...rest,
			...(ids === undefined ? {} : { ids: ids.slice(0, CONSISTENCY_EVENT_KEYS_MAX) }),
			...(hashes === undefined ? {} : { hashes: hashes.slice(0, CONSISTENCY_EVENT_KEYS_MAX) }),
		},
	};
}

export const consistencyEventsOn = (env: Record<string, string | undefined> = process.env): boolean => envFlag(env[CONSISTENCY_EVENTS_ENV]);

/** Appends each event. Returns how many were not stored, so the caller can say so; one failure never stops the rest. */
export async function storeConsistencyEvents(events: readonly ConsistencyEvent[], writer: NoteWriter): Promise<number> {
	let failed = 0;
	for (const event of events) {
		const stored = await writer.emit(event).then((outcome) => outcome.stored, () => false);
		if (!stored) failed += 1;
	}
	return failed;
}

/**
 * Says every event. In text mode each is one line for the journal; in JSON mode they are already part of the report. With a
 * writer they are appended to the ledger too, and one that was not stored is an error of the run, never a silent skip.
 */
export async function publishConsistencyEvents(events: readonly ConsistencyEvent[], writer: NoteWriter | null, json: boolean): Promise<{ stdout: string; stderr: string; failed: number }> {
	const failed = writer === null ? 0 : await storeConsistencyEvents(events, writer);
	return {
		stdout: json ? "" : events.map((event) => `event ${JSON.stringify(event.payload)}\n`).join(""),
		stderr: failed === 0 ? "" : `[consistency] ${failed} of ${events.length} events were not stored in the ledger\n`,
		failed,
	};
}
