/** Rollback eviction of the context window (CF-SESSIONS-06), the pinned context ledger (07) and rehydration (08). */
import { z } from "zod";
import { assemble } from "../../../context-window/assemble.ts";
import { operatorSurfaces } from "../../../config.ts";
import { MAX_ITEM_CHARS, WINDOW_TTL_S } from "../../../context-window/store.ts";
import type { ContextItem, Scope } from "../../../context-window/types.ts";
import { redact } from "../../../redact.ts";
import { SESSION_CHECKPOINT_ACTION, SESSION_ROLLBACK_ACTION } from "../../../session-events.ts";
import { checkpointCut } from "../../../session-rollback.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { action, creation, feature, query, walkRecords, type Actor, type FeatureModule, type FeatureRecord, type ServerContext, writerOf } from "../../engine/types.ts";
import { actionOf, actsFor, DAY_MS, Empty, findEvent, Id, IsoInput, isSurfaceItself, keyPart, portsOf, readBySurface, SessionId, sha256, SurfaceName, text, writtenFor } from "./shared.ts";

const EVICTION = "CF-SESSIONS-06";
const PIN = "CF-SESSIONS-07";
const SNAPSHOT = "CF-SESSIONS-08";

export const EVICTION_RETRY_LIMIT_MS = 300_000;
export const MAX_ACTIVE_PINS = 32;
export const SNAPSHOT_RETENTION_MS = 30 * DAY_MS;
/** Characters a snapshot keeps, so its record stays within the engine's data cap. */
const SNAPSHOT_CHARS = 80_000;

const scopeKey = (surface: Surface, sessionId: string): string => keyPart(surface, sessionId);
const store = (context: ServerContext) => portsOf(context.deps).contextWindowStore?.() ?? null;

async function readStore(context: ServerContext, scope: Scope): Promise<ContextItem[]> {
	const window = store(context);
	if (window === null) throw new Error("the context window store is not configured");
	return window.read(scope);
}

// CF-SESSIONS-06 -------------------------------------------------------------

export interface EvictionData {
	readonly sessionId: string;
	readonly surface: Surface;
	readonly rollbackEventId: string;
	readonly cutAt: string;
	readonly untilAt: string;
	readonly matched: number;
	readonly removed: number;
}

/** Items the rolled-back interval produced: after the checkpoint's cut and no later than the rollback. */
const stale = (item: ContextItem, data: Pick<EvictionData, "cutAt" | "untilAt">): boolean => item.at > Date.parse(data.cutAt) && item.at <= Date.parse(data.untilAt);

async function evictionsOf(context: ServerContext, surface: Surface, sessionId: string): Promise<FeatureRecord<EvictionData>[]> {
	const found: FeatureRecord<EvictionData>[] = [];
	for await (const record of walkRecords<EvictionData>(context, EVICTION, { keyPrefix: `${scopeKey(surface, sessionId)}|` })) found.push(record);
	return found;
}

/** Removes the stale items and records it; a store that does not answer leaves the record for the sweep. */
async function attemptEviction(context: ServerContext, record: FeatureRecord<EvictionData>): Promise<boolean> {
	const window = store(context);
	const scope = { surface: record.data.surface, sessionId: record.data.sessionId };
	try {
		if (window === null) throw new Error("the context window store is not configured");
		const ids = (await window.read(scope)).filter((item) => stale(item, record.data)).map((item) => item.id);
		const removed = ids.length === 0 ? 0 : await window.remove(scope, ids);
		return (await context.features.act(EVICTION, record.key, "evict", { matched: ids.length, removed })).ok;
	} catch {
		if (record.state === "pending") await context.features.act(EVICTION, record.key, "fail");
		return false;
	}
}

const EvictionInput = z.strictObject({ session_id: SessionId, surface: SurfaceName, rollback_event_id: Id, cut_at: IsoInput, until_at: IsoInput });
type EvictionInput = z.infer<typeof EvictionInput>;

