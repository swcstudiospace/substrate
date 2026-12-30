/** CF-COLLECTORS-01 to 04: refused events, source rescans, the checkpoint mirror and source ownership leases. */
import { z } from "zod";
import { IDEMPOTENCY_PAYLOAD_KEY, InvalidEventError, normalizeEvent } from "../../../event.ts";
import { reservedEmitRefusal } from "../../../reserved-actions.ts";
import { EVENT_KINDS, SURFACES, type EventInput, type SubstrateEvent, type Surface } from "../../../types.ts";
import type { CollectorCheckpoint, CollectorRefusedEvent, CollectorRescanRequest } from "../../catalogue/collectors.ts";
import { action, creation, feature, walkLedger, writerOf, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { ageSeconds, all, append, Count, Empty, later, liveLease, Name, Reason, short, type LeaseData } from "./shared.ts";

const REFUSED = "CF-COLLECTORS-01";
const RESCAN = "CF-COLLECTORS-02";
const CHECKPOINT = "CF-COLLECTORS-03";
const LEASE = "CF-COLLECTORS-04";

export const REFUSAL_RETENTION_SECONDS = 7 * 86_400;
export const RESCAN_DEADLINE_SECONDS = 900;
export const LEASE_TTL_SECONDS = 60;
export const CHECKPOINT_REPORT = "collector.checkpoint.report";
/** The payload key a redriven event carries, so it is found even while event idempotency is off. */
const REDRIVE_KEY = "collector_redrive";

// ── 01 refused events ────────────────────────────────────────────────────────

const Body = z.record(z.string().max(64), z.unknown()).refine((body) => JSON.stringify(body).length <= 65_536, "the body is too large");
const HoldInput = z.strictObject({
	host: Name,
	collector: Name,
	idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/),
	status: z.number().int().min(400).max(499),
	error: z.string().max(400),
	body: Body,
});

const isEvent = (body: Readonly<Record<string, unknown>>): body is Readonly<Record<string, unknown>> & EventInput =>
	typeof body["summary"] === "string" && SURFACES.some((surface) => surface === body["surface"]) && EVENT_KINDS.some((kind) => kind === body["kind"]);

const eventOf = (record: FeatureRecord<CollectorRefusedEvent>): EventInput => {
	const { body } = record.data;
	if (!isEvent(body)) throw new InvalidEventError(`no known surface and kind with a summary: ${String(body["surface"])} ${String(body["kind"])}`);
	return { ...body, payload: { ...body.payload, [REDRIVE_KEY]: record.key }, idempotency_key: record.data.idempotencyKey };
};

function invalid(record: FeatureRecord<CollectorRefusedEvent>): string | null {
	try {
		normalizeEvent(eventOf(record), null);
		return null;
	} catch (cause) {
		return cause instanceof Error ? cause.message.slice(0, 400) : "refused by the event validation";
	}
}

/**
 * The server appends a redriven body for `owner`, so it passes what `events_emit` would have asked of the owner: no
 * reserved action, and a repository and graph it may write.
 */
async function authorityRefusal(context: ServerContext, owner: Surface, body: Readonly<Record<string, unknown>>): Promise<string | null> {
	const reserved = reservedEmitRefusal({ payload: body["payload"], surface: owner, callerSurface: owner, isOperator: false });
	if (reserved !== null) return reserved;
	const { repo, graph_id } = body;
	const scoped = await context.deps.substrate.scopedWriteRefusal("events_emit", owner, { repo: typeof repo === "string" ? repo : null, graph_id: typeof graph_id === "string" ? graph_id : null });
	return scoped === null ? null : `${scoped.body.problem} (${scoped.body.error})`;
}

/** The ledger event carrying the record's key, or null. The original `ts` narrows the read to one instant. */
async function delivered(context: ServerContext, record: FeatureRecord<CollectorRefusedEvent>): Promise<SubstrateEvent | null> {
	const { ts, kind } = record.data.body as { ts?: unknown; kind?: unknown };
	const at = typeof ts === "string" ? { since: ts, until: ts } : {};
	for await (const event of walkLedger(context.deps, { surface: record.owner, ...at, ...(typeof kind === "string" ? { kind: kind as SubstrateEvent["kind"] } : {}) })) {
		if (event.payload[IDEMPOTENCY_PAYLOAD_KEY] === record.data.idempotencyKey || event.payload[REDRIVE_KEY] === record.key) return event;
	}
	return null;
}

