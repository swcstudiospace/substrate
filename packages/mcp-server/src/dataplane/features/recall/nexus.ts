/** CF-RECALL-15 and 17: what the pinned Nexus can answer is attested once, and its attention items can be acknowledged. */
import { z } from "zod";
import { spaceForSurface, type AttentionItem } from "../../../anda/port.ts";
import type { RecallAttentionAck, RecallAttentionItem, RecallNexusCapability } from "../../catalogue/recall.ts";
import { action, creation, feature, walkRecords, type Actor, type ServerContext } from "../../engine/types.ts";
import { isOwnerOrOperator, ports, SURFACE_SCHEMA, type NexusProbeReply } from "./shared.ts";

export const CAPABILITY = "CF-RECALL-15";
export const ATTENTION = "CF-RECALL-17";
export const NEXUS_OPERATIONS = ["recall", "attention", "probe", "export", "forget", "maintain"] as const;
type Operation = (typeof NEXUS_OPERATIONS)[number];

export interface CapabilityData extends RecallNexusCapability {
	readonly operation: Operation;
}

/** One read-only or dry-run request; null when it cannot be asked at all. */
async function probeOperation(context: ServerContext, operation: Operation, space: string): Promise<NexusProbeReply | null> {
	const nexus = context.deps.substrate.andaPort();
	switch (operation) {
		case "recall":
			return nexus.recall({ space, query: "capability probe", limit: 1 });
		case "attention":
			return nexus.attention(space, 1);
		case "probe":
			return nexus.probe(space, "capability probe");
		case "export":
			return nexus.exportDigest(space);
		case "forget": {
			const reply = await nexus.forget({ space, assertionId: "capability-probe", dryRun: true });
			// "No such element" is a well-formed answer.
			return !reply.ok && reply.reason === "unavailable" ? { ok: true } : reply;
		}
		case "maintain": {
			const probe = ports(context).nexusMaintenanceProbe;
			return probe === undefined ? null : probe.call(context.deps.substrate, space);
		}
	}
}

async function outcome(context: ServerContext, data: CapabilityData): Promise<"supported" | "unsupported" | "unprovisioned" | null> {
	const reply = await probeOperation(context, data.operation, data.space);
	if (reply === null) return null;
	if (reply.ok) return "supported";
	return reply.reason === "bad-response" ? "unsupported" : reply.reason === "space-refused" ? "unprovisioned" : null;
}

async function serverVersion(context: ServerContext): Promise<string | null> {
	const health = await context.deps.substrate.andaPort().health();
	return health.ok ? health.value.version : null;
}

const capabilityKey = (operation: string, space: string, version: string): string => `${operation}|${space}|${version}`;

/** Whether a caller should try `operation`, and why not. An unattested operation is attempted as today. */
export async function nexusGate(context: ServerContext, operation: Operation, space: string, version: string): Promise<{ attempt: true } | { attempt: false; reason: string }> {
	const record = await context.features.get<CapabilityData>(CAPABILITY, capabilityKey(operation, space, version));
	if (record?.state === "unsupported") return { attempt: false, reason: `this Nexus (${version}) cannot answer ${operation}: ${record.data.lastReason ?? "bad-response"}` };
	if (record?.state === "unprovisioned") return { attempt: false, reason: `space ${space} is not provisioned` };
	return { attempt: true };
}

const attest = (to: "supported" | "unsupported" | "unprovisioned", event: string) =>
	action<CapabilityData, Record<string, never>>({
		from: ["unknown"],
		to,
		role: "server",
		input: z.object({}),
		guard: async (context) => ((await outcome(context, context.record.data)) === to ? null : `the probe did not answer ${to}`),
		data: ({ record }) => ({ ...record.data, ...(to === "supported" ? {} : { lastReason: to === "unsupported" ? "bad-response" : "space-refused" }) }),
		event,
	});

async function probeAll(context: ServerContext, key: string): Promise<void> {
	for (const name of ["attest", "mark_unsupported", "mark_unprovisioned"]) if ((await context.features.act(CAPABILITY, key, name)).ok) return;
}

