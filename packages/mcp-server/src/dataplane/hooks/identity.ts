/**
 * What the server's doors call of the identity surface (CF-IDENTITY-01 to 16). Every helper does nothing while the data
 * plane is off or the surface is not running.
 */
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuditLog } from "@substrate/audit";
import { toolClass } from "../../admission.ts";
import { gateScanText } from "../../event-gate.ts";
import { type EventInput, isGuestSurface, type Surface } from "../../types.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { type ServerContext, writerOf } from "../engine/types.ts";
import type { AuditSink } from "../features/identity/audit-gaps.ts";
import { elevationAllows, IDENTITY, meter, storedInIndex } from "../features/identity/index.ts";
import type { RefusedCall, Throttle } from "../features/identity/lockout.ts";
import type { Metered } from "../features/identity/tenants.ts";

export function identityContext(engine: FeatureEngine | null | undefined): ServerContext | null {
	return engine?.runs("identity") === true ? engine.serverContext() : null;
}

/** CF-IDENTITY-16's late records, written to and found in the audit chain. */
export function identityAuditSink(audit: Pick<AuditLog, "append" | "scan">): AuditSink {
	return {
		append: async ({ surface, tool, reason }) => (await audit.append({ surface, tool, transport: "internal", decision: "allowed", mode: "fail-open", reason, args: {} })).written,
		present: async (markers) => {
			const found = await audit.scan({ collect: (record) => markers.some((marker) => record.reason?.includes(marker) === true) });
			if (!found.verdict.ok) throw new Error("the audit chain does not verify");
			return new Set(markers.filter((marker) => found.records.some((record) => record.reason?.includes(marker) === true)));
		},
	};
}

/** A peer on this host or a private network: where the edge proxy sits. Anyone else writes what headers they like. */
const PROXY_PEER = /^(?:::ffff:)?(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)|^::1$|^f[cd][0-9a-f]{2}:/i;

/** Behind the public edge, the hop the edge appended; otherwise the peer. */
export function clientAddress(req: IncomingMessage): string {
	const peer = req.socket.remoteAddress;
	if (peer !== undefined && !PROXY_PEER.test(peer)) return peer;
	const forwarded = req.headers["x-forwarded-for"];
	const chain = Array.isArray(forwarded) ? forwarded.join(",") : forwarded;
	return chain?.split(",").at(-1)?.trim() || peer || "unknown";
}

export const bearerOf = (authorization: string | null | undefined): string | null => /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? "")?.[1] ?? null;

export function sendThrottled(res: ServerResponse, throttle: Throttle): void {
	res.writeHead(429, { "content-type": "application/json", "retry-after": String(throttle.retryAfterS) });
	res.end(JSON.stringify({ error: "too many refused requests", retry_after_s: throttle.retryAfterS }));
}

/** Records one refusal; true when the source is throttled and `res` has been answered 429 instead. */
export async function throttledRefusal(engine: FeatureEngine | null | undefined, res: ServerResponse, call: RefusedCall): Promise<boolean> {
	const context = identityContext(engine);
	if (context === null) return false;
	const throttle = await IDENTITY.failures.refused(context, call);
	if (throttle === null) return false;
	sendThrottled(res, throttle);
	return true;
}

/** Whether a bearer the configuration accepts is refused: revoked, or a guest seat that is over. */
export async function refusesBearer(context: ServerContext, surface: Surface, token: string, route: string): Promise<boolean> {
	if ((await IDENTITY.revocations.refuses(context, token, route)) || (await IDENTITY.seats.refuses(context, surface))) return true;
	IDENTITY.uses.accepted(surface, token, route, new Date());
	return false;
}

/** Operator for these operations only: every one of them has a live elevation. */
export async function elevated(engine: FeatureEngine | null | undefined, surface: Surface | null, operations: readonly string[]): Promise<boolean> {
	const context = identityContext(engine);
	if (context === null || surface === null || operations.length === 0 || isGuestSurface(surface)) return false;
	for (const operation of operations) if (!(await elevationAllows(context, surface, operation))) return false;
	return true;
}

/** The first refusal of a guest's calls against its tenant's daily allowance, or null when all are admitted. */
export async function guestMeterRefusal(engine: FeatureEngine | null | undefined, surface: Surface | null, tools: readonly string[]): Promise<Extract<Metered, { admitted: false }> | null> {
	const context = identityContext(engine);
	if (context === null || surface === null || !isGuestSurface(surface)) return null;
	for (const tool of tools) {
		const metered = await meter(context, surface, toolClass(tool), storedInIndex);
		if (!metered.admitted) return metered;
	}
	return null;
}

/** Who the server saw append this; the event's `surface` is the caller's word. */
function exposedBy(input: EventInput): string {
	const writer = writerOf({ payload: input.payload ?? {} });
	return writer === null || writer === "server" ? "substrate" : writer;
}

/** One write's id, so each write of a secret counts as its own sighting. */
const sourceOf = (input: EventInput, fallback: string): string => `${(input.session_id ?? fallback).slice(0, 90)}#${randomUUID()}`;

/** CF-IDENTITY-14: this server's own bearers are removed from an event's words before it is stored. */
export async function scrubEvent(context: ServerContext, input: EventInput): Promise<EventInput> {
	const writer = exposedBy(input);
	const source = sourceOf(input, "write");
	const scrub = async (value: unknown, depth: number): Promise<unknown> => {
		if (typeof value === "string") return IDENTITY.exposures.scrub(context, value, writer, source);
		if (value === null || typeof value !== "object" || depth > 8) return value;
		if (Array.isArray(value)) return Promise.all(value.map((inner) => scrub(inner, depth + 1)));
		return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, inner]) => [key, await scrub(inner, depth + 1)] as const)));
	};
	const summary = typeof input.summary === "string" ? await IDENTITY.exposures.scrub(context, input.summary, writer, source) : input.summary;
	const payload = input.payload === undefined ? undefined : ((await scrub(input.payload, 0)) as Record<string, unknown>);
	return { ...input, summary, ...(payload === undefined ? {} : { payload }) };
}

/** An event-gate finding becomes an incident; only the digest of what was scanned is kept. */
export function reportGateFinding(engine: FeatureEngine | null | undefined, input: EventInput, rules: readonly string[]): void {
	const context = identityContext(engine);
	if (context === null || rules.length === 0) return;
	void IDENTITY.exposures.report(context, { writer: exposedBy(input), rules, span: gateScanText(input), sourceEventId: sourceOf(input, "event-gate"), detectedBy: "event-gate" });
}
