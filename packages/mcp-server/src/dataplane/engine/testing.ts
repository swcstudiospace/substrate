/**
 * The engine over the in-memory store, for feature tests. The signature is in `types.ts`.
 *
 * `options.ledger` is read by reference on every `deps.ledger` call, so events a test (or its fake `emit`) pushes later
 * are served. The engine's own events, and every event handed to `observe`, are served too and reach the observers, as
 * the service's ledger does. Each call resolves only after the observations it caused have run, except one made from
 * inside an observer or a sweep (by a fake they call), which only queues.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { loadConfig, type SubstrateConfig } from "../../config.ts";
import { authorizeRepo, REPO_REFUSAL_MESSAGES, type RepoScopeRefusal } from "../../repo-scope.ts";
import type { EmitOptions, EmitResult, Substrate } from "../../service.ts";
import { stub } from "../../test-support.ts";
import type { EventInput, SubstrateEvent, Surface } from "../../types.ts";
import { FeatureEngine } from "./engine.ts";
import { MemoryFeatureStore } from "./memory-store.ts";
import { stampWriter } from "./writer.ts";
import type { Actor, FeatureDeps, FeatureFilter, FeatureId, FeatureModule, LedgerFilter, Outcome, TestHarness, TestHarnessOptions } from "./types.ts";

const matches = (event: SubstrateEvent, filter: LedgerFilter): boolean =>
	(filter.session_id === undefined || event.session_id === filter.session_id) &&
	(filter.graph_id === undefined || event.graph_id === filter.graph_id) &&
	(filter.node_id === undefined || event.node_id === filter.node_id) &&
	(filter.surface === undefined || event.surface === filter.surface) &&
	(filter.kind === undefined || event.kind === filter.kind) &&
	(filter.repo === undefined || event.repo === filter.repo) &&
	(filter.action === undefined || (event.action ?? event.payload["action"]) === filter.action) &&
	(filter.since === undefined || Date.parse(event.ts) >= Date.parse(filter.since)) &&
	(filter.until === undefined || Date.parse(event.ts) <= Date.parse(filter.until));

export function testHarness(modules: readonly FeatureModule[], options: TestHarnessOptions = {}): TestHarness {
	const now = options.now ?? (() => new Date());
	const config: SubstrateConfig = { ...loadConfig({}), dataplane: { enabled: true, surfaces: null, runners: new Set() }, ...options.config };
	const emitted: EventInput[] = [];
	/** Events the harness stored itself: the engine's, the default `emit`'s and observed ones. */
	const stored: SubstrateEvent[] = [];
	let sequence = 0;

	const store = (input: EventInput): SubstrateEvent => {
		sequence += 1;
		const event: SubstrateEvent = {
			id: `evt_harness_${sequence}`,
			ts: input.ts ?? now().toISOString(),
			surface: input.surface,
			session_id: input.session_id ?? null,
			graph_id: input.graph_id ?? null,
			node_id: input.node_id ?? null,
			linear_identifier: input.linear_identifier ?? null,
			step: input.step ?? null,
			repo: input.repo ?? null,
			branch: input.branch ?? null,
			actor: input.actor ?? "agent",
			kind: input.kind,
			summary: input.summary,
			payload: input.payload ?? {},
			...(input.action === undefined ? {} : { action: input.action }),
			hash: "",
			prev: null,
		};
		stored.push(event);
		return event;
	};
	const append = async (input: EventInput, options: EmitOptions = {}): Promise<EmitResult> => {
		const event = store(stampWriter(input, options.writer));
		engine.observe(event);
		return { event, stored: true };
	};

	const ledger = async (filter: LedgerFilter): Promise<SubstrateEvent[]> => {
		const given = options.ledger ?? [];
		const ids = new Set(given.map((event) => event.id));
		const found = [...given, ...stored.filter((event) => !ids.has(event.id))]
			.map((event, order) => ({ event, order }))
			.filter(({ event }) => matches(event, filter))
			.sort((a, b) => Date.parse(b.event.ts) - Date.parse(a.event.ts) || b.order - a.order)
			.map(({ event }) => event);
		const before = filter.before;
		const at = before === undefined ? -1 : found.findIndex((event) => event.id === before.id);
		const older = before === undefined ? found : at >= 0 ? found.slice(at + 1) : found.filter((event) => Date.parse(event.ts) < Date.parse(before.ts));
		return older.slice(0, Math.min(filter.limit ?? 100, 500));
	};

	const substrate = stub<Substrate>({
		emit: append,
		scopedRepoRefusal: async (_route: string, surface: Surface | null, named: string | null | undefined): Promise<RepoScopeRefusal | null> => {
			if (named === undefined || named === null || named === "") return null;
			const gate = authorizeRepo(config.repoScope, surface, named);
			return gate.ok ? null : { ok: false, status: 403, body: { error: gate.reason, problem: REPO_REFUSAL_MESSAGES[gate.reason] } };
		},
		...options.substrate,
	});

	const deps: FeatureDeps = { substrate, config, sql: options.sql ?? null, ledger, now };
	/** Set while an observer or a sweep runs: waiting for the engine there would wait for itself. */
	const inside = new AsyncLocalStorage<true>();
	const engine = new FeatureEngine({
		modules: modules.map((module) => {
			const { observe, sweep } = module;
			return {
				...module,
				...(observe === undefined ? {} : { observe: { wants: observe.wants, handle: (event, context) => inside.run(true, () => observe.handle(event, context)) } }),
				...(sweep === undefined ? {} : { sweep: { everySeconds: sweep.everySeconds, run: (context) => inside.run(true, () => sweep.run(context)) } }),
			};
		}),
		store: new MemoryFeatureStore(),
		deps,
		emit: async (input) => {
			emitted.push(input);
			return append(input, { writer: "server" });
		},
	});

	const settled = async <T>(result: Promise<T>): Promise<T> => {
		const value = await result;
		if (inside.getStore() === undefined) await engine.idle();
		return value;
	};
	const server = engine.features();

	return {
		create: async <D>(actor: Actor, feature: FeatureId, input: unknown) => (await settled(engine.create(actor, feature, input))) as Outcome<D>,
		act: async <D>(actor: Actor, feature: FeatureId, key: string, action: string, input?: unknown) => (await settled(engine.act(actor, feature, key, action, input))) as Outcome<D>,
		query: (actor, feature, name, input) => settled(engine.query(actor, feature, name, input)),
		lock: engine.serverContext().lock,
		features: {
			get: server.get,
			list: <D>(feature: FeatureId, filter?: FeatureFilter) => server.list<D>(feature, filter),
			create: <D>(feature: FeatureId, input: unknown) => settled(server.create<D>(feature, input)),
			act: <D>(feature: FeatureId, key: string, action: string, input?: unknown) => settled(server.act<D>(feature, key, action, input)),
		},
		observe: async (event) => {
			if (!(options.ledger ?? []).some((given) => given.id === event.id) && !stored.some((known) => known.id === event.id)) stored.push(event);
			engine.observe(event);
			if (inside.getStore() === undefined) await engine.idle();
		},
		sweep: async () => {
			await engine.sweep();
			await engine.idle();
		},
		emitted,
	};
}
