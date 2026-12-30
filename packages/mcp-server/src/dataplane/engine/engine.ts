/**
 * The data plane feature engine (ADR 0033, phase 165): every {@link FeatureModule} runs over one store.
 *
 * A call parses its input, checks repository scope and role, replays a repeat, runs the module's guard and moves the
 * record by compare-and-swap with its history row; then it emits the catalogue event and runs the effect. Stored ledger
 * events reach observers through a bounded queue, and sweeps run on their own timers.
 */
import { SQL } from "bun";
import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "../../event.ts";
import { isPayloadValue } from "../../greptime.ts";
import { redact } from "../../redact.ts";
import { authorizeRepo, grantedRepos } from "../../repo-scope.ts";
import type { EmitResult, Substrate } from "../../service.ts";
import { isGuestSurface, type EventInput, type SubstrateEvent } from "../../types.ts";
import { FEATURES } from "../catalogue/index.ts";
import type { FeatureSpec, FeatureSurface } from "../catalogue/spec.ts";
import { createLocks, type Locks } from "./locks.ts";
import { createSearchIndex, searchLimit, searchTerms, type SearchableFeature, type SearchIndex } from "./search.ts";
import type { FeatureStore, StoreFilter, Transition } from "./store.ts";
import { QueryRefusal } from "./types.ts";
import type {
	ActionContext,
	Actor,
	FeatureApi,
	FeatureDeps,
	FeatureFilter,
	FeatureId,
	FeatureModule,
	FeatureRecord,
	Outcome,
	OutcomeCode,
	QueryOutcome,
	Refusal,
	Role,
	ServerContext,
} from "./types.ts";

/** A record's data may not serialize larger than this. */
export const MAX_DATA_BYTES = 262_144;
export const MAX_KEY_CHARS = 256;
/** A chain of observations moves records at most this many times; the last move's event reaches no observer. */
export const MAX_OBSERVE_DEPTH = 4;
const OBSERVE_CAPACITY = 1_000;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
/** Store pages one listing reads to fill its limit under a module's own read rule. */
const READ_PAGES = 10;
/** Ledger pages one read goes through to fill its limit when the ledger returns rows the filter drops. */
const LEDGER_PAGES = 20;
/** Connections of the lock pool; a waiter for another name queues for one. */
const LOCK_POOL_MAX = 4;
/**
 * Sweeps holding a slot at once; the rest queue. A sweep mostly runs one query at a time and holds at most one lock
 * connection while it moves a record, so one below the lock pool leaves requests a lock connection, and with it most of
 * the store's pool (`SUBSTRATE_PG_POOL_MAX`, 8 by default), which they share with the sweeps.
 */
export const MAX_RUNNING_SWEEPS = LOCK_POOL_MAX - 1;
/**
 * How long a sweep holds its slot. Past it the slot goes to the next in the queue, so sweeps that never return cannot
 * stall the rest; the sweeper stays busy until its run ends, so it never overlaps itself. A healthy sweep takes seconds
 * and the store cuts a statement off far sooner, while releasing the slot of a merely slow one only adds it to those
 * running.
 */
export const SWEEP_SLOT_MS = 60_000;
/** The session of every event the engine emits, followed by the feature and the record key. */
const SESSION_PREFIX = "dataplane:";
/** What a search match the caller can neither drive nor read keeps of its score. */
const INERT_SHARE = 0.4;
const SERVER: Actor = { surface: "substrate", isOperator: false, isServer: true };

const ALL_SPECS: readonly FeatureSpec<Record<string, unknown>>[] = FEATURES;
const SPECS: ReadonlyMap<string, FeatureSpec<Record<string, unknown>>> = new Map(ALL_SPECS.map((spec) => [spec.id, spec]));

export type ReadOutcome = { readonly ok: true; readonly record: FeatureRecord } | Refusal;
export type ListOutcome = { readonly ok: true; readonly records: readonly FeatureRecord[] } | Refusal;

export interface FeatureEngineCounts {
	/** Effects that threw after their move was stored. */
	effects: number;
	/** Events the ledger did not store. */
	events: number;
	/** Observer filters or handlers that threw. */
	observers: number;
	/** Observations dropped because the queue was full or the engine stopped. */
	dropped: number;
	/** Sweeps that threw. */
	sweeps: number;
}

export interface FeatureEngineOptions {
	readonly modules: readonly FeatureModule[];
	readonly store: FeatureStore;
	readonly deps: FeatureDeps;
	/** Default: locks within this process only. */
	readonly locks?: Locks;
	/** Where the engine's own events go. Default: the service's ledger, as the server's own words. */
	readonly emit?: (event: EventInput) => Promise<EmitResult>;
	/** Default: the process's own timers, which never keep it alive. */
	readonly timers?: SweepTimers;
}

/** How sweeps are scheduled. Each method answers its cancel. */
export interface SweepTimers {
	after(ms: number, run: () => void): () => void;
	every(ms: number, run: () => void): () => void;
}

const PROCESS_TIMERS: SweepTimers = {
	after(ms, run) {
		const timer = setTimeout(run, ms);
		timer.unref?.();
		return () => clearTimeout(timer);
	},
	every(ms, run) {
		const timer = setInterval(run, ms);
		timer.unref?.();
		return () => clearInterval(timer);
	},
};

interface Entry {
	readonly module: FeatureModule;
	readonly spec: FeatureSpec<Record<string, unknown>>;
	readonly enabled: boolean;
}

