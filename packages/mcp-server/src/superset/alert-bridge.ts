/**
 * The Superset alert bridge (v1.19 phase 133, XFD-48): one webhook delivery of a fired alert becomes one `fabric.alert.superset.fired`
 * event. The event is numbers only. The alert's name, text, description and link stay here, because a chart title or a query
 * result can quote what an agent wrote.
 *
 * Superset sends no delivery id and retries a 5xx up to five times with the same body, over about two and a half minutes. So the
 * same body inside {@link REPEAT_WINDOW_MS} is the same alert: it is answered and not published again. The dedupe key is the
 * body digest alone, with no time bucket, so a retry after a restart, whenever in the window it lands, maps to the same key.
 */
import { createHash } from "node:crypto";
import type { NatsPlane } from "../planes/nats.ts";

export const SUPERSET_ALERT_SUBJECT = "fabric.alert.superset.fired";
/** Longer than Superset's whole retry run, shorter than the shortest alert schedule worth having. */
export const REPEAT_WINDOW_MS = 5 * 60_000;
/** Distinct deliveries remembered at once; past it the oldest is forgotten and the broker's own window still applies. */
const MAX_REMEMBERED = 1_000;

export type SupersetAlertPayload = { alerts: 1; chart_id: number | null; dashboard_id: number | null };

/** `not-published` means Superset should send it again; every other outcome is final. */
export type SupersetAlertOutcome = "published" | "repeat" | "malformed" | "nats-off" | "not-published";

const idOf = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null);

/** The event for one delivery, or null when the body is not a Superset notification. */
export function supersetAlertPayload(body: string): SupersetAlertPayload | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(body);
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || !("name" in parsed) || typeof parsed.name !== "string" || !("header" in parsed)) return null;
	const { header } = parsed;
	if (typeof header !== "object" || header === null) return null;
	return { alerts: 1, chart_id: "chart_id" in header ? idOf(header.chart_id) : null, dashboard_id: "dashboard_id" in header ? idOf(header.dashboard_id) : null };
}

export class SupersetAlertBridge {
	/** Deliveries seen in the window, by body digest: when first seen, and the publish in flight or done. */
	private readonly seen = new Map<string, { atMs: number; sent: Promise<boolean> }>();

	constructor(
		private readonly plane: () => Pick<NatsPlane, "publish"> | null,
		private readonly now: () => number = Date.now,
	) {}

	/** Handles one delivery. Never rejects. */
	async deliver(body: string): Promise<SupersetAlertOutcome> {
		const payload = supersetAlertPayload(body);
		if (payload === null) return "malformed";
		const plane = this.plane();
		if (plane === null) return "nats-off";
		const atMs = this.now();
		for (const [digest, entry] of [...this.seen]) if (atMs - entry.atMs >= REPEAT_WINDOW_MS) this.seen.delete(digest);
		// Past the cap, forget only the oldest entries, not every entry.
		while (this.seen.size > MAX_REMEMBERED) {
			const oldest = this.seen.keys().next().value;
			if (oldest === undefined) break;
			this.seen.delete(oldest);
		}

		const digest = createHash("sha256").update(body).digest("hex");
		const earlier = this.seen.get(digest);
		// Two deliveries at once share one publish; a delivery after a failed one tries again under the same key.
		if (earlier !== undefined) {
			if (await earlier.sent) return "repeat";
			// Another delivery that awaited the same failure may already have started the retry: reuse it, do not publish again.
			const current = this.seen.get(digest);
			if (current !== undefined && current !== earlier) return (await current.sent) ? "repeat" : "not-published";
		}
		const firstMs = earlier?.atMs ?? atMs;
		// The key carries the window of the first delivery of this alert: retries of a failed
		// publish reuse it, but a genuinely new identical alert a window later gets a new key
		// the broker cannot drop as a duplicate of the old one.
		const sent = plane.publish(SUPERSET_ALERT_SUBJECT, payload, { dedupeKey: `superset-alert:${digest.slice(0, 32)}:${Math.floor(firstMs / REPEAT_WINDOW_MS)}` }).then(
			(result) => result.ok,
			() => false,
		);
		this.seen.set(digest, { atMs: firstMs, sent });
		// The window restarts on a successful publish, not on the first (possibly failed) attempt:
		// a retry that lands at the window edge is a fresh delivery, so the next retry of it is still a repeat.
		void sent.then((ok) => {
			if (ok && this.seen.get(digest)?.sent === sent) this.seen.set(digest, { atMs: this.now(), sent });
		});
		return (await sent) ? "published" : "not-published";
	}
}
