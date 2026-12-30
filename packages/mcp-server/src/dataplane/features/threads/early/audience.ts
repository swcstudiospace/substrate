/**
 * CF-THREADS-12: who is in a task's room against who the registry allows there. One record per audience version; only the newest moves.
 * "Members" are the surfaces and people the room was opened to; the registry is the memory scope registry and grants.
 */
import { z } from "zod";
import type { RoomAudience } from "../../../catalogue/threads.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { BINDINGS, type BindingData, bindingKey, externalIdOf } from "./bindings.ts";
import { MEMBERSHIP, membershipKey } from "./membership.ts";
import { emptySchema, graphIdSchema, grantRefusal } from "./shared.ts";

export const AUDIENCE = "CF-THREADS-12";

export interface Readers {
	surfaces: string[];
	humans: string[];
}

export type AudienceData = RoomAudience & {
	/** Who the registry allowed when this version was recorded. */
	registry: Readers;
	/** The room thread the members are in, when known. */
	roomThread: string | null;
	exposed: Readers;
};

/** Throws when the registry cannot be read. */
function allowedNow(context: ServerContext, graphId: string): Readers {
	const { surfaces, invitees } = context.deps.config.deltaRooms;
	return { surfaces: surfaces.filter((surface) => grantRefusal(context.deps, surface, graphId, "read") === null), humans: [...invitees] };
}

const beyond = (from: readonly string[], allowed: readonly string[]): string[] => from.filter((name) => !allowed.includes(name));
const same = (a: Readers, b: Readers): boolean =>
	a.surfaces.length === b.surfaces.length && a.humans.length === b.humans.length && beyond(a.surfaces, b.surfaces).length === 0 && beyond(a.humans, b.humans).length === 0;

export async function newestAudience(context: ServerContext, graphId: string): Promise<FeatureRecord<AudienceData> | null> {
	const versions = await context.features.list<AudienceData>(AUDIENCE, { keyPrefix: `${graphId}|`, limit: 500 });
	return versions.sort((a, b) => b.data.scopeVersion - a.data.scopeVersion)[0] ?? null;
}

async function superseded(context: ServerContext, data: AudienceData): Promise<string | null> {
	const newest = await newestAudience(context, data.graphId);
	return newest !== null && newest.data.scopeVersion > data.scopeVersion ? `superseded by scope version ${newest.data.scopeVersion}` : null;
}

/** Brings the newest version in line with the registry, recording a new version when the registry changed, and answers it. */
export async function reconcileAudience(context: ServerContext, graphId: string): Promise<FeatureRecord<AudienceData> | null> {
	const allowed = allowedNow(context, graphId);
	let latest = await newestAudience(context, graphId);
	if (latest === null || !same(latest.data.registry, allowed)) {
		const made = await context.features.create<AudienceData>(AUDIENCE, { graph_id: graphId, scope_version: (latest?.data.scopeVersion ?? 0) + 1 });
		if (made.ok) latest = made.record;
		else latest = await newestAudience(context, graphId);
	}
	if (latest === null) return null;
	const { data, key, state } = latest;
	if (state === "aligned") {
		if (beyond(data.surfaces, allowed.surfaces).length > 0 || beyond(data.humans, allowed.humans).length > 0) await context.features.act(AUDIENCE, key, "expose");
		else if (beyond(allowed.surfaces, data.surfaces).length > 0 || beyond(allowed.humans, data.humans).length > 0) await context.features.act(AUDIENCE, key, "widen");
	} else if (state === "widened-pending") await context.features.act(AUDIENCE, key, "invite");
	else if (state === "exposed") await context.features.act(AUDIENCE, key, "remediate");
	else await context.features.act(AUDIENCE, key, "audit");
	return (await context.features.get<AudienceData>(AUDIENCE, key)) ?? latest;
}

/** Why nothing may be posted to a task's room now, or null. An exposure is recorded before the refusal. */
export async function audienceRefusal(context: ServerContext, graphId: string): Promise<string | null> {
	try {
		const latest = await reconcileAudience(context, graphId);
		if (latest?.state !== "exposed") return null;
		const { surfaces, humans } = latest.data.exposed;
		return `audience-exposed: ${[...surfaces, ...humans.map(() => "a person")].join(", ")} may no longer read this task`;
	} catch {
		return "audience-unknown: the registry could not be read, so it is treated as narrowed";
	}
}

