/** CF-EVENTS-09: a subscriber receives only the graphs, subjects and fields its grant names, on its own view subject. */
import { z } from "zod";
import { EVENT_SUBJECT_PREFIX } from "../../../event-outbox.ts";
import { FABRIC_SUBJECT_PREFIX } from "../../../planes/nats.ts";
import { redact } from "../../../redact.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { EventView, EventViewGrant } from "../../catalogue/events.ts";
import { action, creation, feature, type FeatureModule, walkRecords } from "../../engine/types.ts";
import type { BrokerSource } from "./broker.ts";
import type { LagAdmission } from "./health.ts";
import { digest, NONE, subjectMatches } from "./util.ts";

export const VIEW = "CF-EVENTS-09";

const token = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const grantInput = z.object({
	principal: token,
	subjects: z.array(z.string().min(1).max(200)).min(1).max(20),
	graphIds: z.array(z.string().min(1).max(128)).min(1).max(50),
	fields: z.array(z.string().min(1).max(100)).min(1).max(50),
	lifetimeSeconds: z.number().int().min(60).max(2_592_000),
});
type GrantInput = z.infer<typeof grantInput>;

export interface ViewData {
	readonly grant: EventViewGrant;
	readonly lifetimeSeconds: number;
	readonly approvedBy: string | null;
}

export function viewSubject(principal: string, kind: string): string {
	return `${FABRIC_SUBJECT_PREFIX}view.${principal}.${kind}`;
}

/** The granted fields of an event, from its payload or its envelope; strings are redacted again on the way out. */
export function project(event: SubstrateEvent, subject: string, fields: readonly string[]): EventView {
	const source: Readonly<Record<string, unknown>> = { ...event.payload, ...event };
	const payload: Record<string, unknown> = {};
	let redacted = 0;
	for (const field of fields) {
		const value = field === "payload" ? undefined : source[field];
		if (value === undefined) continue;
		const written = typeof value === "string" ? value : JSON.stringify(value);
		const clean = redact(written);
		if (clean === written) payload[field] = value;
		else {
			payload[field] = clean;
			redacted += 1;
		}
	}
	return { subject, eventId: event.id, payload, redacted };
}

export function viewModule(broker: BrokerSource, admission: LagAdmission): FeatureModule {
	return feature<ViewData>({
		id: VIEW,
		read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.grant.principal,
		create: creation<ViewData, GrantInput>({
			role: "surface",
			input: grantInput,
			key: (input) => `${input.principal}:${digest([input.subjects, input.graphIds, input.fields, input.lifetimeSeconds])}`,
			data: ({ input, deps }) => {
				const { lifetimeSeconds, ...grant } = input;
				return { grant: { ...grant, expiresAt: new Date(deps.now().getTime() + lifetimeSeconds * 1000).toISOString() }, lifetimeSeconds, approvedBy: null };
			},
		}),
		actions: {
			approve: action<ViewData, unknown>({
				from: ["requested"],
				to: "granted",
				role: "operator",
				input: NONE,
				guard: ({ actor, record }) => (actor.isServer || actor.surface === record.data.grant.principal ? "a grant is approved by an operator other than its subscriber" : null),
				data: ({ record, actor, deps }) => ({
					...record.data,
					approvedBy: actor.surface,
					grant: { ...record.data.grant, expiresAt: new Date(deps.now().getTime() + record.data.lifetimeSeconds * 1000).toISOString() },
				}),
				event: "events.view.granted",
			}),
			revoke: action<ViewData, unknown>({
				from: ["granted"],
				to: "revoked",
				role: "surface",
				input: NONE,
				guard: ({ actor, record }) => (actor.isOperator || actor.surface === record.data.grant.principal ? null : "only an operator or the subscriber withdraws a grant"),
				event: "events.view.revoked",
			}),
			expire: action<ViewData, unknown>({
				from: ["granted"],
				to: "expired",
				role: "server",
				input: NONE,
				guard: ({ record, deps }) => (deps.now().getTime() >= Date.parse(record.data.grant.expiresAt) ? null : "the grant has not reached its lifetime"),
			}),
			renew: action<ViewData, unknown>({
				from: ["expired"],
				to: "requested",
				role: "surface",
				input: NONE,
				guard: ({ actor, record }) => (actor.isOperator || actor.surface === record.data.grant.principal || actor.surface === record.owner ? null : "only the subscriber or requester asks for renewal"),
				data: ({ record }) => ({ ...record.data, approvedBy: null }),
			}),
		},
		observe: {
			wants: (event) => event.graph_id !== null,
			handle: async (event, context) => {
				// A read that fails throws here, so nothing is published without the grants.
				const granted = await Array.fromAsync(walkRecords<ViewData>(context, VIEW, { state: "granted" }));
				const source = `${EVENT_SUBJECT_PREFIX}${event.kind}`;
				const now = context.deps.now().getTime();
				const entitled = granted.filter(
					({ data: { grant } }) => now < Date.parse(grant.expiresAt) && grant.graphIds.includes(event.graph_id ?? "") && grant.subjects.some((filter) => subjectMatches(filter, source)),
				);
				for (const { data } of entitled) {
					const subject = viewSubject(data.grant.principal, event.kind);
					if (!(await admission.admit(context.features, `view_${data.grant.principal}`, subject))) continue;
					const view = project(event, subject, data.grant.fields);
					await (await broker(context.deps)).publish(subject, JSON.stringify(view), `view:${data.grant.principal}:${event.id}`);
				}
			},
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for await (const record of walkRecords<ViewData>(context, VIEW, { state: "granted" })) await context.features.act(VIEW, record.key, "expire");
			},
		},
	});
}
