/** CF-CORPUS-16 durable docs refresh jobs and CF-CORPUS-17 embedding model migration. */
import { z } from "zod";
import type { CorpusModelMigration, CorpusRefreshJob, CorpusRefreshOutcomeRecord } from "../../catalogue/corpus.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { addSeconds, Empty, past, Sha256Hex } from "../core/shared.ts";
import { hostOf, NO_CORPUS, operatorOnly } from "./host.ts";

export const JOB = "CF-CORPUS-16";
export const MIGRATION = "CF-CORPUS-17";

const Dataset = z.string().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/);
const ATTEMPTS = 3;
const LEASE_SECONDS = 900;

export interface JobData extends CorpusRefreshJob, Partial<Pick<CorpusRefreshOutcomeRecord, "version" | "reason" | "partial">> {}

const JobInput = z.strictObject({ dataset: Dataset, commit: z.string().min(1).max(64).regex(/^[0-9a-f]+$/), contentSha256: Sha256Hex });
type JobInput = z.infer<typeof JobInput>;

const jobKey = (input: JobInput): string => `${input.dataset}|${input.commit}|${input.contentSha256}`;

/** Whether the version store already holds this job's commit and content. */
async function recorded(context: ServerContext, data: JobData): Promise<string | null> {
	const version = await context.deps.substrate.latestDocsVersion(data.dataset);
	return version !== undefined && version.commit === data.commit && version.content_sha256 === data.contentSha256 ? version.version : null;
}

const released = (data: JobData): JobData => ({ ...data, leaseHolder: null, leaseExpiresAt: null });

const expired = (context: ServerContext, data: JobData): boolean => data.leaseExpiresAt !== null && past(context, data.leaseExpiresAt);

/** Runs a claimed job. A throw leaves it running, and the lapsed lease puts it back in the queue. */
async function run(context: ServerContext, record: FeatureRecord<JobData>): Promise<void> {
	const host = hostOf(context);
	if (host === null) {
		await context.features.act(JOB, record.key, "fail", { reason: "no corpus host can run the refresh", retryable: false });
		return;
	}
	const outcome = await host.refresh(record.data);
	if (outcome.ok) {
		await context.features.act(JOB, record.key, "record", {});
		return;
	}
	const failure = { reason: outcome.reason.slice(0, 400), retryable: outcome.retryable };
	if (!(await context.features.act(JOB, record.key, "requeue", failure)).ok) await context.features.act(JOB, record.key, "fail", failure);
}

const Failure = z.strictObject({ reason: z.string().max(400), retryable: z.boolean() });
type Failure = z.infer<typeof Failure>;

/** A newer trigger replaces every other queued job of the dataset. */
async function supersedeQueued(context: ServerContext, dataset: string, by: string): Promise<void> {
	for await (const older of walkRecords<JobData>(context, JOB, { keyPrefix: `${dataset}|`, state: "queued" })) {
		if (older.key !== by) await context.features.act(JOB, older.key, "supersede", { by });
	}
}