type Observer = { readonly id: FeatureId; readonly observe: NonNullable<FeatureModule["observe"]> };
type Sweeper = { readonly id: FeatureId; readonly sweep: NonNullable<FeatureModule["sweep"]> };

/** Every string of a JSON-shaped value, keys included, passed through {@link redact}; the value itself when nothing changed. */
export function withStringsCleaned(value: unknown): unknown {
	if (typeof value === "string") return redact(value);
	if (Array.isArray(value)) {
		let copy: unknown[] | undefined;
		for (let index = 0; index < value.length; index += 1) {
			const next = withStringsCleaned(value[index]);
			if (next !== value[index]) {
				copy ??= value.slice();
				copy[index] = next;
			}
		}
		return copy ?? value;
	}
	if (value === null || typeof value !== "object") return value;
	let changed = false;
	const entries = Object.entries(value).map(([key, inner]) => {
		const nextKey = redact(key);
		const next = withStringsCleaned(inner);
		changed ||= nextKey !== key || next !== inner;
		return [nextKey, next] as const;
	});
	return changed ? Object.fromEntries(entries) : value;
}

function refuse(code: OutcomeCode, error: string): Refusal {
	return { ok: false, code, error: redact(error) };
}

/** Whether an outside caller's role can ever pass: `owner` and `peer` depend on the record. */
function roleAllows(role: Role, isOperator: boolean): boolean {
	return role === "operator" ? isOperator : role !== "server";
}

/** `owner` is the record's creator, or null when there is no record yet (a create or a query). */
function roleRefusal(role: Role, actor: Actor, owner: string | null): string | null {
	if (actor.isServer) return null;
	switch (role) {
		case "surface":
			return null;
		case "owner":
			return owner === null || actor.isOperator || actor.surface === owner ? null : "only the surface that created the record, or an operator, may do this";
		case "peer":
			return owner === null || actor.surface !== owner ? null : "the surface that created the record may not do this (no self-approval)";
		case "operator":
			return actor.isOperator ? null : "only an operator may do this";
		case "server":
			return "only the server does this";
	}
}

function issuesOf(error: z.ZodError): string {
	return error.issues
		.slice(0, 8)
		.map((issue) => `${issue.path.map(String).join(".") || "input"}: ${issue.message}`)
		.join("; ");
}

/** What a move stores: redacted, within the cap, and exactly as a later read returns it. */
function storable(data: unknown): { readonly ok: true; readonly value: unknown } | Refusal {
	const json = JSON.stringify(withStringsCleaned(data) ?? null);
	if (Buffer.byteLength(json) > MAX_DATA_BYTES) return refuse("dataplane.refused", `record data exceeds ${MAX_DATA_BYTES} bytes`);
	return { ok: true, value: JSON.parse(json) };
}

/** Through JSON first, so a Date digests as what it serializes to. */
function digestOf(input: unknown): string {
	return createHash("sha256")
		.update(canonicalJson(JSON.parse(JSON.stringify(input ?? null))))
		.digest("hex");
}

