/**
 * CDP-160-04: what the server itself adds to a session's window, through the real service on an in-process store, a fake
 * ledger and a fake Hindsight. No network, no database.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "../config.ts";
import type { GreptimeClient } from "../greptime.ts";
import { HindsightFake } from "../hindsight-fake.ts";
import { auditToolCalls, createObservability } from "../observe.ts";
import { createTestLiveSessionAuthority, issueLiveSession } from "../planning/live-session.test-support.ts";
import { listSteering, type LiveSessionAuditPort } from "../planning/steering-tools.ts";
import { STEERING_AGENT_PRINCIPALS_ENV, type SteeringAuditEntry, type SteeringHistorySink } from "../planning/steering.ts";
import { Substrate } from "../service.ts";
import { FakeLedger } from "../session-rollback.testkit.ts";
import type { EventInput, Surface } from "../types.ts";
import { MemoryContextStore } from "./store.ts";
import { ContextWindow, contextWindowFor, useContextWindow } from "./tool.ts";

const NOW = 1_800_000_000_000;
const TARGET = { surface: "muse", isOperator: false } as const;
const OPERATOR = { surface: "claude-code", isOperator: true } as const;
const stops: Array<() => void> = [];
afterEach(() => {
	for (const stop of stops.splice(0)) stop();
});

async function items(config: ReturnType<typeof loadConfig>, surface: Surface, sessionId: string) {
	const window = await contextWindowFor(config).window(surface, { session_id: sessionId });
	return window.ok ? window.items.map(({ kind, text }) => ({ kind, text })) : [];
}

function receipt(summary: string): EventInput {
	return {
		surface: "omp",
		kind: "tool.call",
		summary: "tool call",
		session_id: "s-1",
		payload: { action: "tool.receipt", call_id: "call-1", tool: "bash", outcome: "ok", started_at: "2026-12-28T10:00:00.000Z", duration_ms: 12, args_digest: "b".repeat(64), args_keys: ["command"], summary },
	};
}

function plain(on: boolean) {
	const config = loadConfig(on ? { SUBSTRATE_CONTEXT_WINDOW: "on" } : {});
	const store = new MemoryContextStore();
	useContextWindow(config, new ContextWindow(on, store));
	const hindsight = new HindsightFake();
	const substrate = new Substrate(config, { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, hindsightFetch: hindsight.fetch });
	return { config, store, hindsight, substrate };
}

describe("receipt summaries", () => {
	test("a captured receipt with a summary becomes one output entry, with no tool receipt rows enabled", async () => {
		const { config, substrate } = plain(true);
		await substrate.emit(receipt("ran the unit tests"));
		await substrate.dataPlaneIdle();
		expect(await items(config, "omp", "s-1")).toEqual([{ kind: "output", text: "bash ok: ran the unit tests" }]);
	});

	test("a secret in the summary is redacted", async () => {
		const { config, substrate } = plain(true);
		const secret = `ghp_${"A1b2C3d4".repeat(5)}`;
		await substrate.emit(receipt(`pushed with ${secret}`));
		await substrate.dataPlaneIdle();
		const [entry] = await items(config, "omp", "s-1");
		expect(entry?.text).toContain("pushed with");
		expect(entry?.text).not.toContain(secret);
	});

	test("with the window off nothing is written", async () => {
		const { store, substrate } = plain(false);
		await substrate.emit(receipt("ran the unit tests"));
		await substrate.dataPlaneIdle();
		expect(await store.read({ surface: "omp", sessionId: "s-1" })).toEqual([]);
	});
});

describe("recall results", () => {
	test("a recall that names its session adds the hits it served; one that does not adds nothing", async () => {
		const saved = { url: process.env.HINDSIGHT_URL, key: process.env.HINDSIGHT_API_KEY, banks: process.env.HINDSIGHT_BANKS };
		Object.assign(process.env, { HINDSIGHT_URL: "http://fake", HINDSIGHT_API_KEY: "test-bearer", HINDSIGHT_BANKS: "sub-cursor" });
		try {
			const { config, hindsight, substrate } = plain(true);
			hindsight.seed("sub-cursor", [{ id: "h1", text: "fence the lease", document_id: "mwd_h1", tags: ["cursor"], metadata: {}, score: 0.9 }]);
			await substrate.recallMemories({ query: "lease" }, "cursor");
			await substrate.recallMemories({ query: "lease", session_id: "s-2" }, "cursor");
			await substrate.dataPlaneIdle();
			expect(await items(config, "cursor", "s-2")).toEqual([{ kind: "recall", text: "fence the lease" }]);
		} finally {
			for (const [name, value] of [["HINDSIGHT_URL", saved.url], ["HINDSIGHT_API_KEY", saved.key], ["HINDSIGHT_BANKS", saved.banks]] as const) {
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
		}
	});
});

class History implements SteeringHistorySink {
	async append(_entry: SteeringAuditEntry): Promise<void> {}
}

async function steering() {
	const env: Record<string, string> = { SUBSTRATE_CONTEXT_WINDOW: "on", SUBSTRATE_PLANNING_STEERING: "on", SUBSTRATE_PLANNING_STEERING_PRINCIPALS: "claude-code", [STEERING_AGENT_PRINCIPALS_ENV]: "omp", SUBSTRATE_STEERING_MESSAGING: "on" };
	const config = loadConfig(env);
	useContextWindow(config, new ContextWindow(true, new MemoryContextStore()));
	const observability = createObservability(config, env);
	await observability.start();
	stops.push(() => observability.stop());
	const authority = createTestLiveSessionAuthority({ nowMs: NOW });
	const sender = await issueLiveSession(authority, { caller: { surface: "omp", isOperator: false }, repoId: "acme/app" });
	const target = await issueLiveSession(authority, { caller: TARGET, repoId: "acme/app" });
	const audit: LiveSessionAuditPort = { auditCalls: (caller, calls, transport) => auditToolCalls(observability, caller.surface, calls, transport) };
	const substrate = new Substrate(config, { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: new History(), liveSessions: authority, nowMs: () => NOW } }, observability.observer, audit);
	await substrate.steeringMessage({ surface: "omp", isOperator: false }, { to_session_id: target.sessionId, body: "the review landed", kind: "annotate", proposer_session_id: sender.sessionId, proposer_session_binding: sender.sessionBinding });
	return { config, substrate, target };
}

describe("delivered steering directives", () => {
	test("a directive the owning session reads over REST or steering_list is added once", async () => {
		const { config, substrate, target } = await steering();
		await substrate.readLiveDirectives(TARGET, { sessionId: target.sessionId, status: "queued" }, target.sessionBinding);
		await listSteering(substrate.steering, TARGET, { session_id: target.sessionId, session_binding: target.sessionBinding });
		await substrate.dataPlaneIdle();
		const added = await items(config, "muse", target.sessionId);
		expect(added).toHaveLength(1);
		expect(added[0]?.kind).toBe("steering");
		expect(added[0]?.text).toContain("the review landed");
	});

	test("an operator reading another session's directives delivers nothing to any window", async () => {
		const { config, substrate, target } = await steering();
		await substrate.readLiveDirectives(OPERATOR, { sessionId: target.sessionId, status: "queued" }, target.sessionBinding);
		await substrate.dataPlaneIdle();
		expect(await items(config, "muse", target.sessionId)).toEqual([]);
		expect(await items(config, "claude-code", target.sessionId)).toEqual([]);
	});
});
