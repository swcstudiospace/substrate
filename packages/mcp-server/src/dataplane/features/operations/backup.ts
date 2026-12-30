/** CF-OPERATIONS-12 off-box copy custody, 13 restore proof, 14 coverage register, 15 recovery objectives. */
import { z } from "zod";
import type { BackupCoverageEntry, BackupGeneration, RecoveryObjective, RestoreProof } from "../../catalogue/operations.ts";
import { ARCHIVE_TABLES } from "../../../index-archive-spec.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { Empty, F, hostJob, Iso, iso, latestReport, ListingReport, Name, Reason, REPORT, reports, secondsSince, Sha256, warn } from "./shared.ts";

// --- 12 custody ---

export interface GenerationData extends BackupGeneration {
	/** The archive manifest: which datasets the blob holds, with their row counts. */
	readonly tables: readonly { table: string; rows: number }[];
}

const latestListing = (context: ServerContext, remoteHost: string) => latestReport(context.deps, REPORT.backupListing, ListingReport, (report) => report.remoteHost === remoteHost);

/** Whether the nightly retention plan said it pruned this blob. */
async function pruned(context: ServerContext, data: GenerationData): Promise<boolean> {
	for await (const { report } of reports(context.deps, REPORT.backupListing, ListingReport, { since: data.snapshotTakenAt })) {
		if (report.remoteHost === data.remoteHost && report.pruned.includes(data.blob)) return true;
	}
	return false;
}

type GenerationContext = ServerContext & { readonly record: FeatureRecord<GenerationData> };

/** What the newest listing of the backup host says of this blob; null when none was taken since it was recorded. */
async function seen(context: GenerationContext): Promise<{ at: string; present: boolean; sha256: string | null } | null> {
	const { data, createdAt } = context.record;
	const found = await latestListing(context, data.remoteHost);
	if (found === null || found.event.ts < createdAt) return null;
	const entry = found.report.entries.find((candidate) => candidate.blob === data.blob);
	return { at: found.event.ts, present: entry !== undefined, sha256: entry?.sha256 ?? null };
}

const listingMove = (from: string[], to: string, event: string | null, guard: (context: GenerationContext) => Promise<string | null>) =>
	action<GenerationData, Empty>({ from, to, role: "server", input: Empty, guard, ...(event === null ? {} : { event }) });

const notListed = "no listing of the backup host has been taken since the blob was recorded";

const corrupt = async (context: GenerationContext): Promise<string | null> => {
	const found = await seen(context);
	if (found === null) return notListed;
	return found.sha256 !== null && found.sha256 !== context.record.data.sha256 ? null : "the remote digest does not differ";
};

async function checkGeneration(context: ServerContext, record: FeatureRecord<GenerationData>): Promise<void> {
	const names = record.state === "verified" ? ["retire", "corrupt", "lose"] : record.state === "uploaded" ? ["verify", "corrupt", "lose"] : ["verify"];
	for (const name of names) if ((await context.features.act(F.backup, record.key, name, {})).ok) return;
}

const GenerationInput = z.strictObject({
	remoteHost: Name,
	blob: Name,
	sha256: Sha256,
	sizeBytes: z.number().int().min(1),
	snapshotTakenAt: Iso,
	tables: z.array(z.strictObject({ table: Name, rows: z.number().int().min(0) })).max(200),
});
type GenerationInput = z.infer<typeof GenerationInput>;