function storeFilter(filter: FeatureFilter, visibleRepos: readonly string[] | null): StoreFilter {
	return {
		...filter,
		...(filter.keyPrefix === undefined ? {} : { keyPrefix: redact(filter.keyPrefix) }),
		limit: Math.min(Math.max(Math.trunc(filter.limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT),
		visibleRepos,
	};
}

function repoNamed(input: unknown): string | null {
	return input !== null && typeof input === "object" && "repo" in input && typeof input.repo === "string" && input.repo !== "" ? input.repo : null;
}

/** The depth an observer of this event moves records at: one more than the move that emitted it. */
function depthOf(event: SubstrateEvent): number {
	const hop = event.payload["hop"];
	return 1 + (event.session_id?.startsWith(SESSION_PREFIX) === true && typeof hop === "number" ? hop : 0);
}

export class FeatureEngine {
	private readonly entries = new Map<string, Entry>();
	private readonly emit: (event: EventInput) => Promise<EmitResult>;
	private readonly observers: Observer[] = [];
	private readonly sweepers: Sweeper[] = [];
	private readonly queue: (Observer & { readonly event: SubstrateEvent; readonly depth: number })[] = [];
	private draining: Promise<void> | null = null;
	/** Every sweep queued or running, by module. */
	private readonly sweeping = new Map<FeatureId, Promise<void>>();
	private readonly waiting: { readonly sweeper: Sweeper; readonly since: number; readonly done: () => void }[] = [];
	/** Sweeps holding a slot: those running that are not yet {@link SWEEP_SLOT_MS} old. */
	private running = 0;
	/** Sweep failures and overruns already written to stderr. */
	private readonly reported = new Set<string>();
	private readonly scheduler: SweepTimers;
	/** The cancel of each sweeper's pending first run, later of its interval. */
	private timers: (() => void)[] = [];
	private stopped = false;
	private readonly described = new Map<string, unknown>();
	/** Built by the first search: the entries never change after construction. */
	private searchIndex: SearchIndex<SearchableFeature> | null = null;
	private readonly tally: FeatureEngineCounts = { effects: 0, events: 0, observers: 0, dropped: 0, sweeps: 0 };
	private readonly locks: Locks;

	constructor(private readonly options: FeatureEngineOptions) {
		const surfaces = options.deps.config.dataplane.surfaces;
		this.emit = options.emit ?? ((event) => options.deps.substrate.emit(event, { writer: "server" }));
		this.locks = options.locks ?? createLocks();
		this.scheduler = options.timers ?? PROCESS_TIMERS;
		for (const module of options.modules) {
			const spec = SPECS.get(module.id);
			if (spec === undefined) throw new Error(`data plane module ${module.id} is not in the catalogue`);
			if (this.entries.has(module.id)) throw new Error(`data plane module ${module.id} is registered twice`);
			if (Object.hasOwn(module.actions, "create")) throw new Error(`data plane module ${module.id}: "create" is not an action name`);
			const enabled = surfaces === null || surfaces.has(spec.surface);
			this.entries.set(module.id, { module, spec, enabled });
			if (enabled && module.observe !== undefined) this.observers.push({ id: module.id, observe: module.observe });
			if (enabled && module.sweep !== undefined) this.sweepers.push({ id: module.id, sweep: module.sweep });
		}
	}

	/**
	 * One feature's actions, roles and input schemas; with `search`, the features best matching those words; without either,
	 * every feature's names. `surface` narrows the last two.
	 */
	describe(feature?: string, surface?: string, search?: { readonly text: string; readonly limit?: number | undefined; readonly actor?: Actor | null }): QueryOutcome {
		if (search !== undefined) {
			if (feature !== undefined) return refuse("dataplane.invalid-input", "give feature or search, not both");
			return this.find(search.text, searchLimit(search.limit), surface, search.actor);
		}
		if (feature !== undefined) {
			const entry = this.entries.get(feature);
			return entry === undefined ? refuse("dataplane.unknown-feature", `no data plane feature ${feature}`) : { ok: true, result: this.description(entry) };
		}
		const features = [...this.entries.values()]
			.filter((entry) => surface === undefined || entry.spec.surface === surface)
			.map(({ module, spec, enabled }) => ({ id: module.id, name: spec.name, surface: spec.surface, enabled, actions: Object.keys(module.actions), queries: Object.keys(module.queries ?? {}) }));
		return { ok: true, result: { features } };
	}

	/** How many features this process serves: what a search looks through. */
	enabledCount(): number {
		let count = 0;
		for (const entry of this.entries.values()) if (entry.enabled) count += 1;
		return count;
	}

	/**
	 * Only features that run here: a match an agent cannot call is no answer. Nothing is filtered per caller, but each
	 * match says what `actor`'s role lets it do, and one it can neither drive nor read ranks lower. A plain surface is
	 * assumed when no actor is given; null is an unauthenticated caller.
	 */
	private find(text: string, limit: number, surface: string | undefined, actor: Actor | null | undefined): QueryOutcome {
		if (searchTerms(text).length === 0) return refuse("dataplane.invalid-input", "search needs at least one word saying what you want to do");
		this.searchIndex ??= createSearchIndex(
			[...this.entries.values()]
				.filter((entry) => entry.enabled)
				.map(({ module, spec }) => ({ id: module.id, name: spec.name, surface: spec.surface, problem: spec.problem, actions: Object.keys(module.actions), queries: Object.keys(module.queries ?? {}), when: spec.when })),
		);
		const found = this.searchIndex.search(text, limit, surface === undefined ? undefined : (entry) => entry.surface === surface, (entry) => (this.inert(entry.id, actor) ? INERT_SHARE : 1));
		const features = found.features.map(({ when: _when, ...match }) => ({ ...match, you_can: this.allowed(match.id, actor) }));
		return { ok: true, result: { matched: found.matched, features, next: found.matched === 0 ? "no match: try other words, or list a surface with `surface`" : "call dataplane_describe with `feature` for its states, roles and input schemas" } };
	}

	/** What the roles of a feature let `actor` call. A record's own guards, and who created it, can still refuse. */
	private allowed(feature: string, actor: Actor | null | undefined): { readonly create: boolean; readonly actions: readonly string[]; readonly queries: readonly string[] } {
		const module = this.entries.get(feature)?.module;
		if (module === undefined || actor === null) return { create: false, actions: [], queries: [] };
		const operator = actor?.isOperator === true;
		const create = roleAllows(module.create.role, operator);
		return {
			create,
			// An `owner` action moves a record the caller created.
			actions: Object.entries(module.actions)
				.filter(([, action]) => (action.role === "owner" ? create || operator : roleAllows(action.role, operator)))
				.map(([name]) => name),
			queries: Object.entries(module.queries ?? {})
				.filter(([, query]) => roleAllows(query.role, operator))
				.map(([name]) => name),
		};
	}

	/** Whether `actor` can neither move, ask nor read anything of the feature. */
	private inert(feature: string, actor: Actor | null | undefined): boolean {
		const module = this.entries.get(feature)?.module;
		if (module === undefined) return true;
		// A record the caller may read: every surface's, a module rule's choice, or any at all for an operator.
		if (module.read === "surface" || typeof module.read === "function" || actor?.isOperator === true) return false;
		// Nearly every feature is one a plain surface creates: settled before anything is listed.
		if (actor !== null && roleAllows(module.create.role, false)) return false;
		const can = this.allowed(feature, actor);
		return can.actions.length === 0 && can.queries.length === 0;
	}

	async get(actor: Actor, feature: string, key: string): Promise<ReadOutcome> {
		const entry = this.admit(actor, feature);
		if ("ok" in entry) return entry;
		const stored = this.storedKey(key);
		if (typeof stored !== "string") return stored;
		try {
			const record = await this.options.store.get(entry.module.id, stored);
			if (record === null) return refuse("dataplane.not-found", `${feature} has no record ${stored}`);
			const scoped = await this.scopeRefusal("dataplane_get", actor, record.repo);
			if (scoped !== null) return scoped;
			return this.readable(entry.module, actor, record) ? { ok: true, record } : refuse("dataplane.conflict", `${feature} ${stored} is not yours to read`);
		} catch (cause) {
			return this.unavailable(feature, cause);
		}
	}

	async list(actor: Actor, feature: string, filter: FeatureFilter = {}): Promise<ListOutcome> {
		const entry = this.admit(actor, feature);
		if ("ok" in entry) return entry;
		try {
			if (filter.repo !== undefined) {
				const refused = await this.scopeRefusal("dataplane_get", actor, filter.repo);
				if (refused !== null) return refused;
			}
			return { ok: true, records: await this.readableList(entry.module, actor, storeFilter(filter, this.visibleRepos(actor))) };
		} catch (cause) {
			return this.unavailable(feature, cause);
		}
	}

	create(actor: Actor, feature: string, input: unknown): Promise<Outcome> {
		return this.createRecord(actor, feature, input, 0);
	}

	act(actor: Actor, feature: string, key: string, action: string, input?: unknown): Promise<Outcome> {
		return this.move(actor, feature, key, action, input, 0);
	}

	async query(actor: Actor, feature: string, name: string, input?: unknown): Promise<QueryOutcome> {
		const entry = this.admit(actor, feature);
		if ("ok" in entry) return entry;
		const queries = entry.module.queries ?? {};
		const query = Object.hasOwn(queries, name) ? queries[name] : undefined;
		if (query === undefined) return refuse("dataplane.unknown-action", `${feature} has no query ${name}; it has ${Object.keys(queries).join(", ") || "none"}`);
		const denied = roleRefusal(query.role, actor, null);
		if (denied !== null) return refuse("dataplane.forbidden", denied);
		const parsed = query.input.safeParse(input ?? {});
		if (!parsed.success) return refuse("dataplane.invalid-input", issuesOf(parsed.error));
		try {
			const refused = await this.scopeRefusal("dataplane_query", actor, repoNamed(parsed.data));
			if (refused !== null) return refused;
			const result = await query.run({ ...this.viewFor(actor), input: parsed.data, actor });
			return { ok: true, result: withStringsCleaned(result) };
		} catch (cause) {
			if (cause instanceof QueryRefusal) return refuse(cause.code, cause.message);
			return this.unavailable(`${feature} ${name}`, cause);
		}
	}

	/** Whether the surface's features run in this process (`SUBSTRATE_DATAPLANE_SURFACES`). */
	runs(surface: FeatureSurface): boolean {
		const surfaces = this.options.deps.config.dataplane.surfaces;
		return surfaces === null || surfaces.has(surface);
	}

	/** The modules this engine registered, switched-off surfaces included. */
	modules(): readonly FeatureModule[] {
		return Array.from(this.entries.values(), (entry) => entry.module);
	}

	/** What a server path hands a module's exported helper. */
	serverContext(): ServerContext {
		return this.context(this.features());
	}

	/** A feature's query, asked by the server itself. */
	serverQuery(feature: FeatureId, name: string, input: unknown): Promise<QueryOutcome> {
		return this.query(SERVER, feature, name, input);
	}

	/** The server's access to every feature, as a module has it: guards apply, roles and scope do not. */
	features(depth = 0): FeatureApi {
		const store = this.options.store;
		return {
			get: async <D>(feature: FeatureId, key: string) => (await store.get(feature, redact(key))) as FeatureRecord<D> | null,
			list: async <D>(feature: FeatureId, filter: FeatureFilter = {}) => (await store.list(feature, storeFilter(filter, null))) as FeatureRecord<D>[],
			create: async <D>(feature: FeatureId, input: unknown) => (await this.createRecord(SERVER, feature, input, depth)) as Outcome<D>,
			act: async <D>(feature: FeatureId, key: string, action: string, input?: unknown) => (await this.move(SERVER, feature, key, action, input, depth)) as Outcome<D>,
		};
	}

	/** Feeds a stored ledger event to every observer that wants it. Never blocks: the handlers run from a bounded queue. */
	observe(event: SubstrateEvent): void {
		if (this.stopped || this.observers.length === 0) return;
		const depth = depthOf(event);
		if (depth > MAX_OBSERVE_DEPTH) return;
		for (const observer of this.observers) {
			try {
				if (!observer.observe.wants(event)) continue;
			} catch (cause) {
				this.fail("observers", `${observer.id} observer filter`, cause);
				continue;
			}
			if (this.queue.length >= OBSERVE_CAPACITY) this.tally.dropped += 1;
			else this.queue.push({ ...observer, event, depth });
		}
		this.drain();
	}

	/**
	 * Starts the sweep timers. The sweepers of one period are spread evenly over it, the first after one slot and the
	 * last after a whole period, so they never start together.
	 */
	start(): void {
		if (this.stopped || this.timers.length > 0) return;
		const periods = Map.groupBy(this.sweepers, (sweeper) => Math.max(1, sweeper.sweep.everySeconds) * 1000);
		for (const [period, sweepers] of periods) {
			for (const [index, sweeper] of sweepers.entries()) {
				const slot = this.timers.length;
				const tick = () => void this.runSweep(sweeper);
				this.timers.push(
					this.scheduler.after(Math.floor((period * (index + 1)) / sweepers.length), () => {
						this.timers[slot] = this.scheduler.every(period, tick);
						tick();
					}),
				);
			}
		}
	}

	/**
	 * Stops the timers, drops what is queued and waits for the handler and sweeps in flight, overdue ones included: a
	 * sweep that never returns keeps this pending.
	 */
	async stop(): Promise<void> {
		this.stopped = true;
		for (const cancel of this.timers) cancel();
		this.timers = [];
		for (const { sweeper, done } of this.waiting.splice(0)) {
			this.sweeping.delete(sweeper.id);
			done();
		}
		this.tally.dropped += this.queue.length;
		this.queue.length = 0;
		await this.idle();
		await this.locks.close();
	}

	/** Runs every module's sweep once. */
	async sweep(): Promise<void> {
		for (const sweeper of this.sweepers) await this.runSweep(sweeper);
	}

	/** Resolves once no observation or sweep is running or queued. A sweep past its slot is still running. */
	async idle(): Promise<void> {
		while (this.draining !== null || this.sweeping.size > 0) await Promise.all([this.draining, ...this.sweeping.values()]);
	}

	counts(): FeatureEngineCounts {
		return { ...this.tally };
	}

	private admit(actor: Actor, feature: string): Entry | Refusal {
		if (!actor.isServer && isGuestSurface(actor.surface)) return refuse("dataplane.forbidden", "guest surfaces have no data plane");
		const entry = this.entries.get(feature);
		if (entry === undefined) return refuse("dataplane.unknown-feature", `no data plane feature ${feature}`);
		if (!entry.enabled) return refuse("dataplane.disabled", `${feature}: the ${entry.spec.surface} surface is not in SUBSTRATE_DATAPLANE_SURFACES`);
		return entry;
	}

	/** Keys are stored redacted, so every lookup redacts its key the same way. */
	private storedKey(key: string): string | Refusal {
		const clean = redact(key);
		return clean.length >= 1 && clean.length <= MAX_KEY_CHARS ? clean : refuse("dataplane.invalid-input", `a record key is 1 to ${MAX_KEY_CHARS} characters`);
	}

	private async createRecord(actor: Actor, feature: string, raw: unknown, depth: number): Promise<Outcome> {
		const entry = this.admit(actor, feature);
		if ("ok" in entry) return entry;
		const creation = entry.module.create;
		const denied = roleRefusal(creation.role, actor, null);
		if (denied !== null) return refuse("dataplane.forbidden", denied);
		const parsed = creation.input.safeParse(raw ?? {});
		if (!parsed.success) return refuse("dataplane.invalid-input", issuesOf(parsed.error));
		const input = parsed.data;
		const id = entry.module.id;
		try {
			const named = creation.repo?.(input);
			const repo = named ? redact(named) : null;
			const scoped = await this.scopeRefusal("dataplane_act", actor, repo);
			if (scoped !== null) return scoped;
			const key = this.storedKey(creation.key(input, actor));
			if (typeof key !== "string") return key;
			const context = { ...this.context(this.features(depth)), input, actor };
			const insert = async (): Promise<Outcome | { readonly record: FeatureRecord; readonly row: Transition }> => {
				const existing = await this.options.store.get(id, key);
				if (existing !== null) return this.replay(entry.module, input, actor, existing);
				const reason = await creation.guard?.(context);
				if (typeof reason === "string") return refuse("dataplane.refused", reason);
				const state = typeof creation.state === "function" ? await creation.state(context) : (creation.state ?? entry.spec.states[0]);
				if (!entry.spec.states.includes(state)) return refuse("dataplane.refused", `${state} is not a state of ${feature}`);
				const data = storable(await creation.data(context));
				if (!data.ok) return data;
				const at = this.options.deps.now().toISOString();
				const record: FeatureRecord = { feature: id, key, state, version: 1, owner: actor.surface, repo, data: data.value, createdAt: at, updatedAt: at };
				const row: Transition = { feature: id, key, version: 1, action: "create", from: null, to: state, actor: actor.surface, inputDigest: null, event: creation.event ?? null, at };
				if (await this.options.store.insert(record, row)) return { record, row };
				const winner = await this.options.store.get(id, key);
				return winner === null ? refuse("dataplane.conflict", `${feature} ${key} was taken while this call ran`) : this.replay(entry.module, input, actor, winner);
			};
			const lock = creation.lock?.(context);
			const stored = lock === undefined ? await insert() : await this.locks.lock(lock, insert);
			if ("ok" in stored) return stored;
			const { record, row } = stored;
			await this.publish(record, row, depth);
			return { ok: true, record: await this.runEffect(record, creation.effect, { ...context, record }), replayed: false };
		} catch (cause) {
			return this.unavailable(`${feature} create`, cause);
		}
	}

	/** A create of a key that exists answers the stored record, to a caller that may read it, unless the module says the call differs from it. */
	private async replay(module: FeatureModule, input: unknown, actor: Actor, record: FeatureRecord): Promise<Outcome> {
		const scoped = await this.scopeRefusal("dataplane_act", actor, record.repo);
		if (scoped !== null) return scoped;
		if (!this.readable(module, actor, record)) return refuse("dataplane.conflict", `${record.feature} ${record.key} already exists`);
		const reason = await module.create.conflict?.({ record, input, actor });
		return typeof reason === "string" ? refuse("dataplane.conflict", reason) : { ok: true, record, replayed: true };
	}

	private readable(module: FeatureModule, actor: Actor, record: FeatureRecord): boolean {
		const rule = module.read ?? "owner";
		if (actor.isServer || rule === "surface") return true;
		return rule === "owner" ? actor.isOperator || actor.surface === record.owner : rule(actor, record);
	}

	/** A page of the records `actor` may read: an `owner` rule narrows the query, a module's own rule filters its pages. */
	private async readableList(module: FeatureModule, actor: Actor, filter: StoreFilter): Promise<FeatureRecord[]> {
		const rule = module.read ?? "owner";
		const store = this.options.store;
		if (actor.isServer || rule === "surface" || (rule === "owner" && actor.isOperator)) return store.list(module.id, filter);
		if (rule === "owner") return filter.owner !== undefined && filter.owner !== actor.surface ? [] : store.list(module.id, { ...filter, owner: actor.surface });
		const records: FeatureRecord[] = [];
		let after = filter.after;
		for (let pages = 0; pages < READ_PAGES; pages += 1) {
			const page = await store.list(module.id, { ...filter, limit: MAX_LIMIT, ...(after === undefined ? {} : { after }) });
			for (const record of page) {
				if (rule(actor, record)) records.push(record);
				if (records.length === filter.limit) return records;
			}
			if (page.length < MAX_LIMIT) break;
			after = page.at(-1);
		}
		return records;
	}

	private context(features: FeatureApi): ServerContext {
		return { deps: this.options.deps, features, lock: this.locks.lock };
	}

	private async move(actor: Actor, feature: string, rawKey: string, name: string, raw: unknown, depth: number): Promise<Outcome> {
		const entry = this.admit(actor, feature);
		if ("ok" in entry) return entry;
		const actions = entry.module.actions;
		const action = Object.hasOwn(actions, name) ? actions[name] : undefined;
		if (action === undefined) return refuse("dataplane.unknown-action", `${feature} has no action ${name}; it has ${Object.keys(actions).join(", ")}`);
		const parsed = action.input.safeParse(raw ?? {});
		if (!parsed.success) return refuse("dataplane.invalid-input", issuesOf(parsed.error));
		const key = this.storedKey(rawKey);
		if (typeof key !== "string") return key;
		const id = entry.module.id;
		try {
			const found = await this.options.store.get(id, key);
			if (found === null) return refuse("dataplane.not-found", `${feature} has no record ${key}`);
			const scoped = await this.scopeRefusal("dataplane_act", actor, found.repo);
			if (scoped !== null) return scoped;
			const denied = roleRefusal(action.role, actor, found.owner);
			if (denied !== null) return refuse("dataplane.forbidden", denied);
			const digest = digestOf(parsed.data);
			// Only a record already where this action leads can hold an earlier run of this call.
			const retryable = action.repeat !== "move";
			const server = this.context(this.features(depth));
			const contextOf = (record: FeatureRecord) => ({ ...server, record, input: parsed.data, actor });
			const swap = async (record: FeatureRecord): Promise<Outcome | { readonly context: ActionContext<unknown, unknown>; readonly moved: FeatureRecord; readonly row: Transition }> => {
				if (retryable && record.state === action.to && (await this.repeats(record, name, actor, digest))) return { ok: true, record, replayed: true } as const;
				if (!action.from.includes(record.state)) return refuse("dataplane.wrong-state", `${name} moves ${action.from.join(" or ")} to ${action.to}; the record is ${record.state}`);
				const context = contextOf(record);
				const reason = await action.guard?.(context);
				if (typeof reason === "string") return refuse("dataplane.refused", reason);
				let data = record.data;
				if (action.data !== undefined) {
					const next = storable(await action.data(context));
					if (!next.ok) return next;
					data = next.value;
				}
				const at = this.options.deps.now().toISOString();
				const moved: FeatureRecord = { ...record, state: action.to, version: record.version + 1, data, updatedAt: at };
				const row: Transition = { feature: id, key, version: moved.version, action: name, from: record.state, to: action.to, actor: actor.surface, inputDigest: digest, event: action.event ?? null, at };
				if (await this.options.store.swap(moved, row)) return { context, moved, row };
				const current = await this.options.store.get(id, key);
				if (retryable && current !== null && (await this.repeats(current, name, actor, digest))) return { ok: true, record: current, replayed: true } as const;
				return refuse("dataplane.conflict", `${feature} ${key} moved while this call ran; read it and try again`);
			};
			const lock = action.lock?.(contextOf(found));
			// Under a lock the record is read again: the one found may have moved while this call waited.
			const swapped = lock === undefined ? await swap(found) : await this.locks.lock(lock, async () => swap((await this.options.store.get(id, key)) ?? found));
			if ("ok" in swapped) return swapped;
			const { context, moved, row } = swapped;
			await this.publish(moved, row, depth);
			return { ok: true, record: await this.runEffect(moved, action.effect, { ...context, moved }), replayed: false };
		} catch (cause) {
			return this.unavailable(`${feature} ${name}`, cause);
		}
	}

	/** Whether the record's latest move is this caller's same action with the same input. */
	private async repeats(record: FeatureRecord, name: string, actor: Actor, digest: string): Promise<boolean> {
		if (record.version === 1) return false;
		const last = await this.options.store.lastTransition(record.feature, record.key);
		return last !== null && last.version === record.version && last.action === name && last.actor === actor.surface && last.inputDigest === digest;
	}

	/** The catalogue event of a stored move. `hop` is how many observations led to the move. */
	private async publish(record: FeatureRecord, row: Transition, hop: number): Promise<void> {
		if (row.event === null) return;
		const what = `event ${row.event} of ${record.feature}`;
		try {
			const result = await this.emit({
				surface: row.actor,
				kind: "note",
				summary: `${record.feature} ${row.action}: ${row.from ?? "new"} -> ${row.to}`,
				session_id: `${SESSION_PREFIX}${record.feature}:${record.key}`,
				action: row.event,
				...(record.repo === null ? {} : { repo: record.repo }),
				payload: { action: row.event, feature: record.feature, key: record.key, from: row.from, state: record.state, version: record.version, transition: row.action, hop },
				idempotency_key: `dataplane.${record.feature}.${createHash("sha256").update(record.key).digest("hex").slice(0, 32)}.${record.version}`,
			});
			if (!result.stored && result.buffered !== true) this.fail("events", what, result.error ?? "the ledger did not store it");
		} catch (cause) {
			this.fail("events", what, cause);
		}
	}

	/** Runs a stored move's effect and answers the record as it then stands: an effect may have moved it on. */
	private async runEffect<C>(record: FeatureRecord, effect: ((context: C) => Promise<void>) | undefined, context: C): Promise<FeatureRecord> {
		if (effect === undefined) return record;
		try {
			await effect(context);
		} catch (cause) {
			this.fail("effects", `${record.feature} effect`, cause);
		}
		// Records are never deleted, so the read finds this one.
		return (await this.options.store.get(record.feature, record.key)) ?? record;
	}

	private async scopeRefusal(route: string, actor: Actor, repo: string | null): Promise<Refusal | null> {
		if (repo === null || actor.isServer) return null;
		const refused = await this.options.deps.substrate.scopedRepoRefusal(route, actor.surface, repo, false);
		return refused === null ? null : refuse("dataplane.forbidden", `${refused.body.problem} (${refused.body.error})`);
	}

	private granted(actor: Actor, repo: string | null): boolean {
		return repo === null || actor.isServer || authorizeRepo(this.options.deps.config.repoScope, actor.surface, repo).ok;
	}

	/** The repositories a caller's listing is narrowed to; null when every record may be listed. */
	private visibleRepos(actor: Actor): readonly string[] | null {
		return actor.isServer ? null : grantedRepos(this.options.deps.config.repoScope, actor.surface);
	}

	/** What a query reads: for a scoped caller, only records and events of repositories it is granted. */
	private viewFor(actor: Actor): ServerContext {
		const deps = this.options.deps;
		const features = this.features();
		const visible = this.visibleRepos(actor);
		if (visible === null) return this.context(features);
		// A page whose every event is of another repository is read past, so an empty answer still means nothing older.
		const ledger: FeatureDeps["ledger"] = async (filter) => {
			let page = await deps.ledger(filter);
			for (let pages = 1; page.length > 0; pages += 1) {
				const kept = page.filter((event) => this.granted(actor, event.repo));
				if (kept.length > 0 || pages >= LEDGER_PAGES) return kept;
				const before = page.at(-1);
				page = await deps.ledger(before === undefined ? filter : { ...filter, before });
			}
			return page;
		};
		return {
			lock: this.locks.lock,
			deps: { ...deps, ledger },
			features: {
				create: features.create,
				act: features.act,
				get: async <D>(feature: FeatureId, key: string) => {
					const record = await features.get<D>(feature, key);
					return record !== null && this.granted(actor, record.repo) ? record : null;
				},
				list: async <D>(feature: FeatureId, filter: FeatureFilter = {}) => (await this.options.store.list(feature, storeFilter(filter, visible))) as FeatureRecord<D>[],
			},
		};
	}

	private drain(): void {
		if (this.draining !== null || this.queue.length === 0) return;
		this.draining = this.runQueue().finally(() => {
			this.draining = null;
			this.drain();
		});
	}

	private async runQueue(): Promise<void> {
		// The emit that queued the first job returns before any handler runs.
		await Promise.resolve();
		for (let job = this.queue.shift(); job !== undefined; job = this.queue.shift()) {
			try {
				await job.observe.handle(job.event, this.context(this.features(job.depth)));
			} catch (cause) {
				this.fail("observers", `${job.id} observing ${job.event.id}`, cause);
			}
		}
	}

	/** One run per module at a time: a tick while one is queued or runs joins it. */
	private runSweep(sweeper: Sweeper): Promise<void> {
		const pending = this.sweeping.get(sweeper.id);
		if (pending !== undefined) return pending;
		const { promise, resolve } = Promise.withResolvers<void>();
		this.sweeping.set(sweeper.id, promise);
		this.waiting.push({ sweeper, since: this.options.deps.now().getTime(), done: resolve });
		this.startWaiting();
		return promise;
	}

	/** Runs queued sweeps, oldest first, while a slot is free. */
	private startWaiting(): void {
		while (this.running < MAX_RUNNING_SWEEPS) {
			const job = this.waiting.shift();
			if (job === undefined) return;
			const { id, sweep } = job.sweeper;
			const waited = this.options.deps.now().getTime() - job.since;
			// Said once: from here on sweepers run less often than their period, and nothing else would show it.
			if (waited > Math.max(1, sweep.everySeconds) * 1000) {
				this.reportOnce("sweep backlog", `sweeps fall behind: ${id} waited ${Math.round(waited / 1000)} s for a slot, ${this.waiting.length} more are queued`);
			}
			this.running += 1;
			let holding = true;
			const release = () => {
				if (!holding) return;
				holding = false;
				this.running -= 1;
				this.startWaiting();
			};
			const cancelDeadline = this.scheduler.after(SWEEP_SLOT_MS, () => {
				this.reportOnce(`${id} sweep overran`, `${id} sweep still runs after ${SWEEP_SLOT_MS / 1000} s; its slot is released`);
				release();
			});
			void Promise.resolve()
				.then(() => sweep.run(this.context(this.features())))
				.catch((cause: unknown) => this.fail("sweeps", `${id} sweep`, cause))
				.finally(() => {
					cancelDeadline();
					this.sweeping.delete(id);
					job.done();
					release();
				});
		}
	}

	private description(entry: Entry): unknown {
		const cached = this.described.get(entry.module.id);
		if (cached !== undefined) return cached;
		const { module, spec, enabled } = entry;
		const schema = (input: z.ZodType) => z.toJSONSchema(input, { io: "input", unrepresentable: "any" });
		const description = {
			id: module.id,
			name: spec.name,
			surface: spec.surface,
			enabled,
			problem: spec.problem,
			states: spec.states,
			transitions: spec.transitions,
			idempotency_key: spec.idempotencyKey,
			create: { role: module.create.role, input: schema(module.create.input), ...(module.create.event === undefined ? {} : { event: module.create.event }) },
			actions: Object.fromEntries(
				Object.entries(module.actions).map(([name, action]) => [
					name,
					{ from: action.from, to: action.to, role: action.role, input: schema(action.input), ...(action.event === undefined ? {} : { event: action.event }) },
				]),
			),
			queries: Object.fromEntries(Object.entries(module.queries ?? {}).map(([name, query]) => [name, { role: query.role, input: schema(query.input) }])),
			...(module.observedEvents === undefined ? {} : { observed_events: module.observedEvents }),
			...(module.sweep === undefined ? {} : { sweep_every_seconds: module.sweep.everySeconds }),
		};
		this.described.set(module.id, description);
		return description;
	}

	private fail(kind: Exclude<keyof FeatureEngineCounts, "dropped">, what: string, cause: unknown): void {
		this.tally[kind] += 1;
		const message = `${what} failed: ${redact(String(cause))}`;
		// Each sweeper is its own defect, said once. A down ledger or index fails every call, so of the rest only the first
		// is said, and every effect, whose work is lost.
		if (kind === "sweeps") this.reportOnce(what, message);
		else if (this.tally[kind] === 1 || kind === "effects") process.stderr.write(`[substrate] data plane ${message}\n`);
	}

	private reportOnce(key: string, message: string): void {
		if (this.reported.has(key)) return;
		this.reported.add(key);
		process.stderr.write(`[substrate] data plane ${message}\n`);
	}

	private unavailable(what: string, cause: unknown): Refusal {
		return refuse("dataplane.unavailable", `${what}: ${(cause instanceof Error ? cause.message : String(cause)).slice(0, 400)}`);
	}
}

/** {@link FeatureDeps.ledger} over the service's ledger read. */
export function serviceLedger(substrate: Pick<Substrate, "queryEvents">): FeatureDeps["ledger"] {
	return async (filter) => {
		const limit = Math.min(filter.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
		// The ledger narrows by action in SQL only for a dotted lower-case name; any other is filtered here, over the widest page.
		const pushed = filter.action !== undefined && isPayloadValue("action", filter.action) ? filter.action : undefined;
		const events: SubstrateEvent[] = [];
		let after = filter.before === undefined ? undefined : `${filter.before.ts}|${filter.before.id}`;
		for (let page = 0; page < LEDGER_PAGES; page += 1) {
			const result = await substrate.queryEvents({
				session_id: filter.session_id,
				graph_id: filter.graph_id,
				node_id: filter.node_id,
				surface: filter.surface,
				kind: filter.kind,
				repo: filter.repo,
				since: filter.since,
				until: filter.until,
				after,
				limit: filter.action !== undefined && pushed === undefined ? MAX_LIMIT : limit,
				order: "desc",
				include_payload: true,
				payload_key: pushed === undefined ? undefined : "action",
				payload_value: pushed,
			});
			if (result.error !== undefined) throw new Error(`the ledger did not answer: ${result.error}`);
			for (const event of result.events) {
				if (event.payload !== undefined && (filter.action === undefined || (event.action ?? event.payload["action"]) === filter.action)) events.push(event as SubstrateEvent);
				if (events.length === limit) return events;
			}
			if (!result.truncated || result.next_cursor === undefined) break;
			after = result.next_cursor;
		}
		return events;
	};
}

/** The engine the server runs: the service's ledger, repository scope and index. */
export function createServiceEngine(substrate: Substrate, store: FeatureStore, sql: SQL | null, modules: readonly FeatureModule[]): FeatureEngine {
	const url = substrate.config.postgresUrl;
	// Its own pool: a lock holder queries the store, which must never wait for the lock's connection. No statement or
	// idle timeout, so a holder's work is not cut off; a waiter gives up after `lock_timeout`.
	const pool = sql === null || !url ? null : new SQL(url, { max: LOCK_POOL_MAX, connectionTimeout: 5, idleTimeout: 60, connection: { application_name: "substrate-dataplane-locks", lock_timeout: "30000", statement_timeout: "0", idle_in_transaction_session_timeout: "0" } });
	return new FeatureEngine({ modules, store, locks: createLocks(pool), deps: { substrate, config: substrate.config, sql, ledger: serviceLedger(substrate), now: () => new Date() } });
}
