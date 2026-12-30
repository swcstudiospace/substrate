/** CF-SKILLS-15 lane lessons, 16 cited lesson follow-through, 17 teachable revision. */
import { z } from "zod";
import { normalizeSubject } from "../../../memory-policy.ts";
import { redact } from "../../../redact.ts";
import { isTeachable } from "../../../teachable.ts";
import { type MemoryEntry, SURFACES, type Surface } from "../../../types.ts";
import type { SkillLaneLesson, SkillLessonCitation, SkillLessonPromotion, SkillLessonReport, SkillTeachableLine, SkillTeachableRevision } from "../../catalogue/skills.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type ServerContext, walkLedger, walkRecords, writerOf } from "../../engine/types.ts";
import { DAY_MS, NONE, type None, Note, sha256, Slug } from "./shared.ts";

export const LANE = "CF-SKILLS-15";
export const CITATION = "CF-SKILLS-16";
export const TEACHABLE = "CF-SKILLS-17";

/** Every memory entry under a subject prefix, newest first. Throws when the index cannot be read. */
async function entries(deps: FeatureDeps, subjectPrefix: string, reader: Surface, repo: string | null): Promise<MemoryEntry[]> {
	const index = deps.substrate.index;
	if (!index) throw new Error("the index is unreadable");
	const found: MemoryEntry[] = [];
	let cursor: { before: string; beforeId: string } | undefined;
	for (let pages = 0; pages < 50; pages += 1) {
		const page = await index.searchMemoryPage(
			{ query: "", subjectPrefix, kind: "fact", limit: 100, includeSuperseded: false, ...(repo === null ? {} : { scope: `repo:${repo}` }), ...cursor },
			{ surface: reader, ...(repo === null ? {} : { repo }) },
		);
		found.push(...page.entries);
		if (!page.next) break;
		cursor = { before: page.next.before, beforeId: page.next.before_id };
	}
	return found;
}

// ── CF-SKILLS-15 ────────────────────────────────────────────────────────────

export interface LaneData extends SkillLaneLesson {
	readonly claimSha256: string;
	readonly repo: string | null;
	readonly promotion: SkillLessonPromotion | null;
	readonly reason: string | null;
}

interface Distilled {
	surface: Surface;
	graphId: string;
	nodeId: string;
	claim: string;
	sourceIds: string[];
	repo: string | null;
}

const Claim = z.string().min(1).max(1_000);
const Sources = z.array(z.string().min(1).max(200)).min(1).max(20);
const lanePrefix = (surface: string, graphId: string, nodeId: string): string => `${surface}|${graphId}|${nodeId}|`;

/** Distils the lesson of a node a server-written release event shows completed. */
async function distil(context: ServerContext, surface: Surface, graphId: string, nodeId: string, eventId: string): Promise<void> {
	const graph = await context.deps.substrate.getGraph(graphId);
	const node = graph?.nodes.find((candidate) => candidate.node_id === nodeId);
	if (node?.state !== "completed") return;
	// Any surface may append a handoff to any node: only the lane's own, or the server's, speaks for the lane.
	let handoff: string | undefined;
	for await (const event of walkLedger(context.deps, { graph_id: graphId, node_id: nodeId, kind: "handoff" })) {
		const writer = writerOf(event);
		if (writer !== surface && writer !== "server") continue;
		handoff = event.summary;
		break;
	}
	const claim = redact(handoff ?? `completed ${node.linear_identifier ?? nodeId}`).slice(0, 1_000);
	const claimSha256 = sha256(claim);
	const repo = (graph as { repo?: string | null }).repo ?? null;
	const held: { key: string; state: string; data: LaneData }[] = [];
	for await (const record of walkRecords<LaneData>(context, LANE, { keyPrefix: lanePrefix(surface, graphId, nodeId) })) held.push(record);
	if (held.some((record) => record.data.claimSha256 === claimSha256)) return;
	const sourceIds = [graphId, nodeId, eventId];
	const rejected = held.find((record) => record.state === "rejected");
	if (rejected) await context.features.act(LANE, rejected.key, "redistil", { claim, sourceIds });
	else await context.features.create(LANE, { surface, graphId, nodeId, claim, sourceIds, repo });
}

