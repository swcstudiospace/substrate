/** Test doubles for the late thread features: the service's rooms, graph and object store at their public boundaries. */
import { z } from "zod";
import type { S3Like } from "../../../../blob-store-s3.ts";
import { NO_GUEST_TENANTS } from "../../../../guest-tenants.ts";
import type { Substrate } from "../../../../service.ts";
import type { SubstrateEvent, Surface } from "../../../../types.ts";
import type { SubstrateConfig } from "../../../../config.ts";
import { type Actor, creation, type FeatureModule, feature } from "../../../engine/types.ts";
import type { ReadMessage } from "./shared.ts";

export const omp: Actor = { surface: "omp", isOperator: false, isServer: false };
export const codex: Actor = { surface: "codex", isOperator: false, isServer: false };
export const claude: Actor = { surface: "claude-code", isOperator: false, isServer: false };
export const operator: Actor = { surface: "claude-code", isOperator: true, isServer: false };

export const GRAPH = "ut-abc-00000001";
export const NOW = new Date("2026-12-28T12:00:00.000Z");

export function config(patch: Partial<SubstrateConfig> = {}): Partial<SubstrateConfig> {
	return {
		guests: NO_GUEST_TENANTS,
		memoryScope: { registry: new Map(), grants: [] },
		deltaRooms: { mode: "on", organization: "org", cli: "/bin/delta", surfaces: ["omp", "codex", "claude-code"], invitees: [], refusedInvitees: 0, operators: ["user-1"], trustServerAccount: false, watch: false },
		...patch,
	};
}

export function event(eventId: string, payload: Record<string, unknown>, patch: Partial<SubstrateEvent> = {}): SubstrateEvent {
	return {
		id: eventId,
		ts: NOW.toISOString(),
		surface: "substrate",
		session_id: null,
		graph_id: GRAPH,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: null,
		branch: null,
		actor: "agent",
		kind: "note",
		summary: eventId,
		payload: { substrate_writer: patch.surface ?? "server", ...payload },
		...(typeof payload.action === "string" ? { action: payload.action } : {}),
		hash: eventId,
		prev: null,
		...patch,
	};
}

/** The ledger note of a delivered room message. */
export function delivered(messageId: string, from: string, to = "room", graph = GRAPH, thread = "t-room"): SubstrateEvent {
	return event(`ev-${messageId}`, { action: "room.message", graph_id: graph, thread_id: thread, message_id: messageId, from, to, sent_at: null }, { graph_id: graph });
}

export function message(messageId: string, from: string, text: string, instruction?: boolean): ReadMessage {
	return { from, text, message_id: messageId, sent_at: null, ...(instruction === undefined ? {} : { author: { id: "user-1", name: "Op" }, instruction }) };
}

export interface FakeRooms {
	/** Messages per graph, oldest first; every box of a graph reads the same list. */
	readonly boxes: Map<string, ReadMessage[]>;
	readonly posts: { surface: Surface; graph: string; text: string }[];
	/** Surfaces refused reading. */
	readonly revoked: Set<string>;
	readonly substrate: Pick<Substrate, "roomRead" | "roomPost" | "scopedGraphRefusal">;
}

export function fakeRooms(seed: Record<string, ReadMessage[]> = {}): FakeRooms {
	const boxes = new Map(Object.entries(seed));
	const posts: FakeRooms["posts"] = [];
	const revoked = new Set<string>();
	return {
		boxes,
		posts,
		revoked,
		substrate: {
			roomRead: async (surface, input) => {
				if (surface === null || revoked.has(surface)) return { status: 403, body: { ok: false, error: "memory-scope-not-granted" } };
				return { status: 200, body: { ok: true, messages: boxes.get(String(input.graph_id)) ?? [] } };
			},
			roomPost: async (surface, input) => {
				if (surface === null) return { status: 401, body: { ok: false } };
				const graph = String(input.graph_id);
				const text = String(input.text);
				posts.push({ surface, graph, text });
				boxes.set(graph, [...(boxes.get(graph) ?? []), message(`posted-${posts.length}`, surface, text)]);
				return { status: 200, body: { ok: true, delivered_to: "room", message_id: `posted-${posts.length}` } };
			},
			scopedGraphRefusal: async () => null,
		},
	};
}

export function memoryStore(): { store: S3Like; objects: Map<string, Uint8Array>; writes: string[] } {
	const objects = new Map<string, Uint8Array>();
	const writes: string[] = [];
	return {
		objects,
		writes,
		store: {
			write: async (key, data) => {
				writes.push(key);
				objects.set(key, new Uint8Array(data));
				return data.byteLength;
			},
			exists: async (key) => objects.has(key),
			file: (key) => ({
				arrayBuffer: async () => {
					const found = objects.get(key);
					if (found === undefined) throw new Error("no such key");
					return new Uint8Array(found).buffer;
				},
			}),
			delete: async (key) => {
				objects.delete(key);
			},
		},
	};
}

/** A stand-in for another worker's feature: records created with exactly the data given. */
export function recordsOf(id: FeatureModule["id"], state: string): FeatureModule {
	return feature<Record<string, unknown>>({
		id,
		create: creation({ role: "surface", input: z.record(z.string(), z.unknown()), key: (input) => String(input.key), state, data: ({ input }) => input }),
		actions: {},
	});
}
