/** CF-PLANNING-05: a stale section write becomes a three-way merge against the version the writer started from. */
import { z } from "zod";
import { canonicalMemoryScope } from "../../../memory-scope.ts";
import type { PlanningMergeHunk, PlanningMergeSession } from "../../catalogue/planning.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import type { Surface } from "../../../types.ts";
import { merge3, render, type Segment } from "./diff3.ts";
import { allRecords, DocId, Empty, graphIndex, isoAfter, isPast, readSection, Scope, scopeAccess, SectionText, sha256, writeSection } from "./shared.ts";

const ID = "CF-PLANNING-05";
const SESSION_SECONDS = 86_400;

export interface MergeData extends PlanningMergeSession {
	readonly ours: string;
	readonly theirs: string;
	readonly segments: readonly Segment[];
	readonly hunks: readonly PlanningMergeHunk[];
	readonly manual: Readonly<Record<string, string>>;
	readonly merged?: string;
	readonly expiresAt: string;
}

const Input = z.strictObject({ scope: Scope, doc: DocId, section: DocId, baseVersion: z.number().int().min(1), text: SectionText });
type Input = z.infer<typeof Input>;

const subjectOf = (doc: string, section: string): string => `planning-doc:${doc}#${section}`;

/** The text of one earlier version of a section, or null when it can no longer be read. */
async function versionText(deps: FeatureDeps, surface: Surface, input: { scope: string; doc: string; section: string; baseVersion: number }): Promise<string | null> {
	const subject = subjectOf(input.doc, input.section);
	const scope = canonicalMemoryScope(input.scope);
	if (scope === null) return null;
	let cursor: { before: string; beforeId: string } | null = null;
	for (let pages = 0; pages < 10; pages += 1) {
		const page: Awaited<ReturnType<ReturnType<typeof graphIndex>["searchMemoryPage"]>> = await graphIndex(deps).searchMemoryPage(
			{ scope, subjectPrefix: subject, kind: "fact", limit: 100, includeSuperseded: true, ...(cursor === null ? {} : cursor) },
			{ surface },
		);
		const found = page.entries.find((entry) => entry.subject === subject && entry.scope === scope && entry.version === input.baseVersion);
		if (found !== undefined) return found.text;
		if (page.next === null) break;
		cursor = { before: page.next.before, beforeId: page.next.before_id };
	}
	return null;
}

const refused = async (context: ServerContext, surface: Surface, input: Input): Promise<string | null> => {
	const { deps } = context;
	if (!scopeAccess(deps, surface, input.scope, "read") || !scopeAccess(deps, surface, input.scope, "write")) return "a merge needs read and write access to the scope";
	const current = await readSection(deps, surface, input.scope, input.doc, input.section);
	if (current === null) return "the section does not exist, so there is nothing to merge";
	if (current.version === input.baseVersion) return "the section has not moved: write it with this expected version";
	if ((await versionText(deps, surface, input)) === null) {
		return `version ${input.baseVersion} can no longer be read: this stays a two-way conflict with version ${current.version}; read the section and merge by hand`;
	}
	return null;
};

async function standing(context: ServerContext & { record: FeatureRecord<MergeData> }) {
	const { data } = context.record;
	return readSection(context.deps, data.surface as Surface, data.scope, data.doc, data.section);
}