const job = feature<JobData>({
	id: JOB,
	read: "surface",
	create: creation<JobData, JobInput>({
		role: "server",
		input: JobInput,
		key: jobKey,
		data: ({ input }) => ({ jobId: jobKey(input), ...input, attempts: 0, leaseHolder: null, leaseExpiresAt: null }),
		effect: (context) => supersedeQueued(context, context.input.dataset, context.record.key),
		event: "corpus.refresh.queued",
	}),
	actions: {
		claim: action<JobData, Record<string, never>>({
			from: ["queued"],
			to: "running",
			role: "server",
			input: Empty,
			lock: ({ record }) => `corpus.refresh.${record.data.dataset}`,
			async guard(context) {
				const running = await context.features.list(JOB, { keyPrefix: `${context.record.data.dataset}|`, state: "running", limit: 1 });
				return running.length === 0 ? null : "another job of the dataset is running";
			},
			data: (context) => ({ ...context.record.data, attempts: context.record.data.attempts + 1, leaseHolder: `server:${process.pid}`, leaseExpiresAt: addSeconds(context.deps.now(), LEASE_SECONDS) }),
			async effect(context) {
				await run(context, context.moved);
			},
		}),
		record: action<JobData, Record<string, never>>({
			from: ["running"],
			to: "recorded",
			role: "server",
			input: Empty,
			async guard(context) {
				return (await recorded(context, context.record.data)) === null ? "the version store does not hold this commit and content" : null;
			},
			async data(context) {
				return { ...released(context.record.data), version: await recorded(context, context.record.data), reason: null, partial: false };
			},
			event: "corpus.refresh.recorded",
		}),
		requeue: action<JobData, Failure>({
			from: ["running"],
			to: "queued",
			role: "server",
			input: Failure,
			guard: (context) => {
				const { data } = context.record;
				if (data.attempts >= ATTEMPTS) return "attempts are spent";
				return expired(context, data) || context.input.retryable ? null : "the failure is not retryable";
			},
			data: ({ record, input }) => ({ ...released(record.data), reason: input.reason }),
		}),
		fail: action<JobData, Failure>({
			from: ["running"],
			to: "failed",
			role: "server",
			input: Failure,
			guard: ({ record, input }) => (!input.retryable || record.data.attempts >= ATTEMPTS ? null : "attempts remain"),
			data: ({ record, input }) => ({ ...released(record.data), reason: input.reason }),
			event: "corpus.refresh.failed",
		}),
		retry: action<JobData, Record<string, never>>({
			from: ["failed"],
			to: "queued",
			role: "operator",
			input: Empty,
			guard: ({ actor }) => operatorOnly(actor),
			data: ({ record }) => ({ ...record.data, attempts: 0, reason: null }),
			event: "corpus.refresh.queued",
		}),
		retrigger: action<JobData, Record<string, never>>({
			from: ["failed", "superseded", "recorded"],
			to: "queued",
			role: "server",
			input: Empty,
			guard: async (context) => ((await recorded(context, context.record.data)) === null ? null : "the version store already holds this commit and content"),
			data: ({ record }) => {
				const { version: _version, reason: _reason, partial: _partial, ...rest } = record.data;
				return { ...rest, attempts: 0 };
			},
			effect: (context) => supersedeQueued(context, context.moved.data.dataset, context.moved.key),
			event: "corpus.refresh.queued",
		}),
		supersede: action<JobData, { by: string }>({
			from: ["queued"],
			to: "superseded",
			role: "server",
			input: z.strictObject({ by: z.string().max(256) }),
			async guard(context) {
				const newer = await context.features.get<JobData>(JOB, context.input.by);
				const { record } = context;
				return newer !== null && newer.state === "queued" && newer.data.dataset === record.data.dataset && newer.updatedAt >= record.updatedAt ? null : "no newer trigger of the dataset is queued";
			},
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			for await (const record of walkRecords<JobData>(context, JOB, { state: "running" })) {
				if (!expired(context, record.data)) continue;
				if ((await context.features.act(JOB, record.key, "record", {})).ok) continue;
				const failure = { reason: "the lease expired", retryable: true };
				if (!(await context.features.act(JOB, record.key, "requeue", failure)).ok) await context.features.act(JOB, record.key, "fail", failure);
			}
			for await (const record of walkRecords<JobData>(context, JOB, { state: "queued" })) await context.features.act(JOB, record.key, "claim", {});
		},
	},
});

/** The merge trigger's door: `durable: false` means the job was not stored and the caller runs it in process. */
export async function acceptRefresh(context: ServerContext, request: JobInput): Promise<{ durable: true; jobId: string } | { durable: false }> {
	try {
		const outcome = await context.features.create<JobData>(JOB, request);
		if (!outcome.ok) return { durable: false };
		// The same trigger again: a job that ended runs again unless the store already serves it.
		if (outcome.replayed) await context.features.act(JOB, outcome.record.key, "retrigger", {});
		return { durable: true, jobId: outcome.record.key };
	} catch {
		return { durable: false };
	}
}

export interface MigrationData extends CorpusModelMigration {
	readonly reason?: string;
	readonly stoppedByOperator?: boolean;
}

const Model = z.string().min(1).max(160);
const MigrationInput = z.strictObject({ dataset: Dataset, fromModel: Model, toModel: Model, total: z.number().int().min(0) });
type MigrationInput = z.infer<typeof MigrationInput>;
const Progress = z.strictObject({ migrated: z.number().int().min(0), cursor: z.string().max(256) });
type Progress = z.infer<typeof Progress>;

const BATCH = 32;
const BATCHES_PER_RUN = 50;

/** Documents of the dataset stored under a model other than `model`. */
async function others(context: ServerContext, dataset: string, model: string): Promise<number | null> {
	const host = hostOf(context);
	if (host === null) return null;
	const coverage = await host.embeddings.coverage();
	return coverage.filter((entry) => entry.dataset === dataset && entry.model !== model).reduce((sum, entry) => sum + entry.documents, 0);
}

const targetAnswers = async (context: ServerContext, model: string): Promise<string | null> => {
	const host = hostOf(context);
	if (host === null) return NO_CORPUS;
	return (await host.embeddings.servingModel()) === model ? null : "the embedding service does not answer with the target model";
};

const migration = feature<MigrationData>({
	id: MIGRATION,
	read: "surface",
	create: creation<MigrationData, MigrationInput>({
		role: "server",
		input: MigrationInput,
		key: (input) => `${input.dataset}|${input.toModel}`,
		data: ({ input }) => ({ ...input, migrated: 0, cursor: "" }),
		event: "corpus.embedding.detected",
	}),
	actions: {
		start: action<MigrationData, Record<string, never>>({
			from: ["detected"],
			to: "migrating",
			role: "operator",
			input: Empty,
			guard: (context) => operatorOnly(context.actor) ?? targetAnswers(context, context.record.data.toModel),
		}),
		pause: action<MigrationData, Progress & { reason: string }>({
			from: ["migrating"],
			to: "paused",
			role: "operator",
			input: Progress.extend({ reason: z.string().max(400) }),
			data: ({ record, input, actor }) => ({ ...record.data, migrated: input.migrated, cursor: input.cursor, reason: input.reason, stoppedByOperator: !actor.isServer }),
			event: "corpus.embedding.paused",
		}),
		resume: action<MigrationData, Record<string, never>>({
			from: ["paused"],
			to: "migrating",
			role: "operator",
			input: Empty,
			guard: (context) => {
				if (context.actor.isServer && context.record.data.stoppedByOperator === true) return "an operator stopped the migration";
				return targetAnswers(context, context.record.data.toModel);
			},
			data: ({ record }) => {
				const { reason: _reason, stoppedByOperator: _stopped, ...rest } = record.data;
				return rest;
			},
		}),
		complete: action<MigrationData, Progress>({
			from: ["migrating"],
			to: "complete",
			role: "server",
			input: Progress,
			async guard(context) {
				const left = await others(context, context.record.data.dataset, context.record.data.toModel);
				return left === 0 ? null : "documents remain under another model";
			},
			data: ({ record, input }) => ({ ...record.data, ...input }),
			event: "corpus.embedding.complete",
		}),
		redetect: action<MigrationData, { fromModel: string; total: number }>({
			from: ["complete"],
			to: "detected",
			role: "server",
			input: z.strictObject({ fromModel: Model, total: z.number().int().min(1) }),
			async guard(context) {
				const { dataset, toModel } = context.record.data;
				return ((await others(context, dataset, toModel)) ?? 0) > 0 ? null : "no stored model differs";
			},
			data: ({ record, input }) => ({ ...record.data, fromModel: input.fromModel, total: input.total, migrated: 0, cursor: "" }),
			event: "corpus.embedding.detected",
		}),
	},
	queries: {
		coverage: query<Record<string, never>>({
			role: "surface",
			input: Empty,
			async run(context) {
				const host = hostOf(context);
				return host === null ? { coverage: null } : { serving: await host.embeddings.servingModel(), coverage: await host.embeddings.coverage() };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			const host = hostOf(context);
			if (host === null) throw new Error(NO_CORPUS);
			const serving = await host.embeddings.servingModel();
			if (serving !== null) {
				const coverage = await host.embeddings.coverage();
				for (const entry of coverage) {
					if (entry.model === serving || entry.documents === 0) continue;
					const total = coverage.filter((other) => other.dataset === entry.dataset && other.model !== serving).reduce((sum, other) => sum + other.documents, 0);
					const key = `${entry.dataset}|${serving}`;
					const known = await context.features.get(MIGRATION, key);
					if (known === null) await context.features.create(MIGRATION, { dataset: entry.dataset, fromModel: entry.model, toModel: serving, total });
					else if (known.state === "complete") await context.features.act(MIGRATION, key, "redetect", { fromModel: entry.model, total });
				}
			}
			for await (const record of walkRecords<MigrationData>(context, MIGRATION, { state: ["paused", "migrating"] })) {
				if (record.state === "paused" && !(await context.features.act(MIGRATION, record.key, "resume", {})).ok) continue;
				await migrate(context, record);
			}
		},
	},
});

/**
 * Re-embeds bounded batches of stored chunks. A migrated document no longer reads as stale, so a restart resumes where
 * the store is, and a document replaced while its batch embedded is left as the newer write made it.
 */
async function migrate(context: ServerContext, record: FeatureRecord<MigrationData>): Promise<void> {
	const host = hostOf(context);
	if (host === null) return;
	const { dataset, toModel } = record.data;
	let { migrated, cursor } = record.data;
	const pause = async (reason: string): Promise<void> => {
		await context.features.act(MIGRATION, record.key, "pause", { migrated, cursor, reason });
	};
	for (let batch = 0; batch < BATCHES_PER_RUN; batch += 1) {
		const documents = await host.embeddings.stale(dataset, toModel, BATCH);
		if (documents.length === 0) {
			await context.features.act(MIGRATION, record.key, "complete", { migrated, cursor });
			return;
		}
		for (const document of documents) {
			const embedded = await host.embeddings.embed(document.chunks);
			if (embedded === null) return pause("the embedding service failed");
			if (embedded.model !== toModel) return pause("the embedding service reports another model");
			if (await host.embeddings.save(document.documentId, document.contentSha256, toModel, embedded.vectors)) migrated += 1;
			cursor = document.documentId;
		}
	}
}

export const jobMigrationModules: readonly FeatureModule[] = [job, migration];
