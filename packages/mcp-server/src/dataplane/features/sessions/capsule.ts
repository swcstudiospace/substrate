/** Retained anchor-time memory capsules (CF-SESSIONS-16) and the governed capsule import (17). */
import { z } from "zod";
import type { BlobStore } from "../../../blob-store.ts";
import { CAPSULE_EXPORT_ACTION, importCapsule, isTombstone, MAX_CAPSULE_BYTES, tombstoneCapsule, type CapsuleEntry, type CapsuleOutput } from "../../../capsule.ts";
import type { CapsuleRecord } from "../../../memory-record.ts";
import type { MemoryWriteRequest, Surface } from "../../../types.ts";
import { action, creation, feature, query, walkRecords, writerOf, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { DAY_MS, Empty, findEvent, keyPart, portsOf, Sha256, sha256 } from "./shared.ts";

const ARCHIVE = "CF-SESSIONS-16";
const IMPORT = "CF-SESSIONS-17";

export const CAPSULE_RETENTION_MS = 90 * DAY_MS;
const MAX_REFUSED = 500;
/** Unfinished imports one surface may have stored at once; an operator has no limit. */
export const MAX_PENDING_IMPORTS = 4;
const PENDING = ["submitted", "verified", "approved"] as const;
const ARCHIVE_HELD = ["exported", "stored", "redacted"] as const;
const Base64 = z.string().min(4).max(Math.ceil(MAX_CAPSULE_BYTES / 3) * 4);
const decode = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, "base64"));
const encode = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

function blobsOf(context: ServerContext): BlobStore {
	const blobs = portsOf(context.deps).sessionBlobs?.() ?? null;
	if (blobs === null) throw new Error("no blob store is configured for capsules");
	return blobs;
}

/** Stores the bytes and reads them back; a reason when what came back is not what was asked for. */
async function storeBytes(context: ServerContext, bytes: Uint8Array, digest: string): Promise<string | null> {
	try {
		const blobs = blobsOf(context);
		await blobs.put(bytes);
		const back = await blobs.get(digest);
		return back !== null && sha256(back) === digest ? null : "the stored bytes do not match the ledgered digest";
	} catch (cause) {
		return `the capsule could not be stored: ${(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}`;
	}
}

async function loadBytes(context: ServerContext, digest: string): Promise<Uint8Array> {
	const bytes = await blobsOf(context).get(digest);
	if (bytes === null) throw new Error(`the capsule bytes ${digest} are not stored`);
	return bytes;
}

/** Whether an archive's bytes are the ones under `digest`. */
async function archived(context: ServerContext, digest: string): Promise<boolean> {
	const own = await context.features.get<ArchiveData>(ARCHIVE, digest);
	if (own !== null && own.data.blobKey === digest && (ARCHIVE_HELD as readonly string[]).includes(own.state)) return true;
	// A redacted copy is held under the digest of its new bytes, not under its record's key.
	for await (const record of walkRecords<ArchiveData>(context, ARCHIVE, { state: "redacted" })) if (record.data.blobKey === digest) return true;
	return false;
}

/** Deletes a finished import's bytes unless an archive holds the same ones. */
async function releaseImport(context: ServerContext, digest: string): Promise<void> {
	if (!(await archived(context, digest))) await blobsOf(context).remove(digest);
}

/** Deletes an archive's old bytes; a pending import of the same bytes keeps them until it finishes. */
async function dropArchiveBytes(context: ServerContext, digest: string): Promise<void> {
	const pending = await context.features.get(IMPORT, digest);
	if (pending === null || !(PENDING as readonly string[]).includes(pending.state)) await blobsOf(context).remove(digest);
}

// CF-SESSIONS-16 -------------------------------------------------------------

export interface ArchiveData {
	/** The exported capsule's digest, as the ledger note names it. */
	readonly digest: string;
	readonly rootDigest: string;
	readonly count: number;
	readonly size: number;
	/** The digest of the bytes now held: a tombstoned copy once redacted. */
	readonly blobKey: string;
	readonly exportEventId: string;
	readonly redaction?: { readonly digestBefore: string; readonly digestAfter: string; readonly recordIds: readonly string[] };
}

