/** CF-INSIGHTS-02: each snapshot row as a finding that stays accepted or dismissed until the row is really gone. */
import { z } from "zod";
import type { InsightFinding, InsightFindingRuling } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import { fingerprints, Iso, lastUsable, NONE, nowMs, Reason, selfOrOperator, WATCH } from "./shared.ts";
import type { Row, WatchData } from "./watch.ts";

export const FINDING = "CF-INSIGHTS-02";
export const NOTICE = "CF-INSIGHTS-08";

export interface FindingData extends InsightFinding {
	readonly watchKey: string;
	readonly watchOwner: string;
	readonly ruling: InsightFindingRuling | null;
	readonly acceptedBy: string | null;
}

const CellValue = z.union([z.string().max(400), z.number(), z.boolean(), z.null()]);
const create = z.strictObject({
	watchKey: z.string().min(1).max(200),
	watchOwner: z.string().min(1).max(64),
	insightId: z.string().min(1).max(64),
	fingerprint: z.string().min(1).max(32),
	row: z.record(z.string().max(100), CellValue),
	repo: z.string().max(200).nullable(),
});
const dismissInput = z.strictObject({ reason: Reason, until: Iso.optional() });

/** Whether the watch's newest usable snapshot holds the fingerprint, and whether that snapshot is complete. */
async function presence(context: ServerContext, data: FindingData): Promise<{ held: boolean; complete: boolean }> {
	const watch = await context.features.get<WatchData>(WATCH, data.watchKey);
	const newest = watch?.data.history.at(-1);
	const usable = watch === null ? undefined : lastUsable(watch.data.history);
	return { held: usable !== undefined && fingerprints(usable).has(data.fingerprint), complete: newest?.complete === true };
}

const expired = (context: ServerContext, ruling: InsightFindingRuling | null): boolean => ruling?.until !== undefined && nowMs(context) >= Date.parse(ruling.until);

export async function reconcileFindings(context: ServerContext, watch: FeatureRecord<WatchData>): Promise<void> {
	const newest = watch.data.history.at(-1);
	if (newest === undefined || newest.state === "unavailable") return;
	const present = fingerprints(newest);
	for (const print of present.keys()) {
		const row: Row | undefined = watch.data.rows[print];
		if (row === undefined) continue;
		const made = await context.features.create<FindingData>(FINDING, {
			watchKey: watch.key,
			watchOwner: watch.owner,
			insightId: watch.data.spec.insightId,
			fingerprint: print,
			row,
			repo: watch.repo,
		});
		if (!made.ok || !made.replayed) continue;
		if (made.record.state === "resolved") await context.features.act(FINDING, made.record.key, "reopen");
		else if (made.record.state === "dismissed" && expired(context, made.record.data.ruling)) await context.features.act(FINDING, made.record.key, "expire");
	}
	if (!newest.complete) return;
	for await (const record of walkRecords<FindingData>(context, FINDING, { keyPrefix: `${watch.key}|`, state: ["open", "accepted"] })) {
		if (!present.has(record.data.fingerprint)) await context.features.act(FINDING, record.key, "resolve");
	}
}

export function findingModule(): FeatureModule {
	return feature<FindingData>({
		id: FINDING,
		read: (actor, record) => actor.isOperator || actor.surface === record.data.watchOwner,
		create: creation<FindingData, z.infer<typeof create>>({
			role: "server",
			input: create,
			key: (input) => `${input.watchKey}|${input.fingerprint}`,
			repo: (input) => input.repo,
			event: "insights.finding.opened",
			data: ({ input, deps }) => {
				const at = deps.now().toISOString();
				return { insightId: input.insightId, fingerprint: input.fingerprint, row: input.row, firstSeenAt: at, lastSeenAt: at, seenCount: 1, watchKey: input.watchKey, watchOwner: input.watchOwner, ruling: null, acceptedBy: null };
			},
		}),
		actions: {
			accept: action<FindingData, unknown>({
				from: ["open"],
				to: "accepted",
				role: "surface",
				input: NONE,
				// The watch's readers, or a surface the brief offered this finding to (which needed the insight and the grant).
				guard: async ({ actor, record, features }) => {
					if (selfOrOperator(actor, record.data.watchOwner)) return null;
					const offered = await features.list(NOTICE, { keyPrefix: `${record.key}|${actor.surface}|`, state: "delivered", limit: 1 });
					return offered.length > 0 ? null : "only a surface that may read the snapshot, or was offered the finding, accepts it";
				},
				data: ({ record, actor }) => ({ ...record.data, acceptedBy: actor.surface, ruling: { decision: "accepted", by: actor.surface, reason: "accepted" } }),
				event: "insights.finding.accepted",
			}),
			dismiss: action<FindingData, z.infer<typeof dismissInput>>({
				from: ["open"],
				to: "dismissed",
				role: "surface",
				input: dismissInput,
				guard: ({ actor, record }) => (selfOrOperator(actor, record.data.watchOwner) ? null : "dismissal needs the watch owner or an operator"),
				data: ({ record, actor, input }) => ({ ...record.data, ruling: { decision: "dismissed", by: actor.surface, reason: input.reason, ...(input.until === undefined ? {} : { until: input.until }) } }),
				event: "insights.finding.dismissed",
			}),
			resolve: action<FindingData, unknown>({
				from: ["open", "accepted"],
				to: "resolved",
				role: "server",
				input: NONE,
				guard: async (context) => {
					const { held, complete } = await presence(context, context.record.data);
					return complete && !held ? null : "no complete snapshot shows the finding gone";
				},
				event: "insights.finding.resolved",
			}),
			reopen: action<FindingData, unknown>({
				from: ["resolved"],
				to: "open",
				role: "server",
				input: NONE,
				guard: async (context) => ((await presence(context, context.record.data)).held ? null : "the newest snapshot does not hold it"),
				data: ({ record, deps }) => ({ ...record.data, ruling: null, acceptedBy: null, lastSeenAt: deps.now().toISOString(), seenCount: record.data.seenCount + 1 }),
				event: "insights.finding.opened",
			}),
			expire: action<FindingData, unknown>({
				from: ["dismissed"],
				to: "open",
				role: "server",
				input: NONE,
				guard: async (context) => {
					if (!expired(context, context.record.data.ruling)) return "the dismissal has not expired";
					return (await presence(context, context.record.data)).held ? null : "the finding is no longer present";
				},
				data: ({ record }) => ({ ...record.data, ruling: null }),
				event: "insights.finding.opened",
			}),
		},
		queries: {
			/** A watch's findings with how often and how recently each was seen. */
			list: query({
				role: "surface",
				input: z.strictObject({ watchKey: z.string().min(1).max(200) }),
				run: async (context) => {
					const watch = await context.features.get<WatchData>(WATCH, context.input.watchKey);
					if (watch === null || !(context.actor.isOperator || context.actor.surface === watch.owner)) return { findings: [] };
					const records = await context.features.list<FindingData>(FINDING, { keyPrefix: `${watch.key}|`, limit: 200 });
					return {
						findings: records.map((record) => {
							const seen = watch.data.seen[record.data.fingerprint];
							return { key: record.key, state: record.state, row: record.data.row, firstSeenAt: record.data.firstSeenAt, lastSeenAt: seen?.last ?? record.data.lastSeenAt, seenCount: seen?.count ?? record.data.seenCount };
						}),
					};
				},
			}),
		},
	});
}
