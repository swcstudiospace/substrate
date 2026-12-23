/**
 * The FABRIC stream template (v1.19 phase 129, XFD-01).
 *
 * One JetStream stream, `FABRIC`, holds every subject under `fabric.>`. Its limits are written down here once and applied
 * idempotently on connect:
 * - absent: created from the template;
 * - present and matching: left alone;
 * - present with drifted limits that JetStream can change in place (age, bytes, message size, duplicate window,
 *   discard policy, subjects): updated to the template;
 * - present with a drifted storage type or retention policy, which JetStream cannot change in place: left alone and
 *   reported as `drift`, naming the fields, so an operator recreates the stream on purpose instead of the plane doing it.
 *
 * Limits (ADR 0021): file storage so a broker restart keeps the backlog; limits retention with discard-old so a full
 * stream drops its oldest messages rather than refusing new ones; a 1 GiB byte cap and seven-day age so an unbounded
 * stream cannot fill the root disk; a 1 MiB message cap (fabric payloads are counts and ids, never bodies); a two-minute
 * duplicate window that the outbox's `Nats-Msg-Id` dedupe relies on across a relay restart; one replica (single broker).
 *
 * The admin surface is a port, so the module is testable without a broker. `jetStreamStreamAdmin` adapts the live
 * `JetStreamManager`.
 */
import { DiscardPolicy, type JetStreamManager, RetentionPolicy, type StreamUpdateConfig, StorageType } from "@nats-io/jetstream";

export const FABRIC_STREAM_NAME = "FABRIC";

const NS_PER_MS = 1_000_000;

/** The template, in JetStream's own field names and units (nanoseconds for durations). */
export const FABRIC_STREAM_TEMPLATE = {
	name: FABRIC_STREAM_NAME,
	subjects: ["fabric.>"],
	storage: StorageType.File,
	retention: RetentionPolicy.Limits,
	discard: DiscardPolicy.Old,
	max_age: 7 * 24 * 60 * 60 * 1_000 * NS_PER_MS,
	max_bytes: 1_073_741_824,
	max_msg_size: 1_048_576,
	duplicate_window: 2 * 60 * 1_000 * NS_PER_MS,
	num_replicas: 1,
} as const;

/** The template as applied: the byte cap may be lowered for a tenant on a shared broker (`SUBSTRATE_NATS_STREAM_MAX_BYTES`). */
export type FabricStreamTemplate = Omit<typeof FABRIC_STREAM_TEMPLATE, "max_bytes"> & { readonly max_bytes: number };
type TemplateField = Exclude<keyof FabricStreamTemplate, "name">;

/** Fields JetStream refuses (or cannot reliably) change on an existing stream: storage, retention, and replica count. */
const IMMUTABLE_FIELDS: ReadonlySet<TemplateField> = new Set<TemplateField>(["storage", "retention", "num_replicas"]);

const TEMPLATE_FIELDS: readonly TemplateField[] = [
	"subjects",
	"storage",
	"retention",
	"discard",
	"max_age",
	"max_bytes",
	"max_msg_size",
	"duplicate_window",
	"num_replicas",
];

/** The slice of a stream's config the template governs, as the broker reports it. */
export type StreamConfigView = Partial<Record<TemplateField, unknown>> & { name?: string };

/** The admin calls the template needs. */
export interface StreamAdmin {
	/** The stream's current config. Rejects when the stream does not exist (or the broker cannot answer). */
	info(name: string): Promise<{ config: StreamConfigView }>;
	add(config: FabricStreamTemplate): Promise<void>;
	update(name: string, config: Partial<FabricStreamTemplate>): Promise<void>;
}

export type EnsureStreamResult =
	| { outcome: "created" }
	| { outcome: "unchanged" }
	| { outcome: "updated"; fields: TemplateField[] }
	| { outcome: "drift"; fields: TemplateField[] };

function same(a: unknown, b: unknown): boolean {
	if (Array.isArray(a) && Array.isArray(b)) {
		if (a.length !== b.length) return false;
		const sortedB = [...b].sort();
		return [...a].sort().every((value, i) => value === sortedB[i]);
	}
	return a === b;
}