const ArchiveInput = z.strictObject({ digest: Sha256, root_digest: Sha256, count: z.number().int().min(1), size: z.number().int().min(1).max(MAX_CAPSULE_BYTES), export_event_id: z.string().max(200) });
type ArchiveInput = z.infer<typeof ArchiveInput>;
const Bytes = z.strictObject({ bytes_base64: Base64 });

const newerStored = async (context: ServerContext, record: FeatureRecord<ArchiveData>): Promise<boolean> => {
	for await (const other of walkRecords<ArchiveData>(context, ARCHIVE, { state: ["stored", "redacted"] })) {
		if (other.key !== record.key && other.createdAt > record.createdAt) return true;
	}
	return false;
};

const retentionPassed = (context: ServerContext, record: FeatureRecord<ArchiveData>): boolean => context.deps.now().getTime() - Date.parse(record.createdAt) >= CAPSULE_RETENTION_MS;

/** The entries the index has forgotten, by id. */
async function forgottenIds(context: ServerContext): Promise<Set<string>> {
	const found = new Set<string>();
	const { sql } = context.deps;
	if (sql === null) return found;
	for (let after = ""; ; ) {
		const rows = (await sql`select id from memory_entries where superseded_by like ${"forgotten:%"} and id > ${after} order by id limit 1000`) as { id: string }[];
		for (const row of rows) found.add(row.id);
		const last = rows.at(-1);
		if (last === undefined || rows.length < 1000) return found;
		after = last.id;
	}
}

/** The live record ids of each held capsule, by the digest of its bytes, so a sweep verifies each capsule once. */
const heldIds = new Map<string, readonly string[]>();

async function idsOf(context: ServerContext, blobKey: string): Promise<readonly string[]> {
	let ids = heldIds.get(blobKey);
	if (ids === undefined) {
		const imported = importCapsule(await loadBytes(context, blobKey));
		if (!imported.ok) throw imported.error;
		ids = imported.capsule.records.flatMap((entry) => (isTombstone(entry) ? [] : [entry.id]));
		heldIds.set(blobKey, ids);
	}
	return ids;
}

/** The records of a held capsule that still carry content the index has since forgotten. */
async function toRedact(context: ServerContext, data: ArchiveData, forgotten: ReadonlySet<string>): Promise<string[]> {
	return (await idsOf(context, data.blobKey)).filter((id) => forgotten.has(id));
}

