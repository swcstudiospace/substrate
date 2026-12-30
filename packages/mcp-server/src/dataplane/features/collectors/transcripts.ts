/** CF-COLLECTORS-09 and 10: held transcript copies and the chain of their revisions. */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { redact } from "../../../redact.ts";
import type { Surface } from "../../../types.ts";
import type { CollectorTranscriptCopy, CollectorTranscriptRevision } from "../../catalogue/collectors.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { ageSeconds, all, Count, Empty, later, Name, Reason, RepoName, Sha, sha256, surfaceOrOperator } from "./shared.ts";

const COPY = "CF-COLLECTORS-09";
const REVISION = "CF-COLLECTORS-10";

export const UPLOAD_DEADLINE_SECONDS = 3600;
export const RETENTION_SECONDS = 30 * 86_400;
export const CHUNK_BYTES = 131_072;
const MAX_BYTES = 20_000_000;

export interface CopyData extends CollectorTranscriptCopy {
	readonly uploadBy: string;
}

export interface RevisionData extends CollectorTranscriptRevision {
	readonly surface: Surface;
	/** The key of the copy that holds this revision's bytes. */
	readonly copy: string;
	readonly previousCopy: string | null;
	readonly reason?: string;
}

/** The directory of one copy's chunks, or null when no artefact store is configured. */
function directory(deps: FeatureDeps, key: string): string | null {
	const { enabled, dir } = deps.config.artefacts;
	return enabled && dir !== null ? join(dir, "collector-transcripts", sha256(key)) : null;
}

/** The stored chunks in order, joined; null when any of the first `chunks` is absent. */
async function content(deps: FeatureDeps, key: string, chunks: number): Promise<Buffer | null> {
	const dir = directory(deps, key);
	if (dir === null) return null;
	try {
		return Buffer.concat(await Promise.all(Array.from({ length: chunks }, (_, index) => readFile(join(dir, String(index))))));
	} catch (cause) {
		if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw cause;
	}
}

async function remove(deps: FeatureDeps, key: string): Promise<void> {
	const dir = directory(deps, key);
	if (dir !== null) await rm(dir, { recursive: true, force: true });
}

const NOTHING_REMOVABLE = "no artefact store is configured, so the content cannot be removed";

const OfferInput = z.strictObject({
	conversationId: Name,
	host: Name,
	repo: RepoName.optional(),
	sha256: Sha,
	bytes: Count.max(MAX_BYTES),
	chunks: z.number().int().min(1).max(Math.ceil(MAX_BYTES / CHUNK_BYTES) * 2),
});
/** A chunk is redacted UTF-8 text, cut on a character boundary. */
const ChunkInput = z.strictObject({ index: Count.max(1000), text: z.string().max(CHUNK_BYTES) });

const copyLock = (key: string): string => `collectors:transcript:${key}`;

/** Records the revision of a held copy. Idempotent: the same conversation and hash replay. */
const recordRevision = async (context: ServerContext, record: FeatureRecord<CopyData>): Promise<void> => {
	const made = await context.features.create<RevisionData>(REVISION, { copy: record.key });
	if (made.ok) await judge(context, made.record);
};