/** Opens the eviction of one stored `session.rollback`. Throws when the ledger cannot answer. */
async function openEviction(context: ServerContext, event: SubstrateEvent): Promise<void> {
	const sessionId = event.session_id;
	const target = text(event, "to_ckpt_id");
	const writer = writerOf(event);
	if (sessionId === null || target === null || writer === null) return;
	// An operator may roll back another surface's checkpoint: the window to evict is the checkpoint owner's.
	const forAnother = writer === "server" || operatorSurfaces(context.deps.config).has(writer);
	const checkpoint = await findEvent(context.deps, { session_id: sessionId, action: SESSION_CHECKPOINT_ACTION }, (candidate) => text(candidate, "ckpt_id") === target && writtenFor(candidate, forAnother ? candidate.surface : writer));
	if (checkpoint === null || (!forAnother && checkpoint.surface !== writer)) return;
	const takenAt = checkpoint.payload["taken_at_ms"];
	const { cutMs } = checkpointCut(Date.parse(checkpoint.ts), typeof takenAt === "number" ? takenAt : undefined);
	await context.features.create(EVICTION, { session_id: sessionId, surface: checkpoint.surface, rollback_event_id: event.id, cut_at: new Date(cutMs).toISOString(), until_at: event.ts });
}

const evictions = feature<EvictionData>({
	id: EVICTION,
	read: readBySurface,
	create: creation<EvictionData, EvictionInput>({
		role: "server",
		input: EvictionInput,
		event: "sessions.window.eviction-pending",
		key: (input) => `${scopeKey(input.surface, input.session_id)}|${input.rollback_event_id}`,
		data: ({ input }) => ({ sessionId: input.session_id, surface: input.surface, rollbackEventId: input.rollback_event_id, cutAt: input.cut_at, untilAt: input.until_at, matched: 0, removed: 0 }),
		async effect(context) {
			await attemptEviction(context, context.record);
		},
	}),
	actions: {
		evict: action<EvictionData, { matched: number; removed: number }>({
			from: ["pending", "failed"],
			to: "evicted",
			role: "server",
			input: z.strictObject({ matched: z.number().int().min(0), removed: z.number().int().min(0) }),
			event: "sessions.window.evicted",
			async guard(context) {
				const { sessionId, surface } = context.record.data;
				const items = await readStore(context, { surface, sessionId });
				return items.some((item) => stale(item, context.record.data)) ? "items of the rolled-back interval are still in the window" : null;
			},
			data: ({ record, input }) => ({ ...record.data, matched: input.matched, removed: input.removed }),
		}),
		fail: action<EvictionData, Record<string, never>>({
			from: ["pending"],
			to: "failed",
			role: "server",
			input: Empty,
			event: "sessions.window.eviction-failed",
			async guard(context) {
				if (context.deps.now().getTime() - Date.parse(context.record.createdAt) < EVICTION_RETRY_LIMIT_MS) return "the retry limit has not passed";
				const { sessionId, surface } = context.record.data;
				try {
					await readStore(context, { surface, sessionId });
					return "the window store answers";
				} catch {
					return null;
				}
			},
		}),
		retry: action<EvictionData, Record<string, never>>({
			from: ["failed"],
			to: "pending",
			role: "surface",
			input: Empty,
			event: "sessions.window.eviction-pending",
			guard({ record, actor, deps }) {
				if (!actsFor(actor, record.data.surface)) return "only the session's surface or an operator retries";
				return deps.now().getTime() - Date.parse(record.data.untilAt) < WINDOW_TTL_S * 1000 ? null : "the window has expired";
			},
			async effect(context) {
				await attemptEviction(context, context.moved as FeatureRecord<EvictionData>);
			},
		}),
	},
	observe: {
		wants: (event) => event.kind === "note" && actionOf(event) === SESSION_ROLLBACK_ACTION,
		handle: (event, context) => openEviction(context, event),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			// Rollbacks stored while the observer could not work, within the window's lifetime.
			const since = new Date(context.deps.now().getTime() - WINDOW_TTL_S * 1000).toISOString();
			for (const event of await context.deps.ledger({ action: SESSION_ROLLBACK_ACTION, since, limit: 500 })) await openEviction(context, event);
			for await (const record of walkRecords<EvictionData>(context, EVICTION, { state: ["pending", "failed"] })) await attemptEviction(context, record);
		},
	},
});

// CF-SESSIONS-07 -------------------------------------------------------------

export interface PinData {
	readonly sessionId: string;
	readonly surface: Surface;
	readonly slot: string;
	readonly text: string;
	readonly contentHash: string;
	readonly replaces?: string;
	/** Order within the slot; the highest active one wins. */
	readonly seq: number;
	readonly pinnedAt: number;
}

const PinInput = z.strictObject({ session_id: SessionId, slot: z.string().min(1).max(64).regex(/^[^|]+$/), text: z.string().min(1).max(MAX_ITEM_CHARS), replaces: z.string().regex(/^[0-9a-f]{64}$/).optional() });
type PinInput = z.infer<typeof PinInput>;

