import { createHash } from "node:crypto";
import { z } from "zod";
import type { Surface, SubstrateEvent } from "../../../types.ts";
import { walkLedger, writerOf, type FeatureDeps, type ServerContext } from "../../engine/types.ts";

export const sessionIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
export const digestSchema = z.string().regex(/^(sha256:)?[0-9a-f]{64}$/);
export const textSchema = z.string().min(1).max(2000);
export const surfaceSchema = z.string().min(1).max(64);

export function sha256(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

/** A record key from an idempotency tuple: a readable head plus the digest of the whole tuple. */
export function keyOf(head: string, ...rest: readonly (string | number)[]): string {
	return `${head.slice(0, 180)}:${sha256(JSON.stringify([head, ...rest]))}`;
}

export function isoIn(now: Date, seconds: number): string {
	return new Date(now.getTime() + seconds * 1000).toISOString();
}

export function passed(deadline: string, now: Date): boolean {
	return now.getTime() >= Date.parse(deadline);
}

/** A daemon observation: a `note` event whose `payload.action` names what was seen. */
export function actionOf(event: SubstrateEvent): string | null {
	const action = event.action ?? event.payload["action"];
	return typeof action === "string" ? action : null;
}

export interface ObservationFilter {
	readonly session_id: string;
	readonly actions: readonly string[];
	/** Only events the server stamped with this writer count: the daemon that owns the record. */
	readonly writer?: Surface;
	readonly since?: string;
}

/** Stored observations of one session, newest first. Throws when the ledger does not answer. */
export async function observations(deps: FeatureDeps, filter: ObservationFilter): Promise<SubstrateEvent[]> {
	const found: SubstrateEvent[] = [];
	const events = walkLedger(deps, {
		session_id: filter.session_id,
		kind: "note",
		...(filter.writer === undefined ? {} : { surface: filter.writer }),
		...(filter.since === undefined ? {} : { since: filter.since }),
	});
	for await (const event of events) {
		const action = actionOf(event);
		if (action === null || !filter.actions.includes(action)) continue;
		if (filter.writer === undefined || writerOf(event) === filter.writer) found.push(event);
	}
	return found;
}

/** Moves every listed record the deadline test picks, as the server; guards still apply. */
export async function sweepDue<D>(
	context: ServerContext,
	feature: `CF-REALM-${string}`,
	state: string | readonly string[],
	action: string,
	due: (data: D, now: Date) => boolean,
	input?: unknown,
): Promise<void> {
	const now = context.deps.now();
	for (const record of await context.features.list<D>(feature, { state, limit: 500 })) {
		if (due(record.data, now)) await context.features.act(feature, record.key, action, input);
	}
}
