/** CF-CORPUS-03 plane delete debt ledger and CF-CORPUS-12 bulk removal hold. */
import { z } from "zod";
import type { CorpusDeleteDebt } from "../../catalogue/corpus.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { Empty, RepoName, Sha256Hex } from "../core/shared.ts";
import { activeRow, hostOf, NO_CORPUS, Note, operatorOnly, Path, short } from "./host.ts";

export const DEBT = "CF-CORPUS-03";
export const HOLD = "CF-CORPUS-12";

export type DebtData = CorpusDeleteDebt;

const DEBT_ATTEMPTS = 5;
export const DEBT_ORIGINS = ["superseded", "renamed", "tombstone", "docs-prune"] as const;

const DebtInput = z.strictObject({
	documentId: z.string().min(1).max(200),
	origin: z.enum(DEBT_ORIGINS),
	dataset: z.string().min(1).max(128),
	lastReason: z.string().max(400).default(""),
});
type DebtInput = z.infer<typeof DebtInput>;

/** Whether an active manifest row or a current docs record holds the id. */
async function held(context: ServerContext, documentId: string): Promise<boolean | null> {
	const host = hostOf(context);
	return host === null ? null : (await host.store.activeReferences(documentId)) > 0 || (await host.docsHolds(documentId));
}

const Reopen = DebtInput.omit({ documentId: true });