const pinLock = (surface: Surface, sessionId: string): string => `sessions.pins:${scopeKey(surface, sessionId)}`;
const pinItemId = (data: Pick<PinData, "slot" | "contentHash">): string => `pin:${data.slot}:${data.contentHash.slice(0, 32)}`;

async function pinsOf(context: ServerContext, surface: Surface, sessionId: string): Promise<FeatureRecord<PinData>[]> {
	const found: FeatureRecord<PinData>[] = [];
	for await (const record of walkRecords<PinData>(context, PIN, { keyPrefix: `${scopeKey(surface, sessionId)}|` })) found.push(record);
	return found;
}

const activeSlots = (pins: readonly FeatureRecord<PinData>[], except: string): number => new Set(pins.filter((pin) => pin.state === "active" && pin.data.slot !== except).map((pin) => pin.data.slot)).size;
const nextSeq = (pins: readonly FeatureRecord<PinData>[], slot: string): number => pins.reduce((max, pin) => (pin.data.slot === slot ? Math.max(max, pin.data.seq) : max), 0) + 1;

/** Supersedes every older active pin of the slot and brings the window's pinned items in line. */
async function settlePins(context: ServerContext, data: PinData): Promise<void> {
	await context.lock(pinLock(data.surface, data.sessionId), async () => {
		const slot = (await pinsOf(context, data.surface, data.sessionId)).filter((pin) => pin.data.slot === data.slot);
		const active = slot.filter((pin) => pin.state === "active");
		const winner = active.reduce<FeatureRecord<PinData> | undefined>((best, pin) => (best === undefined || pin.data.seq > best.data.seq ? pin : best), undefined);
		for (const pin of active) if (pin !== winner) await context.features.act(PIN, pin.key, "supersede");
		const window = store(context);
		if (window === null) return;
		const scope = { surface: data.surface, sessionId: data.sessionId };
		try {
			const gone = slot.filter((pin) => pin.key !== winner?.key).map((pin) => pinItemId(pin.data));
			if (gone.length > 0) await window.remove(scope, gone);
			if (winner !== undefined) await window.append(scope, { id: pinItemId(winner.data), kind: "pinned", text: winner.data.text, at: winner.data.pinnedAt, truncated: false });
		} catch {
			// Reads filter the window against this ledger, so a stale derived item is never served.
		}
	});
}

const ownPin = ({ record, actor }: { readonly record: FeatureRecord<PinData>; readonly actor: Actor }): string | null => (isSurfaceItself(actor, record.data.surface) ? null : "only the session's surface changes its pins");

const pins = feature<PinData>({
	id: PIN,
	read: readBySurface,
	create: creation<PinData, PinInput>({
		role: "surface",
		input: PinInput,
		event: "sessions.pin.added",
		key: (input, actor) => `${scopeKey(actor.surface, input.session_id)}|${input.slot}|${sha256(redact(input.text))}${input.replaces === undefined ? "" : `|${input.replaces.slice(0, 16)}`}`,
		lock: ({ input, actor }) => pinLock(actor.surface, input.session_id),
		async guard(context) {
			const { input, actor } = context;
			const existing = await pinsOf(context, actor.surface, input.session_id);
			if (activeSlots(existing, input.slot) >= MAX_ACTIVE_PINS) return `${MAX_ACTIVE_PINS} slots are pinned; unpin one first`;
			if (input.replaces !== undefined && !existing.some((pin) => pin.state === "active" && pin.data.slot === input.slot && pin.data.contentHash === input.replaces)) return "the replaced text is not the active pin of the slot";
			return null;
		},
		async data(context) {
			const { input, actor, deps } = context;
			const clean = redact(input.text);
			const existing = await pinsOf(context, actor.surface, input.session_id);
			return {
				sessionId: input.session_id,
				surface: actor.surface,
				slot: input.slot,
				text: clean,
				contentHash: sha256(clean),
				...(input.replaces === undefined ? {} : { replaces: input.replaces }),
				seq: nextSeq(existing, input.slot),
				pinnedAt: deps.now().getTime(),
			};
		},
		effect: (context) => settlePins(context, context.record.data),
	}),
	actions: {
		supersede: action<PinData, Record<string, never>>({
			from: ["active"],
			to: "superseded",
			role: "server",
			input: Empty,
			event: "sessions.pin.superseded",
			async guard(context) {
				const { data } = context.record;
				const newer = (await pinsOf(context, data.surface, data.sessionId)).some((pin) => pin.state === "active" && pin.data.slot === data.slot && pin.data.seq > data.seq);
				return newer ? null : "no newer pin of the slot is stored";
			},
		}),
		unpin: action<PinData, Record<string, never>>({
			from: ["active"],
			to: "unpinned",
			role: "surface",
			input: Empty,
			event: "sessions.pin.removed",
			guard: ownPin,
			effect: (context) => settlePins(context, context.record.data),
		}),
		repin: action<PinData, Record<string, never>>({
			from: ["superseded", "unpinned"],
			to: "active",
			role: "surface",
			input: Empty,
			event: "sessions.pin.added",
			lock: ({ record }) => pinLock(record.data.surface, record.data.sessionId),
			async guard(context) {
				const refused = ownPin(context);
				if (refused !== null) return refused;
				const { data } = context.record;
				const existing = await pinsOf(context, data.surface, data.sessionId);
				// A retried replacement must not override a pin it never saw.
				if (data.replaces !== undefined && existing.some((pin) => pin.state === "active" && pin.data.slot === data.slot && pin.data.contentHash !== data.replaces)) return "the replaced text is not the active pin of the slot";
				return activeSlots(existing, data.slot) >= MAX_ACTIVE_PINS ? `${MAX_ACTIVE_PINS} slots are pinned; unpin one first` : null;
			},
			async data(context) {
				const { data } = context.record;
				return { ...data, seq: nextSeq(await pinsOf(context, data.surface, data.sessionId), data.slot), pinnedAt: context.deps.now().getTime() };
			},
			effect: (context) => settlePins(context, context.moved.data as PinData),
		}),
	},
});

