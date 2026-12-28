/** CF-MEMORY-23: whether a served hit was used, read from the ledger, so edge paths gain evidence and never lose it. */
import { z } from "zod";
import type { SubstrateEvent } from "../../../../types.ts";
import type { RecallOutcome } from "../../../catalogue/memory.ts";
import { action, creation, feature, query, walkLedger, type ActionContext, type FeatureRecord } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { shortHash } from "./shared.ts";

const ID = "CF-MEMORY-23";
export const SESSION_LOST_MS = 24 * 3_600_000;

type OutcomeData = Omit<RecallOutcome, "used"> & { readonly sessionId: string };

const cites = (event: SubstrateEvent, documentId: string): boolean => event.action !== "memory.recall.outcome" && (event.summary.includes(documentId) || JSON.stringify(event.payload).includes(documentId));

export const outcomeModule = feature<OutcomeData>({
	id: ID,
	create: creation({
		role: "surface",
		input: z.object({ recallId: z.string().min(1).max(128), documentId: z.string().min(1).max(200), sessionId: z.string().min(1).max(128), path: z.array(z.string().max(63)).max(8) }),
		// Led by the session, so a session's event finds its outcomes without reading the rest.
		key: (input) => `${shortHash(input.sessionId)}|${shortHash(`${input.recallId}|${input.documentId}`)}`,
		guard: async ({ input, actor, deps }) => {
			if (deps.sql === null) return null;
			const rows: Array<{ caller_scope: string }> = await deps.sql`select caller_scope from recall_issued where recall_id = ${input.recallId}`;
			return rows[0] === undefined || rows[0].caller_scope === actor.surface ? null : "a surface reports only on its own recalls";
		},
		data: ({ input }) => input,
	}),
	actions: {
		use: action<OutcomeData, unknown>({
			from: ["SERVED", "UNKNOWN"],
			to: "USED",
			role: "owner",
			input: z.unknown(),
			guard: async (context) => ((await session(context)).cited ? null : "no later event of this session cites the document"),
			event: "memory.recall.outcome",
		}),
		ignore: action<OutcomeData, unknown>({
			from: ["SERVED"],
			to: "IGNORED",
			role: "owner",
			input: z.unknown(),
			guard: async (context) => {
				const seen = await session(context);
				if (seen.cited) return "the session cites the document";
				return seen.ended ? null : "the session has not ended";
			},
			event: "memory.recall.outcome",
		}),
		lose: action<OutcomeData, unknown>({
			from: ["SERVED"],
			to: "UNKNOWN",
			role: "owner",
			input: z.unknown(),
			guard: async (context) => {
				const seen = await session(context);
				if (seen.ended) return "the session ended";
				const last = seen.last ?? context.record.createdAt;
				return context.deps.now().getTime() - Date.parse(last) > SESSION_LOST_MS ? null : "the session is still live";
			},
			event: "memory.recall.outcome",
		}),
	},
	queries: {
		/** Uses per edge of the paths that reached used hits. No feedback leaves every edge absent: weights unchanged. */
		paths: query({
			role: "surface",
			input: z.object({}),
			run: async (context) => {
				const uses: Record<string, number> = {};
				for (const record of await allRecords<OutcomeData>(context, ID, { state: "USED" })) {
					const { path } = record.data;
					for (let at = 1; at < path.length; at++) {
						const edge = `${path[at - 1]} -> ${path[at]}`;
						uses[edge] = (uses[edge] ?? 0) + 1;
					}
				}
				return { uses };
			},
		}),
	},
	observe: {
		wants: (event) => event.session_id !== null && event.action !== "memory.recall.outcome",
		handle: async (event, context) => {
			for (const record of await allRecords<OutcomeData>(context, ID, { state: ["SERVED", "UNKNOWN"], owner: event.surface, keyPrefix: `${shortHash(event.session_id ?? "")}|` })) {
				if (record.data.sessionId !== event.session_id) continue;
				if (cites(event, record.data.documentId)) await context.features.act(ID, record.key, "use");
				else if (event.kind === "session.end" && record.state === "SERVED") await context.features.act(ID, record.key, "ignore");
			}
		},
	},
	sweep: {
		everySeconds: 3600,
		run: async (context) => {
			for (const record of await allRecords(context, ID, { state: "SERVED" })) await context.features.act(ID, record.key, "lose");
		},
	},
});

/** What the owner surface's events of the recall's session say, at or after the recall. */
async function session(context: ActionContext<OutcomeData, unknown>): Promise<{ cited: boolean; ended: boolean; last: string | null }> {
	const record: FeatureRecord<OutcomeData> = context.record;
	const found = { cited: false, ended: false, last: null as string | null };
	for await (const event of walkLedger(context.deps, { session_id: record.data.sessionId, surface: record.owner, since: record.createdAt })) {
		found.last ??= event.ts;
		found.cited ||= cites(event, record.data.documentId);
		found.ended ||= event.kind === "session.end";
		if (found.cited && found.ended) break;
	}
	return found;
}