const laneModule: FeatureModule = (() => {
	const written = new WeakMap<object, SkillLessonPromotion>();
	const subjectOf = (data: LaneData): string => `lesson:lanes/${data.surface}-${data.graphId}-${data.nodeId}`.toLowerCase();
	const scopeOf = (data: LaneData): string => (data.repo === null ? `agent:${data.surface}` : `repo:${data.repo}`);
	const dedupe = async (context: Pick<ServerContext, "features">, key: string): Promise<void> => {
		await context.features.act(LANE, key, "dedupe");
	};
	return feature<LaneData>({
		id: LANE,
		read: "surface",
		create: creation<LaneData, Distilled>({
			role: "server",
			input: z.strictObject({
				surface: z.enum(SURFACES),
				graphId: Slug,
				nodeId: Slug,
				claim: Claim,
				sourceIds: Sources,
				repo: z.string().max(200).nullable().default(null),
			}),
			key: (input) => `${lanePrefix(input.surface, input.graphId, input.nodeId)}${sha256(redact(input.claim))}`,
			data: ({ input }) => ({ ...input, claim: redact(input.claim), claimSha256: sha256(redact(input.claim)), promotion: null, reason: null }),
			effect: (context) => dedupe(context, context.record.key),
			event: "skills.lesson.distilled",
		}),
		actions: {
			dedupe: action<LaneData, None>({
				from: ["distilled"],
				to: "duplicate",
				role: "server",
				input: NONE,
				guard: async ({ record, deps }) => {
					const own = subjectOf(record.data);
					const found = await entries(deps, "lesson:", record.data.surface as Surface, record.data.repo);
					return found.some((entry) => entry.subject !== own && entry.scope === scopeOf(record.data) && entry.text.includes(record.data.claim)) ? null : "no lesson in the scope carries this claim";
				},
			}),
			accept: action<LaneData, None>({
				from: ["distilled"],
				to: "promoted",
				role: "surface",
				input: NONE,
				lock: ({ record }) => `skills:lesson:${record.key}`,
				guard: async (context) => {
					const { record, actor, deps, features } = context;
					const { data } = record;
					if (actor.isServer || (!actor.isOperator && actor.surface === data.surface)) return "a different surface or an operator accepts a lesson";
					const subject = subjectOf(data);
					// Agent scope belongs to the lane's surface; repo scope is written by whoever accepts.
					const writer = data.repo === null ? (data.surface as Surface) : actor.surface;
					const body = ["[lessonbank]", "milestone: lanes", `phase: ${subject.slice(subject.indexOf("/") + 1)}`, "outcome: success", `source: ${data.sourceIds.join(", ")}`, "", data.claim].join("\n");
					const result = await deps.substrate.writeMemory(
						{ scope: scopeOf(data), kind: "fact", subject, text: body, writer, idempotency_key: `lane-lesson:${sha256(record.key)}`, ...(data.repo === null ? {} : { repo: data.repo }) },
						writer,
					);
					if (result.outcome === "accepted" && result.verified_persisted && result.entry) {
						written.set(context, { memoryId: result.entry.id, subject, mergedFrom: data.sourceIds });
						return null;
					}
					if (result.outcome === "accepted" || result.reason.startsWith("store.")) return "the gate or the index is down; the lesson stays distilled";
					await features.act(LANE, record.key, "reject", { reason: result.reason });
					return `the governed gate refused the lesson: ${result.reason}`;
				},
				data: (context) => ({ ...context.record.data, promotion: written.get(context) ?? null }),
				event: "skills.lesson.promoted",
			}),
			reject: action<LaneData, { reason: string }>({
				from: ["distilled"],
				to: "rejected",
				role: "surface",
				input: z.strictObject({ reason: Note }),
				guard: ({ record, actor }) => (actor.isServer || actor.isOperator || actor.surface !== record.data.surface ? null : "a different surface or an operator rejects a lesson"),
				data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
				event: "skills.lesson.rejected",
			}),
			redistil: action<LaneData, { claim: string; sourceIds: string[] }>({
				from: ["rejected"],
				to: "distilled",
				role: "server",
				input: z.strictObject({ claim: Claim, sourceIds: Sources }),
				guard: ({ record, input }) => (sha256(redact(input.claim)) === record.data.claimSha256 ? "the claim has not changed" : null),
				data: ({ record, input }) => ({ ...record.data, claim: redact(input.claim), claimSha256: sha256(redact(input.claim)), sourceIds: input.sourceIds, reason: null }),
				effect: (context) => dedupe(context, context.record.key),
			}),
		},
		observe: {
			wants: (event) => event.graph_id !== null && event.node_id !== null && (event.payload["action"] === "released" || event.payload["action"] === "forced"),
			handle: async (event, context) => {
				if (writerOf(event) === "server" && event.graph_id !== null && event.node_id !== null) await distil(context, event.surface, event.graph_id, event.node_id, event.id);
			},
		},
	});
})();

