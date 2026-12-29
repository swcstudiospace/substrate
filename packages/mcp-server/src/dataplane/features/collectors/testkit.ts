/** Shared by the collectors tests: a harness with a clock and ledger, and the collectors' plane over it. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plane } from "../../../../../collectors/src/plane.ts";
import { parseObject } from "../../../../../projector/src/dataplane/client.ts";
import type { EventKind, SubstrateEvent, Surface } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { WRITER_FIELD, type Actor, type TestHarnessOptions } from "../../engine/types.ts";
import { actor, clock, ledgerEvent } from "../core/test-support.ts";
import { COLLECTORS_MODULES } from "./index.ts";

export { actor, clock };
export const omp = actor("omp");
export const grok = actor("grok-build");
export const muse = actor("muse");
export const cursor = actor("cursor");
export const claude = actor("claude-code");
export const operator = actor("codex", true);

export function setup(options: TestHarnessOptions = {}) {
	const time = clock();
	const ledger: SubstrateEvent[] = [];
	const harness = testHarness(COLLECTORS_MODULES, { now: time.now, ledger, ...options, substrate: { scopedWriteRefusal: async () => null, ...options.substrate } });
	/** A ledger event as a client door stores it: stamped with its writer. */
	const event = (writer: Surface, fields: { kind?: EventKind; session_id?: string; payload?: Record<string, unknown>; repo?: string; branch?: string; ts?: string; summary?: string }): SubstrateEvent => {
		const made = ledgerEvent({
			surface: writer,
			...(fields.kind === undefined ? {} : { kind: fields.kind }),
			...(fields.session_id === undefined ? {} : { session_id: fields.session_id }),
			ts: fields.ts ?? time.now().toISOString(),
			payload: { ...fields.payload, [WRITER_FIELD]: writer },
		});
		return { ...made, repo: fields.repo ?? null, branch: fields.branch ?? null, summary: fields.summary ?? made.summary };
	};
	return { harness, time, ledger, event };
}

export type Setup = ReturnType<typeof setup>;

export function planeOf({ harness, event }: Setup, as: Actor): Plane {
	return {
		surface: as.surface,
		create: (feature, input) => harness.create<Record<string, unknown>>(as, feature, input),
		act: (feature, key, action, input = {}) => harness.act<Record<string, unknown>>(as, feature, key, action, input),
		list: (feature, filter = {}) => harness.features.list<Record<string, unknown>>(feature, filter),
		query: async (feature, name, input) => {
			const outcome = await harness.query(as, feature, name, input);
			return outcome.ok ? outcome.result : null;
		},
		report: async (action, payload) => {
			await harness.observe(event(as.surface, { payload: { ...payload, action } }));
			return true;
		},
	};
}

/** A Grok sessions directory with one log, a state file and a server that stores what is posted, deduplicated by key. */
export function grokFixture(lines: readonly string[]) {
	const root = mkdtempSync(join(tmpdir(), "collectors-grok-"));
	const dir = join(root, "sessions", "%2Fnowhere", "s1");
	mkdirSync(dir, { recursive: true });
	const log = join(dir, "events.jsonl");
	writeFileSync(log, lines.map((line) => `${line}\n`).join(""));
	const posted = new Map<string, Record<string, unknown>>();
	const before = { fetch: globalThis.fetch, sessions: process.env.GROK_SESSIONS_DIR, state: process.env.SUBSTRATE_COLLECTOR_STATE, dir: process.env.SUBSTRATE_STATE_DIR };
	process.env.GROK_SESSIONS_DIR = join(root, "sessions");
	process.env.SUBSTRATE_COLLECTOR_STATE = join(root, "offsets.json");
	process.env.SUBSTRATE_STATE_DIR = root;
	let count = 0;
	globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
		const body = parseObject(String(init?.body));
		if (body === null) throw new Error("the post is not a JSON object");
		count += 1;
		posted.set(String(body["idempotency_key"] ?? count), body);
		return new Response("{}", { status: 202 });
	}) as typeof fetch;
	const restore = (): void => {
		globalThis.fetch = before.fetch;
		for (const [name, value] of [["GROK_SESSIONS_DIR", before.sessions], ["SUBSTRATE_COLLECTOR_STATE", before.state], ["SUBSTRATE_STATE_DIR", before.dir]] as const) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	};
	return { root, log, posted, restore };
}

export const toolLine = (id: string, extra: Record<string, unknown> = {}): string => JSON.stringify({ type: "tool_completed", tool_name: "read", tool_call_id: id, ts: "2026-01-10T00:00:00.000Z", ...extra });
