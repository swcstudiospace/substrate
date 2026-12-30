/** CF-INSIGHTS-04: one edition per recipient and period, composed from stored snapshots. */
import { z } from "zod";
import type { InsightDigestEdition, InsightDigestSchedule } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { InsightsPorts } from "./ports.ts";
import { fingerprints, floorTo, insightRefusal, iso, NONE, nowMs, RepoName, sha, SurfaceName, WATCH } from "./shared.ts";
import type { WatchData } from "./watch.ts";

export const DIGEST = "CF-INSIGHTS-04";

export interface DigestData {
	readonly schedule: InsightDigestSchedule;
	readonly periodStart: string;
	readonly edition: InsightDigestEdition | null;
}

const create = z.strictObject({
	recipient: SurfaceName.optional(),
	insightIds: z.array(z.string().regex(/^[a-z0-9-]{1,64}$/)).min(1).max(20),
	repo: RepoName.optional(),
	everySeconds: z.number().int().min(3600).max(92 * 86_400),
});

const periodMs = (data: DigestData): number => data.schedule.everySeconds * 1000;
/** Whether `periods` whole periods have passed since the current one opened. */
const passed = (context: ServerContext, data: DigestData, periods: number): boolean => nowMs(context) >= Date.parse(data.periodStart) + periods * periodMs(data);

async function compose(context: ServerContext, ports: InsightsPorts, record: FeatureRecord<DigestData>): Promise<InsightDigestEdition> {
	const { schedule, periodStart } = record.data;
	const end = iso(Date.parse(periodStart) + periodMs(record.data));
	const recipient = SurfaceName.parse(schedule.recipient);
	const sections: InsightDigestEdition["sections"][number][] = [];
	const missing: string[] = [];
	for (const insightId of schedule.insightIds) {
		let added = 0;
		let removed = 0;
		let found = false;
		if (insightRefusal(context.deps, ports, recipient, insightId, schedule.repo) === null) {
			for await (const watch of walkRecords<WatchData>(context, WATCH, { keyPrefix: `${recipient}|${insightId}|` })) {
				if (schedule.repo !== undefined && watch.repo !== schedule.repo) continue;
				if (schedule.repo === undefined && insightRefusal(context.deps, ports, recipient, insightId, watch.repo) !== null) continue;
				const inPeriod = watch.data.history.filter((entry) => entry.state !== "unavailable" && entry.takenAt >= periodStart && entry.takenAt < end);
				const first = inPeriod[0];
				const last = inPeriod.at(-1);
				if (first === undefined || last === undefined) continue;
				found = true;
				const before = fingerprints(first);
				const after = fingerprints(last);
				for (const print of after.keys()) if (!before.has(print)) added += 1;
				for (const print of before.keys()) if (!after.has(print)) removed += 1;
			}
		}
		if (found) sections.push({ insightId, added, removed, summary: `${insightId}: ${added} added, ${removed} removed` });
		else missing.push(insightId);
	}
	return { scheduleKey: record.key, periodStart, sections, missing };
}

export function digestModule(ports: InsightsPorts): FeatureModule {
	const composed = (to: "ready" | "failed", event: string) =>
		action<DigestData, unknown>({
			from: ["composing"],
			to,
			role: "server",
			input: NONE,
			guard: async (context) => {
				const sections = (await compose(context, ports, context.record)).sections.length;
				return (sections > 0) === (to === "ready") ? null : to === "ready" ? "no listed insight has a snapshot in the period" : "a section can be composed";
			},
			data: async (context) => ({ ...context.record.data, edition: await compose(context, ports, context.record) }),
			event,
		});
	const finish = async (context: ServerContext, key: string): Promise<void> => {
		if (!(await context.features.act(DIGEST, key, "ready")).ok) await context.features.act(DIGEST, key, "fail");
	};
	const open = (from: readonly string[], periods: number) =>
		action<DigestData, unknown>({
			from,
			to: "scheduled",
			role: "server",
			input: NONE,
			guard: (context) => (passed(context, context.record.data, periods) ? null : "the next period has not been reached"),
			// Periods missed while the server was away are skipped to the one that last ended.
			data: (context) => {
				const size = periodMs(context.record.data);
				const start = Date.parse(context.record.data.periodStart);
				const ended = Math.floor((nowMs(context) - start) / size) - 1;
				return { ...context.record.data, periodStart: iso(start + Math.max(1, ended) * size) };
			},
		});
	return feature<DigestData>({
		id: DIGEST,
		read: (actor, record) => actor.isOperator || actor.surface === record.data.schedule.recipient,
		create: creation<DigestData, z.infer<typeof create>>({
			role: "surface",
			input: create,
			key: (input, actor) => `${input.recipient ?? actor.surface}|${sha(JSON.stringify([...new Set(input.insightIds)].sort()))}|${input.repo ?? ""}`,
			repo: (input) => input.repo,
			guard: ({ input, actor }) => {
				if (input.recipient !== undefined && input.recipient !== actor.surface && !actor.isOperator) return "a surface schedules digests for itself; an operator for any surface";
				return input.insightIds.every((id) => ports.catalog().some((entry) => entry.id === id)) ? null : "no insight has one of those ids";
			},
			data: ({ input, actor, deps }) => ({
				schedule: { recipient: input.recipient ?? actor.surface, insightIds: [...new Set(input.insightIds)].sort(), everySeconds: input.everySeconds, ...(input.repo === undefined ? {} : { repo: input.repo }) },
				periodStart: iso(floorTo(deps.now().getTime(), input.everySeconds * 1000)),
				edition: null,
			}),
		}),
		actions: {
			compose: action<DigestData, unknown>({
				from: ["scheduled"],
				to: "composing",
				role: "server",
				input: NONE,
				guard: (context) => (passed(context, context.record.data, 1) ? null : "the period has not ended"),
				effect: (context) => finish(context, context.record.key),
			}),
			ready: composed("ready", "insights.digest.ready"),
			fail: composed("failed", "insights.digest.failed"),
			fetch: action<DigestData, unknown>({
				from: ["ready"],
				to: "read",
				role: "surface",
				input: NONE,
				guard: ({ actor, record }) => (actor.isServer || actor.surface === record.data.schedule.recipient ? null : "only the recipient fetches its edition"),
				event: "insights.digest.read",
			}),
			lapse: open(["ready"], 2),
			reopen: open(["read", "failed"], 1),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for await (const record of walkRecords<DigestData>(context, DIGEST)) {
					if (record.state === "composing") await finish(context, record.key);
					else if (record.state === "ready") await context.features.act(DIGEST, record.key, "lapse");
					else if (record.state === "read" || record.state === "failed") await context.features.act(DIGEST, record.key, "reopen");
					else await context.features.act(DIGEST, record.key, "compose");
				}
			},
		},
	});
}