/**
 * What a window read serves: the stored items without rolled-back intervals, with the pinned items of the pin ledger
 * replaced by its active pins. Pending evictions are retried first. `degraded` when a ledger could not be read or an
 * eviction is still outstanding.
 */
export async function filterWindow(context: ServerContext, surface: Surface, sessionId: string, items: readonly ContextItem[], retry = true): Promise<{ items: ContextItem[]; degraded: boolean }> {
	let kept = [...items];
	let degraded = false;
	try {
		for (const record of await evictionsOf(context, surface, sessionId)) {
			if (record.state !== "evicted" && !(retry && (await attemptEviction(context, record)))) degraded = true;
			kept = kept.filter((item) => !stale(item, record.data));
		}
	} catch {
		degraded = true;
	}
	try {
		const ledger = await pinsOf(context, surface, sessionId);
		const active: ContextItem[] = ledger
			.filter((pin) => pin.state === "active")
			.sort((a, b) => a.data.pinnedAt - b.data.pinnedAt)
			.map((pin) => ({ id: pinItemId(pin.data), kind: "pinned", text: pin.data.text, at: pin.data.pinnedAt, truncated: false }));
		kept = [...active, ...kept.filter((item) => !(item.kind === "pinned" && item.id.startsWith("pin:")))];
	} catch {
		degraded = true;
	}
	return { items: kept, degraded };
}

// CF-SESSIONS-08 -------------------------------------------------------------

export interface SnapshotData {
	readonly sessionId: string;
	readonly surface: Surface;
	readonly items: readonly ContextItem[];
	readonly digest: string;
	readonly trigger: "compaction" | "resume" | "manual";
	readonly rehydration?: {
		readonly budgetTokens: number;
		readonly restored: number;
		readonly dropped: number;
		/** The live window had expired or did not answer, so these come from the stored snapshot alone. */
		readonly fromSnapshot: boolean;
		readonly items: readonly ContextItem[];
	};
}

const SnapshotInput = z.strictObject({ session_id: SessionId, trigger: z.enum(["compaction", "resume", "manual"]), digest: z.string().regex(/^[0-9a-f]{64}$/) });
type SnapshotInput = z.infer<typeof SnapshotInput>;

const digestOf = (items: readonly ContextItem[]): string => sha256(JSON.stringify(items.map((item) => [item.id, item.kind, item.text, item.at])));

/** The window as a capture stores it (writing nothing: a query reads it): every pin and steering item, then the newest of the rest that fit the cap. */
async function captureItems(context: ServerContext, surface: Surface, sessionId: string): Promise<ContextItem[]> {
	const { items } = await filterWindow(context, surface, sessionId, await readStore(context, { surface, sessionId }), false);
	let chars = 0;
	const keep = new Set<ContextItem>();
	const priority = [...items.filter((item) => item.kind === "pinned" || item.kind === "steering"), ...items.filter((item) => item.kind !== "pinned" && item.kind !== "steering").reverse()];
	for (const item of priority) {
		if (chars + item.text.length > SNAPSHOT_CHARS) break;
		chars += item.text.length;
		keep.add(item);
	}
	return items.filter((item) => keep.has(item));
}

