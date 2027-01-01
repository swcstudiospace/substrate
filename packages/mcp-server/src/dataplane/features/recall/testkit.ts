/** A harness for the recall features: a clock that moves and fakes for the parts of the server they call. */
import type { SQL } from "bun";
import { loadConfig } from "../../../config.ts";
import type { Substrate } from "../../../service.ts";
import { stub } from "../../../test-support.ts";
import type { Surface } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import type { Actor, FeatureModule, ServerContext, TestHarness } from "../../engine/types.ts";
import { servedModule } from "./served.ts";

export const surface = (name: Surface): Actor => ({ surface: name, isOperator: false, isServer: false });
export const operator: Actor = { surface: "hermes", isOperator: true, isServer: false };
export const server: Actor = { surface: "substrate", isOperator: false, isServer: true };
export const claude = surface("claude-code");
export const cursor = surface("cursor");

export interface Clock {
	now(): Date;
	advance(ms: number): void;
}

export function clock(start = "2026-03-01T00:00:00.000Z"): Clock {
	let at = Date.parse(start);
	return { now: () => new Date(at), advance: (ms) => (at += ms) };
}

export interface Entry {
	id: string;
	writer: string;
	kind: string;
	text: string;
	scope: string;
	created: string;
	reverify_after?: string;
	superseded_by?: string;
}

/** The memory index the features read, over a plain list. */
export function fakeIndex(entries: Entry[], extra: Record<string, unknown> = {}) {
	return {
		readEntry: async (id: string) => entries.find((entry) => entry.id === id) ?? null,
		memoryMarkers: async (ids: readonly string[]) => new Map(entries.filter((entry) => ids.includes(entry.id)).map((entry) => [entry.id, entry.superseded_by ?? null])),
		searchMemory: async () => entries.filter((entry) => entry.superseded_by === undefined),
		...extra,
	};
}

export function rig(modules: readonly FeatureModule[], substrate: object = {}, time: Clock = clock(), sql?: SQL): { h: TestHarness; time: Clock; context: ServerContext } {
	const h = testHarness(modules, { now: time.now, substrate: stub<Substrate>({ ...substrate }), ...(sql === undefined ? {} : { sql }) });
	// Server helpers take the context a module has; the harness exposes its parts.
	const context: ServerContext = {
		features: h.features,
		lock: h.lock,
		deps: { substrate: stub<Substrate>({ emit: async () => ({ stored: true }), ...substrate }), config: loadConfig({}), sql: sql ?? null, ledger: async () => [], now: time.now },
	};
	return { h, time, context };
}

export interface ServedItem {
	key: string;
	entryId?: string;
	ranks?: Record<string, number>;
}

export async function serve(h: TestHarness, recallId: string, caller: Surface, items: ServedItem[], options: { query?: string; intent?: string } = {}) {
	return h.create(server, servedModule.id, {
		recallId,
		caller,
		query: options.query ?? "how to rotate the key",
		intent: options.intent ?? "procedural",
		items: items.map((item) => ({ contentDigest: item.key, ranks: { hindsight: 1 }, ...item })),
	});
}
