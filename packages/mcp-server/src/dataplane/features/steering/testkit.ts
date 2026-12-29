/** A fake server around the real steering inbox and HTIL bus, for the steering features' tests. */
import { steeringQueuedEvent } from "../../../planning/steering-delivery.ts";
import { SteeringInbox, type SteeringDirective } from "../../../planning/steering.ts";
import { htilEventInput, HtilBus, InMemoryHtilBusDriver } from "../../../loop-htil-bus.ts";
import type { LiveSessionAuthority, LiveSessionMetadata } from "../../../planning/steering-sessions-store.ts";
import type { Substrate } from "../../../service.ts";
import type { SubstrateConfig } from "../../../config.ts";
import type { EventInput, SubstrateEvent, Surface } from "../../../types.ts";
import type { LeaseSnapshot } from "../../../lease.ts";
import { stub } from "../../../test-support.ts";
import { argsDigest, argsKeys } from "../../contracts.ts";
import { WRITER_FIELD, type Actor, type FeatureRecord, type Outcome, type Writer } from "../../engine/types.ts";
import { testHarness } from "../../engine/testing.ts";
import { persistDirective } from "./directive.ts";
import type { ControlPlanePort } from "./control.ts";
import { STEERING_MODULES } from "./index.ts";

export const operator: Actor = { surface: "omp", isOperator: true, isServer: false };
export const second: Actor = { surface: "cursor", isOperator: true, isServer: false };
export const agent: Actor = { surface: "claude-code", isOperator: false, isServer: false };
export const server: Actor = { surface: "substrate", isOperator: false, isServer: true };

export const REPO = "acme/widgets";
export const BINDING = "b".repeat(64);
export const sid = (letter: string): string => `ls_${letter.repeat(64)}`;

export interface Session {
	surface: Surface;
	repo: string;
	state: LiveSessionMetadata["state"];
	lastSeenMs: number;
}

export interface NodeLease {
	graphId: string;
	nodeId: string;
	sessionId: string;
	lease: LeaseSnapshot;
}

