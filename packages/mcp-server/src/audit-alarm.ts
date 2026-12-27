/**
 * The fail-open audit alarm (FR-24b): a fail-open call whose audit record could not be written still
 * proceeds — that posture is deliberate (a read must not stop on an unwritable audit file) — but it
 * no longer proceeds *silently*. The first unwritten record in a window raises an alarm: a stderr
 * line for the operator journal and, when the fabric outbox is wired, a
 * `fabric.alert.audit.unwritten` alert through it. Further unwritten records inside the window are
 * counted, not alarmed one by one — an audit outage would otherwise flood the outbox at call rate —
 * and the count rides the next window's alarm, so the size of the unaudited span is never lost.
 *
 * With this, every audit class has a failure posture: fail-closed calls are refused, fail-open calls
 * are alarmed. No class proceeds unaudited and unremarked.
 */
import type { OutboxMessage } from "./fabric-outbox.ts";

/** One unwritten audit record, as the audit path reports it to the alarm. Counts and names only. */
export interface AuditUnwrittenInfo {
	tool: string;
	surface: string;
}

/** The default alarm window: at most one fabric alert per ten minutes, however long the outage. */
export const AUDIT_ALARM_WINDOW_MS = 600_000;

export interface AuditAlarm {
	/** Report one unwritten record. Never throws; the call it belongs to has already proceeded. */
	report(info: AuditUnwrittenInfo): void;
}

/**
 * Build the alarm over an outbox enqueue (null when the fabric dataplane is off: the stderr line
 * still fires, so the failure is alarmed in the operator journal either way). An enqueue failure,
 * synchronous or not, is swallowed — the alarm must not become a second failure on the call path —
 * and the window still advances, so a dead outbox is retried at window rate, not call rate. The
 * failed alert's count is kept: that record and the ones it carried ride the next window's alarm.
 */
export function createAuditUnwrittenAlarm(deps: {
	enqueue: ((message: OutboxMessage) => Promise<boolean> | boolean) | null;
	now?: () => number;
	windowMs?: number;
	stderr?: (line: string) => void;
}): AuditAlarm {
	const now = deps.now ?? (() => Date.now());
	const windowMs = deps.windowMs ?? AUDIT_ALARM_WINDOW_MS;
	const stderr = deps.stderr ?? ((line: string) => process.stderr.write(line));
	let windowStart: number | null = null;
	let suppressed = 0;
	return {
		report(info: AuditUnwrittenInfo): void {
			const at = now();
			if (windowStart !== null && at - windowStart < windowMs) {
				suppressed += 1;
				return;
			}
			const carried = suppressed;
			windowStart = at;
			suppressed = 0;
			// The tool name comes from the request: JSON-encode it so control characters cannot forge journal lines.
			stderr(`[substrate] audit record unwritten for ${JSON.stringify(info.tool)} (${info.surface}) — the call proceeded fail-open; alarm raised${carried > 0 ? `, ${carried} further unwritten record(s) since the last alarm` : ""}\n`);
			if (deps.enqueue !== null) {
				const message: OutboxMessage = {
					dedupeKey: `audit-unwritten:${Math.floor(at / windowMs)}`,
					subject: "fabric.alert.audit.unwritten",
					payload: { tool: info.tool, surface: info.surface, suppressed_since_last: carried, window_ms: windowMs },
				};
				// A failed enqueue (a rejection, or a throw before any promise exists) gives its count back:
				// this record and the ones it carried ride the next alarm instead of being dropped.
				const restore = () => {
					suppressed += carried + 1;
				};
				try {
					// Promise.resolve: an enqueue that returns synchronously (a bun:sqlite transaction) has no .catch of its own.
					void Promise.resolve(deps.enqueue(message)).catch(restore);
				} catch {
					restore();
				}
			}
		},
	};
}