export const audienceModule = feature<AudienceData>({
	id: AUDIENCE,
	create: creation({
		role: "operator",
		input: z.object({ graph_id: graphIdSchema, scope_version: z.number().int().min(1) }),
		key: (input) => `${input.graph_id}|${input.scope_version}`,
		guard: async (context) => {
			const newest = await newestAudience(context, context.input.graph_id);
			return newest !== null && newest.data.scopeVersion >= context.input.scope_version ? `stale scope version: ${newest.data.scopeVersion} is newer` : null;
		},
		data: async (context): Promise<AudienceData> => {
			const { graph_id: graphId, scope_version: scopeVersion } = context.input;
			const allowed = allowedNow(context, graphId);
			const before = await newestAudience(context, graphId);
			const room = await context.features.get<BindingData>(BINDINGS, bindingKey(externalIdOf(graphId, null)));
			return {
				graphId,
				scopeVersion,
				surfaces: (before?.data.surfaces ?? allowed.surfaces) as AudienceData["surfaces"],
				humans: before?.data.humans ?? allowed.humans,
				registry: allowed,
				roomThread: before?.data.roomThread ?? (room?.state === "bound" ? room.data.room : null),
				exposed: { surfaces: [], humans: [] },
			};
		},
	}),
	actions: {
		expose: action<AudienceData, Record<string, never>>({
			from: ["aligned"],
			to: "exposed",
			role: "operator",
			input: emptySchema,
			guard: async (context) => {
				const { data } = context.record;
				const old = await superseded(context, data);
				if (old !== null) return old;
				const allowed = allowedNow(context, data.graphId);
				return beyond(data.surfaces, allowed.surfaces).length + beyond(data.humans, allowed.humans).length > 0 ? null : "the registry has not narrowed below the members";
			},
			data: (context) => {
				const { data } = context.record;
				const allowed = allowedNow(context, data.graphId);
				return { ...data, exposed: { surfaces: beyond(data.surfaces, allowed.surfaces), humans: beyond(data.humans, allowed.humans) } };
			},
			event: "room.audience.exposed",
		}),
		remediate: action<AudienceData, Record<string, never>>({
			from: ["exposed"],
			to: "remediated",
			role: "operator",
			input: emptySchema,
			guard: async (context) => {
				const { data } = context.record;
				const old = await superseded(context, data);
				if (old !== null) return old;
				const room = await context.features.get<BindingData>(BINDINGS, bindingKey(externalIdOf(data.graphId, null)));
				if (room?.state === "bound" && data.roomThread !== null && room.data.room !== data.roomThread) return null;
				const { surfaces, invitees } = context.deps.config.deltaRooms;
				const stillIn = data.exposed.surfaces.some((name) => (surfaces as readonly string[]).includes(name)) || data.exposed.humans.some((name) => invitees.includes(name));
				return stillIn ? "access is not revoked and no new room supersedes this one" : null;
			},
			data: async (context) => {
				const { data } = context.record;
				const room = await context.features.get<BindingData>(BINDINGS, bindingKey(externalIdOf(data.graphId, null)));
				return {
					...data,
					surfaces: beyond(data.surfaces, data.exposed.surfaces) as AudienceData["surfaces"],
					humans: beyond(data.humans, data.exposed.humans),
					roomThread: room?.state === "bound" ? room.data.room : data.roomThread,
				};
			},
			event: "room.audience.remediated",
		}),
		widen: action<AudienceData, Record<string, never>>({
			from: ["aligned"],
			to: "widened-pending",
			role: "operator",
			input: emptySchema,
			guard: async (context) => {
				const { data } = context.record;
				const old = await superseded(context, data);
				if (old !== null) return old;
				const allowed = allowedNow(context, data.graphId);
				return beyond(allowed.surfaces, data.surfaces).length + beyond(allowed.humans, data.humans).length > 0 ? null : "the registry added no readers";
			},
		}),
		invite: action<AudienceData, Record<string, never>>({
			from: ["widened-pending"],
			to: "aligned",
			role: "operator",
			input: emptySchema,
			guard: async (context) => {
				const { data } = context.record;
				const old = await superseded(context, data);
				if (old !== null) return old;
				const allowed = allowedNow(context, data.graphId);
				for (const surface of beyond(allowed.surfaces, data.surfaces)) {
					const inbox = await context.features.get(BINDINGS, bindingKey(externalIdOf(data.graphId, surface)));
					if (inbox?.state !== "bound") return `${surface} has no inbox in the room yet`;
				}
				for (const human of beyond(allowed.humans, data.humans)) {
					const member = data.roomThread === null ? null : await context.features.get(MEMBERSHIP, membershipKey(data.roomThread, human));
					if (member?.state !== "in-sync") return "a person added to the audience is not invited yet";
				}
				return null;
			},
			data: (context) => {
				const allowed = allowedNow(context, context.record.data.graphId);
				return { ...context.record.data, surfaces: allowed.surfaces as AudienceData["surfaces"], humans: allowed.humans };
			},
		}),
		audit: action<AudienceData, Record<string, never>>({
			from: ["remediated"],
			to: "aligned",
			role: "operator",
			input: emptySchema,
			guard: async (context) => {
				const { data } = context.record;
				const old = await superseded(context, data);
				if (old !== null) return old;
				const allowed = allowedNow(context, data.graphId);
				return beyond(data.surfaces, allowed.surfaces).length + beyond(data.humans, allowed.humans).length === 0 ? null : "members remain whom the registry does not allow";
			},
			data: ({ record }) => ({ ...record.data, exposed: { surfaces: [], humans: [] } }),
		}),
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			const graphs = new Set<string>();
			for await (const record of walkRecords<AudienceData>(context, AUDIENCE)) graphs.add(record.data.graphId);
			for (const graphId of graphs) await reconcileAudience(context, graphId);
		},
	},
});