/** Only a not-found answer means absent. Any other info() failure (auth, timeout, JS not enabled) is the root cause and must surface, not trigger a doomed add() that masks it. */
function isStreamNotFound(cause: unknown): boolean {
	const record = cause as { code?: unknown; status?: unknown; message?: unknown } | null;
	if (record?.code === 404 || record?.status === 404) return true;
	return typeof record?.message === "string" && /not found|no such stream|stream not found/i.test(record.message);
}

/** The template fields on which `config` differs from the template. */
export function streamDrift(config: StreamConfigView, template: FabricStreamTemplate = FABRIC_STREAM_TEMPLATE): TemplateField[] {
	return TEMPLATE_FIELDS.filter((field) => !same(config[field], template[field]));
}

async function applyToCurrent(admin: StreamAdmin, config: StreamConfigView, template: FabricStreamTemplate): Promise<EnsureStreamResult> {
	const drift = streamDrift(config, template);
	if (drift.length === 0) return { outcome: "unchanged" };
	const immutable = drift.filter((field) => IMMUTABLE_FIELDS.has(field));
	if (immutable.length > 0) return { outcome: "drift", fields: immutable };
	const patch: Partial<Record<TemplateField, unknown>> = {};
	for (const field of drift) patch[field] = template[field];
	await admin.update(FABRIC_STREAM_NAME, patch as Partial<FabricStreamTemplate>);
	return { outcome: "updated", fields: drift };
}

/**
 * Applies the template. A stream that `info` cannot find is created; if `add` then fails because another connect
 * created it first, the existing stream is re-read and compared/updated instead of failing this connect. If it is
 * still absent, the add's error rejects this call.
 */
export async function ensureFabricStreamTemplate(admin: StreamAdmin, overrides: { maxBytes?: number | undefined } = {}): Promise<EnsureStreamResult> {
	const template: FabricStreamTemplate = overrides.maxBytes === undefined ? FABRIC_STREAM_TEMPLATE : { ...FABRIC_STREAM_TEMPLATE, max_bytes: overrides.maxBytes };
	let current: { config: StreamConfigView };
	try {
		current = await admin.info(FABRIC_STREAM_NAME);
	} catch (infoError) {
		if (!isStreamNotFound(infoError)) throw infoError;
		try {
			await admin.add(template);
		} catch (addError) {
			let raced: { config: StreamConfigView };
			try {
				raced = await admin.info(FABRIC_STREAM_NAME);
			} catch {
				throw addError;
			}
			return applyToCurrent(admin, raced.config, template);
		}
		return { outcome: "created" };
	}
	return applyToCurrent(admin, current.config, template);
}

/** The live adapter over a `JetStreamManager`. */
export function jetStreamStreamAdmin(jsm: JetStreamManager): StreamAdmin {
	return {
		info: async (name) => {
			const { config } = await jsm.streams.info(name);
			const view: StreamConfigView = {
				name: config.name,
				subjects: config.subjects,
				storage: config.storage,
				retention: config.retention,
				discard: config.discard,
				max_age: config.max_age,
				max_bytes: config.max_bytes,
				max_msg_size: config.max_msg_size,
				duplicate_window: config.duplicate_window,
				num_replicas: config.num_replicas,
			};
			return { config: view };
		},
		add: async (config) => {
			await jsm.streams.add({ ...config, subjects: [...config.subjects] });
		},
		update: async (name, config) => {
			// JetStream replaces the whole config on update, so merge the patch over the broker's current config
			// instead of sending only the drifted fields (which would reset every other field to its default).
			// Preserve every other writable field the broker reported (max_msgs, max_consumers, placement, …):
			// rebuilding from only the template fields would silently reset operator/broker settings outside the
			// template. Strip only computed read-only fields (created/state/…) that streams.update rejects.
			const { config: current } = await jsm.streams.info(name);
			const merged: Partial<StreamUpdateConfig> = { ...current };
			Object.assign(merged, config);
			merged.subjects = [...(merged.subjects ?? [])];
			for (const readOnly of ["created", "state", "cluster", "consumers", "messages", "first_seq", "last_seq", "consumer_count", "deleted"]) delete (merged as Record<string, unknown>)[readOnly];
			// Live payload shape: JetStream's streams.update takes a full StreamConfig including `name`
			// (same shape as streams.add), so retain it; only computed read-only fields are omitted above.
			await jsm.streams.update(name, merged);
		},
	};
}
