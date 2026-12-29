/** CF-INSIGHTS-13: fabric suggestions kept from first sight until two full evaluations no longer produce them. */
import { z } from "zod";
import type { FabricSuggestionRecord, FabricSuggestionRuling } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { InsightsPorts } from "./ports.ts";
import { floorTo, Iso, iso, MINUTE, NONE, nowMs, Reason, sha } from "./shared.ts";

export const SUGGESTION = "CF-INSIGHTS-13";
const SLOT_MS = 15 * MINUTE;

export interface SuggestionData extends FabricSuggestionRecord {
	readonly takenBy: string | null;
	readonly ruling: FabricSuggestionRuling | null;
}
interface Evaluation {
	readonly at: string;
	/** Record keys the evaluation produced. */
	readonly produced: readonly string[];
	readonly unreadable: readonly string[];
}
type Data = SuggestionData | Evaluation;

const Id = z.string().min(1).max(120);
const create = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("suggestion"), suggestionId: Id, resource: Id, evidence: z.string().max(1000), severity: z.string().max(40) }),
	z.strictObject({ kind: z.literal("evaluation"), slot: Iso, produced: z.array(z.string().max(260)).max(500), unreadable: z.array(Id).max(100) }),
]);
const ruling = z.strictObject({ reason: Reason, until: Iso });

const keyOf = (suggestionId: string, resource: string): string => {
	const key = `s|${suggestionId}|${resource}`;
	return key.length <= 256 ? key : `s|${sha(key, 64)}`;
};

const evaluations = async (context: ServerContext, limit: number): Promise<Evaluation[]> =>
	(await context.features.list<Evaluation>(SUGGESTION, { keyPrefix: "eval|", order: "newest", limit })).map((record) => record.data);

export function suggestionModule(ports: InsightsPorts): FeatureModule {
	const producedNow = async (context: ServerContext, key: string): Promise<boolean> => (await evaluations(context, 1))[0]?.produced.includes(key) === true;
	const reopen = (from: string, expiry: boolean) =>
		action<Data, unknown>({
			from: [from],
			to: "open",
			role: "server",
			input: NONE,
			guard: async (context) => {
				const { key, data } = context.record;
				if (!key.startsWith("s|")) return "only a suggestion reopens";
				const until = (data as SuggestionData).ruling?.until;
				if (expiry && (until === null || until === undefined || nowMs(context) < Date.parse(until))) return "the dismissal has not expired";
				return (await producedNow(context, key)) ? null : "the newest evaluation does not produce it";
			},
			data: ({ record }) => ({ ...(record.data as SuggestionData), takenBy: null, ruling: null }),
			event: "insights.suggestion.opened",
		});
	return feature<Data>({
		id: SUGGESTION,
		read: "surface",
		create: creation<Data, z.infer<typeof create>>({
			role: "server",
			input: create,
			state: ({ input }) => (input.kind === "suggestion" ? "open" : "cleared"),
			key: (input) => (input.kind === "suggestion" ? keyOf(input.suggestionId, input.resource) : `eval|${input.slot}`),
			data: ({ input, deps }) => {
				const at = deps.now().toISOString();
				if (input.kind === "evaluation") return { at, produced: input.produced, unreadable: input.unreadable };
				const { kind: _kind, ...suggestion } = input;
				return { ...suggestion, firstSeenAt: at, lastSeenAt: at, takenBy: null, ruling: null };
			},
			effect: async ({ input, record, deps }) => {
				if (input.kind !== "suggestion") return;
				await deps.substrate.emit(
					{ surface: "substrate", kind: "note", summary: `fabric suggestion ${input.suggestionId} opened for ${input.resource}`, session_id: `dataplane:${SUGGESTION}:${record.key}`, payload: { action: "insights.suggestion.opened", feature: SUGGESTION, key: record.key }, idempotency_key: `dataplane.${SUGGESTION}.opened.${sha(record.key, 32)}` },
					{ writer: "server" },
				);
			},
		}),
		actions: {
			take: action<Data, unknown>({
				from: ["open"],
				to: "taken",
				role: "surface",
				input: NONE,
				guard: ({ record }) => (record.key.startsWith("s|") ? null : "not a suggestion"),
				data: ({ record, actor }) => ({ ...(record.data as SuggestionData), takenBy: actor.surface }),
			}),
			dismiss: action<Data, z.infer<typeof ruling>>({
				from: ["open"],
				to: "dismissed",
				role: "operator",
				input: ruling,
				guard: (context) => (Date.parse(context.input.until) > nowMs(context) ? null : "the expiry must be ahead"),
				data: ({ record, input, actor }) => ({ ...(record.data as SuggestionData), ruling: { by: actor.surface, reason: input.reason, until: input.until } }),
				event: "insights.suggestion.dismissed",
			}),
			clear: action<Data, unknown>({
				from: ["open", "taken"],
				to: "cleared",
				role: "server",
				input: NONE,
				guard: async (context) => {
					const two = await evaluations(context, 2);
					const { resource } = context.record.data as SuggestionData;
					const gone = two.length === 2 && two.every((evaluation) => !evaluation.produced.includes(context.record.key) && !evaluation.unreadable.includes(resource));
					return gone ? null : "two full evaluations without it are needed";
				},
				event: "insights.suggestion.cleared",
			}),
			expire: reopen("dismissed", true),
			reappear: reopen("cleared", false),
		},
		queries: {
			list: query({
				role: "surface",
				input: z.strictObject({ state: z.enum(["open", "taken", "dismissed", "cleared"]).optional() }),
				run: async (context) => {
					const records = await context.features.list<SuggestionData>(SUGGESTION, { keyPrefix: "s|", limit: 200, ...(context.input.state === undefined ? {} : { state: context.input.state }) });
					const recent = await evaluations(context, 100);
					return {
						suggestions: records.map((record) => ({ key: record.key, state: record.state, ...record.data, lastSeenAt: recent.find((evaluation) => evaluation.produced.includes(record.key))?.at ?? record.data.lastSeenAt })),
					};
				},
			}),
		},
		sweep: {
			everySeconds: SLOT_MS / 1000,
			run: async (context) => {
				const report = await ports.fabric(context.deps);
				if (report === null) return;
				const produced = report.suggestions.map((suggestion) => keyOf(suggestion.id, suggestion.resource));
				await context.features.create(SUGGESTION, { kind: "evaluation", slot: iso(floorTo(nowMs(context), SLOT_MS)), produced, unreadable: [...report.unreadable] });
				for (const suggestion of report.suggestions) {
					const made = await context.features.create<SuggestionData>(SUGGESTION, {
						kind: "suggestion",
						suggestionId: suggestion.id,
						resource: suggestion.resource,
						evidence: suggestion.evidence.slice(0, 1000),
						severity: suggestion.severity,
					});
					if (!made.ok || !made.replayed) continue;
					if (made.record.state === "cleared") await context.features.act(SUGGESTION, made.record.key, "reappear");
					else if (made.record.state === "dismissed") await context.features.act(SUGGESTION, made.record.key, "expire");
				}
				for await (const record of walkRecords(context, SUGGESTION, { keyPrefix: "s|", state: ["open", "taken"] })) {
					if (!produced.includes(record.key)) await context.features.act(SUGGESTION, record.key, "clear");
				}
			},
		},
	});
}
