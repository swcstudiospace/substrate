/**
 * The `live-steering` product's event current (ADR 0037): one note on the fabric when a directive is queued, so a consumer
 * reacts to it instead of polling the inbox. It carries ids and closed codes only, never the directive's text or who the
 * principal is; a consumer that needs those reads them through the steering routes, which check its right to them.
 */
import type { OutboxMessage } from "../fabric-outbox.ts";
import type { SteeringRecord } from "./steering.ts";

export const STEERING_QUEUED_SUBJECT = "fabric.steering.directive.queued";

/** The outbox note for a queued directive. One dedupe key per directive, so a replayed queue publishes once. */
export function steeringQueuedMessage({ directive, queuedAtMs }: SteeringRecord): OutboxMessage {
	return {
		dedupeKey: `steering-queued:${directive.id}`,
		subject: STEERING_QUEUED_SUBJECT,
		payload: {
			directive_id: directive.id,
			session_id: directive.targetSessionId,
			action: directive.action,
			priority: directive.priority,
			author_kind: directive.author.kind,
			queued_at_ms: queuedAtMs,
		},
	};
}