// ── CF-SKILLS-16 ────────────────────────────────────────────────────────────

export const CITATION_DUE_DAYS = 14;

export interface CitationData extends SkillLessonCitation {
	readonly repo: string | null;
	readonly report: SkillLessonReport | null;
}

interface Cite {
	lessonId: string;
	milestone: string;
	phase: string;
	dueInDays: number;
	repo?: string | undefined;
}

/** The newest `lesson-outcome:` entry for exactly this lesson, milestone and phase. */
async function reportOf(deps: FeatureDeps, data: CitationData): Promise<SkillLessonReport | null> {
	const subject = `lesson-outcome:${data.lessonId}`.toLowerCase();
	for (const entry of await entries(deps, subject, data.citedBy as Surface, data.repo)) {
		if (entry.subject?.toLowerCase() !== subject) continue;
		const lines = entry.text.split("\n");
		const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2).trim();
		const result = field("result");
		if (lines[0]?.trim() !== "[lessonbankoutcome]" || field("milestone") !== data.milestone || field("phase") !== data.phase) continue;
		if (result === "success" || result === "partial" || result === "failure") return { result, reportMemoryId: entry.id };
	}
	return null;
}

const citationModule: FeatureModule = (() => {
	const found = new WeakMap<object, SkillLessonReport>();
	const operatorOnly = ({ actor }: { actor: { isServer: boolean } }) => (actor.isServer ? "only an operator waives a citation" : null);
	return feature<CitationData>({
		id: CITATION,
		read: "surface",
		create: creation<CitationData, Cite>({
			role: "surface",
			input: z.strictObject({
				lessonId: z.string().regex(/^[a-z0-9_-]{1,128}$/),
				milestone: Slug,
				phase: Slug,
				dueInDays: z.number().int().min(1).max(180).default(CITATION_DUE_DAYS),
				repo: z.string().max(200).optional(),
			}),
			key: (input) => `${input.lessonId}|${input.milestone}|${input.phase}`,
			repo: (input) => input.repo,
			data: ({ input, actor, deps }) => ({
				lessonId: input.lessonId,
				milestone: input.milestone,
				phase: input.phase,
				citedBy: actor.surface,
				dueAt: new Date(deps.now().getTime() + input.dueInDays * DAY_MS).toISOString(),
				repo: input.repo ?? null,
				report: null,
			}),
			event: "skills.citation.recorded",
		}),
		actions: {
			due: action<CitationData, None>({
				from: ["cited"],
				to: "due",
				role: "server",
				input: NONE,
				guard: ({ record, deps }) => (deps.now().getTime() >= Date.parse(record.data.dueAt) ? null : "the due time has not passed"),
				event: "skills.citation.due",
			}),
			report: action<CitationData, None>({
				from: ["cited", "due"],
				to: "reported",
				role: "surface",
				input: NONE,
				guard: async (context) => {
					const report = await reportOf(context.deps, context.record.data);
					if (!report) return "no lesson-outcome entry for this lesson, milestone and phase exists";
					found.set(context, report);
					return null;
				},
				data: (context) => ({ ...context.record.data, report: found.get(context) ?? null }),
				event: "skills.citation.reported",
			}),
			waive: action<CitationData, { reason: string }>({ from: ["due"], to: "waived", role: "operator", input: z.strictObject({ reason: Note }), guard: operatorOnly }),
			withdraw: action<CitationData, { reason: string }>({ from: ["cited"], to: "waived", role: "operator", input: z.strictObject({ reason: Note }), guard: operatorOnly }),
		},
		sweep: {
			everySeconds: 600,
			run: async (context) => {
				for await (const record of walkRecords(context, CITATION, { state: ["cited", "due"] })) {
					const reported = await context.features.act(CITATION, record.key, "report");
					// An unreadable bank does not make a citation due.
					if (!reported.ok && reported.code === "dataplane.refused" && record.state === "cited") await context.features.act(CITATION, record.key, "due");
				}
			},
		},
	});
})();

