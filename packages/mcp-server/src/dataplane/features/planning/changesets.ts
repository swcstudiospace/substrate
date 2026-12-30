/** CF-PLANNING-06: several sections written as one change: all land, or the landed ones are restored. */
import { z } from "zod";
import { redact } from "../../../redact.ts";
import type { Surface } from "../../../types.ts";
import type { PlanningChangeSet, PlanningSectionEdit } from "../../catalogue/planning.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { planningSealRefusal } from "./seals.ts";
import { allRecords, DocId, Empty, readSection, Scope, scopeAccess, SectionText, sha256, Short, writeSection, type SectionNow } from "./shared.ts";

const ID = "CF-PLANNING-06";
/** What a section this set created is restored to: a section cannot be empty or removed. */
export const WITHDRAWN = "(withdrawn with its change set)";

interface Edit extends PlanningSectionEdit {
	readonly previousText: string | null;
}

export interface ChangeSetData extends PlanningChangeSet {
	readonly edits: readonly Edit[];
	readonly reason?: string;
}

const Input = z.strictObject({
	scope: Scope,
	doc: DocId,
	changeSetId: z.string().max(64).regex(/^[A-Za-z0-9._:-]+$/),
	edits: z
		// The co-edit store trims and redacts what it writes: an edit is kept as it will be read back.
		.array(z.strictObject({ section: DocId, text: SectionText.transform((text) => redact(text.trim())).pipe(SectionText), expectedVersion: z.number().int().min(1).nullable() }))
		.min(1)
		.max(32)
		.refine((edits) => new Set(edits.map((edit) => edit.section)).size === edits.length, "each section appears once"),
});
type Input = z.infer<typeof Input>;

const landed = (current: SectionNow | null, edit: Edit): boolean => current !== null && current.text === edit.text && current.version === (edit.expectedVersion ?? 0) + 1;
const stands = (current: SectionNow | null, edit: Edit): boolean => (current?.version ?? null) === edit.expectedVersion;

function sectionsOf(context: ServerContext, data: ChangeSetData): Promise<[Edit, SectionNow | null][]> {
	return Promise.all(data.edits.map(async (edit): Promise<[Edit, SectionNow | null]> => [edit, await readSection(context.deps, data.writer as Surface, data.scope, data.doc, edit.section)]));
}

/** Takes a set as far as the store allows now; whatever stops it is retried by the sweep. */
export async function driveChangeSet(context: ServerContext, key: string): Promise<void> {
	await context.lock(`planning-changeset:${key}`, async () => {
		let record = await context.features.get<ChangeSetData>(ID, key);
		if (record?.state === "proposed") {
			const started = await context.features.act<ChangeSetData>(ID, key, "start");
			if (!started.ok) {
				await context.features.act(ID, key, "reject");
				return;
			}
			record = started.record;
		}
		if (record === null) return;
		const { data } = record;
		const ref = (section: string) => ({ scope: data.scope, doc: data.doc, section });
		const idempotency = (section: string, step: string) => `changeset-${sha256(`${key}|${section}|${step}`).slice(0, 40)}`;
		if (record.state === "applying") {
			for (const edit of data.edits) {
				const current = await readSection(context.deps, data.writer as Surface, data.scope, data.doc, edit.section);
				if (landed(current, edit)) continue;
				let problem = "another writer moved the section";
				if (stands(current, edit)) {
					const sealed = await planningSealRefusal(context, ref(edit.section));
					const result = sealed === null ? await writeSection(context.deps, data.writer as Surface, ref(edit.section), edit.text, edit.expectedVersion, idempotency(edit.section, "apply")) : { written: false, problem: sealed };
					if (result.written === true) continue;
					if (result.written === null) return;
					problem = result.problem;
				}
				const moved = await context.features.act<ChangeSetData>(ID, key, "compensate", { reason: `${edit.section}: ${problem}`.slice(0, 400) });
				if (moved.ok) record = moved.record;
				break;
			}
			if (record.state === "applying") {
				await context.features.act(ID, key, "finish");
				return;
			}
		}
		if (record.state !== "compensating") return;
		for (const edit of data.edits) {
			const current = await readSection(context.deps, data.writer as Surface, data.scope, data.doc, edit.section);
			// Only what this set wrote is restored; another writer's later text is left alone.
			if (current === null || !landed(current, edit)) continue;
			const result = await writeSection(context.deps, data.writer as Surface, ref(edit.section), edit.previousText ?? WITHDRAWN, current.version, idempotency(edit.section, "restore"));
			if (result.written !== true) return;
		}
		await context.features.act(ID, key, "restored");
	});
}

