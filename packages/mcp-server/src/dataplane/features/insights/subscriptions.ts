/** CF-INSIGHTS-09: memory digest subscriptions that outlive the process. */
import { z } from "zod";
import { DIGEST_MAX_SUBSCRIPTIONS, DIGEST_SUBJECT_PREFIX_MAX } from "../../../memory-digest.ts";
import { authorizeMemoryScope, canonicalMemoryScope } from "../../../memory-scope.ts";
import { MEMORY_KINDS, type Surface } from "../../../types.ts";
import type { DurableDigestSubscription, DurableSubscriptionChange } from "../../catalogue/insights.ts";
import { action, type Actor, creation, feature, type FeatureModule, type Outcome, type ServerContext, walkRecords } from "../../engine/types.ts";
import { NONE, repoGranted, sha, SurfaceName } from "./shared.ts";

export const SUBSCRIPTION = "CF-INSIGHTS-09";

export interface SubscriptionData extends DurableDigestSubscription {
	readonly changes: readonly DurableSubscriptionChange[];
}

const create = z.strictObject({
	scope: z
		.string()
		.max(200)
		.refine((value) => canonicalMemoryScope(value) === value, "not a canonical memory scope"),
	kinds: z.array(z.enum(MEMORY_KINDS)).max(MEMORY_KINDS.length).default([]),
	subjectPrefix: z.string().trim().min(1).max(DIGEST_SUBJECT_PREFIX_MAX).toLowerCase().nullable().default(null),
});
export type SubscriptionInput = z.input<typeof create>;

export function holdsGrant(context: ServerContext, surface: Surface, scope: string): boolean {
	if (!authorizeMemoryScope(context.deps.substrate.memoryScopeView(), surface, scope, "read").ok) return false;
	return !scope.startsWith("repo:") || repoGranted(context.deps, surface, scope.slice("repo:".length));
}

export function subscriptionKey(surface: string, input: z.infer<typeof create>): string {
	return `${surface}|${sha(JSON.stringify([input.scope, [...new Set(input.kinds)].sort(), input.subjectPrefix]), 32)}`;
}

function changed(context: ServerContext, key: string, data: SubscriptionData, change: DurableSubscriptionChange["action"]): SubscriptionData {
	return { ...data, changes: [...data.changes, { key, action: change, at: context.deps.now().toISOString() }].slice(-20) };
}

/** The surface's subscriptions that hold their grant now, suspending and resuming the rest on the way. */
export async function activeSubscriptions(context: ServerContext, surface: Surface): Promise<{ key: string; subscription: DurableDigestSubscription }[]> {
	const active: { key: string; subscription: DurableDigestSubscription }[] = [];
	for await (const record of walkRecords<SubscriptionData>(context, SUBSCRIPTION, { keyPrefix: `${surface}|`, state: ["active", "suspended"] })) {
		const held = holdsGrant(context, surface, record.data.scope);
		if (held === (record.state === "suspended")) await context.features.act(SUBSCRIPTION, record.key, held ? "resume" : "suspend");
		if (held) {
			const { changes: _changes, ...subscription } = record.data;
			active.push({ key: record.key, subscription });
		}
	}
	return active;
}

export interface SubscriptionDoor {
	create(actor: Actor, feature: typeof SUBSCRIPTION, input: unknown): Promise<Outcome>;
}

/** The operator's boot seed. A create of a cancelled subscription replays it, so it stays cancelled. */
export async function seedSubscriptions(
	door: SubscriptionDoor,
	seed: ReadonlyMap<string, readonly { scope: string; kinds: readonly string[]; subject_prefix: string | null }[]>,
): Promise<void> {
	for (const [surface, subscriptions] of seed) {
		const actor: Actor = { surface: SurfaceName.parse(surface), isOperator: false, isServer: false };
		for (const sub of subscriptions) await door.create(actor, SUBSCRIPTION, { scope: sub.scope, kinds: [...sub.kinds], subjectPrefix: sub.subject_prefix });
	}
}

export function subscriptionModule(): FeatureModule {
	const grantGuard = (context: ServerContext, surface: string, scope: string): string | null =>
		holdsGrant(context, SurfaceName.parse(surface), scope) ? null : "the surface does not hold the read grant for that scope";
	const full = async (context: ServerContext, surface: string): Promise<string | null> => {
		const live = await context.features.list(SUBSCRIPTION, { keyPrefix: `${surface}|`, state: ["active", "suspended"], limit: DIGEST_MAX_SUBSCRIPTIONS });
		return live.length >= DIGEST_MAX_SUBSCRIPTIONS ? "this surface is at its subscription limit" : null;
	};
	return feature<SubscriptionData>({
		id: SUBSCRIPTION,
		create: creation<SubscriptionData, z.infer<typeof create>>({
			role: "surface",
			input: create,
			key: (input, actor) => subscriptionKey(actor.surface, input),
			lock: ({ actor }) => `insights.subscriptions:${actor.surface}`,
			guard: async (context) => grantGuard(context, context.actor.surface, context.input.scope) ?? (await full(context, context.actor.surface)),
			data: ({ input, actor, deps }) => {
				const at = deps.now().toISOString();
				const key = subscriptionKey(actor.surface, input);
				return { surface: actor.surface, scope: input.scope, kinds: [...new Set(input.kinds)].sort(), subjectPrefix: input.subjectPrefix, since: at, changes: [{ key, action: "set", at }] };
			},
			event: "insights.subscription.set",
		}),
		actions: {
			suspend: action<SubscriptionData, unknown>({
				from: ["active"],
				to: "suspended",
				role: "server",
				input: NONE,
				guard: (context) => (grantGuard(context, context.record.data.surface, context.record.data.scope) === null ? "the grant is still held" : null),
				data: (context) => changed(context, context.record.key, context.record.data, "suspended"),
				event: "insights.subscription.suspended",
			}),
			resume: action<SubscriptionData, unknown>({
				from: ["suspended"],
				to: "active",
				role: "server",
				input: NONE,
				guard: (context) => grantGuard(context, context.record.data.surface, context.record.data.scope),
				data: (context) => changed(context, context.record.key, context.record.data, "set"),
				event: "insights.subscription.set",
			}),
			cancel: action<SubscriptionData, unknown>({
				from: ["active", "suspended"],
				to: "cancelled",
				role: "owner",
				input: NONE,
				data: (context) => changed(context, context.record.key, context.record.data, "cleared"),
				event: "insights.subscription.cancelled",
			}),
			resubscribe: action<SubscriptionData, unknown>({
				from: ["cancelled"],
				to: "active",
				role: "owner",
				input: NONE,
				lock: ({ record }) => `insights.subscriptions:${record.owner}`,
				guard: async (context) => grantGuard(context, context.record.data.surface, context.record.data.scope) ?? (await full(context, context.record.data.surface)),
				data: (context) => changed(context, context.record.key, { ...context.record.data, since: context.deps.now().toISOString() }, "set"),
				event: "insights.subscription.set",
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for await (const record of walkRecords<SubscriptionData>(context, SUBSCRIPTION, { state: ["active", "suspended"] })) {
					const held = holdsGrant(context, SurfaceName.parse(record.data.surface), record.data.scope);
					if (held === (record.state === "suspended")) await context.features.act(SUBSCRIPTION, record.key, held ? "resume" : "suspend");
				}
			},
		},
	});
}