// ── CF-SKILLS-17 ────────────────────────────────────────────────────────────

export interface TeachableData extends SkillTeachableLine {
	readonly keptId: string | null;
	readonly revision: SkillTeachableRevision | null;
}

/** The surface's live teachables. Without the index no line is judged. */
async function teachables(deps: FeatureDeps, surface: Surface): Promise<MemoryEntry[]> {
	if (!deps.substrate.index) throw new Error("the index is unreadable");
	return (await deps.substrate.teachablesForSurface(surface)).filter((entry) => isTeachable(entry.kind, entry.subject));
}

const liveIds = async (deps: FeatureDeps, data: { surface: string; subject: string }): Promise<string[]> =>
	(await teachables(deps, data.surface as Surface)).filter((entry) => normalizeSubject(entry.subject) === data.subject).map((entry) => entry.id);

const teachableModule: FeatureModule = (() => {
	const seen = new WeakMap<object, string[]>();
	const counted = (from: readonly string[], to: "forked" | "single", accept: (live: number) => boolean, event?: string) =>
		action<TeachableData, None>({
			from,
			to,
			role: "surface",
			input: NONE,
			guard: async (context) => {
				const live = await liveIds(context.deps, context.record.data);
				seen.set(context, live);
				return accept(live.length) ? null : "the live entries say otherwise";
			},
			data: (context) => ({ ...context.record.data, liveIds: seen.get(context) ?? [], keptId: null }),
			...(event === undefined ? {} : { event }),
		});
	const judge = async (context: ServerContext, surface: Surface): Promise<void> => {
		if (!context.deps.substrate.index) return;
		const subjects = new Map<string, number>();
		for (const entry of await teachables(context.deps, surface)) {
			const subject = normalizeSubject(entry.subject);
			if (subject) subjects.set(subject, (subjects.get(subject) ?? 0) + 1);
		}
		for await (const record of walkRecords<TeachableData>(context, TEACHABLE, { keyPrefix: `${surface}|` })) {
			subjects.delete(record.data.subject);
			const { features } = context;
			if (record.state === "forked") await features.act(TEACHABLE, record.key, "settle");
			else if (record.state === "single" || record.state === "consolidated") await features.act(TEACHABLE, record.key, "fork");
			else if (record.data.keptId && !(await liveIds(context.deps, record.data)).includes(record.data.keptId)) await features.act(TEACHABLE, record.key, "refuse");
		}
		for (const [subject, count] of subjects) if (count > 1) await context.features.create(TEACHABLE, { surface, subject });
	};
	return feature<TeachableData>({
		id: TEACHABLE,
		read: "surface",
		create: creation<TeachableData, { subject: string; surface?: Surface | undefined }>({
			role: "surface",
			input: z.strictObject({ subject: z.string().min(1).max(200), surface: z.enum(SURFACES).optional() }),
			key: (input, actor) => `${input.surface ?? actor.surface}|${normalizeSubject(input.subject)}`,
			guard: async ({ deps, input, actor }) => {
				const surface = input.surface ?? actor.surface;
				if (surface !== actor.surface && !actor.isServer && !actor.isOperator) return "a surface records its own teachable lines";
				const subject = normalizeSubject(input.subject);
				return subject && (await liveIds(deps, { surface, subject })).length > 0 ? null : "no live teachable carries that subject";
			},
			data: async ({ deps, input, actor }) => {
				const surface = input.surface ?? actor.surface;
				const subject = normalizeSubject(input.subject) ?? "";
				return { surface, subject, liveIds: await liveIds(deps, { surface, subject }), keptId: null, revision: null };
			},
			effect: async ({ features, record }) => {
				if (record.data.liveIds.length > 1) await features.act(TEACHABLE, record.key, "fork");
			},
		}),
		actions: {
			fork: counted(["single", "consolidated"], "forked", (live) => live > 1, "skills.teachable.forked"),
			settle: counted(["forked"], "single", (live) => live <= 1),
			propose: action<TeachableData, { keptId: string }>({
				from: ["forked"],
				to: "proposed",
				role: "surface",
				input: z.strictObject({ keptId: Slug }),
				guard: async (context) => {
					const { record, input, actor, deps } = context;
					if (!actor.isOperator && actor.surface !== record.data.surface) return "the owning surface names the entry to keep";
					const live = await liveIds(deps, record.data);
					seen.set(context, live);
					return live.includes(input.keptId) ? null : "that entry is not live on this line";
				},
				data: (context) => ({ ...context.record.data, liveIds: seen.get(context) ?? [], keptId: context.input.keptId }),
			}),
			confirm: action<TeachableData, None>({
				from: ["proposed"],
				to: "consolidated",
				role: "surface",
				input: NONE,
				lock: ({ record }) => `skills:teachable:${record.key}`,
				guard: async ({ record, actor, deps, features }) => {
					const { data } = record;
					if (actor.isServer || (!actor.isOperator && actor.surface === data.surface)) return "a peer or an operator confirms";
					const live = await liveIds(deps, data);
					const kept = data.keptId;
					// A retry after a partial forget sees fewer entries; only a new or missing one voids the proposal.
					if (kept === null || !live.includes(kept) || live.some((id) => !data.liveIds.includes(id))) {
						await features.act(TEACHABLE, record.key, "refuse");
						return "the line changed since the proposal; it is forked again";
					}
					const retired = live.filter((id) => id !== kept);
					if (retired.length > 0) await deps.substrate.memoryForget({ reason: "operator", entry_ids: retired, actor: actor.isOperator ? "human" : "agent" }, { surface: actor.surface });
					return (await liveIds(deps, data)).length === 1 ? null : "the retired entries still read as live";
				},
				data: ({ record, actor }) => ({
					...record.data,
					liveIds: record.data.keptId ? [record.data.keptId] : [],
					revision: { keptId: record.data.keptId ?? "", retiredIds: record.data.liveIds.filter((id) => id !== record.data.keptId), decidedBy: actor.surface },
				}),
				event: "skills.teachable.consolidated",
			}),
			refuse: action<TeachableData, None>({
				from: ["proposed"],
				to: "forked",
				role: "surface",
				input: NONE,
				guard: ({ record, actor }) => (actor.isServer || actor.isOperator || actor.surface !== record.data.surface ? null : "a peer or an operator refuses"),
				data: ({ record }) => ({ ...record.data, keptId: null }),
			}),
		},
		observe: {
			wants: (event) => event.payload["action"] === "teachable",
			handle: (event, context) => judge(context, event.surface),
		},
		sweep: {
			everySeconds: 600,
			run: async (context) => {
				for (const surface of SURFACES) await judge(context, surface);
			},
		},
	});
})();

export const lessonModules: readonly FeatureModule[] = [laneModule, citationModule, teachableModule];
