/** CF-INSIGHTS-08: open findings offered, one bounded line each, in the brief of a session they concern. */
import { z } from "zod";
import type { BriefFindingDelivery, BriefFindingNotice } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, type ServerContext, walkRecords, writerOf } from "../../engine/types.ts";
import type { Surface } from "../../../types.ts";
import { FINDING, type FindingData, NOTICE } from "./findings.ts";
import { LIVE_PORTS, type InsightsPorts } from "./ports.ts";
import { insightRefusal, NONE, RepoName, selfOrOperator, sha, SurfaceName } from "./shared.ts";

const MAX_NOTICES = 5;
const LINE_MAX = 240;
export const NOTICE_BUDGET_MS = 800;

export interface NoticeData extends BriefFindingNotice {
	readonly sessionId: string;
}

/** A finding with no repository cannot be checked against repository scope, so only its watch's owner is told. */
const reaches = (finding: { readonly repo: string | null; readonly data: FindingData }, surface: string): boolean => finding.repo !== null || finding.data.watchOwner === surface;

const create = z.strictObject({
	findingKey: z.string().min(1).max(200),
	surface: SurfaceName,
	sessionId: z.string().min(1).max(200),
	repo: z.union([RepoName, z.literal("")]),
	matchedOn: z.array(z.enum(["repo", "graph", "surface"])).min(1).max(3),
	line: z.string().min(1).max(LINE_MAX),
});

export interface BriefTarget {
	readonly surface: Surface;
	readonly sessionId: string;
	readonly repo?: string | null | undefined;
	readonly graphId?: string | null | undefined;
}
export interface FindingSection {
	readonly lines: readonly string[];
	readonly delivery: BriefFindingDelivery | null;
}

async function offer(context: ServerContext, ports: InsightsPorts, target: BriefTarget): Promise<FindingSection> {
	const lines: string[] = [];
	const findingKeys: string[] = [];
	for await (const finding of walkRecords<FindingData>(context, FINDING, { state: "open" })) {
		const { data } = finding;
		const matchedOn: ("repo" | "graph" | "surface")[] = [];
		if (finding.repo !== null && finding.repo === target.repo) matchedOn.push("repo");
		if (target.graphId && data.row["graph_id"] === target.graphId) matchedOn.push("graph");
		if (data.watchOwner === target.surface || data.row["surface"] === target.surface) matchedOn.push("surface");
		if (matchedOn.length === 0 || !reaches(finding, target.surface) || insightRefusal(context.deps, ports, target.surface, data.insightId, finding.repo) !== null) continue;
		const summary = Object.entries(data.row)
			.map(([column, value]) => `${column}=${String(value)}`)
			.join(" ");
		const made = await context.features.create<NoticeData>(NOTICE, {
			findingKey: finding.key,
			surface: target.surface,
			sessionId: target.sessionId,
			repo: finding.repo ?? "",
			matchedOn,
			line: `${data.insightId} [${finding.key}] ${summary}`.replace(/\s+/g, " ").slice(0, LINE_MAX),
		});
		if (!made.ok || made.record.state === "lapsed") continue;
		if (made.record.state === "candidate") await context.features.act(NOTICE, made.record.key, "deliver");
		lines.push(made.record.data.line);
		findingKeys.push(finding.key);
		if (lines.length === MAX_NOTICES) break;
	}
	return { lines, delivery: lines.length === 0 ? null : { sessionId: target.sessionId, findingKeys, bytes: Buffer.byteLength(lines.join("\n")), at: context.deps.now().toISOString() } };
}

/** The brief's finding section; empty when it cannot be read inside its budget. */
export async function composeFindingNotices(context: ServerContext, target: BriefTarget, ports: InsightsPorts = LIVE_PORTS, budgetMs = NOTICE_BUDGET_MS): Promise<FindingSection> {
	const none: FindingSection = { lines: [], delivery: null };
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<FindingSection>((resolve) => {
		timer = setTimeout(() => resolve(none), budgetMs);
	});
	try {
		return await Promise.race([offer(context, ports, target), late]);
	} catch {
		return none;
	} finally {
		clearTimeout(timer);
	}
}

/** Acts on or lapses the notices of one finding, as its state says. */
async function follow(context: ServerContext, findingKey: string): Promise<void> {
	for await (const notice of walkRecords<NoticeData>(context, NOTICE, { keyPrefix: `${findingKey}|`, state: ["candidate", "delivered"] })) {
		if (!(await context.features.act(NOTICE, notice.key, "acted")).ok) await context.features.act(NOTICE, notice.key, "lapse");
	}
}

const FINDING_EVENTS = new Set(["insights.finding.accepted", "insights.finding.dismissed", "insights.finding.resolved"]);

export function noticeModule(ports: InsightsPorts): FeatureModule {
	return feature<NoticeData>({
		id: NOTICE,
		read: (actor, record) => selfOrOperator(actor, record.data.surface),
		create: creation<NoticeData, z.infer<typeof create>>({
			role: "server",
			input: create,
			key: (input) => `${input.findingKey}|${input.surface}|${sha(input.sessionId)}`,
			repo: (input) => input.repo || null,
			data: ({ input }) => ({ findingKey: input.findingKey, surface: input.surface, sessionId: input.sessionId, repo: input.repo, matchedOn: input.matchedOn, line: input.line }),
		}),
		actions: {
			deliver: action<NoticeData, unknown>({
				from: ["candidate"],
				to: "delivered",
				role: "server",
				input: NONE,
				guard: async ({ record, features, deps }) => {
					const finding = await features.get<FindingData>(FINDING, record.data.findingKey);
					if (finding === null || finding.state !== "open") return "the finding is not open";
					if (!reaches(finding, record.data.surface)) return "a finding with no repository is its watch owner's alone";
					return insightRefusal(deps, ports, SurfaceName.parse(record.data.surface), finding.data.insightId, finding.repo);
				},
				event: "insights.notice.delivered",
			}),
			acted: action<NoticeData, unknown>({
				from: ["delivered"],
				to: "acted",
				role: "server",
				input: NONE,
				guard: async ({ record, features }) => {
					const finding = await features.get<FindingData>(FINDING, record.data.findingKey);
					return finding?.state === "accepted" && finding.data.acceptedBy === record.data.surface ? null : "the recipient has not accepted the finding";
				},
				event: "insights.notice.acted",
			}),
			lapse: action<NoticeData, unknown>({
				from: ["candidate", "delivered"],
				to: "lapsed",
				role: "server",
				input: NONE,
				guard: async ({ record, features }) => {
					const finding = await features.get<FindingData>(FINDING, record.data.findingKey);
					return finding?.state === "resolved" || finding?.state === "dismissed" ? null : "the finding is neither resolved nor dismissed";
				},
			}),
		},
		observe: {
			wants: (event) => FINDING_EVENTS.has(event.action ?? "") && writerOf(event) === "server",
			handle: async (event, context) => {
				const key = event.payload["key"];
				if (typeof key === "string") await follow(context, key);
			},
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for await (const notice of walkRecords<NoticeData>(context, NOTICE, { state: ["candidate", "delivered"] })) {
					if (!(await context.features.act(NOTICE, notice.key, "acted")).ok) await context.features.act(NOTICE, notice.key, "lapse");
				}
			},
		},
	});
}
