/**
 * The insights surface on the server's own paths: the readings its ports ask the service for, the durable digest
 * subscriptions (CF-INSIGHTS-09) and the recall calibration samples (06). Callers check that the surface runs.
 */
import { MEMORY_KINDS, type MemoryKind, type Surface } from "../../types.ts";
import type { NotifyInputs } from "../../slo-notify.ts";
import type { DigestBoard, DigestSubscription } from "../../memory-digest.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { type FeatureRecord, walkRecords } from "../engine/types.ts";
import type { ObjectiveReading } from "../features/insights/ports.ts";
import { activeSubscriptions, subscriptionKey } from "../features/insights/index.ts";

export function insightsRun(engine: FeatureEngine | null): engine is FeatureEngine {
	return engine?.runs("insights") === true;
}

/** The SLO notifier's inputs as readings: every objective, and `breaker.<plane>` breached while a breaker is not closed. */
export function readingsOf(inputs: NotifyInputs): ObjectiveReading[] {
	const readings: ObjectiveReading[] = [...inputs.catalogue, ...inputs.planes, ...inputs.burn, ...inputs.capacity].map((result) => ({ objective: result.id, status: result.status, observed: result.observed, target: result.target }));
	for (const [plane, breaker] of Object.entries(inputs.breakers)) {
		if (breaker !== null) readings.push({ objective: `breaker.${plane}`, status: breaker.state === "closed" ? "met" : "breached", observed: breaker.failures, target: null });
	}
	return readings;
}

const SUBSCRIPTION = "CF-INSIGHTS-09";
const actor = (surface: Surface) => ({ surface, isOperator: false, isServer: false });

export interface SubscriptionFields {
	readonly scope: string;
	readonly kinds: readonly MemoryKind[];
	readonly subject_prefix: string | null;
}

const stored = (sub: SubscriptionFields) => ({ scope: sub.scope, kinds: [...sub.kinds], subjectPrefix: sub.subject_prefix });

/** Stores one subscription, or brings a cancelled one back. A reason when it was not stored. */
export async function storeSubscription(engine: FeatureEngine, surface: Surface, sub: SubscriptionFields): Promise<{ ok: true; key: string } | { ok: false; unavailable: boolean; error: string }> {
	const made = await engine.create(actor(surface), SUBSCRIPTION, stored(sub));
	const settled = made.ok && made.record.state === "cancelled" ? await engine.act(actor(surface), SUBSCRIPTION, made.record.key, "resubscribe") : made;
	return settled.ok ? { ok: true, key: settled.record.key } : { ok: false, unavailable: settled.code === "dataplane.unavailable", error: settled.error };
}

export async function cancelSubscription(engine: FeatureEngine, surface: Surface, key: string): Promise<boolean> {
	return (await engine.act(actor(surface), SUBSCRIPTION, key, "cancel")).ok;
}

/** Cancels the surface's records of a scope: the one with these kinds and prefix, or with `filtered` false every one. */
export async function cancelSubscriptions(engine: FeatureEngine, surface: Surface, sub: SubscriptionFields, filtered: boolean): Promise<void> {
	if (filtered) {
		await cancelSubscription(engine, surface, subscriptionKey(surface, stored(sub)));
		return;
	}
	const records: FeatureRecord<{ scope: string }>[] = await engine.features().list<{ scope: string }>(SUBSCRIPTION, { keyPrefix: `${surface}|`, state: ["active", "suspended"], limit: 500 });
	for (const record of records) if (record.data.scope === sub.scope) await cancelSubscription(engine, surface, record.key);
}

const isKind = (kind: string): kind is MemoryKind => (MEMORY_KINDS as readonly string[]).includes(kind);

/**
 * Puts the surface's stored subscriptions on the board and takes the cancelled ones (which the boot seed restores) off.
 * The board keeps serving what it holds when they cannot be read.
 */
export async function loadSubscriptions(engine: FeatureEngine, board: DigestBoard, surface: Surface): Promise<void> {
	try {
		const context = engine.serverContext();
		for await (const { data } of walkRecords<{ scope: string; kinds: readonly string[]; subjectPrefix: string | null }>(context, SUBSCRIPTION, { keyPrefix: `${surface}|`, state: "cancelled" })) {
			board.unsubscribe(surface, data.scope, { kinds: data.kinds.filter(isKind), subject_prefix: data.subjectPrefix });
		}
		for (const { subscription } of await activeSubscriptions(context, surface)) {
			const sub: DigestSubscription = { scope: subscription.scope, kinds: subscription.kinds.filter(isKind), subject_prefix: subscription.subjectPrefix, since: subscription.since };
			board.subscribe(surface, sub);
		}
	} catch {
		// The board's own entries stand.
	}
}