/** Whether a rollback cut before any of these items. */
async function cutByRollback(context: ServerContext, data: SnapshotData): Promise<boolean> {
	const cuts = await evictionsOf(context, data.surface, data.sessionId);
	return cuts.some((cut) => data.items.some((item) => stale(item, cut.data)));
}

const retained = (context: ServerContext, record: FeatureRecord<SnapshotData>): boolean => context.deps.now().getTime() - Date.parse(record.createdAt) < SNAPSHOT_RETENTION_MS;

const snapshots = feature<SnapshotData>({
	id: SNAPSHOT,
	read: (actor, record) => actor.surface === record.data.surface,
	create: creation<SnapshotData, SnapshotInput>({
		role: "surface",
		input: SnapshotInput,
		event: "sessions.window.captured",
		key: (input, actor) => `${scopeKey(actor.surface, input.session_id)}|${input.digest}`,
		async guard(context) {
			const items = await captureItems(context, context.actor.surface, context.input.session_id);
			if (items.length === 0) return "the window holds nothing to capture";
			return digestOf(items) === context.input.digest ? null : "the window changed since its digest was read";
		},
		async data(context) {
			const items = await captureItems(context, context.actor.surface, context.input.session_id);
			return { sessionId: context.input.session_id, surface: context.actor.surface, items, digest: digestOf(items), trigger: context.input.trigger };
		},
	}),
	actions: {
		restore: action<SnapshotData, { budget_tokens: number }>({
			from: ["captured", "restored"],
			to: "restored",
			role: "surface",
			repeat: "move",
			input: z.strictObject({ budget_tokens: z.number().int().min(1).max(200_000) }),
			event: "sessions.window.restored",
			async guard(context) {
				if (context.actor.surface !== context.record.data.surface) return "only the owning surface restores its snapshot";
				if (!retained(context, context.record)) return "the snapshot's retention has passed";
				return (await cutByRollback(context, context.record.data)) ? "a rollback cut before the snapshot's newest item" : null;
			},
			async data(context) {
				const { record, input } = context;
				const { surface, sessionId } = record.data;
				let live: ContextItem[] = [];
				try {
					live = await readStore(context, { surface, sessionId });
				} catch {
					// The stored snapshot is what a restore serves when the window cannot.
				}
				const { items } = await filterWindow(context, surface, sessionId, record.data.items);
				const assembled = assemble(items, input.budget_tokens);
				const served = assembled.items.map(({ tokens: _tokens, ...item }) => item);
				return { ...record.data, rehydration: { budgetTokens: input.budget_tokens, restored: served.length, dropped: assembled.dropped.length, fromSnapshot: live.length === 0, items: served } };
			},
		}),
		discard: action<SnapshotData, Record<string, never>>({
			from: ["captured"],
			to: "discarded",
			role: "server",
			input: Empty,
			event: "sessions.window.discarded",
			guard: async (context) => (!retained(context, context.record) || (await cutByRollback(context, context.record.data)) ? null : "the snapshot is retained and no rollback cut it"),
			data: ({ record }) => ({ ...record.data, items: [] }),
		}),
		expire: action<SnapshotData, Record<string, never>>({
			from: ["restored"],
			to: "discarded",
			role: "server",
			input: Empty,
			event: "sessions.window.discarded",
			guard: (context) => (retained(context, context.record) ? "the retention period has not passed" : null),
			data({ record }) {
				const { rehydration: _served, ...rest } = record.data;
				return { ...rest, items: [] };
			},
		}),
	},
	queries: {
		window_digest: query<{ session_id: string }>({
			role: "surface",
			input: z.strictObject({ session_id: SessionId }),
			async run(context) {
				const items = await captureItems(context, context.actor.surface, context.input.session_id);
				return { digest: items.length === 0 ? null : digestOf(items), items: items.length };
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for await (const record of walkRecords<SnapshotData>(context, SNAPSHOT, { state: ["captured", "restored"] })) {
				await context.features.act(SNAPSHOT, record.key, record.state === "captured" ? "discard" : "expire");
			}
		},
	},
});

export const windowModules: readonly FeatureModule[] = [evictions, pins, snapshots];
