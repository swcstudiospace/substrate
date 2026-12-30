/**
 * The contract every Continuum data plane feature is built against (ADR 0033, phase 165).
 *
 * A feature is a lifecycle: records in a state, moved by named actions whose guards are the catalogue's
 * `FROM->TO when <guard>` lines as code. The engine owns storage, compare-and-swap, replay, history, roles,
 * repository scope, redaction and event emission; a feature module owns its data, guards and side effects.
 *
 * Trusting a ledger event: `surface` and `payload` are the caller's words. Who appended it is {@link writerOf} —
 * the authenticated surface of a client door, `server`, or null (untrusted). CI and runner results are acted on only
 * when {@link trustedRunner} accepts the writer. An append a module makes itself is unstamped unless it says who
 * wrote it: `deps.substrate.emit(event, { writer: "server" })` for words the server composed, `{ writer: surface }`
 * when it forwards what that surface sent.
 */
import type { SQL } from "bun";
import type { z } from "zod";
import type { SubstrateConfig } from "../../config.ts";
import type { Substrate } from "../../service.ts";
import type { EventInput, SubstrateEvent, Surface } from "../../types.ts";
import type { FeatureSurface } from "../catalogue/spec.ts";
import type { Lock } from "./locks.ts";

export type { Lock } from "./locks.ts";
export { WALK_MAX, walkLedger, walkRecords } from "./paging.ts";
export { trustedRunner, WRITER_FIELD, writerOf, type Writer } from "./writer.ts";

export type FeatureId = `CF-${Uppercase<FeatureSurface>}-${string}`;

/**
 * Who may act. `server` callers (a module's `observe`, `sweep`, or another module through {@link FeatureApi}) pass every role.
 * - `surface`: any authenticated, non-guest surface
 * - `owner`: the surface that created the record, or an operator
 * - `peer`: an authenticated surface other than the record's creator (no self-approval)
 * - `operator`: an operator
 * - `server`: never an outside caller
 */
export type Role = "surface" | "owner" | "peer" | "operator" | "server";

export interface Actor {
	readonly surface: Surface;
	readonly isOperator: boolean;
	/** True only for the engine and modules acting on their own; the server acts as surface `substrate`. */
	readonly isServer: boolean;
}