export const capabilityModule = feature<CapabilityData>({
	id: CAPABILITY,
	read: "surface",
	create: creation({
		role: "server",
		input: z.object({ operation: z.enum(NEXUS_OPERATIONS), space: z.string().min(1).max(128), serverVersion: z.string().min(1).max(64) }),
		key: (input) => capabilityKey(input.operation, input.space, input.serverVersion),
		data: ({ input }) => ({ operation: input.operation, space: input.space, serverVersion: input.serverVersion }),
		effect: async (context) => probeAll(context, context.record.key),
	}),
	actions: {
		attest: attest("supported", "recall.nexus.attested"),
		mark_unsupported: attest("unsupported", "recall.nexus.unsupported"),
		mark_unprovisioned: attest("unprovisioned", "recall.nexus.unprovisioned"),
		listed: action({
			from: ["unprovisioned"],
			to: "unknown",
			role: "operator",
			input: z.object({}),
			guard: async (context) => {
				if (!context.actor.isServer) return null;
				const spaces = await ports(context).nexusSpaces?.call(context.deps.substrate);
				return spaces?.includes(context.record.data.space) === true ? null : "the space is not listed";
			},
		}),
		reprobe: action({
			from: ["supported", "unsupported"],
			to: "unknown",
			role: "operator",
			input: z.object({}),
			guard: async (context) => {
				if (!context.actor.isServer) return null;
				const version = await serverVersion(context);
				return version !== null && version !== context.record.data.serverVersion ? null : "the server version is unchanged";
			},
		}),
	},
	sweep: {
		everySeconds: 600,
		run: async (context) => {
			const version = await serverVersion(context);
			if (version === null) return;
			const known = new Map<string, { operation: Operation; space: string }>();
			for await (const record of walkRecords<CapabilityData>(context, CAPABILITY)) {
				const { operation, space } = record.data;
				known.set(`${operation}|${space}`, { operation, space });
				if (record.data.serverVersion !== version) await context.features.act(CAPABILITY, record.key, "reprobe");
				else if (record.state === "unknown") await probeAll(context, record.key);
				else if (record.state === "unprovisioned") await context.features.act(CAPABILITY, record.key, "listed");
			}
			for (const operation of NEXUS_OPERATIONS) known.set(`${operation}|sub-shared`, { operation, space: "sub-shared" });
			for (const { operation, space } of known.values()) await context.features.create(CAPABILITY, { operation, space, serverVersion: version });
		},
	},
});

export interface AttentionData extends RecallAttentionItem {
	readonly surface: z.infer<typeof SURFACE_SCHEMA>;
	readonly seenAt: string;
	readonly ack?: RecallAttentionAck;
}

const attentionKey = (space: string, elementId: string): string => `${space}|${elementId}`;
const fieldsOf = (item: AttentionItem) => ({ summary: item.text.slice(0, 2000), ...(item.dueAt === null ? {} : { dueAt: item.dueAt }) });
const changed = (data: AttentionData, item: AttentionItem): boolean => data.summary !== fieldsOf(item).summary || (data.dueAt ?? null) !== item.dueAt;

/** The space's attention list, or null when the Nexus cannot be read. */
async function listed(context: ServerContext, space: string): Promise<readonly AttentionItem[] | null> {
	const reply = await context.deps.substrate.andaPort().attention(space, 100);
	return reply.ok ? reply.value : null;
}

/** Brings the stored items of a surface's space up to what the Nexus lists now. Does nothing while it is down. */
export async function syncAttention(context: ServerContext, surface: z.infer<typeof SURFACE_SCHEMA>): Promise<void> {
	const space = spaceForSurface(surface);
	if (space === null) return;
	const items = await listed(context, space);
	if (items === null) return;
	for (const item of items) {
		const key = attentionKey(space, item.id);
		const record = await context.features.get<AttentionData>(ATTENTION, key);
		if (record === null) await context.features.create(ATTENTION, { surface, space, elementId: item.id, kind: item.kind, ...fieldsOf(item) });
		else if (record.state === "closed" && changed(record.data, item)) await context.features.act(ATTENTION, key, "reopen");
	}
	const present = new Set(items.map((item) => attentionKey(space, item.id)));
	for await (const record of walkRecords<AttentionData>(context, ATTENTION, { keyPrefix: `${space}|`, state: ["open", "delivered"] })) {
		if (!present.has(record.key)) await context.features.act(ATTENTION, record.key, "unlisted");
	}
}

