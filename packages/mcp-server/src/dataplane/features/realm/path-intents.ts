import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import { action, creation, feature, walkLedger, writerOf, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { actionOf, isoIn, keyOf, observations, passed, sessionIdSchema } from "./shared.ts";

export interface PathIntentData {
	readonly crewId: string;
	readonly member: string;
	readonly pathPrefix: string;
	readonly mode: "read" | "write";
	readonly ttlSeconds: number;
	/** When a waiting claim gives up. */
	readonly waitUntil: string;
	readonly claimedAt: string | null;
	readonly revokedBy: string | null;
}

type Intent = FeatureRecord<PathIntentData>;

const ID = "CF-REALM-07";
const FORMED = "realm.crew.formed";
const RENEWED = "realm.intent.renewed";

/** Claims are decided one crew at a time. */
const lockOf = (crewId: string): string => `realm-intents:${crewId}`;

/** Whole path segments: `src` covers `src/a` and itself, not `srcx`. The empty prefix is the whole repository. */
function overlaps(a: string, b: string): boolean {
	return a === "" || b === "" || a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function conflicts(a: PathIntentData, b: PathIntentData): boolean {
	return a.member !== b.member && (a.mode === "write" || b.mode === "write") && overlaps(a.pathPrefix, b.pathPrefix);
}

async function intentsOf(context: ServerContext, crewId: string): Promise<Intent[]> {
	const records = await context.features.list<PathIntentData>(ID, { state: ["claimed", "waiting"], keyPrefix: `${crewId}:`, limit: 500 });
	return records
		.filter((r) => r.data.crewId === crewId)
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.key.localeCompare(b.key));
}

/** Whether a claim by `wanted.member` would close a cycle of members waiting on each other. */
function closesCycle(intents: readonly Intent[], wanted: PathIntentData): boolean {
	const holders = (of: PathIntentData): string[] => intents.filter((r) => r.state === "claimed" && conflicts(of, r.data)).map((r) => r.data.member);
	const pending = holders(wanted);
	const seen = new Set<string>();
	for (let member = pending.pop(); member !== undefined; member = pending.pop()) {
		if (member === wanted.member) return true;
		if (seen.has(member)) continue;
		seen.add(member);
		for (const r of intents) if (r.state === "waiting" && r.data.member === member) pending.push(...holders(r.data));
	}
	return false;
}

/** Claims every waiting intent nothing blocks, oldest first. The claim guard decides, under the crew's lock. */
async function promote(context: ServerContext, crewId: string): Promise<void> {
	for (const r of await intentsOf(context, crewId)) {
		if (r.state === "waiting" && !passed(r.data.waitUntil, context.deps.now())) await context.features.act(ID, r.key, "claim");
	}
}

/** When the member last showed it still holds the claim. */
async function renewedAt(context: ServerContext, record: Intent): Promise<number> {
	const events = await observations(context.deps, { session_id: record.data.member, actions: [RENEWED], writer: record.owner, since: record.createdAt });
	const renewal = events.find((e) => e.payload["intent"] === record.key);
	return Math.max(Date.parse(record.data.claimedAt ?? record.createdAt), renewal === undefined ? 0 : Date.parse(renewal.ts));
}

async function expired(context: ServerContext, record: Intent): Promise<boolean> {
	if (record.state === "waiting") return passed(record.data.waitUntil, context.deps.now());
	return context.deps.now().getTime() >= (await renewedAt(context, record)) + record.data.ttlSeconds * 1000;
}

export const pathIntents = feature<PathIntentData>({
	id: ID,
	// Crew members and the leader see who holds what.
	read: "surface",
	create: creation({
		role: "surface",
		// Born waiting: claiming happens one crew at a time, so two claims issued together cannot both win.
		state: "waiting",
		input: z.strictObject({
			crewId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
			member: sessionIdSchema,
			pathPrefix: z
				.string()
				.max(1024)
				.refine((p) => !p.startsWith("/") && !p.endsWith("/") && !p.split("/").includes(".."), "a workspace-relative prefix"),
			mode: z.enum(["read", "write"]),
			ttlSeconds: z.number().int().min(10).max(3600).default(300),
			waitSeconds: z.number().int().min(1).max(3600).default(600),
			/** Claiming a path again after a claim on it ended names the next generation. */
			generation: z.number().int().min(0).max(1_000_000).default(0),
		}),
		key: (input) => keyOf(input.crewId, input.member, input.pathPrefix, input.mode, input.generation),
		lock: ({ input }) => lockOf(input.crewId),
		guard: async (context) => {
			const wanted: PathIntentData = { ...context.input, waitUntil: "", claimedAt: null, revokedBy: null };
			return closesCycle(await intentsOf(context, context.input.crewId), wanted)
				? "this claim would deadlock: its holder is already waiting on this member"
				: null;
		},
		data: ({ input, deps }) => ({
			crewId: input.crewId,
			member: input.member,
			pathPrefix: input.pathPrefix,
			mode: input.mode,
			ttlSeconds: input.ttlSeconds,
			waitUntil: isoIn(deps.now(), input.waitSeconds),
			claimedAt: null,
			revokedBy: null,
		}),
		effect: (context) => promote(context, context.input.crewId),
	}),
	actions: {
		claim: action<PathIntentData, Record<string, never>>({
			from: ["waiting"],
			to: "claimed",
			role: "server",
			input: z.strictObject({}),
			lock: ({ record }) => lockOf(record.data.crewId),
			guard: async (context) =>
				(await intentsOf(context, context.record.data.crewId)).some((r) => r.state === "claimed" && conflicts(context.record.data, r.data))
					? "a conflicting claim is held"
					: null,
			data: ({ record, deps }) => ({ ...record.data, claimedAt: deps.now().toISOString() }),
			event: "realm.intent.claimed",
		}),
		release: action<PathIntentData, Record<string, never>>({
			from: ["claimed"],
			to: "released",
			role: "owner",
			input: z.strictObject({}),
			effect: (context) => promote(context, context.record.data.crewId),
			event: "realm.intent.released",
		}),
		revoke: action<PathIntentData, Record<string, never>>({
			from: ["claimed"],
			to: "revoked",
			role: "surface",
			input: z.strictObject({}),
			// The leader is whoever first recorded forming the crew.
			guard: async ({ deps, record, actor }) => {
				if (actor.isOperator) return null;
				// Newest first, so the last match is the first recorded forming.
				let leader: string | null = null;
				for await (const e of walkLedger(deps, { kind: "note", action: FORMED })) {
					const writer = writerOf(e);
					if (writer !== null && actionOf(e) === FORMED && e.payload["crewId"] === record.data.crewId) leader = writer;
				}
				return leader === actor.surface ? null : "only the crew leader revokes a claim";
			},
			data: ({ record, actor }) => ({ ...record.data, revokedBy: actor.surface }),
			effect: (context) => promote(context, context.record.data.crewId),
		}),
		expire: action<PathIntentData, Record<string, never>>({
			from: ["claimed", "waiting"],
			to: "expired",
			role: "server",
			input: z.strictObject({}),
			guard: async (context) => ((await expired(context, context.record)) ? null : "the claim is still held or still within its wait"),
			effect: (context) => promote(context, context.record.data.crewId),
		}),
	},
	observe: {
		wants: (event: SubstrateEvent) => event.kind === "session.end",
		handle: async (event, context) => {
			for (const record of await context.features.list<PathIntentData>(ID, { state: "claimed", limit: 500 })) {
				if (record.data.member === event.session_id && record.owner === writerOf(event)) await context.features.act(ID, record.key, "release");
			}
		},
	},
	sweep: {
		everySeconds: 10,
		run: async (context) => {
			const crews = new Set<string>();
			for (const record of await context.features.list<PathIntentData>(ID, { state: ["claimed", "waiting"], limit: 500 })) {
				crews.add(record.data.crewId);
				if (await expired(context, record)) await context.features.act(ID, record.key, "expire");
			}
			for (const crewId of crews) await promote(context, crewId);
		},
	},
});