export const mergeSessions: FeatureModule = feature<MergeData>({
	id: ID,
	create: creation<MergeData, Input>({
		role: "surface",
		input: Input,
		key: (input) => `${sha256(JSON.stringify([input.scope, input.doc, input.section])).slice(0, 32)}|${input.baseVersion}|${sha256(input.text)}`,
		guard: (context) => refused(context, context.actor.surface, context.input),
		async data(context) {
			const { input, actor, deps } = context;
			const base = await versionText(deps, actor.surface, input);
			const current = await readSection(deps, actor.surface, input.scope, input.doc, input.section);
			if (base === null || current === null) throw new Error("the section cannot be read");
			const { segments, hunks } = merge3(base, input.text, current.text);
			return {
				scope: input.scope,
				doc: input.doc,
				section: input.section,
				baseVersion: input.baseVersion,
				currentVersion: current.version,
				surface: actor.surface,
				ours: input.text,
				theirs: current.text,
				segments,
				hunks,
				manual: {},
				expiresAt: isoAfter(context, SESSION_SECONDS),
			};
		},
		event: "planning.merge.opened",
		async effect(context) {
			const { record } = context;
			if (record.data.hunks.length > 0) return;
			// Changes that do not overlap need nobody: combine and write them.
			if ((await context.features.act(ID, record.key, "resolve", { resolutions: [] })).ok) await context.features.act(ID, record.key, "apply");
		},
	}),
	actions: {
		resolve: action<MergeData, { resolutions: { hunk: number; resolution: "ours" | "theirs" | "manual"; text?: string | undefined }[] }>({
			from: ["conflicted"],
			to: "merged",
			role: "owner",
			input: z.strictObject({
				resolutions: z.array(z.strictObject({ hunk: z.number().int().min(0), resolution: z.enum(["ours", "theirs", "manual"]), text: z.string().max(4000).optional() })).max(400),
			}),
			guard({ record, input }) {
				const given = new Set(input.resolutions.map((entry) => entry.hunk));
				if (input.resolutions.some((entry) => entry.hunk >= record.data.hunks.length)) return "there is no such hunk";
				if (input.resolutions.some((entry) => entry.resolution === "manual" && entry.text === undefined)) return "a manual resolution carries its text";
				return record.data.hunks.every((hunk, index) => hunk.resolution !== null || given.has(index)) ? null : "every overlapping hunk needs a resolution";
			},
			data({ record, input }) {
				const hunks = record.data.hunks.map((hunk, index) => ({ ...hunk, resolution: input.resolutions.find((entry) => entry.hunk === index)?.resolution ?? hunk.resolution }));
				const manual = Object.fromEntries(input.resolutions.filter((entry) => entry.text !== undefined).map((entry) => [String(entry.hunk), entry.text ?? ""]));
				const merged = render({ segments: record.data.segments, hunks }, new Map(Object.entries(manual).map(([index, text]) => [Number(index), text])));
				return { ...record.data, hunks, manual, merged };
			},
		}),
		apply: action<MergeData, object>({
			from: ["merged"],
			to: "applied",
			role: "owner",
			input: Empty,
			lock: ({ record }) => `planning-merge:${record.key}`,
			async guard(context) {
				const { record, deps, features } = context;
				const { data } = record;
				const merged = data.merged ?? "";
				if (merged === "" || merged.length > 4000) return "the merged section must hold 1 to 4000 characters";
				const current = await standing(context);
				// An earlier attempt that wrote and then lost its record move is already applied.
				if (current !== null && current.text === merged && current.version > data.currentVersion) return null;
				if (current === null || current.version !== data.currentVersion) {
					await features.act(ID, record.key, "reopen");
					return "the section moved again; nothing was written and the merge is conflicted again";
				}
				const result = await writeSection(deps, data.surface as Surface, data, merged, data.currentVersion, `merge-${sha256(`${record.key}|${data.currentVersion}`).slice(0, 40)}`);
				if (result.written === true) return null;
				if (result.written === false) await features.act(ID, record.key, "reopen");
				return `the merged text was not written: ${result.problem}`;
			},
			event: "planning.merge.applied",
		}),
		reopen: action<MergeData, object>({
			from: ["merged"],
			to: "conflicted",
			role: "server",
			input: Empty,
			async guard(context) {
				const current = await standing(context);
				return current !== null && current.version !== context.record.data.currentVersion ? null : "the section has not moved";
			},
			async data(context) {
				const { data } = context.record;
				const current = await standing(context);
				if (current === null) return data;
				const { segments, hunks } = merge3(data.theirs, data.merged ?? data.ours, current.text);
				const { merged: _m, ...rest } = data;
				return { ...rest, ours: data.merged ?? data.ours, theirs: current.text, currentVersion: current.version, segments, hunks, manual: {} };
			},
		}),
		abandon: action<MergeData, object>({
			from: ["conflicted"],
			to: "abandoned",
			role: "owner",
			input: Empty,
			guard: (context) => (context.actor.isServer && !isPast(context, context.record.data.expiresAt) ? "the session has not expired" : null),
			event: "planning.merge.abandoned",
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for (const record of await allRecords<MergeData>(context, ID, { state: "conflicted" })) await context.features.act(ID, record.key, "abandon");
		},
	},
});