export interface FeatureRecord<D = unknown> {
	readonly feature: FeatureId;
	readonly key: string;
	readonly state: string;
	/** Starts at 1; each move adds 1. */
	readonly version: number;
	readonly owner: Surface;
	/** `owner/name` when the record belongs to a repository; repository scope then applies to it. */
	readonly repo: string | null;
	readonly data: D;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface LedgerFilter {
	readonly session_id?: string;
	readonly graph_id?: string;
	readonly node_id?: string;
	readonly surface?: Surface;
	readonly kind?: SubstrateEvent["kind"];
	readonly action?: string;
	readonly repo?: string;
	/** ISO time, inclusive. */
	readonly since?: string;
	/** ISO time, inclusive. */
	readonly until?: string;
	/** Only events older than this one (ties on `ts` broken by `id`): the last event of the previous page. */
	readonly before?: Pick<SubstrateEvent, "ts" | "id">;
	/** At most 500; default 100. A short page does not mean there is nothing older; see {@link walkLedger}. */
	readonly limit?: number;
}

export interface FeatureDeps {
	/** The running service, for public reads and writes of other subsystems (graph, memory, HITL, rooms, anchors...). */
	readonly substrate: Substrate;
	readonly config: SubstrateConfig;
	/** The index database, or null when none is configured. Read other subsystems' tables here; feature state is written only through the engine. */
	readonly sql: SQL | null;
	/** Ledger events, newest first. Throws when the ledger is not configured or does not answer. */
	ledger(filter: LedgerFilter): Promise<SubstrateEvent[]>;
	now(): Date;
}

export interface FeatureFilter {
	readonly state?: string | readonly string[];
	readonly owner?: Surface;
	readonly repo?: string;
	readonly keyPrefix?: string;
	/** At most 500; default 100. */
	readonly limit?: number;
	/** `newest` (default) is most recently updated first; `oldest` the reverse. Ties are by key, ascending. */
	readonly order?: "newest" | "oldest";
	/** Only records after this one in that order: the last record of the previous page. */
	readonly after?: Pick<FeatureRecord, "updatedAt" | "key">;
}

export type OutcomeCode =
	| "dataplane.disabled"
	| "dataplane.unknown-feature"
	| "dataplane.unknown-action"
	| "dataplane.invalid-input"
	| "dataplane.forbidden"
	| "dataplane.not-found"
	| "dataplane.wrong-state"
	| "dataplane.refused"
	| "dataplane.conflict"
	| "dataplane.unavailable";

export interface Refusal {
	readonly ok: false;
	readonly code: OutcomeCode;
	readonly error: string;
}

/** `record` is as it stands after the call's effect. `replayed`: the record already existed (create) or the same action with the same input already made this move (never for `repeat: "move"`). */
export type Outcome<D = unknown> = { readonly ok: true; readonly record: FeatureRecord<D>; readonly replayed: boolean } | Refusal;
export type QueryOutcome = { readonly ok: true; readonly result: unknown } | Refusal;

/** What a module may do to any feature, as the server. Guards still apply. */
export interface FeatureApi {
	get<D = unknown>(feature: FeatureId, key: string): Promise<FeatureRecord<D> | null>;
	list<D = unknown>(feature: FeatureId, filter?: FeatureFilter): Promise<FeatureRecord<D>[]>;
	create<D = unknown>(feature: FeatureId, input: unknown): Promise<Outcome<D>>;
	act<D = unknown>(feature: FeatureId, key: string, action: string, input?: unknown): Promise<Outcome<D>>;
}

export interface ServerContext {
	readonly deps: FeatureDeps;
	readonly features: FeatureApi;
	/**
	 * Runs `fn` while holding the named lock, across replicas where there is a database. It never takes a connection
	 * of the store's pool. Use it around a check and the write it allows.
	 */
	readonly lock: Lock;
}

export interface CreateContext<C> extends ServerContext {
	readonly input: C;
	readonly actor: Actor;
}

export interface ActionContext<D, I> extends ServerContext {
	readonly record: FeatureRecord<D>;
	readonly input: I;
	readonly actor: Actor;
}

export interface Creation<D, C> {
	readonly role: Role;
	readonly input: z.ZodType<C>;
	/** The catalogue's idempotency key: equal inputs name one record, and creating it again replays. 1-256 characters. */
	readonly key: (input: C, actor: Actor) => string;
	/** The state the record starts in; default the catalogue's first state. */
	readonly state?: string | ((context: CreateContext<C>) => Promise<string> | string);
	readonly repo?: (input: C) => string | null | undefined;
	/**
	 * A lock name ({@link ServerContext.lock}) held from the existing-record check until the insert, so a guard over other
	 * records cannot be overtaken. Name a lock shared by everything that changes what the guard reads.
	 */
	readonly lock?: (context: CreateContext<C>) => string;
	/**
	 * Asked when the key already has a record the caller may read: a reason answers `dataplane.conflict` instead of
	 * replaying it, for a call that differs from what was stored; null replays. The guard does not run for such a call.
	 * `record.data` is as stored, so compare it with redacted input.
	 */
	readonly conflict?: (context: { readonly record: FeatureRecord<D>; readonly input: C; readonly actor: Actor }) => string | null | Promise<string | null>;
	/** A reason to refuse, or null. */
	readonly guard?: (context: CreateContext<C>) => Promise<string | null> | string | null;
	readonly data: (context: CreateContext<C>) => Promise<D> | D;
	/** Side effects after the record is stored. Idempotent; a throw is counted and logged, not returned. */
	readonly effect?: (context: CreateContext<C> & { readonly record: FeatureRecord<D> }) => Promise<void>;
	/** The catalogue event emitted after creation. */
	readonly event?: string;
}

export interface Action<D, I> {
	/** Catalogue states the record must be in. */
	readonly from: readonly string[];
	/** The catalogue state it moves to. */
	readonly to: string;
	readonly role: Role;
	readonly input: z.ZodType<I>;
	/**
	 * A lock name ({@link ServerContext.lock}) held from the guard until the compare-and-swap; the record the guard sees is
	 * read under it. Name a lock shared by everything that changes what the guard reads.
	 */
	readonly lock?: (context: ActionContext<D, I>) => string;
	/** The catalogue guard: a reason to refuse, or null. Runs before the compare-and-swap. */
	readonly guard?: (context: ActionContext<D, I>) => Promise<string | null> | string | null;
	/** The record's data after the move; default unchanged. No writes elsewhere here: use `effect`. */
	readonly data?: (context: ActionContext<D, I>) => Promise<D> | D;
	/** Side effects after the move is committed. Idempotent; a throw is counted and logged, not returned. */
	readonly effect?: (context: ActionContext<D, I> & { readonly moved: FeatureRecord<D> }) => Promise<void>;
	/** The catalogue event emitted after the move. */
	readonly event?: string;
	/**
	 * For an action whose `to` is one of its `from` states: what a call equal to the record's latest move (same action,
	 * actor and input) is. `replay` (default) is a retry: it answers the stored record and nothing moves, so a counted
	 * turn or step is counted once. `move` is a new occurrence (a lease renewal, a heartbeat): the guard runs and the
	 * record moves again, so such a move must be harmless to make twice.
	 */
	readonly repeat?: "replay" | "move";
}

/** Thrown from {@link Query.run} to refuse the question itself. Any other throw answers `dataplane.unavailable`. */
export class QueryRefusal extends Error {
	override name = "QueryRefusal";
	constructor(
		message: string,
		readonly code: "dataplane.refused" | "dataplane.forbidden" = "dataplane.refused",
	) {
		super(message);
	}
}

/** A read a feature answers without moving anything (a proof, a report, advice). */
export interface Query<I> {
	readonly role: Exclude<Role, "server" | "owner" | "peer">;
	readonly input: z.ZodType<I>;
	readonly run: (context: ServerContext & { readonly input: I; readonly actor: Actor }) => Promise<unknown>;
}

/**
 * Who may read a record through `dataplane_get`, its listing, and the replay of a create. `owner` (the default) is the
 * record's owner, an operator or the server; `surface` any authenticated surface; a function decides for every caller
 * but the server. A caller refused one record gets `dataplane.conflict` without it.
 */
export type ReadRule<D = unknown> = "surface" | "owner" | ((actor: Actor, record: FeatureRecord<D>) => boolean);

export interface FeatureModule<D = unknown> {
	readonly id: FeatureId;
	readonly read?: ReadRule<D>;
	readonly create: Creation<D, unknown>;
	readonly actions: Readonly<Record<string, Action<D, unknown>>>;
	readonly queries?: Readonly<Record<string, Query<unknown>>>;
	/** Moves records in response to stored ledger events. `wants` runs for every event and must be cheap; `handle` must be idempotent. */
	readonly observe?: { readonly wants: (event: SubstrateEvent) => boolean; readonly handle: (event: SubstrateEvent, context: ServerContext) => Promise<void> };
	/** Time-driven moves: timeouts, reconciliation. Bounded work per run. */
	readonly sweep?: { readonly everySeconds: number; readonly run: (context: ServerContext) => Promise<void> };
	/** Catalogue events that existing subsystems emit and this module observes instead of emitting. */
	readonly observedEvents?: readonly string[];
}

/*
 * Authoring helpers. Each erases its input (or data) type in the overload it declares; the engine parses with `input`
 * before it calls anything typed by it, so what a function receives is what its schema says.
 */
// `D` comes from the module the creation is placed in, never from what `data` happens to return.
export function creation<D, C>(spec: Creation<NoInfer<D>, C>): Creation<D, unknown>;
export function creation(spec: unknown): unknown {
	return spec;
}
export function action<D, I>(spec: Action<D, I>): Action<D, unknown>;
export function action(spec: unknown): unknown {
	return spec;
}
export function query<I>(spec: Query<I>): Query<unknown>;
export function query(spec: unknown): unknown {
	return spec;
}
export function feature<D>(module: FeatureModule<D>): FeatureModule;
export function feature(module: unknown): unknown {
	return module;
}

/** `testing.ts` exports `testHarness(modules: readonly FeatureModule[], options?: TestHarnessOptions): TestHarness` over the in-memory store. */
export interface TestHarnessOptions {
	readonly now?: () => Date;
	/** Events `deps.ledger` serves, filtered and newest first. Events the engine emits are appended. */
	readonly ledger?: readonly SubstrateEvent[];
	readonly sql?: SQL;
	/** The parts of the service the modules under test call. */
	readonly substrate?: Partial<Substrate>;
	readonly config?: Partial<SubstrateConfig>;
}

export interface TestHarness {
	create<D = unknown>(actor: Actor, feature: FeatureId, input: unknown): Promise<Outcome<D>>;
	act<D = unknown>(actor: Actor, feature: FeatureId, key: string, action: string, input?: unknown): Promise<Outcome<D>>;
	query(actor: Actor, feature: FeatureId, name: string, input?: unknown): Promise<QueryOutcome>;
	/** Server-side access, as a module has it. */
	readonly features: FeatureApi;
	/** The lock a module's server context has. */
	readonly lock: Lock;
	/** Delivers a stored ledger event to every observer, as the service does. */
	observe(event: SubstrateEvent): Promise<void>;
	/** Runs every module's sweep once. */
	sweep(): Promise<void>;
	/** Events the engine emitted, in order. */
	readonly emitted: readonly EventInput[];
}
