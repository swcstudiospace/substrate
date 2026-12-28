/** Helpers shared by the late thread features: access checks, recorded room messages and reads of Delta. */
import { createHash } from "node:crypto";
import { z } from "zod";
import { mayUseGraphRoom } from "../../../../guest-tenants.ts";
import { authorizeMemoryScope } from "../../../../memory-scope.ts";
import { isSurfaceName } from "../../../../repo-scope.ts";
import type { SubstrateEvent, Surface } from "../../../../types.ts";
import { type FeatureDeps, walkLedger, writerOf } from "../../../engine/types.ts";

/** Ids never hold `|`, the separator of composite record keys. */
export const id = z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/);
export const graphId = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
export const surfaceName = z.string().max(40).refine((value): value is Surface => isSurfaceName(value), "not a surface name");
export const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
export const nothing = z.object({}).strict().optional();

export function digest(...parts: readonly (string | Uint8Array)[]): string {
	const hash = createHash("sha256");
	for (const part of parts) hash.update(part);
	return hash.digest("hex");
}

/** A reason instead of a throw, for a guard whose dependency did not answer. */
export async function guarded(dependency: string, work: () => Promise<string | null>): Promise<string | null> {
	try {
		return await work();
	} catch {
		return `${dependency} did not answer; nothing was changed`;
	}
}

/** Whether a surface may read a task's room: guest seating, the task's memory scope and its repository. */
export async function mayRead(deps: FeatureDeps, surface: Surface, graph: string): Promise<boolean> {
	if (!mayUseGraphRoom(deps.config.guests, surface, graph)) return false;
	if (!authorizeMemoryScope(deps.substrate.memoryScopeView?.() ?? deps.config.memoryScope, surface, `graph:${graph}`, "read").ok) return false;
	return (await deps.substrate.scopedGraphRefusal("dataplane", surface, graph)) === null;
}

export interface RecordedMessage {
	readonly eventId: string;
	readonly at: string;
	readonly graphId: string;
	readonly threadId: string;
	readonly messageId: string;
	readonly from: string;
	readonly to: string;
}

/** The ledger note a delivered room message leaves, or null for any other event and for one the server did not write. */
export function recordedMessage(event: SubstrateEvent): RecordedMessage | null {
	const { action, thread_id: threadId, message_id: messageId, from, to } = event.payload;
	if (action !== "room.message" || event.graph_id === null || writerOf(event) !== "server") return null;
	if (typeof threadId !== "string" || typeof messageId !== "string" || typeof from !== "string" || typeof to !== "string") return null;
	return { eventId: event.id, at: event.ts, graphId: event.graph_id, threadId, messageId, from, to };
}

/** A task's recorded messages, oldest first. Throws when the ledger does not answer. */
export async function recordedMessages(deps: FeatureDeps, graph: string): Promise<RecordedMessage[]> {
	const messages: RecordedMessage[] = [];
	for await (const event of walkLedger(deps, { graph_id: graph, action: "room.message" })) {
		const message = recordedMessage(event);
		if (message !== null) messages.push(message);
	}
	return messages.reverse();
}

const readBody = z.object({
	messages: z.array(
		z.object({ from: z.string(), text: z.string(), message_id: z.string(), sent_at: z.string().nullable(), author: z.object({ id: z.string(), name: z.string() }).optional(), instruction: z.boolean().optional() }),
	),
});
export type ReadMessage = z.infer<typeof readBody>["messages"][number];

export type RoomReadResult = { readonly ok: true; readonly messages: ReadMessage[] } | { readonly ok: false; readonly refused: boolean; readonly error: string };

/** `room_read` as `surface`. `refused`: the surface may not read it; otherwise Delta or the rooms did not answer. */
export async function readRoom(deps: FeatureDeps, surface: Surface, graph: string, source: "room" | "inbox"): Promise<RoomReadResult> {
	try {
		const reply = await deps.substrate.roomRead(surface, { graph_id: graph, source, limit: 50 });
		const body = reply.status === 200 ? readBody.safeParse(reply.body) : null;
		if (body?.success === true) return { ok: true, messages: body.data.messages };
		const refused = reply.status === 401 || reply.status === 403;
		return { ok: false, refused, error: typeof reply.body.error === "string" ? reply.body.error : "delta-unavailable" };
	} catch {
		return { ok: false, refused: false, error: "delta-unavailable" };
	}
}

/** The words of one delivered message as Delta holds them now, read as the box's surface; null when Delta no longer returns it. Throws when Delta cannot be read. */
export async function deliveredText(deps: FeatureDeps, graph: string, to: string, messageId: string): Promise<ReadMessage | null> {
	const reader = isSurfaceName(to) ? to : deps.config.deltaRooms.surfaces[0];
	if (reader === undefined) throw new Error("no surface is configured to read rooms");
	const read = await readRoom(deps, reader, graph, to === "room" ? "room" : "inbox");
	if (!read.ok) throw new Error(read.error);
	return read.messages.find((message) => message.message_id === messageId) ?? null;
}