const generation = feature<GenerationData>({
	id: F.backup,
	read: "surface",
	create: creation<GenerationData, GenerationInput>({
		role: "surface",
		input: GenerationInput,
		key: (input) => `${input.remoteHost}|${input.blob}`,
		guard: ({ actor }) => (hostJob(actor) ? null : "only the backup job records a generation"),
		data: ({ input }) => ({ ...input, snapshotTakenAt: new Date(input.snapshotTakenAt).toISOString(), lastVerifiedAt: null }),
		event: "operations.backup.uploaded",
	}),
	actions: {
		verify: action<GenerationData, Empty>({
			from: ["uploaded", "missing"],
			to: "verified",
			role: "server",
			input: Empty,
			event: "operations.backup.verified",
			async guard(context) {
				const found = await seen(context);
				if (found === null) return notListed;
				return found.sha256 === context.record.data.sha256 ? null : "the listing does not show the recorded digest";
			},
			async data(context) {
				return { ...context.record.data, lastVerifiedAt: (await seen(context))?.at ?? iso(context) };
			},
		}),
		lose: action<GenerationData, Empty>({
			from: ["verified", "uploaded"],
			to: "missing",
			role: "server",
			input: Empty,
			event: "operations.backup.missing",
			async guard(context) {
				const found = await seen(context);
				if (found === null) return notListed;
				if (found.present) return "the blob is on the backup host";
				return (await pruned(context, context.record.data)) ? "retention pruned it" : null;
			},
			effect: (context) => warn(context, `backup blob ${context.moved.data.blob} is missing on the backup host`, { blob: context.moved.data.blob, remoteHost: context.moved.data.remoteHost }),
		}),
		corrupt: listingMove(["uploaded", "verified"], "corrupt", "operations.backup.corrupt", corrupt),
		retire: listingMove(["verified"], "retired", null, async (context) => {
			const found = await seen(context);
			if (found === null || found.present) return "the blob has not left the backup host";
			return (await pruned(context, context.record.data)) ? null : "retention did not prune it";
		}),
	},
	queries: {
		/** The age of the newest verified copy, which keeps rising while the backup host cannot be listed. */
		age: query<{ remoteHost: string }>({
			role: "surface",
			input: z.strictObject({ remoteHost: Name }),
			async run(context) {
				const newest = await newestGeneration(context, (data) => data.remoteHost === context.input.remoteHost);
				const listing = await latestListing(context, context.input.remoteHost);
				return { blob: newest?.data.blob ?? null, ageSeconds: newest === null ? null : secondsSince(context, newest.data.snapshotTakenAt), lastListedAt: listing?.event.ts ?? null };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === REPORT.backupListing,
		async handle(event, context) {
			const parsed = ListingReport.safeParse(event.payload);
			if (!parsed.success) return;
			for await (const record of walkRecords<GenerationData>(context, F.backup, { keyPrefix: `${parsed.data.remoteHost}|`, state: ["uploaded", "verified", "missing"] })) await checkGeneration(context, record);
		},
	},
	sweep: {
		everySeconds: 600,
		async run(context) {
			for await (const record of walkRecords<GenerationData>(context, F.backup, { state: ["uploaded", "verified", "missing"] })) await checkGeneration(context, record);
		},
	},
});

/** The verified generation with the latest snapshot among those `wanted` accepts. */
async function newestGeneration(context: ServerContext, wanted: (data: GenerationData) => boolean): Promise<FeatureRecord<GenerationData> | null> {
	let newest: FeatureRecord<GenerationData> | null = null;
	for await (const record of walkRecords<GenerationData>(context, F.backup, { state: "verified" })) {
		if (wanted(record.data) && (newest === null || record.data.snapshotTakenAt > newest.data.snapshotTakenAt)) newest = record;
	}
	return newest;
}

// --- 13 restore proof ---

export interface ProofData extends RestoreProof {
	readonly remoteHost: string;
	readonly month: string;
	readonly expectedSha256: string;
}

const Count = z.number().int().min(0);
const ProofInput = z.strictObject({ remoteHost: Name, blob: Name, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
type ProofInput = z.infer<typeof ProofInput>;
const FetchedInput = z.strictObject({ fetchedSha256: Sha256 });
const RestoredInput = z.strictObject({
	targetHost: z.enum(["127.0.0.1", "::1", "localhost"]),
	targetDatabase: z.string().max(63).regex(/scratch|drill/),
	tables: z.array(z.strictObject({ table: Name, restoredRows: Count })).max(200),
	durationMs: Count,
});
type RestoredInput = z.infer<typeof RestoredInput>;
const FailInput = z.strictObject({ failure: Reason, fetchedSha256: Sha256.optional() });
type FailInput = z.infer<typeof FailInput>;

const countsDiffer = (data: ProofData): boolean => data.tables.some((table) => table.manifestRows !== table.restoredRows);
const drill = ({ actor }: { actor: { isServer: boolean; surface: string; isOperator: boolean } }): string | null => (actor.isServer || actor.surface === "substrate" ? null : "only the drill on the substrate surface reports a step");

const proof = feature<ProofData>({
	id: F.restore,
	read: "surface",
	create: creation<ProofData, ProofInput>({
		role: "surface",
		input: ProofInput,
		key: (input) => `${input.blob}|${input.month}`,
		async guard(context) {
			if (!hostJob(context.actor)) return "only the drill on the substrate surface requests a proof";
			const found = await context.features.get<GenerationData>(F.backup, `${context.input.remoteHost}|${context.input.blob}`);
			return found?.state === "verified" ? null : "the generation is not verified";
		},
		async data(context) {
			const { input } = context;
			const found = await context.features.get<GenerationData>(F.backup, `${input.remoteHost}|${input.blob}`);
			if (found === null) throw new Error("the generation cannot be read");
			return {
				...input,
				expectedSha256: found.data.sha256,
				fetchedSha256: null,
				tables: found.data.tables.map(({ table, rows }) => ({ table, manifestRows: rows, restoredRows: 0 })),
				durationMs: null,
				failure: null,
			};
		},
		event: "operations.restore.requested",
	}),
	actions: {
		fetched: action<ProofData, z.infer<typeof FetchedInput>>({
			from: ["requested"],
			to: "fetched",
			role: "surface",
			input: FetchedInput,
			guard: (context) => drill(context) ?? (context.input.fetchedSha256 === context.record.data.expectedSha256 ? null : "the fetched digest differs from the generation record"),
			data: ({ record, input }) => ({ ...record.data, fetchedSha256: input.fetchedSha256 }),
		}),
		restore: action<ProofData, RestoredInput>({
			from: ["fetched"],
			to: "restored",
			role: "surface",
			input: RestoredInput,
			guard: drill,
			data({ record, input }) {
				const restored = new Map(input.tables.map((table) => [table.table, table.restoredRows]));
				return { ...record.data, tables: record.data.tables.map((table) => ({ ...table, restoredRows: restored.get(table.table) ?? -1 })), durationMs: input.durationMs };
			},
			async effect(context) {
				if (countsDiffer(context.moved.data)) await context.features.act(F.restore, context.record.key, "fail", { failure: "restored row counts differ from the manifest" });
				else await context.features.act(F.restore, context.record.key, "prove", {});
			},
		}),
		prove: action<ProofData, Empty>({
			from: ["restored"],
			to: "proven",
			role: "server",
			input: Empty,
			event: "operations.restore.proven",
			guard: ({ record }) => (countsDiffer(record.data) ? "a table count differs from the manifest" : null),
		}),
		fail: action<ProofData, FailInput>({
			from: ["requested", "fetched", "restored"],
			to: "failed",
			role: "surface",
			input: FailInput,
			event: "operations.restore.failed",
			guard: (context) => drill(context) ?? (context.record.state === "restored" && !countsDiffer(context.record.data) ? "every table count matches the manifest" : null),
			data: ({ record, input }) => ({ ...record.data, failure: input.failure, ...(input.fetchedSha256 === undefined ? {} : { fetchedSha256: input.fetchedSha256 }) }),
		}),
	},
});

// --- 14 coverage ---

export interface CoverageData extends BackupCoverageEntry {
	/** When the register last saw the dataset in the database catalogue. */
	readonly seenAt: string;
}

const archived = (dataset: string): boolean => ARCHIVE_TABLES.some((table) => table.name === dataset);
const holdsDataset = (generationData: GenerationData, dataset: string): boolean => generationData.tables.some((table) => table.table === dataset);

/** Whether the newest verified manifest names the dataset; null when there is no verified generation. */
async function manifestNames(context: ServerContext, dataset: string): Promise<boolean | null> {
	const newest = await newestGeneration(context, () => true);
	return newest === null ? null : holdsDataset(newest.data, dataset);
}

const CoverageInput = z.strictObject({ store: Name, dataset: Name, rowEstimate: Count });
type CoverageInput = z.infer<typeof CoverageInput>;
const ExcludeInput = z.strictObject({ reason: Reason, reviewBy: Iso });

const coveredData = (data: CoverageData): CoverageData => ({ ...data, method: "index-archive", exclusionReason: null, reviewBy: null });

const coverage = feature<CoverageData>({
	id: F.coverage,
	read: "surface",
	create: creation<CoverageData, CoverageInput>({
		role: "server",
		input: CoverageInput,
		key: (input) => `${input.store}|${input.dataset}`,
		data: (context) => ({ ...context.input, method: "none", exclusionReason: null, reviewBy: null, seenAt: iso(context) }),
		async effect(context) {
			await context.features.act(F.coverage, context.record.key, "cover", {});
		},
		event: "operations.coverage.uncovered",
	}),
	actions: {
		cover: action<CoverageData, Empty>({
			from: ["uncovered", "lapsed"],
			to: "covered",
			role: "server",
			input: Empty,
			event: "operations.coverage.covered",
			async guard(context) {
				const { dataset } = context.record.data;
				if (context.record.state === "uncovered" && archived(dataset)) return null;
				return (await manifestNames(context, dataset)) === true ? null : "no verified manifest or archive list names the dataset";
			},
			data: ({ record }) => coveredData(record.data),
		}),
		uncover: action<CoverageData, Empty>({
			from: ["covered"],
			to: "uncovered",
			role: "server",
			input: Empty,
			event: "operations.coverage.uncovered",
			async guard(context) {
				const { dataset } = context.record.data;
				if (archived(dataset)) return "the archive list names the dataset";
				return (await manifestNames(context, dataset)) === false ? null : "the newest verified manifest still names the dataset";
			},
			data: ({ record }) => ({ ...record.data, method: "none" }),
		}),
		exclude: action<CoverageData, z.infer<typeof ExcludeInput>>({
			from: ["uncovered", "lapsed"],
			to: "excluded",
			role: "operator",
			input: ExcludeInput,
			event: "operations.coverage.excluded",
			guard: (context) => (Date.parse(context.input.reviewBy) > context.deps.now().getTime() ? null : "the review date is not in the future"),
			data: ({ record, input }) => ({ ...record.data, exclusionReason: input.reason, reviewBy: input.reviewBy }),
		}),
		lapse: action<CoverageData, Empty>({
			from: ["excluded"],
			to: "lapsed",
			role: "server",
			input: Empty,
			event: "operations.coverage.lapsed",
			guard: (context) => (context.record.data.reviewBy !== null && Date.parse(context.record.data.reviewBy) <= context.deps.now().getTime() ? null : "the review date has not passed"),
		}),
	},
	queries: {
		gaps: query<Empty>({
			role: "surface",
			input: Empty,
			async run(context) {
				const gaps: { store: string; dataset: string; state: string; ageSeconds: number }[] = [];
				for await (const record of walkRecords<CoverageData>(context, F.coverage, { state: ["uncovered", "lapsed"] })) {
					gaps.push({ store: record.data.store, dataset: record.data.dataset, state: record.state, ageSeconds: secondsSince(context, record.data.seenAt) });
				}
				return { gaps };
			},
		}),
	},
	sweep: {
		everySeconds: 3600,
		async run(context) {
			const { sql } = context.deps;
			if (sql !== null) {
				let tables: { dataset: string; row_estimate: number | string }[] = [];
				try {
					tables = await sql`select c.relname as dataset, greatest(c.reltuples, 0)::bigint as row_estimate from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p') and not c.relispartition and n.nspname = current_schema()`;
				} catch {
					// The catalogue cannot be read: the register keeps its entries and their age.
				}
				for (const table of tables) await context.features.create(F.coverage, { store: "postgres", dataset: table.dataset, rowEstimate: Number(table.row_estimate) });
			}
			for await (const record of walkRecords<CoverageData>(context, F.coverage)) {
				const name = record.state === "excluded" ? "lapse" : record.state === "covered" ? "uncover" : "cover";
				await context.features.act(F.coverage, record.key, name, {});
			}
		},
	},
});

// --- 15 recovery objectives ---

interface Measured {
	readonly newestCopyAt: string | null;
	readonly measuredRestoreMs: number | null;
	readonly restoreFailed: boolean;
}

/** From the records only: the newest verified copy holding the dataset, and the latest finished proof of one. */
async function measure(context: ServerContext, dataset: string): Promise<Measured> {
	const holds = (tables: readonly { table: string }[]) => dataset === "index" || tables.some((table) => table.table === dataset);
	const newest = await newestGeneration(context, (data) => holds(data.tables));
	let latest: FeatureRecord<ProofData> | null = null;
	for await (const record of walkRecords<ProofData>(context, F.restore, { state: ["proven", "failed"] })) {
		if (holds(record.data.tables) && (latest === null || record.updatedAt >= latest.updatedAt)) latest = record;
	}
	return {
		newestCopyAt: newest?.data.snapshotTakenAt ?? null,
		measuredRestoreMs: latest?.state === "proven" ? latest.data.durationMs : null,
		restoreFailed: latest?.state === "failed",
	};
}

const tooOld = (context: ServerContext, data: RecoveryObjective, found: Measured): boolean => found.newestCopyAt !== null && secondsSince(context, found.newestCopyAt) > data.rpoSeconds;
const tooSlow = (data: RecoveryObjective, found: Measured): boolean => found.measuredRestoreMs !== null && found.measuredRestoreMs > data.rtoSeconds * 1000;

const withMeasure = async (context: ServerContext & { record: FeatureRecord<RecoveryObjective> }): Promise<RecoveryObjective> => {
	const { newestCopyAt, measuredRestoreMs } = await measure(context, context.record.data.dataset);
	return { ...context.record.data, newestCopyAt, measuredRestoreMs };
};

const ObjectiveInput = z.strictObject({ dataset: Name, rpoSeconds: z.number().int().min(60).max(31_622_400), rtoSeconds: z.number().int().min(1).max(2_678_400) });
type ObjectiveInput = z.infer<typeof ObjectiveInput>;

const recovery = feature<RecoveryObjective>({
	id: F.recovery,
	read: "surface",
	create: creation<RecoveryObjective, ObjectiveInput>({
		role: "operator",
		input: ObjectiveInput,
		key: (input) => input.dataset,
		data: ({ input }) => ({ ...input, newestCopyAt: null, measuredRestoreMs: null }),
		event: "operations.recovery.declared",
	}),
	actions: {
		meet: action<RecoveryObjective, Empty>({
			from: ["unmeasured", "breached"],
			to: "met",
			role: "server",
			input: Empty,
			event: "operations.recovery.met",
			async guard(context) {
				const { data } = context.record;
				const found = await measure(context, data.dataset);
				if (found.newestCopyAt === null || found.measuredRestoreMs === null) return "a verified copy and a proven restore are both needed";
				return tooOld(context, data, found) || tooSlow(data, found) ? "a measurement exceeds its objective" : null;
			},
			data: withMeasure,
		}),
		breach: action<RecoveryObjective, Empty>({
			from: ["unmeasured", "met"],
			to: "breached",
			role: "server",
			input: Empty,
			event: "operations.recovery.breached",
			async guard(context) {
				const { data } = context.record;
				const found = await measure(context, data.dataset);
				if (tooOld(context, data, found) || tooSlow(data, found)) return null;
				return context.record.state === "met" && (found.restoreFailed || found.newestCopyAt === null) ? null : "no measurement exceeds its objective";
			},
			data: withMeasure,
		}),
		retire: action<RecoveryObjective, Empty>({ from: ["met", "breached", "unmeasured"], to: "retired", role: "operator", input: Empty }),
	},
	queries: {
		status: query<{ dataset: string }>({
			role: "surface",
			input: z.strictObject({ dataset: Name }),
			async run(context) {
				const record = await context.features.get<RecoveryObjective>(F.recovery, context.input.dataset);
				if (record === null) return null;
				const found = await measure(context, context.input.dataset);
				return { state: record.state, ...record.data, ...found, copyAgeSeconds: found.newestCopyAt === null ? null : secondsSince(context, found.newestCopyAt) };
			},
		}),
	},
	sweep: {
		everySeconds: 600,
		async run(context) {
			for await (const record of walkRecords<RecoveryObjective>(context, F.recovery, { state: ["unmeasured", "met", "breached"] })) {
				if (record.state !== "breached" && (await context.features.act(F.recovery, record.key, "breach", {})).ok) continue;
				if (record.state !== "met") await context.features.act(F.recovery, record.key, "meet", {});
			}
		},
	},
});

export const backupModules: readonly FeatureModule[] = [generation, proof, coverage, recovery];