const applied = (data: ChangeSetData, sections: readonly [Edit, SectionNow | null][]): ChangeSetData => {
	const edits = sections.map(([edit, current]) => ({ ...edit, appliedVersion: landed(current, edit) && current !== null ? current.version : null }));
	return { ...data, edits, appliedCount: edits.filter((edit) => edit.appliedVersion !== null).length };
};

export const changeSets: FeatureModule = feature<ChangeSetData>({
	// Owner-read (the default): a record holds whole section texts, which only the memory scope's gate may give out.
	id: ID,
	create: creation<ChangeSetData, Input>({
		role: "surface",
		input: Input,
		key: (input) => `${sha256(JSON.stringify([input.scope, input.doc])).slice(0, 32)}|${input.changeSetId}`,
		async guard(context) {
			const { input, actor, deps } = context;
			if (!scopeAccess(deps, actor.surface, input.scope, "write") || !scopeAccess(deps, actor.surface, input.scope, "read")) return "a change set needs read and write access to the scope";
			for (const edit of input.edits) {
				const sealed = await planningSealRefusal(context, { scope: input.scope, doc: input.doc, section: edit.section });
				if (sealed !== null) return `${edit.section}: ${sealed}`;
			}
			return null;
		},
		async data(context) {
			const { input, actor, deps } = context;
			const edits = await Promise.all(
				input.edits.map(async (edit): Promise<Edit> => {
					const current = await readSection(deps, actor.surface, input.scope, input.doc, edit.section);
					return { ...edit, appliedVersion: null, previousText: current?.version === edit.expectedVersion ? (current?.text ?? null) : null };
				}),
			);
			return { changeSetId: input.changeSetId, scope: input.scope, doc: input.doc, writer: actor.surface, appliedCount: 0, edits };
		},
		conflict({ record, input }) {
			const same =
				record.data.edits.length === input.edits.length &&
				input.edits.every((edit, index) => {
					const stored = record.data.edits[index];
					return stored?.section === edit.section && stored.text === edit.text && stored.expectedVersion === edit.expectedVersion;
				});
			return same ? null : "changeSetId is already used for other edits: use a new one";
		},
		effect: (context) => driveChangeSet(context, context.record.key),
	}),
	actions: {
		start: action<ChangeSetData, object>({
			from: ["proposed"],
			to: "applying",
			role: "server",
			input: Empty,
			guard: async (context) => ((await sectionsOf(context, context.record.data)).every(([edit, current]) => stands(current, edit)) ? null : "an expected version is stale"),
		}),
		reject: action<ChangeSetData, object>({
			from: ["proposed"],
			to: "rejected",
			role: "server",
			input: Empty,
			guard: async (context) => ((await sectionsOf(context, context.record.data)).some(([edit, current]) => !stands(current, edit)) ? null : "every expected version is standing"),
			event: "planning.changeset.rejected",
		}),
		finish: action<ChangeSetData, object>({
			from: ["applying"],
			to: "applied",
			role: "server",
			input: Empty,
			guard: async (context) => ((await sectionsOf(context, context.record.data)).every(([edit, current]) => landed(current, edit)) ? null : "a section read-back does not confirm its new version"),
			data: async (context) => applied(context.record.data, await sectionsOf(context, context.record.data)),
			event: "planning.changeset.applied",
		}),
		compensate: action<ChangeSetData, { reason: string }>({
			from: ["applying"],
			to: "compensating",
			role: "server",
			input: z.strictObject({ reason: Short }),
			guard: async (context) => ((await sectionsOf(context, context.record.data)).some(([edit, current]) => !landed(current, edit)) ? null : "every section landed"),
			data: async (context) => ({ ...applied(context.record.data, await sectionsOf(context, context.record.data)), reason: context.input.reason }),
		}),
		restored: action<ChangeSetData, object>({
			from: ["compensating"],
			to: "rejected",
			role: "server",
			input: Empty,
			guard: async (context) => ((await sectionsOf(context, context.record.data)).some(([edit, current]) => landed(current, edit)) ? "a landed section has not been restored" : null),
			event: "planning.changeset.compensated",
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			const open: FeatureRecord<ChangeSetData>[] = await allRecords<ChangeSetData>(context, ID, { state: ["proposed", "applying", "compensating"] });
			let failure: unknown = null;
			for (const record of open) await driveChangeSet(context, record.key).catch((cause: unknown) => (failure = cause));
			if (failure !== null) throw failure;
		},
	},
});
