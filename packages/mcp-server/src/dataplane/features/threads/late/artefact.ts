/**
 * CF-THREADS-22: content-addressed artefacts a room can name instead of pasting them. One object per hash; one record per hash and
 * declaring task, so each task's room is an audience of its own.
 */
import { z } from "zod";
import { redact } from "../../../../redact.ts";
import type { ArtefactRef } from "../../../catalogue/threads.ts";
import { action, creation, type FeatureModule, type FeatureRecord, feature, query, walkRecords } from "../../../engine/types.ts";
import { r2Store, type StoreFor } from "./forget.ts";
import { digest, graphId, guarded, mayRead, nothing, sha256 } from "./shared.ts";

export const ARTEFACT = "CF-THREADS-22";
export const ARTEFACT_BYTES_MAX = 1_048_576;
const UPLOAD_TTL_MS = 3_600_000;

type ArtefactData = ArtefactRef & { graphId: string };

const keyOf = (hash: string): string => `artefact/${hash}`;

export function artefactModules(storeFor: StoreFor = r2Store("room-artefacts")): readonly FeatureModule[] {
	const present = async (deps: Parameters<StoreFor>[0], hash: string): Promise<boolean> => {
		const store = storeFor(deps);
		if (store === null) throw new Error("no object store");
		return store.exists(keyOf(hash));
	};
	return [
		feature<ArtefactData>({
			id: ARTEFACT,
			create: creation({
				role: "surface",
				input: z.object({ graph_id: graphId, sha256, media_type: z.string().regex(/^[\w.+-]{1,60}\/[\w.+-]{1,80}$/), bytes: z.number().int().min(1).max(ARTEFACT_BYTES_MAX) }).strict(),
				key: (input) => `${input.sha256}|${input.graph_id}`,
				guard: async ({ input, actor, deps }) => ((await mayRead(deps, actor.surface, input.graph_id)) ? null : "this surface is not in the room's audience"),
				data: ({ input }) => ({ sha256: input.sha256, mediaType: input.media_type, bytes: input.bytes, uri: `s3:room-artefacts/${keyOf(input.sha256)}`, graphId: input.graph_id }),
			}),
			actions: {
				upload: action<ArtefactData, { content_base64: string }>({
					from: ["declared"],
					to: "stored",
					role: "surface",
					input: z.object({ content_base64: z.base64().max(Math.ceil(ARTEFACT_BYTES_MAX / 3) * 4) }).strict(),
					guard: ({ record, input, actor, deps }) =>
						guarded("the object store", async () => {
							if (!(await mayRead(deps, actor.surface, record.data.graphId))) return "this surface is not in the room's audience";
							const bytes = Buffer.from(input.content_base64, "base64");
							if (bytes.length !== record.data.bytes || digest(bytes) !== record.data.sha256) return "the bytes are not the declared ones";
							const text = bytes.toString("utf8");
							if (redact(text) !== text) return "the secret scanner refused the content; nothing was uploaded";
							const store = storeFor(deps);
							if (store === null) return "the object store is not configured; post without the reference and say so";
							if (!(await store.exists(keyOf(record.data.sha256)))) await store.write(keyOf(record.data.sha256), bytes);
							return null;
						}),
				}),
				verify: action<ArtefactData, unknown>({
					from: ["stored"],
					to: "verified",
					role: "surface",
					input: nothing,
					guard: ({ record, actor, deps }) =>
						guarded("the object store", async () => {
							if (!actor.isServer && !(await mayRead(deps, actor.surface, record.data.graphId))) return "this surface is not in the room's audience";
							const store = storeFor(deps);
							if (store === null) return "the object store is not configured";
							const bytes = new Uint8Array(await store.file(keyOf(record.data.sha256)).arrayBuffer());
							return digest(bytes) === record.data.sha256 ? null : "the stored bytes do not match the hash";
						}),
					event: "room.artefact.added",
				}),
				missing: action<ArtefactData, unknown>({
					from: ["declared", "verified"],
					to: "missing",
					role: "server",
					input: nothing,
					guard: ({ record, deps }) =>
						guarded("the object store", async () => {
							if (record.state === "declared" && deps.now().getTime() - Date.parse(record.createdAt) < UPLOAD_TTL_MS) return "the upload may still arrive";
							return (await present(deps, record.data.sha256)) ? "the bytes are still stored" : null;
						}),
				}),
			},
			queries: {
				reference: query({
					role: "surface",
					input: z.object({ sha256 }).strict(),
					run: async ({ input, actor, deps, features }) => {
						const absent = (why: string) => ({ reference: null, line: `[artefact not attached: ${why}]` });
						// Of the declarations in rooms the surface reads, an uploaded one before any other.
						let record: FeatureRecord<ArtefactData> | null = null;
						for (const declared of await features.list<ArtefactData>(ARTEFACT, { keyPrefix: `${input.sha256}|`, limit: 500 })) {
							if (!(await mayRead(deps, actor.surface, declared.data.graphId))) continue;
							record = declared;
							if (declared.state === "stored" || declared.state === "verified") break;
						}
						if (record === null) return absent("unknown");
						if (record.state !== "stored" && record.state !== "verified") return absent(record.state === "missing" ? "its bytes are gone" : "it was not uploaded");
						try {
							if (!(await present(deps, input.sha256))) return absent("its bytes are gone");
						} catch {
							return absent("object store unavailable");
						}
						const { sha256: hash, mediaType, bytes, uri } = record.data;
						return { reference: { sha256: hash, mediaType, bytes, uri }, line: `artefact sha256:${hash} (${mediaType}, ${bytes} bytes)` };
					},
				}),
			},
			sweep: {
				everySeconds: 900,
				run: async (context) => {
					// Each guard reads the store: an upload past its time, bytes retention removed, a stored object not yet checked.
					for await (const record of walkRecords<ArtefactData>(context, ARTEFACT, { state: ["declared", "verified"] })) await context.features.act(ARTEFACT, record.key, "missing");
					for await (const record of walkRecords<ArtefactData>(context, ARTEFACT, { state: "stored" })) await context.features.act(ARTEFACT, record.key, "verify");
				},
			},
		}),
	];
}
