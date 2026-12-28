/**
 * CF-LEDGER-14: a payload is committed to the chain as a salted digest; destroying the salt leaves a commitment no guess
 * can confirm, and no chained byte changes.
 */
import { domainDigestHex } from "@substrate/ledger";
import { z } from "zod";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import type { BlindedLeaf } from "../../catalogue/ledger.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, walkLedger, writerOf } from "../../engine/types.ts";
import { allRecords, noInput, operatorWriter, refusal, sessionEvent, surfaceWriter, zDigest, zId, zRepo } from "./common.ts";

/** What the writer puts in the event payload as `payload_commitment`. The salt is 32 random bytes in hex. */
export const blindCommitment = (salt: string, content: string): string => domainDigestHex("substrate.leaf.v1", [salt, content]);

export interface BlindedData extends BlindedLeaf {
	/** The surface that wrote the event. */
	writer: Surface;
	/** The memory entry the payload belongs to: forgetting it erases the content. */
	entryId?: string;
	salt?: string;
	content?: string;
}

const leafInput = z.strictObject({ event_id: zId, session_id: zId, repo: zRepo.optional() });
const saltInput = z.strictObject({ salt: zDigest, content: z.string().min(1).max(8000) });

const FORGET_ACTION = "memory.forget";

/** Whether a `memory.forget` note by `event`'s writer reaches content of `data`'s writer. */
function forgets(deps: FeatureDeps, event: SubstrateEvent, data: Pick<BlindedData, "writer" | "entryId">): boolean {
	const writer = writerOf(event);
	const ids = event.payload["entry_ids"];
	return data.entryId !== undefined && Array.isArray(ids) && ids.includes(data.entryId) && (writer === data.writer || operatorWriter(deps, writer));
}

async function forgotten(deps: FeatureDeps, data: BlindedData): Promise<boolean> {
	if (data.entryId === undefined) return false;
	for await (const event of walkLedger(deps, { action: FORGET_ACTION }, Number.POSITIVE_INFINITY)) if (forgets(deps, event, data)) return true;
	return false;
}

export const blinded: FeatureModule = feature<BlindedData>({
	id: "CF-LEDGER-14",
	read: (actor, record) => actor.isOperator || actor.surface === record.data.writer,
	create: creation<BlindedData, z.infer<typeof leafInput>>({
		role: "surface",
		input: leafInput,
		key: (input) => input.event_id,
		repo: (input) => input.repo,
		guard: ({ deps, actor, input }) =>
			refusal(async () => {
				const event = await sessionEvent(deps, input.session_id, input.event_id);
				if (event === null) return "no such event in the session";
				const writer = surfaceWriter(writerOf(event));
				if (writer === null || (!actor.isServer && writer !== actor.surface)) return "only the event's writer may seal its payload";
				if (event.repo !== null && event.repo !== input.repo) return "repo must name the event's repository";
				return zDigest.safeParse(event.payload["payload_commitment"]).success ? null : "the event carries no payload_commitment";
			}),
		data: async ({ deps, input }) => {
			const event = await sessionEvent(deps, input.session_id, input.event_id);
			const writer = event === null ? null : surfaceWriter(writerOf(event));
			if (event === null || writer === null) throw new Error("the event is gone");
			const entryId = event.payload["entry_id"];
			return {
				eventId: input.event_id,
				saltRef: `salt:${input.event_id}`,
				payloadCommitment: String(event.payload["payload_commitment"]),
				writer,
				...(typeof entryId === "string" ? { entryId } : {}),
			};
		},
	}),
	actions: {
		store: action<BlindedData, z.infer<typeof saltInput>>({
			from: ["sealed"],
			to: "readable",
			role: "surface",
			input: saltInput,
			guard: ({ deps, actor, record, input }) => {
				if (!actor.isOperator && !actor.isServer && actor.surface !== record.data.writer) return "only the event's writer may store its content";
				if (blindCommitment(input.salt, input.content) !== record.data.payloadCommitment) return "the salt and content do not give the commitment";
				return refusal(async () => ((await forgotten(deps, record.data)) ? "the memory entry is forgotten" : null));
			},
			data: ({ record, input }) => ({ ...record.data, salt: input.salt, content: input.content }),
		}),
		erase: action<BlindedData, unknown>({
			from: ["readable"],
			to: "erased",
			role: "operator",
			input: noInput,
			data: ({ record }) => {
				const { salt: _salt, content: _content, ...kept } = record.data;
				return kept;
			},
			event: "ledger.payload.erased",
		}),
	},
	// The event holds only the commitment, so its record is metadata-only until, and unless, the salt is stored.
	observe: {
		wants: (event) => (event.payload["action"] === FORGET_ACTION ? true : event.session_id !== null && event.payload["payload_commitment"] !== undefined && surfaceWriter(writerOf(event)) !== null),
		handle: async (event, context) => {
			if (event.payload["action"] === FORGET_ACTION) {
				for (const record of await allRecords<BlindedData>(context, "CF-LEDGER-14", { state: "readable" })) {
					if (forgets(context.deps, event, record.data)) await context.features.act("CF-LEDGER-14", record.key, "erase");
				}
				return;
			}
			await context.features.create("CF-LEDGER-14", { event_id: event.id, session_id: event.session_id, ...(event.repo === null ? {} : { repo: event.repo }) });
		},
	},
});