/** What steering shows `surface` now: its unacknowledged items, stored ones with their age while the Nexus is down. */
export async function attentionForSteering(context: ServerContext, surface: z.infer<typeof SURFACE_SCHEMA>): Promise<Array<AttentionData & { ageSeconds: number }>> {
	const space = spaceForSurface(surface);
	if (space === null) return [];
	await syncAttention(context, surface);
	const shown: Array<AttentionData & { ageSeconds: number }> = [];
	for await (const record of walkRecords<AttentionData>(context, ATTENTION, { keyPrefix: `${space}|`, state: ["open", "delivered", "snoozed"] })) {
		if (record.state === "snoozed" && !(await context.features.act(ATTENTION, record.key, "wake")).ok) continue;
		if (record.state !== "delivered" && !(await context.features.act(ATTENTION, record.key, "deliver")).ok) continue;
		shown.push({ ...record.data, ageSeconds: Math.round((context.deps.now().getTime() - Date.parse(record.data.seenAt)) / 1000) });
	}
	return shown;
}

const ownerGuard = ({ record, actor }: { record: { data: AttentionData }; actor: Actor }): string | null =>
	isOwnerOrOperator(actor, record.data.surface) ? null : "only the owning surface or an operator may acknowledge";

export const attentionModule = feature<AttentionData>({
	id: ATTENTION,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.surface,
	create: creation({
		role: "server",
		input: z.object({ surface: SURFACE_SCHEMA, space: z.string().min(1).max(128), elementId: z.string().min(1).max(100), kind: z.enum(["commitment", "watch"]), summary: z.string().max(2000), dueAt: z.string().max(64).optional() }),
		key: (input) => attentionKey(input.space, input.elementId),
		data: ({ input, deps }) => ({ surface: input.surface, space: input.space, elementId: input.elementId, kind: input.kind, summary: input.summary, ...(input.dueAt === undefined ? {} : { dueAt: input.dueAt }), seenAt: deps.now().toISOString() }),
	}),
	actions: {
		deliver: action({ from: ["open"], to: "delivered", role: "surface", input: z.object({}), guard: ownerGuard, event: "recall.attention.delivered" }),
		snooze: action({
			from: ["delivered"],
			to: "snoozed",
			role: "surface",
			input: z.object({ until: z.iso.datetime() }),
			guard: (context) => ownerGuard(context) ?? (Date.parse(context.input.until) > context.deps.now().getTime() ? null : "snooze to a later time"),
			data: ({ record, input, actor }) => ({ ...record.data, ack: { elementId: record.data.elementId, by: actor.surface, disposition: "snoozed", until: input.until } }),
			event: "recall.attention.snoozed",
		}),
		wake: action({
			from: ["snoozed"],
			to: "open",
			role: "server",
			input: z.object({}),
			guard: ({ record, deps }) => (Date.parse(record.data.ack?.until ?? "") <= deps.now().getTime() ? null : "the snooze has not passed"),
		}),
		close: action({
			from: ["delivered"],
			to: "closed",
			role: "surface",
			input: z.object({ disposition: z.enum(["done", "dismissed"]) }),
			lock: ({ record }) => `recall-attention:${record.key}`,
			guard: ownerGuard,
			data: ({ record, input, actor }) => ({ ...record.data, ack: { elementId: record.data.elementId, by: actor.surface, disposition: input.disposition } }),
			event: "recall.attention.closed",
		}),
		unlisted: action({
			from: ["open", "delivered"],
			to: "closed",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const items = await listed(context, context.record.data.space);
				return items !== null && !items.some((item) => item.id === context.record.data.elementId) ? null : "the Nexus still lists it or cannot be read";
			},
			event: "recall.attention.closed",
		}),
		reopen: action({
			from: ["closed"],
			to: "open",
			role: "server",
			input: z.object({}),
			lock: ({ record }) => `recall-attention:${record.key}`,
			guard: async (context) => {
				const item = (await listed(context, context.record.data.space))?.find((candidate) => candidate.id === context.record.data.elementId);
				return item !== undefined && changed(context.record.data, item) ? null : "the due time and summary are unchanged";
			},
			data: async (context) => {
				const item = (await listed(context, context.record.data.space))?.find((candidate) => candidate.id === context.record.data.elementId);
				if (item === undefined) throw new Error("the Nexus no longer lists it");
				const { surface, space, elementId, kind } = context.record.data;
				return { surface, space, elementId, kind, ...fieldsOf(item), seenAt: context.deps.now().toISOString() };
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			const surfaces = new Set<z.infer<typeof SURFACE_SCHEMA>>();
			for await (const record of walkRecords<AttentionData>(context, ATTENTION)) surfaces.add(record.data.surface);
			for (const surface of surfaces) await syncAttention(context, surface);
		},
	},
});