const refused = feature<CollectorRefusedEvent>({
	id: REFUSED,
	create: creation<CollectorRefusedEvent, z.infer<typeof HoldInput>>({
		role: "surface",
		input: HoldInput,
		key: (input) => `${input.host}|${input.idempotencyKey}`,
		event: "collectors.refusal.held",
		guard: async (context) => (context.input.body["surface"] === context.actor.surface ? authorityRefusal(context, context.actor.surface, context.input.body) : "a surface holds only refusals of its own events"),
		data: ({ input }) => ({ ...input, redrives: 0 }),
	}),
	actions: {
		validate: action<CollectorRefusedEvent, Record<string, never>>({
			from: ["held"],
			to: "redrivable",
			role: "owner",
			input: Empty,
			guard: ({ record }) => invalid(record),
		}),
		redrive: action<CollectorRefusedEvent, Record<string, never>>({
			from: ["redrivable"],
			to: "redriven",
			role: "owner",
			input: Empty,
			event: "collectors.refusal.redriven",
			// Makes "not there yet, so append" one step across callers; the loser reads the redriven record.
			lock: ({ record }) => `collectors:redrive:${record.key}`,
			guard: async (context) => invalid(context.record) ?? authorityRefusal(context, context.record.owner, context.record.data.body),
			async data(context) {
				const { record, actor } = context;
				if ((await delivered(context, record)) === null) {
					if (actor.isServer) throw new Error("the ledger does not hold the event yet");
					await append(context, eventOf(record), record.owner, true);
				}
				return { ...record.data, redrives: record.data.redrives + 1 };
			},
		}),
		discard: action<CollectorRefusedEvent, { reason: string }>({
			from: ["held", "redrivable"],
			to: "discarded",
			role: "owner",
			input: z.strictObject({ reason: Reason }),
			event: "collectors.refusal.discarded",
		}),
		expire: action<CollectorRefusedEvent, Record<string, never>>({
			from: ["held"],
			to: "expired",
			role: "server",
			input: Empty,
			guard(context) {
				if (ageSeconds(context, context.record.createdAt) < REFUSAL_RETENTION_SECONDS) return "the retention window has not passed";
				return invalid(context.record) === null ? "the stored body is accepted now" : null;
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await all<CollectorRefusedEvent>(context, REFUSED, { state: ["held", "redrivable"] })) {
				if (record.state === "redrivable") {
					if ((await delivered(context, record)) !== null) await context.features.act(REFUSED, record.key, "redrive", {});
				} else await context.features.act(REFUSED, record.key, invalid(record) === null ? "validate" : "expire", {});
			}
		},
	},
});

// ── 02 rescans ───────────────────────────────────────────────────────────────

export interface RescanData extends CollectorRescanRequest {
	/** The collector surface the rescan targets: only its lease holder serves it. */
	readonly surface: Surface;
	readonly claimant?: Surface;
	readonly deadline?: string;
	readonly linesRead?: number;
	readonly keys?: readonly string[];
	readonly refused?: number;
	readonly unavailable?: string;
}

const RescanInput = z.strictObject({
	host: Name,
	collector: Name,
	sourceId: z.string().min(1).max(512),
	fromOffset: Count,
	toOffset: Count,
	reason: Reason,
	surface: z.enum(SURFACES).optional(),
});
/** The surface each built-in collector that serves rescans posts as. */
const RESCAN_SURFACES: Readonly<Record<string, Surface>> = { grok: "grok-build" };
const Holder = z.strictObject({ instanceId: Name });
const ReportInput = z.strictObject({ instanceId: Name, linesRead: Count, keys: z.array(z.string().max(128)).max(1500), refused: Count });
const UnavailableInput = z.strictObject({ instanceId: Name, problem: z.enum(["missing", "truncated"]) });

async function holds(context: ServerContext, data: RescanData, surface: Surface, instanceId: string): Promise<string | null> {
	if (surface !== data.surface) return `only the ${data.surface} collector serves this rescan`;
	return (await liveLease(context, data.host, data.collector, surface, instanceId)) === null ? "only the holder of the live source lease for this host may do this" : null;
}

async function absentKeys(context: ServerContext, data: RescanData): Promise<number> {
	const missing = new Set(data.keys);
	if (missing.size === 0 || data.claimant === undefined) return 0;
	for await (const event of walkLedger(context.deps, { surface: data.claimant })) {
		const key = event.payload[IDEMPOTENCY_PAYLOAD_KEY];
		if (typeof key === "string" && missing.delete(key) && missing.size === 0) return 0;
	}
	return missing.size;
}

const rescan = feature<RescanData>({
	id: RESCAN,
	read: "surface",
	create: creation<RescanData, z.infer<typeof RescanInput>>({
		role: "operator",
		input: RescanInput,
		key: (input) => `${input.host}|${input.collector}|${short(input.sourceId)}|${input.fromOffset}-${input.toOffset}`,
		event: "collectors.rescan.requested",
		guard: ({ input }) => {
			if ((input.surface ?? RESCAN_SURFACES[input.collector]) === undefined) return "name the collector surface the rescan targets";
			return input.toOffset > input.fromOffset ? null : "the range is empty";
		},
		data: ({ input }) => {
			const surface = input.surface ?? RESCAN_SURFACES[input.collector];
			if (surface === undefined) throw new Error("the rescan targets no surface");
			return { ...input, surface };
		},
	}),
	actions: {
		claim: action<RescanData, z.infer<typeof Holder>>({
			from: ["requested"],
			to: "claimed",
			role: "surface",
			input: Holder,
			async guard(context) {
				const mode = context.deps.config.eventIdempotency;
				if (mode !== "accept" && mode !== "enforce") return "the server's event idempotency is off, so a rescan would duplicate rows";
				return holds(context, context.record.data, context.actor.surface, context.input.instanceId);
			},
			data: ({ record, actor }) => ({ ...record.data, claimant: actor.surface }),
		}),
		report: action<RescanData, z.infer<typeof ReportInput>>({
			from: ["claimed"],
			to: "reported",
			role: "surface",
			input: ReportInput,
			guard: (context) => holds(context, context.record.data, context.actor.surface, context.input.instanceId),
			data: (context) => ({
				...context.record.data,
				claimant: context.actor.surface,
				linesRead: context.input.linesRead,
				keys: context.input.keys,
				refused: context.input.refused,
				deadline: later(context, RESCAN_DEADLINE_SECONDS),
			}),
		}),
		unavailable: action<RescanData, z.infer<typeof UnavailableInput>>({
			from: ["claimed"],
			to: "unavailable",
			role: "surface",
			input: UnavailableInput,
			guard: (context) => holds(context, context.record.data, context.actor.surface, context.input.instanceId),
			data: ({ record, input }) => ({ ...record.data, unavailable: input.problem }),
		}),
		verify: action<RescanData, Record<string, never>>({
			from: ["reported"],
			to: "verified",
			role: "server",
			input: Empty,
			event: "collectors.rescan.verified",
			async guard(context) {
				const { refused } = context.record.data;
				if ((refused ?? 0) > 0) return `${refused} lines of the range were not re-sent`;
				const missing = await absentKeys(context, context.record.data);
				return missing === 0 ? null : `${missing} reported events are not in the ledger`;
			},
		}),
		expire: action<RescanData, Record<string, never>>({
			from: ["reported"],
			to: "incomplete",
			role: "server",
			input: Empty,
			event: "collectors.rescan.incomplete",
			async guard(context) {
				const { data } = context.record;
				if (data.deadline === undefined || ageSeconds(context, data.deadline) < 0) return "the deadline has not passed";
				return (data.refused ?? 0) === 0 && (await absentKeys(context, data)) === 0 ? "every reported event is in the ledger" : null;
			},
		}),
		retry: action<RescanData, Record<string, never>>({
			from: ["incomplete"],
			to: "requested",
			role: "operator",
			input: Empty,
			data: ({ record }) => ({ host: record.data.host, collector: record.data.collector, surface: record.data.surface, sourceId: record.data.sourceId, fromOffset: record.data.fromOffset, toOffset: record.data.toOffset, reason: record.data.reason }),
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			for (const record of await all<RescanData>(context, RESCAN, { state: "reported" })) {
				const moved = await context.features.act(RESCAN, record.key, "verify", {});
				if (!moved.ok) await context.features.act(RESCAN, record.key, "expire", {});
			}
		},
	},
});

// ── 03 checkpoint mirror ─────────────────────────────────────────────────────

export interface CheckpointData extends CollectorCheckpoint {
	readonly instanceId: string;
}

const Positions = z.record(z.string().max(512), z.string().max(128)).refine((positions) => Object.keys(positions).length <= 2000, "too many sources");
const MirrorInput = z.strictObject({ positions: Positions });
const CheckpointInput = z.strictObject({ host: Name, collector: Name, instanceId: Name, generation: Count, positions: Positions });
const RegressInput = z.strictObject({ positions: Positions, fresh: z.boolean() });

const behind = (reported: string, stored: string): boolean => {
	const [a, b] = [Number(reported), Number(stored)];
	return Number.isFinite(a) && Number.isFinite(b) ? a < b : reported < stored;
};

const MAX_SOURCES = 2000;

/** `stored` raised to every reported position, the longest-known sources dropped past the bound; nothing moves backwards. */
function raised(stored: Readonly<Record<string, string>>, positions: Readonly<Record<string, string>>): Record<string, string> {
	const into = { ...stored };
	for (const [source, position] of Object.entries(positions)) {
		const known = into[source];
		if (known === undefined || behind(known, position)) into[source] = position;
	}
	const sources = Object.keys(into);
	for (const source of sources.slice(0, Math.max(0, sources.length - MAX_SOURCES))) delete into[source];
	return into;
}

const regresses = (stored: Record<string, string>, positions: Readonly<Record<string, string>>, fresh: boolean): boolean =>
	Object.entries(stored).some(([source, position]) => {
		const reported = positions[source];
		return reported === undefined ? fresh : behind(reported, position);
	});

const snapshot = (context: ServerContext, record: FeatureRecord<CheckpointData>, positions: Record<string, string>): CheckpointData => ({
	...record.data,
	positions,
	digest: short(JSON.stringify(positions)),
	reportedAt: context.deps.now().toISOString(),
});

const checkpoint = feature<CheckpointData>({
	id: CHECKPOINT,
	create: creation<CheckpointData, z.infer<typeof CheckpointInput>>({
		role: "surface",
		input: CheckpointInput,
		key: (input) => `${input.host}|${input.collector}`,
		data: ({ input, deps }) => ({ ...input, digest: short(JSON.stringify(input.positions)), reportedAt: deps.now().toISOString() }),
	}),
	actions: {
		/** Keeps what a report advanced on the record, so no later report of another host can push it out. */
		mirror: action<CheckpointData, z.infer<typeof MirrorInput>>({
			from: ["current"],
			to: "current",
			role: "owner",
			input: MirrorInput,
			repeat: "move",
			data: (context) => snapshot(context, context.record, raised(context.record.data.positions, context.input.positions)),
		}),
		regress: action<CheckpointData, z.infer<typeof RegressInput>>({
			from: ["current"],
			to: "regressed",
			role: "owner",
			input: RegressInput,
			event: "collectors.checkpoint.regressed",
			guard: (context) => (regresses(context.record.data.positions, context.input.positions, context.input.fresh) ? null : "the reported positions are not behind the stored ones"),
			data: (context) => snapshot(context, context.record, context.record.data.positions),
		}),
		fetch: action<CheckpointData, z.infer<typeof Holder>>({
			from: ["regressed"],
			to: "restoring",
			role: "owner",
			input: Holder,
			async guard(context) {
				const { host, collector } = context.record.data;
				return (await liveLease(context, host, collector, context.record.owner, context.input.instanceId)) === null ? "only the lease holder fetches the stored positions" : null;
			},
		}),
		restore: action<CheckpointData, { positions: Record<string, string> }>({
			from: ["restoring"],
			to: "current",
			role: "owner",
			input: MirrorInput,
			event: "collectors.checkpoint.restored",
			guard: (context) => (regresses(context.record.data.positions, context.input.positions, true) ? "a reported position is still behind or absent" : null),
			data: (context) => snapshot(context, context.record, raised(context.record.data.positions, context.input.positions)),
		}),
		accept: action<CheckpointData, { positions: Record<string, string>; reason: string }>({
			// Also out of `restoring`: a source that closed during the outage never reports again.
			from: ["regressed", "restoring"],
			to: "current",
			role: "operator",
			input: z.strictObject({ positions: Positions, reason: Reason }),
			data: (context) => snapshot(context, context.record, context.input.positions),
		}),
		retire: action<CheckpointData, Record<string, never>>({ from: ["current", "regressed"], to: "retired", role: "operator", input: Empty }),
	},
	observe: {
		wants: (event) => (event.action ?? event.payload["action"]) === CHECKPOINT_REPORT,
		async handle(event, context) {
			const { host, collector, positions, fresh } = event.payload;
			const writer = writerOf(event);
			const parsed = Positions.safeParse(positions);
			if (typeof host !== "string" || typeof collector !== "string" || !parsed.success) return;
			const record = await context.features.get<CheckpointData>(CHECKPOINT, `${host}|${collector}`);
			if (record === null || writer !== record.owner) return;
			// Compared with what was stored before this report, so a report never hides its own regression.
			const stored = record.data.positions;
			if (record.state === "current") {
				const advanced = Object.entries(parsed.data).some(([source, position]) => {
					const known = stored[source];
					return known === undefined || behind(known, position);
				});
				if (regresses(stored, parsed.data, fresh === true)) await context.features.act(CHECKPOINT, record.key, "regress", { positions: parsed.data, fresh: fresh === true });
				else if (advanced) await context.features.act(CHECKPOINT, record.key, "mirror", { positions: parsed.data });
			} else if (record.state === "restoring" && !regresses(stored, parsed.data, true)) {
				await context.features.act(CHECKPOINT, record.key, "restore", { positions: parsed.data });
			}
		},
	},
});

// ── 04 source leases ─────────────────────────────────────────────────────────

const LeaseInput = z.strictObject({ host: Name, collector: Name, sourceRoot: z.string().min(1).max(512) });
const AcquireInput = z.strictObject({ instanceId: Name, ttlSeconds: z.number().int().min(5).max(3600).optional() });
const RenewInput = z.strictObject({ instanceId: Name, fence: Count, ttlSeconds: z.number().int().min(5).max(3600).optional() });

const lease = feature<LeaseData>({
	id: LEASE,
	read: "surface",
	create: creation<LeaseData, z.infer<typeof LeaseInput>>({
		role: "surface",
		input: LeaseInput,
		key: (input) => `${input.host}|${input.collector}|${short(input.sourceRoot)}`,
		data: ({ input, deps }) => ({ ...input, instanceId: "", fence: 0, expiresAt: deps.now().toISOString(), holderSurface: null }),
	}),
	actions: {
		acquire: action<LeaseData, z.infer<typeof AcquireInput>>({
			from: ["free", "expired"],
			to: "held",
			// A free or expired source goes to whoever asks: the first to name it has no claim on it.
			role: "surface",
			input: AcquireInput,
			event: "collectors.lease.acquired",
			// An instance that takes the same lease again after a release is a new holder with a new fence.
			repeat: "move",
			lock: ({ record }) => `collectors:lease:${record.key}`,
			data: (context) => ({ ...context.record.data, holderSurface: context.actor.surface, instanceId: context.input.instanceId, fence: context.record.data.fence + 1, expiresAt: later(context, context.input.ttlSeconds ?? LEASE_TTL_SECONDS) }),
		}),
		renew: action<LeaseData, z.infer<typeof RenewInput>>({
			from: ["held"],
			to: "held",
			role: "surface",
			input: RenewInput,
			repeat: "move",
			lock: ({ record }) => `collectors:lease:${record.key}`,
			guard(context) {
				const { data } = context.record;
				if (data.holderSurface !== context.actor.surface || data.instanceId !== context.input.instanceId || data.fence !== context.input.fence) return "the lease was taken over; this holder is fenced";
				return ageSeconds(context, data.expiresAt) < 0 ? null : "the lease has expired";
			},
			data: (context) => ({ ...context.record.data, expiresAt: later(context, context.input.ttlSeconds ?? LEASE_TTL_SECONDS) }),
		}),
		release: action<LeaseData, z.infer<typeof Holder>>({
			from: ["held"],
			to: "free",
			role: "surface",
			input: Holder,
			guard: ({ record, input, actor }) => (record.data.holderSurface === actor.surface && record.data.instanceId === input.instanceId ? null : "another instance holds the lease"),
		}),
		revoke: action<LeaseData, { reason: string }>({
			from: ["held"],
			to: "free",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			event: "collectors.lease.revoked",
		}),
		expire: action<LeaseData, Record<string, never>>({
			from: ["held"],
			to: "expired",
			role: "surface",
			input: Empty,
			event: "collectors.lease.expired",
			guard: (context) => (ageSeconds(context, context.record.data.expiresAt) >= 0 ? null : "the lease has not expired"),
		}),
	},
	sweep: {
		everySeconds: 15,
		async run(context) {
			for (const record of await all<LeaseData>(context, LEASE, { state: "held" })) {
				if (ageSeconds(context, record.data.expiresAt) >= 0) await context.features.act(LEASE, record.key, "expire", {});
			}
		},
	},
});

export const captureModules: readonly FeatureModule[] = [refused, rescan, checkpoint, lease];