const archives = feature<ArchiveData>({
	id: ARCHIVE,
	read: (actor) => actor.isOperator,
	create: creation<ArchiveData, ArchiveInput>({
		role: "server",
		input: ArchiveInput,
		key: (input) => input.digest,
		data: ({ input }) => ({ digest: input.digest, rootDigest: input.root_digest, count: input.count, size: input.size, blobKey: input.digest, exportEventId: input.export_event_id }),
	}),
	actions: {
		store: action<ArchiveData, z.infer<typeof Bytes>>({
			from: ["exported"],
			to: "stored",
			role: "server",
			input: Bytes,
			event: "sessions.capsule.stored",
			guard: (context) => storeBytes(context, decode(context.input.bytes_base64), context.record.data.digest),
		}),
		fail: action<ArchiveData, z.infer<typeof Bytes>>({
			from: ["exported"],
			to: "failed",
			role: "server",
			input: Bytes,
			event: "sessions.capsule.failed",
			async guard(context) {
				return (await storeBytes(context, decode(context.input.bytes_base64), context.record.data.digest)) === null ? "the bytes are stored and match" : null;
			},
		}),
		redact: action<ArchiveData, Record<string, never>>({
			from: ["stored", "redacted"],
			to: "redacted",
			role: "server",
			repeat: "move",
			input: Empty,
			event: "sessions.capsule.redacted",
			lock: ({ record }) => `sessions.capsule:${record.key}`,
			async guard(context) {
				return (await toRedact(context, context.record.data, await forgottenIds(context))).length > 0 ? null : "the capsule holds no forgotten record";
			},
			// The copy is stored and verified, then the old bytes deleted, before the record names it: a failure keeps the old key for a retry.
			async data(context) {
				const { data } = context.record;
				const ids = await toRedact(context, data, await forgottenIds(context));
				const redacted = tombstoneCapsule(await loadBytes(context, data.blobKey), ids, "forgotten", context.deps.now);
				const problem = await storeBytes(context, redacted.bytes, redacted.digest);
				if (problem !== null) throw new Error(problem);
				await dropArchiveBytes(context, data.blobKey);
				heldIds.delete(data.blobKey);
				const recordIds = [...(data.redaction?.recordIds ?? []), ...ids];
				return { ...data, blobKey: redacted.digest, size: redacted.bytes.byteLength, redaction: { digestBefore: data.blobKey, digestAfter: redacted.digest, recordIds } };
			},
		}),
		purge: action<ArchiveData, Record<string, never>>({
			from: ["stored", "redacted"],
			to: "purged",
			role: "operator",
			input: Empty,
			event: "sessions.capsule.purged",
			async guard(context) {
				if (!retentionPassed(context, context.record)) return "the retention period has not passed";
				return (await newerStored(context, context.record)) ? null : "no newer stored capsule exists";
			},
			async data(context) {
				await dropArchiveBytes(context, context.record.data.blobKey);
				heldIds.delete(context.record.data.blobKey);
				return context.record.data;
			},
		}),
	},
	queries: {
		fetch: query<{ digest: string }>({
			role: "operator",
			input: z.strictObject({ digest: Sha256 }),
			async run(context) {
				const record = await context.features.get<ArchiveData>(ARCHIVE, context.input.digest);
				if (record === null || (record.state !== "stored" && record.state !== "redacted")) return { found: false };
				return { found: true, digest: record.data.blobKey, bytes_base64: encode(await loadBytes(context, record.data.blobKey)) };
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			const forgotten = await forgottenIds(context);
			// Bytes this run may still verify for the first time; verification blocks the event loop.
			let unread = MAX_CAPSULE_BYTES;
			for await (const record of walkRecords<ArchiveData>(context, ARCHIVE, { state: ["stored", "redacted"] })) {
				const { blobKey, size } = record.data;
				let check = forgotten.size > 0;
				if (check && !heldIds.has(blobKey)) {
					check = unread > 0;
					unread -= size;
				}
				if (check && (await toRedact(context, record.data, forgotten)).length > 0) await context.features.act(ARCHIVE, record.key, "redact");
				else if (retentionPassed(context, record)) await context.features.act(ARCHIVE, record.key, "purge");
			}
		},
	},
});

/** Keeps the bytes of an exported capsule. Never throws: a failure is recorded and the next export tries again. */
export async function archiveCapsule(context: ServerContext, output: CapsuleOutput, exportEventId: string): Promise<{ stored: boolean }> {
	try {
		const made = await context.features.create(ARCHIVE, { digest: output.digest, root_digest: output.manifest.root_digest, count: output.manifest.count, size: output.bytes.byteLength, export_event_id: exportEventId });
		if (!made.ok) return { stored: false };
		if (made.record.state !== "exported") return { stored: made.record.state === "stored" || made.record.state === "redacted" };
		const bytes = { bytes_base64: encode(output.bytes) };
		const stored = await context.features.act(ARCHIVE, output.digest, "store", bytes);
		if (!stored.ok) await context.features.act(ARCHIVE, output.digest, "fail", bytes);
		return { stored: stored.ok };
	} catch {
		return { stored: false };
	}
}

// CF-SESSIONS-17 -------------------------------------------------------------

export interface ImportOutcomeData {
	readonly imported: number;
	readonly skippedDuplicate: number;
	readonly skippedTombstone: number;
	readonly refused: readonly { readonly id: string; readonly reason: string }[];
}

export interface ImportData {
	readonly digest: string;
	readonly count: number;
	readonly rootDigest: string;
	readonly sourceExportEventId: string | null;
	readonly submittedBy: Surface;
	readonly submitterOperator: boolean;
	readonly result?: ImportOutcomeData;
}

const ImportResultInput = z.strictObject({
	imported: z.number().int().min(0),
	skipped_duplicate: z.number().int().min(0),
	skipped_tombstone: z.number().int().min(0),
	refused_count: z.number().int().min(0),
	refused: z.array(z.strictObject({ id: z.string().max(200), reason: z.string().max(200) })).max(MAX_REFUSED),
});
type ImportResultInput = z.infer<typeof ImportResultInput>;

/** How the server itself recorded this digest: its archive, or a note it wrote. The note's event id, or null when it never did. */
async function recordedExport(context: ServerContext, digest: string): Promise<string | null> {
	const archived = await context.features.get<ArchiveData>(ARCHIVE, digest);
	if (archived !== null) return archived.data.exportEventId;
	const note = await findEvent(context.deps, { action: CAPSULE_EXPORT_ACTION }, (event) => writerOf(event) === "server" && event.payload["digest"] === digest);
	return note?.id ?? null;
}

/** Why the capsule may not be imported, or null. */
async function verification(context: ServerContext, data: ImportData): Promise<string | null> {
	const imported = importCapsule(await loadBytes(context, data.digest));
	if (!imported.ok) return `the capsule fails verification: ${imported.error.message}`;
	if (data.submitterOperator || (await recordedExport(context, data.digest)) !== null) return null;
	return "the server never recorded this digest and the submitter is not an operator";
}

async function present(context: ServerContext, record: CapsuleRecord): Promise<boolean> {
	const { sql } = context.deps;
	if (sql === null) throw new Error("the memory index is not configured");
	const rows = (await sql`select id from memory_entries where id = ${record.id} or entry_hash = ${record.content_hash} limit 1`) as unknown[];
	return rows.length > 0;
}

function writeRequest(digest: string, record: CapsuleRecord): MemoryWriteRequest {
	const { content, provenance } = record;
	return {
		scope: content.scope,
		kind: content.kind,
		text: content.text,
		writer: provenance.writer,
		actor: "agent",
		trust: provenance.trust,
		source_event: `capsule:${digest.slice(0, 32)}:${record.id}`,
		idempotency_key: `capsule.${keyPart(digest, record.id)}`,
		...(content.subject === null ? {} : { subject: content.subject }),
		...(provenance.session_id === null ? {} : { session_id: provenance.session_id }),
		...(provenance.graph_id === null ? {} : { graph_id: provenance.graph_id }),
		...(provenance.repo === null ? {} : { repo: provenance.repo }),
	};
}

/** Writes an approved capsule's records. One interrupted stays approved and a later run writes only what is missing. */
export async function applyImport(context: ServerContext, key: string): Promise<void> {
	await context.lock(`sessions.import:${key}`, async () => {
		const record = await context.features.get<ImportData>(IMPORT, key);
		if (record === null || record.state !== "approved") return;
		const imported = importCapsule(await loadBytes(context, record.data.digest));
		if (!imported.ok) return;
		const result: ImportResultInput = { imported: 0, skipped_duplicate: 0, skipped_tombstone: 0, refused_count: 0, refused: [] };
		const refuse = (entry: CapsuleEntry, reason: string): void => {
			result.refused_count += 1;
			if (result.refused.length < MAX_REFUSED) result.refused.push({ id: entry.id, reason: reason.slice(0, 200) });
		};
		for (const entry of imported.capsule.records) {
			if (isTombstone(entry)) result.skipped_tombstone += 1;
			else if (entry.state !== "current") refuse(entry, "superseded: only records in force are imported");
			else if (await present(context, entry)) result.skipped_duplicate += 1;
			else {
				const written = await context.deps.substrate.writeMemory(writeRequest(record.data.digest, entry), entry.provenance.writer);
				// An unavailable store is not a refusal by the gate: leave the import approved.
				if (written.reason.startsWith("store.") || (written.outcome === "accepted" && !written.verified_persisted)) return;
				if (written.outcome !== "accepted") refuse(entry, written.reason);
				else if (written.deduplicated === true) result.skipped_duplicate += 1;
				else result.imported += 1;
			}
		}
		await context.features.act(IMPORT, key, "complete", result);
	});
}

async function settleSubmitted(context: ServerContext, key: string): Promise<void> {
	const verified = await context.features.act(IMPORT, key, "verify");
	if (!verified.ok && verified.code === "dataplane.refused") await context.features.act(IMPORT, key, "fail-verification");
}

const imports = feature<ImportData>({
	id: IMPORT,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.submittedBy,
	create: creation<ImportData, z.infer<typeof Bytes>>({
		role: "surface",
		input: Bytes,
		event: "sessions.import.submitted",
		key: (input) => sha256(decode(input.bytes_base64)),
		lock: ({ actor }) => `sessions.import-submit:${actor.surface}`,
		async guard(context) {
			if (context.actor.isOperator) return null;
			let pending = 0;
			for await (const record of walkRecords<ImportData>(context, IMPORT, { state: PENDING, owner: context.actor.surface })) if (!record.data.submitterOperator) pending += 1;
			return pending < MAX_PENDING_IMPORTS ? null : `${MAX_PENDING_IMPORTS} imports are already waiting; an operator settles them first`;
		},
		async data(context) {
			const bytes = decode(context.input.bytes_base64);
			const digest = sha256(bytes);
			const problem = await storeBytes(context, bytes, digest);
			if (problem !== null) throw new Error(problem);
			const parsed = importCapsule(bytes);
			return {
				digest,
				count: parsed.ok ? parsed.capsule.manifest.count : 0,
				rootDigest: parsed.ok ? parsed.capsule.manifest.root_digest : "",
				sourceExportEventId: parsed.ok ? await recordedExport(context, digest) : null,
				submittedBy: context.actor.surface,
				submitterOperator: context.actor.isOperator,
			};
		},
		effect: (context) => settleSubmitted(context, context.record.key),
	}),
	actions: {
		verify: action<ImportData, Record<string, never>>({
			from: ["submitted"],
			to: "verified",
			role: "server",
			input: Empty,
			event: "sessions.import.verified",
			guard: (context) => verification(context, context.record.data),
		}),
		"fail-verification": action<ImportData, Record<string, never>>({
			from: ["submitted"],
			to: "rejected",
			role: "server",
			input: Empty,
			event: "sessions.import.rejected",
			guard: async (context) => ((await verification(context, context.record.data)) === null ? "the capsule verifies" : null),
			effect: (context) => releaseImport(context, context.record.data.digest),
		}),
		approve: action<ImportData, Record<string, never>>({
			from: ["verified"],
			to: "approved",
			role: "operator",
			input: Empty,
			event: "sessions.import.approved",
			guard: ({ record, actor }) => (actor.surface === record.data.submittedBy ? "the submitter may not approve its own import" : null),
			effect: (context) => applyImport(context, context.record.key),
		}),
		reject: action<ImportData, Record<string, never>>({
			from: ["verified"],
			to: "rejected",
			role: "operator",
			input: Empty,
			event: "sessions.import.rejected",
			effect: (context) => releaseImport(context, context.record.data.digest),
		}),
		complete: action<ImportData, ImportResultInput>({
			from: ["approved"],
			to: "imported",
			role: "server",
			input: ImportResultInput,
			event: "sessions.import.completed",
			guard: ({ record, input }) => (input.imported + input.skipped_duplicate + input.skipped_tombstone + input.refused_count === record.data.count ? null : "not every record is accounted for"),
			data: ({ record, input }) => ({ ...record.data, result: { imported: input.imported, skippedDuplicate: input.skipped_duplicate, skippedTombstone: input.skipped_tombstone, refused: input.refused } }),
			effect: (context) => releaseImport(context, context.record.data.digest),
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for await (const record of walkRecords(context, IMPORT, { state: ["submitted", "approved"] })) {
				if (record.state === "submitted") await settleSubmitted(context, record.key);
				else await applyImport(context, record.key);
			}
		},
	},
});

export const capsuleModules: readonly FeatureModule[] = [archives, imports];
