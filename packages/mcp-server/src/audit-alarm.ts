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

/** The longest tool name an alarm carries. Tool names come from the request; an oversized one is cut, not copied into every alert. */
export const AUDIT_ALARM_TOOL_MAX = 128;

/** A request-derived name as the alarm carries it: control characters and lone surrogates replaced and the length bounded. */
function boundedTool(tool: string): string {
	// Walk code points, not UTF-16 units: a paired surrogate stays one character, and the cut never splits one.
	// A lone surrogate (a JSON `\ud800` escape in the request) is replaced, since jsonb would refuse it.
	let clean = "";
	let count = 0;
	for (const char of tool) {
		if (count === AUDIT_ALARM_TOOL_MAX) return `${clean}…`;
		const code = char.codePointAt(0) ?? 0;
		clean += code < 0x20 || (code >= 0x7f && code <= 0x9f) || (code >= 0xd800 && code <= 0xdfff) ? "?" : char;
		count += 1;
	}
	return clean;
}

export interface AuditAlarm {
	/** Report one unwritten record. Never throws; the call it belongs to has already proceeded. */
	report(info: AuditUnwrittenInfo): void;
}

/**
 * Build the alarm over an outbox enqueue (null when the fabric dataplane is off, and an enqueue that
 * returns null when the outbox is not wired at report time: either way the stderr line still fires and
 * says the fabric alert was not sent, so the failure is alarmed in the operator journal). An enqueue
 * failure — a throw, a rejection, or a false (the outbox refused the message) — is swallowed, since the
 * alarm must not become a second failure on the call path, and the window still advances, so a dead
 * outbox is retried at window rate, not call rate. The failed alert's count is kept: while its window
 * is still current, that record and the ones it carried ride the next window's alarm; a failure that
 * lands after a later window began is journalled against its own window instead of being folded into
 * a later one.
 */
export function createAuditUnwrittenAlarm(deps: {
	enqueue: ((message: OutboxMessage) => Promise<boolean> | boolean | null) | null;
	now?: () => number;
	windowMs?: number;
	stderr?: (line: string) => void;
}): AuditAlarm {
	const now = deps.now ?? (() => Date.now());
	const windowMs = deps.windowMs ?? AUDIT_ALARM_WINDOW_MS;
	const sink = deps.stderr ?? ((line: string) => process.stderr.write(line));
	// The journal sink is guarded too: a throwing stderr must not escape report() onto the call path,
	// nor surface as an unhandled rejection from the enqueue failure handler.
	const stderr = (line: string): void => {
		try {
			sink(line);
		} catch {
			// The journal is unwritable; the alarm has nothing further to fall back to.
		}
	};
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
			const tool = boundedTool(info.tool);
			const surface = boundedTool(info.surface);
			let fabric = "; fabric dataplane off, no fabric alert sent";
			if (deps.enqueue !== null) {
				fabric = "";
				const message: OutboxMessage = {
					dedupeKey: `audit-unwritten:${Math.floor(at / windowMs)}`,
					subject: "fabric.alert.audit.unwritten",
					payload: { tool, surface, suppressed_since_last: carried, window_ms: windowMs },
				};
				// A failed enqueue gives its count back, tied to the window that raised it: while that window is
				// current the count rides the next alarm; once a later window has begun it is journalled as its own.
				const restore = () => {
					if (windowStart === at) {
						suppressed += carried + 1;
						return;
					}
					stderr(`[substrate] fabric audit alarm for the window opened at ${new Date(at).toISOString()} was not delivered; ${carried + 1} unwritten record(s) from that window are absent from the fabric\n`);
				};
				try {
					const result = deps.enqueue(message);
					if (result === null) fabric = "; fabric outbox not wired, no fabric alert sent";
					// Promise.resolve: an enqueue that returns synchronously (a bun:sqlite transaction) has no .then of its own.
					else
						void Promise.resolve(result).then((sent) => {
							if (!sent) restore();
						}, restore);
				} catch {
					restore();
				}
			}
			// The tool and surface names come from the request: JSON-encode them so control characters cannot forge journal lines.
			stderr(`[substrate] audit record unwritten for ${JSON.stringify(tool)} (${JSON.stringify(surface)}) — the call proceeded fail-open; alarm raised${carried > 0 ? `, ${carried} further unwritten record(s) since the last alarm` : ""}${fabric}\n`);
		},
	};
}