const copies = feature<CopyData>({
	id: COPY,
	create: creation<CopyData, z.infer<typeof OfferInput>>({
		role: "surface",
		input: OfferInput,
		key: (input, actor) => `${actor.surface}|${input.conversationId}|${input.sha256}`,
		repo: (input) => input.repo,
		guard: ({ deps }) => (directory(deps, "") === null ? "no artefact store is configured, so custody cannot be taken" : null),
		data(context) {
			const { repo: _repo, ...offer } = context.input;
			return { ...offer, surface: context.actor.surface, uploadBy: later(context, UPLOAD_DEADLINE_SECONDS), retainUntil: later(context, RETENTION_SECONDS) };
		},
	}),
	actions: {
		/** Stores one chunk; the copy is held by the call that completes it, and refused (still offered) until then. */
		upload: action<CopyData, z.infer<typeof ChunkInput>>({
			from: ["offered"],
			to: "held",
			role: "owner",
			input: ChunkInput,
			event: "collectors.transcript.held",
			lock: ({ record }) => copyLock(record.key),
			async guard(context) {
				const { record, input, deps } = context;
				const { chunks, sha256: offered } = record.data;
				const dir = directory(deps, record.key);
				if (dir === null) return "no artefact store is configured";
				if (ageSeconds(context, record.data.uploadBy) >= 0) return "the upload deadline has passed";
				if (input.index >= chunks) return `the copy has ${chunks} chunks`;
				if (redact(input.text) !== input.text) return "the content is not redacted";
				await mkdir(dir, { recursive: true, mode: 0o700 });
				await writeFile(join(dir, String(input.index)), input.text, { mode: 0o600 });
				const present = (await readdir(dir)).length;
				if (present < chunks) return `chunk stored; ${chunks - present} are still missing`;
				const whole = await content(deps, record.key, chunks);
				if (whole === null || whole.length !== record.data.bytes || sha256(whole) !== offered) return "the stored chunks do not match the offered size and sha256";
				const stored = whole.toString("utf8");
				return redact(stored) === stored ? null : "the content is not redacted";
			},
			data: (context) => ({ ...context.record.data, retainUntil: later(context, RETENTION_SECONDS) }),
			effect: (context) => recordRevision(context, context.moved),
		}),
		expire: action<CopyData, Record<string, never>>({
			from: ["offered", "held"],
			to: "expired",
			role: "server",
			input: Empty,
			event: "collectors.transcript.expired",
			lock: ({ record }) => copyLock(record.key),
			guard: (context) => {
				if (directory(context.deps, context.record.key) === null) return NOTHING_REMOVABLE;
				return ageSeconds(context, context.record.state === "offered" ? context.record.data.uploadBy : context.record.data.retainUntil) >= 0 ? null : "the copy is not due";
			},
			// Removed before the move, so a copy is never recorded as gone while its bytes remain.
			async data(context) {
				await remove(context.deps, context.record.key);
				return context.record.data;
			},
		}),
		erase: action<CopyData, { reason: string }>({
			from: ["offered", "held"],
			to: "erased",
			role: "owner",
			input: z.strictObject({ reason: Reason }),
			event: "collectors.transcript.erased",
			lock: ({ record }) => copyLock(record.key),
			guard: ({ deps, record }) => (directory(deps, record.key) === null ? NOTHING_REMOVABLE : null),
			async data(context) {
				await remove(context.deps, context.record.key);
				return context.record.data;
			},
		}),
	},
	queries: {
		content: query<{ key: string; index: number }>({
			role: "surface",
			input: z.strictObject({ key: z.string().max(256), index: Count.default(0) }),
			async run(context) {
				const { key, index } = context.input;
				const record = await context.features.get<CopyData>(COPY, key);
				if (record === null || surfaceOrOperator(context.actor, record.owner) !== null) return { available: false, reason: "no copy you may read" };
				if (record.repo !== null && (await context.deps.substrate.scopedRepoRefusal("dataplane_query", context.actor.surface, record.repo, false)) !== null) return { available: false, reason: "the repository is not granted to you" };
				const dir = directory(context.deps, key);
				if (record.state !== "held" || dir === null) return { available: false, reason: `the copy is ${record.state}` };
				return { available: true, sha256: record.data.sha256, chunks: record.data.chunks, index, text: await readFile(join(dir, String(index)), "utf8") };
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for (const record of await all<CopyData>(context, COPY, { state: ["offered", "held"] })) {
				const moved = await context.features.act(COPY, record.key, "expire", {});
				if (!moved.ok && record.state === "held") await recordRevision(context, record);
			}
		},
	},
});

async function bytesOf(context: ServerContext, key: string): Promise<Buffer | null> {
	const copy = await context.features.get<CopyData>(COPY, key);
	return copy === null || copy.state !== "held" ? null : content(context.deps, key, copy.data.chunks);
}

/** The first byte at which `next` differs from `previous`, or null when `previous` is a prefix of it. */
export function divergence(previous: Uint8Array, next: Uint8Array): number | null {
	const shared = Math.min(previous.length, next.length);
	for (let at = 0; at < shared; at += 1) if (previous[at] !== next[at]) return at;
	return next.length < previous.length ? next.length : null;
}

/** null while the content needed to judge is not held. */
async function compare(context: ServerContext, data: RevisionData): Promise<{ at: number | null } | null> {
	const next = await bytesOf(context, data.copy);
	if (next === null) return null;
	if (data.previousCopy === null) return { at: null };
	const previous = await bytesOf(context, data.previousCopy);
	return previous === null ? null : { at: divergence(previous, next) };
}

async function judge(context: ServerContext, record: FeatureRecord<RevisionData>): Promise<void> {
	if (record.state !== "received") return;
	const verdict = await compare(context, record.data);
	if (verdict !== null) await context.features.act(REVISION, record.key, verdict.at === null ? "extend" : "diverge", {});
}

const revisions = feature<RevisionData>({
	id: REVISION,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.surface,
	create: creation<RevisionData, { copy: string }>({
		role: "server",
		input: z.strictObject({ copy: z.string().max(256) }),
		key: (input) => input.copy.slice(input.copy.indexOf("|") + 1),
		lock: ({ input }) => `collectors:revisions:${input.copy.slice(0, input.copy.lastIndexOf("|"))}`,
		guard: async ({ input, features }) => ((await features.get<CopyData>(COPY, input.copy))?.state === "held" ? null : "revisions are computed from held content only"),
		async data(context) {
			const copy = await context.features.get<CopyData>(COPY, context.input.copy);
			if (copy === null) throw new Error("the copy is gone");
			const { conversationId, bytes, surface } = copy.data;
			const earlier = await all<RevisionData>(context, REVISION, { keyPrefix: `${conversationId}|` });
			const previous = earlier.filter((record) => record.data.surface === surface).sort((a, b) => b.data.revision - a.data.revision)[0];
			return {
				conversationId,
				revision: (previous?.data.revision ?? 0) + 1,
				bytes,
				sha256: copy.data.sha256,
				previousSha256: previous?.data.sha256 ?? null,
				divergedAtByte: null,
				surface: surface as Surface,
				copy: copy.key,
				previousCopy: previous?.data.copy ?? null,
			};
		},
	}),
	actions: {
		extend: action<RevisionData, Record<string, never>>({
			from: ["received"],
			to: "extends",
			role: "server",
			input: Empty,
			event: "collectors.transcript.revised",
			async guard(context) {
				const verdict = await compare(context, context.record.data);
				if (verdict === null) return "the content is not held";
				return verdict.at === null ? null : "the previous revision is not a prefix";
			},
		}),
		diverge: action<RevisionData, Record<string, never>>({
			from: ["received"],
			to: "diverged",
			role: "server",
			input: Empty,
			event: "collectors.transcript.diverged",
			async guard(context) {
				const verdict = await compare(context, context.record.data);
				return verdict === null || verdict.at === null ? "no divergence can be shown from held content" : null;
			},
			data: async (context) => ({ ...context.record.data, divergedAtByte: (await compare(context, context.record.data))?.at ?? null }),
		}),
		acknowledge: action<RevisionData, { reason: string }>({
			from: ["diverged"],
			to: "acknowledged",
			role: "surface",
			input: z.strictObject({ reason: Reason }),
			guard: ({ record, actor }) => surfaceOrOperator(actor, record.data.surface),
			data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for (const record of await all<RevisionData>(context, REVISION, { state: "received" })) await judge(context, record);
		},
	},
});

export const transcriptModules: readonly FeatureModule[] = [copies, revisions];