const debt = feature<DebtData>({
	id: DEBT,
	// A document id embeds a repository and a path.
	read: (actor) => actor.isOperator,
	create: creation<DebtData, DebtInput>({
		role: "server",
		input: DebtInput,
		key: (input) => input.documentId,
		data: ({ input }) => ({ ...input, attempts: 0 }),
		event: "corpus.delete.owed",
	}),
	actions: {
		start: action<DebtData, Record<string, never>>({
			from: ["owed"],
			to: "deleting",
			role: "server",
			input: Empty,
			async guard(context) {
				const holds = await held(context, context.record.data.documentId);
				return holds === false ? null : "a row holds the document, or the corpus is not available";
			},
		}),
		reclaim: action<DebtData, Record<string, never>>({
			from: ["owed"],
			to: "cleared",
			role: "server",
			input: Empty,
			async guard(context) {
				return (await held(context, context.record.data.documentId)) === true ? null : "nothing holds the document again";
			},
			event: "corpus.delete.cleared",
		}),
		confirm: action<DebtData, Record<string, never>>({
			from: ["deleting"],
			to: "cleared",
			role: "server",
			input: Empty,
			async guard(context) {
				const found = await hostOf(context)?.plane.lookupDocument(context.record.data.documentId);
				return found === "absent" ? null : "the plane does not answer that the document is absent";
			},
			event: "corpus.delete.cleared",
		}),
		retry: action<DebtData, { reason: string }>({
			from: ["deleting"],
			to: "owed",
			role: "server",
			input: z.strictObject({ reason: z.string().max(400) }),
			data: ({ record, input }) => ({ ...record.data, attempts: record.data.attempts + 1, lastReason: input.reason }),
		}),
		giveUp: action<DebtData, Record<string, never>>({
			from: ["owed"],
			to: "stuck",
			role: "server",
			input: Empty,
			guard: ({ record }) => (record.data.attempts >= DEBT_ATTEMPTS ? null : "attempts remain"),
			event: "corpus.delete.stuck",
		}),
		reopen: action<DebtData, z.infer<typeof Reopen>>({
			from: ["cleared"],
			to: "owed",
			role: "server",
			input: Reopen,
			data: ({ record, input }) => ({ ...record.data, ...input, attempts: 0 }),
			event: "corpus.delete.owed",
		}),
		rearm: action<DebtData, Record<string, never>>({
			from: ["stuck"],
			to: "owed",
			role: "operator",
			input: Empty,
			guard: ({ actor }) => operatorOnly(actor),
			data: ({ record }) => ({ ...record.data, attempts: 0 }),
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			const host = hostOf(context);
			if (host === null) throw new Error(NO_CORPUS);
			for await (const record of walkRecords<DebtData>(context, DEBT, { state: ["owed", "deleting"] })) {
				const { documentId } = record.data;
				await context.lock(`corpus.delete.${documentId}`, async () => {
					if ((await held(context, documentId)) === true) {
						if (record.state === "deleting") await context.features.act(DEBT, record.key, "retry", { reason: "a row holds the document again" });
						await context.features.act(DEBT, record.key, "reclaim", {});
						return;
					}
					if (record.state === "owed" && record.data.attempts >= DEBT_ATTEMPTS) {
						await context.features.act(DEBT, record.key, "giveUp", {});
						return;
					}
					// A plane that does not answer leaves the debt and its attempts as they are.
					const before = await host.plane.lookupDocument(documentId);
					if (before === "unknown") return;
					if (record.state === "owed" && !(await context.features.act(DEBT, record.key, "start", {})).ok) return;
					let reason = "the plane still holds the document";
					if (before === "present") {
						try {
							const removed = await host.removeUnheld(documentId);
							reason = removed.held ? "a row holds the document again" : (removed.failure ?? reason);
						} catch {
							reason = "the delete failed";
						}
					}
					if (!(await context.features.act(DEBT, record.key, "confirm", {})).ok) await context.features.act(DEBT, record.key, "retry", { reason: reason.slice(0, 400) });
				});
			}
		},
	},
});

/** Owes a plane delete for a document no row holds; a row that holds it again later clears it. */
export async function oweDelete(context: ServerContext, input: z.input<typeof DebtInput>): Promise<void> {
	const outcome = await context.features.create(DEBT, input);
	if (outcome.ok && outcome.replayed && outcome.record.state === "cleared") {
		const { documentId: _documentId, ...owed } = input;
		await context.features.act(DEBT, outcome.record.key, "reopen", owed);
	}
}

/** Tombstones over either bound of a repository's active rows are held. */
export const HOLD_COUNT = 25;
export const HOLD_SHARE = 0.25;

export const overThreshold = (removing: number, active: number): boolean => removing > HOLD_COUNT || (removing > 1 && removing / Math.max(active, 1) > HOLD_SHARE);

export interface HoldData {
	readonly repo: string;
	readonly manifestVersion: number;
	readonly paths: readonly string[];
	readonly shas: readonly string[];
	readonly activeBefore: number;
	readonly requestedBy: string;
	readonly decidedBy?: string;
	readonly note?: string;
}

const HoldInput = z.strictObject({
	repo: RepoName,
	rows: z.array(z.strictObject({ path: Path, sha256: Sha256Hex })).min(1).max(20_000),
	manifestVersion: z.number().int().min(0),
	activeBefore: z.number().int().min(0),
	requestedBy: z.string().max(64),
});
type HoldInput = z.infer<typeof HoldInput>;

const sorted = (rows: HoldInput["rows"]): HoldInput["rows"] => [...rows].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

export const holdKey = (repo: string, rows: HoldInput["rows"]): string => `${short(repo)}|${short(...sorted(rows).flatMap((row) => [row.path, row.sha256]))}`;

/** Whether every held path is still active at its held hash. */
async function unchanged(context: ServerContext, data: HoldData): Promise<boolean> {
	const host = hostOf(context);
	if (host === null) return false;
	const rows = new Map((await host.store.rowsForRepos([data.repo])).map((row) => [row.path, row]));
	return data.paths.every((path, index) => {
		const row = rows.get(path);
		return row?.state === "active" && row.sha256 === data.shas[index];
	});
}

const Ruling = z.strictObject({ note: Note.default("") });
const Rehold = HoldInput.pick({ manifestVersion: true, activeBefore: true, requestedBy: true });

const hold = feature<HoldData>({
	id: HOLD,
	read: "surface",
	create: creation<HoldData, HoldInput>({
		role: "server",
		input: HoldInput,
		key: (input) => holdKey(input.repo, input.rows),
		repo: (input) => input.repo,
		data: ({ input }) => {
			const rows = sorted(input.rows);
			return {
				repo: input.repo,
				manifestVersion: input.manifestVersion,
				paths: rows.map((row) => row.path),
				shas: rows.map((row) => row.sha256),
				activeBefore: input.activeBefore,
				requestedBy: input.requestedBy,
			};
		},
		event: "corpus.removal.held",
	}),
	actions: {
		approve: action<HoldData, z.infer<typeof Ruling>>({
			from: ["held"],
			to: "approved",
			role: "operator",
			input: Ruling,
			async guard(context) {
				if (operatorOnly(context.actor) !== null) return operatorOnly(context.actor);
				return (await unchanged(context, context.record.data)) ? null : "the held rows changed; nothing is removed";
			},
			data: ({ record, input, actor }) => ({ ...record.data, decidedBy: actor.surface, note: input.note }),
			async effect(context) {
				await applyHold(context, context.moved.key);
			},
		}),
		rehold: action<HoldData, z.infer<typeof Rehold>>({
			from: ["lapsed", "applied"],
			to: "held",
			role: "server",
			input: Rehold,
			guard: async (context) => ((await unchanged(context, context.record.data)) ? null : "the held rows changed"),
			data: ({ record, input }) => {
				const { decidedBy: _decidedBy, note: _note, ...rest } = record.data;
				return { ...rest, ...input };
			},
			event: "corpus.removal.held",
		}),
		apply: action<HoldData, Record<string, never>>({
			from: ["approved"],
			to: "applied",
			role: "server",
			input: Empty,
			async guard(context) {
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				const { repo, paths } = context.record.data;
				for (const path of paths) if ((await activeRow(host, repo, path)) !== null) return "not every held row is tombstoned";
				return null;
			},
			event: "corpus.removal.applied",
		}),
		discard: action<HoldData, z.infer<typeof Ruling>>({
			from: ["held"],
			to: "discarded",
			role: "operator",
			input: Ruling,
			guard: ({ actor }) => operatorOnly(actor),
			data: ({ record, input, actor }) => ({ ...record.data, decidedBy: actor.surface, note: input.note }),
			event: "corpus.removal.discarded",
		}),
		lapse: action<HoldData, { present: string[] }>({
			from: ["held", "approved"],
			to: "lapsed",
			role: "server",
			input: z.strictObject({ present: z.array(Path).max(20_000).default([]) }),
			async guard(context) {
				const { data } = context.record;
				const present = new Set(context.input.present);
				if (context.record.state === "held" && data.paths.every((path) => present.has(path))) return null;
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				if (context.record.state === "held") return "a later plan has not reported every held path present";
				for (const [index, path] of data.paths.entries()) {
					const row = await activeRow(host, data.repo, path);
					if (row !== null && row.sha256 !== data.shas[index]) return null;
				}
				return "no held row changed";
			},
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for await (const record of walkRecords<HoldData>(context, HOLD, { state: "approved" })) await applyHold(context, record.key);
		},
	},
});

/** Removes the rows of an approved hold one by one; a failed plane delete leaves it approved for the next sweep. */
async function applyHold(context: ServerContext, key: string): Promise<void> {
	const record = await context.features.get<HoldData>(HOLD, key);
	const host = hostOf(context);
	if (record === null || record.state !== "approved" || host === null) return;
	const { repo, paths, shas } = record.data;
	for (const [index, path] of paths.entries()) {
		const sha = shas[index];
		if (sha === undefined) continue;
		if ((await host.tombstone(repo, path, sha)) === "changed") {
			await context.features.act(HOLD, key, "lapse", {});
			return;
		}
	}
	await context.features.act(HOLD, key, "apply", {});
}

export const deleteModules: readonly FeatureModule[] = [debt, hold];
