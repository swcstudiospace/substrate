/** Shared by the sessions feature tests: actors, a clock, hashed ledger events and the server ports answered from memory. */
import { loadConfig, type SubstrateConfig } from "../../../config.ts";
import { MemoryContextStore } from "../../../context-window/store.ts";
import type { Scope } from "../../../context-window/types.ts";
import { normalizeEvent } from "../../../event.ts";
import type { Substrate } from "../../../service.ts";
import type { BlobStore } from "../../../blob-store.ts";
import { stub } from "../../../test-support.ts";
import type { EventKind, SubstrateEvent, Surface } from "../../../types.ts";
import { FeatureEngine } from "../../engine/engine.ts";
import type { MemoryFeatureStore } from "../../engine/memory-store.ts";
import { testHarness } from "../../engine/testing.ts";
import type { Actor, TestHarnessOptions } from "../../engine/types.ts";
import { SESSIONS_MODULES } from "./index.ts";
import { sha256, type EvictingContextStore, type SessionPorts } from "./shared.ts";

export const actor = (surface: Surface, isOperator = false): Actor => ({ surface, isOperator, isServer: false });
export const omp = actor("omp");
export const codex = actor("codex");
export const claude = actor("claude-code");
export const operator = actor("cursor", true);
export const REPO = "acme/app";
export const START = Date.parse("2026-01-10T00:00:00.000Z");

export function clock() {
	let ms = START;
	return {
		now: () => new Date(ms),
		advance: (seconds: number) => {
			ms += seconds * 1000;
		},
		at: (seconds: number) => new Date(START + seconds * 1000).toISOString(),
	};
}

let sequence = 0;

export interface EventFields {
	readonly surface?: Surface;
	readonly session_id: string;
	readonly kind?: EventKind;
	readonly payload?: Record<string, unknown>;
	readonly ts?: string;
	readonly repo?: string;
	/** Null leaves the event unstamped. */
	readonly writer?: Surface | "server" | null;
	readonly summary?: string;
}

/** A hashed event chained after `prev`, stamped as written by its surface unless said otherwise. */
export function event(fields: EventFields, prev: SubstrateEvent | null = null): SubstrateEvent {
	sequence += 1;
	const surface = fields.surface ?? "omp";
	const writer = fields.writer === undefined ? surface : fields.writer;
	const built = normalizeEvent(
		{
			surface,
			kind: fields.kind ?? "note",
			summary: fields.summary ?? `event ${sequence}`,
			session_id: fields.session_id,
			ts: fields.ts ?? new Date(START - 3_600_000 + sequence).toISOString(),
			payload: { ...fields.payload, ...(writer === null ? {} : { substrate_writer: writer }) },
			...(fields.repo === undefined ? {} : { repo: fields.repo }),
		},
		prev?.hash ?? null,
		undefined,
		{ id: `evt_${String(sequence).padStart(8, "0")}` },
	);
	return built;
}

export function windowStore(now: () => number) {
	const memory = new MemoryContextStore(now);
	const removed = new Set<string>();
	const state = { down: false };
	const check = () => {
		if (state.down) throw new Error("dragonfly is down");
	};
	const key = (scope: Scope, id: string) => `${scope.surface}|${scope.sessionId}|${id}`;
	const store: EvictingContextStore = {
		async append(scope, item) {
			check();
			removed.delete(key(scope, item.id));
			return memory.append(scope, item);
		},
		async read(scope) {
			check();
			return (await memory.read(scope)).filter((item) => !removed.has(key(scope, item.id)));
		},
		async remove(scope, ids) {
			check();
			for (const id of ids) removed.add(key(scope, id));
			return ids.length;
		},
	};
	return { store, state };
}

export function blobStore() {
	const held = new Map<string, Uint8Array>();
	const state = { down: false };
	const check = () => {
		if (state.down) throw new Error("the blob store is down");
	};
	const blobs: BlobStore = {
		async put(bytes) {
			check();
			const digest = sha256(bytes);
			held.set(digest, bytes.slice());
			return digest;
		},
		async get(digest) {
			check();
			return held.get(digest) ?? null;
		},
		async has(digest) {
			return held.has(digest);
		},
		async remove(digest) {
			check();
			return held.delete(digest);
		},
	};
	return { blobs, held, state };
}

export interface LiveEntry {
	readonly session_id: string;
	readonly surface: Surface;
	readonly repo?: string;
	readonly worktree_path?: string;
	readonly host?: string;
	readonly files?: readonly string[];
}

export function registry(entries: LiveEntry[] = []) {
	const state = { degraded: false, entries };
	const sessionRegistrySnapshot = async () => ({
		ok: true as const,
		snapshot: {
			entries: state.entries.map((entry) => ({ session_id: entry.session_id, surface: entry.surface, repo: entry.repo ?? REPO, worktree_path: entry.worktree_path ?? null, ...(entry.host === undefined ? {} : { host: entry.host }), graph_id: null, node_id: null, lease_state: null, epoch: null, expires_at: null, files: entry.files ?? [], files_truncated: false, binding_state: "unbound" as const, stale: false, stale_node_id: null, stale_reason: null })),
			conflicts: [],
			node_conflicts: [],
			lease_events: [],
			as_of: new Date(START).toISOString(),
			degraded: state.degraded,
		},
	});
	return { state, sessionRegistrySnapshot };
}

export type FakeSubstrate = Partial<Substrate & SessionPorts>;

export const shadowConfig: Partial<SubstrateConfig> = { sessionShadow: { enabled: true, seed: [] } };

export function harness(options: Omit<TestHarnessOptions, "substrate"> & { substrate?: FakeSubstrate } = {}) {
	return testHarness(SESSIONS_MODULES, { ...options, config: { ...shadowConfig, ...options.config }, ...(options.substrate === undefined ? {} : { substrate: options.substrate as Partial<Substrate> }) });
}

/** Engines over one store: a second call is the server after a restart. */
export function server(store: MemoryFeatureStore, substrate: FakeSubstrate, now: () => Date): FeatureEngine {
	const config: SubstrateConfig = { ...loadConfig({}), dataplane: { enabled: true, surfaces: null, runners: new Set() }, ...shadowConfig };
	const fake = stub<Substrate>({ scopedRepoRefusal: async () => null, emit: async () => ({ stored: true }), ...substrate });
	return new FeatureEngine({ modules: SESSIONS_MODULES, store, deps: { substrate: fake, config, sql: null, ledger: async () => [], now }, emit: async () => ({ stored: true }) as never });
}