export function world(control: ControlPlanePort | null = null) {
	const clock = { ms: Date.parse("2026-12-01T00:00:00.000Z") };
	const ledger: SubstrateEvent[] = [];
	const sessions = new Map<string, Session>();
	/** Who each session was issued to; the registry keeps it after the session is gone. */
	const origins = new Map<string, Session>();
	const store = { down: false };
	const leases: NodeLease[] = [];
	const presence: { session_id: string; published_at: string }[] = [];
	let serial = 0;
	const iso = (offset = 0): string => new Date(clock.ms + offset).toISOString();

	/** A stored event, stamped as its surface's own append unless `writer` says otherwise (null: unstamped). */
	const event = ({ writer, ...input }: Partial<SubstrateEvent> & { payload?: Record<string, unknown>; writer?: Writer | null }): SubstrateEvent => {
		serial += 1;
		const stamp = writer === undefined ? (input.surface ?? "claude-code") : writer;
		const built = {
			id: `ev-${serial}`,
			ts: iso(),
			surface: "claude-code",
			session_id: null,
			graph_id: null,
			node_id: null,
			linear_identifier: null,
			step: null,
			repo: REPO,
			branch: null,
			actor: "agent",
			kind: "note",
			summary: "event",
			payload: {},
			hash: `h${serial}`,
			prev: null,
			...input,
		} as SubstrateEvent;
		return stamp === null ? built : { ...built, payload: { ...built.payload, [WRITER_FIELD]: stamp } };
	};
	const fromInput = (input: EventInput): SubstrateEvent =>
		event({ surface: input.surface, kind: input.kind, summary: input.summary, session_id: input.session_id ?? null, graph_id: input.graph_id ?? null, payload: input.payload ?? {} });

	const receipt = (sessionId: string, tool: string, args: Record<string, unknown>, summary: string, offset = 0, writer?: Writer): SubstrateEvent => {
		const at = iso(offset);
		return event({
			...(writer === undefined ? {} : { writer }),
			ts: at,
			session_id: sessionId,
			kind: "tool.call",
			summary,
			payload: { action: "tool.receipt", call_id: `c-${serial}`, tool, outcome: "ok", started_at: at, duration_ms: 1, args_digest: argsDigest(args), args_keys: argsKeys(args), summary },
		});
	};

	const newInbox = (): SteeringInbox =>
		new SteeringInbox({
			history: { append: async () => {} },
			clock: { nowMs: () => clock.ms },
			policy: { allowlist: ["omp", "cursor"], ratePerMin: 1000 },
			persist: async (queued) => {
				if (store.down) throw new Error("the database is down");
				await persistDirective(harness.features, queued);
			},
		});
	let inbox = newInbox();

	const metadata = (id: string, session: Session): LiveSessionMetadata => ({
		session_id: id,
		surface: session.surface,
		repo_id: session.repo,
		state: session.state,
		updated_at: iso(),
		expires_at: iso(3_600_000),
		last_seen_at: new Date(session.lastSeenMs).toISOString(),
	});
	const liveSessions = stub<LiveSessionAuthority>({
		originOf: async (id: string) => {
			const session = origins.get(id);
			return session ? { ok: true as const, ownerSurface: session.surface, repoId: session.repo } : { ok: false as const, error: { code: "not-found" as const } };
		},
		listVisible: async () => ({ ok: true as const, sessions: [...sessions].map(([id, session]) => metadata(id, session)) }),
		read: async (access: { sessionId: string; sessionBinding?: string; caller: { surface: Surface | null } }) =>
			sessions.get(access.sessionId)?.surface === access.caller.surface && access.sessionBinding === BINDING
				? { ok: true as const }
				: { ok: false as const, error: { code: "not-found" as const } },
		close: async (access: { sessionId: string }) =>
			sessions.delete(access.sessionId) ? { ok: true as const } : { ok: false as const, error: { code: "not-found" as const } },
	});

	const bus = new HtilBus(new InMemoryHtilBusDriver(), {
		now: () => new Date(clock.ms),
		emit: (record) => {
			ledger.push(fromInput(htilEventInput("cursor", record)));
		},
	});

	const substrate = stub<Substrate>({
		// The harness copies this object, so the part that changes on restart is a getter one level down.
		steering: {
			enabled: true,
			get inbox() {
				return inbox;
			},
			clock: { nowMs: () => clock.ms },
			settingsErrors: [],
		},
		liveSessions,
		spacetimeControl: control,
		index: { htilBus: () => bus },
		presenceWho: async () => ({ status: 200, body: { ok: true, holders: presence } }),
		sessionRegistrySnapshot: async () => ({
			ok: true,
			snapshot: {
				degraded: false,
				conflicts: [],
				as_of: iso(),
				entries: leases.map((held) => ({ session_id: held.sessionId, graph_id: held.graphId, node_id: held.nodeId, lease_state: held.lease.lease_id === null ? null : "held", epoch: held.lease.epoch })),
			},
		}),
		revokeNode: async (graphId: string, nodeId: string) => {
			const found = leases.find((held) => held.graphId === graphId && held.nodeId === nodeId);
			if (found) found.lease = { ...found.lease, lease_id: null, surface: null, session_id: null, expires_at: null, epoch: found.lease.epoch + 1 };
			return found !== undefined;
		},
	});

	const config = stub<SubstrateConfig>({
		operatorTokens: new Set(["token-cursor"]),
		tokens: new Map([["token-cursor", "cursor"]]),
		presence: { enabled: true, ttlS: 120, workTtlS: 14_400 },
	});

	const harness = testHarness(STEERING_MODULES, { now: () => new Date(clock.ms), ledger, substrate, config });

	return {
		harness,
		clock,
		ledger,
		sessions,
		leases,
		presence,
		event,
		receipt,
		iso,
		/** The durable store stops taking queued directives. */
		failStore: (): void => {
			store.down = true;
		},
		advance: (ms: number): void => {
			clock.ms += ms;
		},
		/** A process restart: the inbox forgets everything it held. */
		restart: (): void => {
			inbox = newInbox();
		},
		get inbox(): SteeringInbox {
			return inbox;
		},
		session(id: string, surface: Surface = "claude-code", state: Session["state"] = "ACTIVE"): string {
			const session = { surface, repo: REPO, state, lastSeenMs: clock.ms };
			sessions.set(id, session);
			origins.set(id, session);
			return id;
		},
		async queue(id: string, sessionId: string, action: SteeringDirective["action"] = "annotate", options: { body?: string; priority?: SteeringDirective["priority"]; author?: string } = {}): Promise<void> {
			const result = await inbox.enqueue({
				id,
				author: { principalId: options.author ?? "omp", kind: "human" },
				createdAtMs: clock.ms,
				priority: options.priority ?? "normal",
				targetSessionId: sessionId,
				action,
				body: options.body ?? `directive ${id}`,
				conflictsWithActivePlan: false,
			});
			if (!result.ok) throw new Error(result.error.code);
		},
		async answer(id: string, sessionId: string, outcome: "applied" | "declined" = "applied"): Promise<boolean> {
			return (await inbox.acknowledge({ directiveId: id, sessionId, outcome })).ok;
		},
		hint(id: string): SubstrateEvent {
			const record = inbox.get(id);
			if (record === null) throw new Error("unknown directive");
			return fromInput(steeringQueuedEvent(record.directive));
		},
	};
}

export type World = ReturnType<typeof world>;

export function ok<D>(outcome: Outcome<D>): FeatureRecord<D> {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome.record;
}
