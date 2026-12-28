/** CF-STEERING-13 on the delivery paths: directives under an unresolved contention are not injected. */
import type { SteeringInbox, SteeringInboxDeps } from "../../planning/steering.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { heldByContention } from "../features/steering/contention.ts";
import { claimForPoll, pushedDirectives } from "../features/steering/delivery.ts";
import { persistDirective } from "../features/steering/directive.ts";

/** CF-STEERING-02 in the queue path: a directive the plane cannot store is refused. Absent while steering features are off. */
export function steeringPersist(engine: FeatureEngine | null): SteeringInboxDeps["persist"] {
	if (engine === null || !engine.runs("steering")) return undefined;
	return (queued) => persistDirective(engine.features(), queued);
}

/** CF-STEERING-04: what push delivery already injected. Empty when it cannot be read, so long poll carries on. */
export async function pushConfirmed(engine: FeatureEngine | null, inbox: SteeringInbox, sessionId: string): Promise<ReadonlySet<string>> {
	if (engine === null || !engine.runs("steering")) return NONE.held;
	try {
		return await pushedDirectives(engine.features(), inbox, sessionId);
	} catch {
		return NONE.held;
	}
}

/** Takes a long-polled directive's one injection; false when push delivery took it first. */
export async function claimLongPoll(engine: FeatureEngine | null, inbox: SteeringInbox, directiveId: string): Promise<boolean> {
	if (engine === null || !engine.runs("steering")) return true;
	try {
		return await claimForPoll(engine.features(), inbox, directiveId);
	} catch {
		return true;
	}
}

export interface Contention {
	/** Directive ids delivery must leave out. */
	readonly held: ReadonlySet<string>;
	/** The arbiter cannot be read: everything is delivered, marked contended. */
	readonly arbiterDown: boolean;
}

const NONE: Contention = { held: new Set(), arbiterDown: false };

export async function contentionFor(engine: FeatureEngine | null, sessionId: string): Promise<Contention> {
	if (engine === null || !engine.runs("steering")) return NONE;
	try {
		return { held: await heldByContention(engine.serverContext(), sessionId), arbiterDown: false };
	} catch {
		return { held: NONE.held, arbiterDown: true };
	}
}

/** The listed directives delivery may show: held queued ones are left out; with the arbiter down queued non-pauses are marked. */
export function deliverableDirectives<D extends { readonly id: string; readonly action: string }>(directives: readonly D[], contention: Contention, queued: (directive: D) => boolean): (D & { contended?: true })[] {
	if (contention.arbiterDown) return directives.map((directive) => (queued(directive) && directive.action !== "pause" ? { ...directive, contended: true as const } : directive));
	return directives.filter((directive) => !(queued(directive) && contention.held.has(directive.id)));
}
