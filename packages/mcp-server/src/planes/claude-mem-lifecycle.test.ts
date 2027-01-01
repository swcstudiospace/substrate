/**
 * W3 Unit A: every lifecycle state × operation combination, against a
 * recording stub connector and against the recording fake (ClaudeMemFake)
 * through the real W2 client adapter.
 */
import { describe, expect, test } from "bun:test";
import { ClaudeMemFake } from "./claude-mem-fake.ts";
import {
	canClaudeMemCapture,
	canClaudeMemRecall,
	captureClaudeMem,
	claudeMemConnectorFromConfig,
	claudeMemLifecycleFromEnv,
	claudeMemLifecycleState,
	guardClaudeMemCapture,
	guardClaudeMemRecall,
	recallClaudeMem,
	type ClaudeMemConnector,
	type ClaudeMemLifecycleState,
} from "./claude-mem-lifecycle.ts";
import type { ClaudeMemConfig, ClaudeMemItem, ClaudeMemReceipt, ClaudeMemResult } from "./claude-mem.ts";

const STATES: ClaudeMemLifecycleState[] = ["NOT_CONFIGURED", "DISABLED", "SHADOW", "ENFORCE"];

function recordingConnector(): { connector: ClaudeMemConnector; calls: string[] } {
	const calls: string[] = [];
	const item: ClaudeMemItem = { provenance: { plane: "claude-mem", kind: "observation", id: "obs-1" }, text: "hello", project: null, createdAt: null };
	const receipt: ClaudeMemReceipt = { provenance: { plane: "claude-mem", kind: "observation", id: "obs-1" }, acknowledged: true };
	const ok = <T>(value: T): Promise<ClaudeMemResult<T>> => Promise.resolve({ ok: true, value });
	const record =
		(name: string) =>
		<T>(value: T): Promise<ClaudeMemResult<T>> => {
			calls.push(name);
			return ok(value);
		};
	const connector: ClaudeMemConnector = {
		search: () => record("search")([item]),
		timeline: () => record("timeline")([item]),
		saveObservations: () => record("save_observations")(receipt),
		saveSessionSummary: () => record("save_session_summary")({ ...receipt, provenance: { plane: "claude-mem", kind: "summary", id: "sum-1" } }),
		saveMemory: () => record("save_memory")(receipt),
		sessionStart: () => record("session_start")({ ...receipt, provenance: { plane: "claude-mem", kind: "session", id: "ses-1" } }),
	};
	return { connector, calls };
}

const CONFIG: ClaudeMemConfig = { url: "https://cmem.ai/api/mcp", mode: "shadow", accessToken: "test-token", refreshToken: null, clientId: null };

describe("lifecycle state derivation", () => {
	test("mode off is DISABLED, the kill switch, even with a config beside it", () => {
		expect(claudeMemLifecycleState({ mode: "off", config: CONFIG })).toBe("DISABLED");
		expect(claudeMemLifecycleState({ mode: "off", config: null })).toBe("DISABLED");
	});
	test("engaged mode with null config is NOT_CONFIGURED", () => {
		expect(claudeMemLifecycleState({ mode: "shadow", config: null })).toBe("NOT_CONFIGURED");
		expect(claudeMemLifecycleState({ mode: "enforce", config: null })).toBe("NOT_CONFIGURED");
	});
	test("configured shadow/enforce name their states", () => {
		expect(claudeMemLifecycleState({ mode: "shadow", config: CONFIG })).toBe("SHADOW");
		expect(claudeMemLifecycleState({ mode: "enforce", config: { ...CONFIG, mode: "enforce" } })).toBe("ENFORCE");
	});
	test("a mismatched mode/config pair is NOT_CONFIGURED, never an upgrade (F-3)", () => {
		expect(claudeMemLifecycleState({ mode: "shadow", config: { ...CONFIG, mode: "enforce" } })).toBe("NOT_CONFIGURED");
		expect(claudeMemLifecycleState({ mode: "enforce", config: CONFIG })).toBe("NOT_CONFIGURED");
	});
	test("from env: engaged mode without a credential is NOT_CONFIGURED", () => {
		expect(claudeMemLifecycleFromEnv({ SUBSTRATE_CLAUDE_MEM: "enforce" }).state).toBe("NOT_CONFIGURED");
		expect(claudeMemLifecycleFromEnv({ SUBSTRATE_CLAUDE_MEM: "shadow", CLAUDE_MEM_ACCESS_TOKEN: "t" }).state).toBe("SHADOW");
	});
	test("a garbled mode parses to off (W2 parser) and lands in DISABLED", () => {
		const { settings, state } = claudeMemLifecycleFromEnv({ SUBSTRATE_CLAUDE_MEM: "enforc", CLAUDE_MEM_ACCESS_TOKEN: "t" });
		expect(settings.mode).toBe("off");
		expect(state).toBe("DISABLED");
		expect(claudeMemLifecycleFromEnv({ SUBSTRATE_CLAUDE_MEM: "SHADOW!!", CLAUDE_MEM_ACCESS_TOKEN: "t" }).state).toBe("DISABLED");
		expect(claudeMemLifecycleFromEnv({}).state).toBe("DISABLED");
	});
});

describe("guards fail closed", () => {
	test("every state × operation", () => {
		for (const state of STATES) {
			const live = state === "SHADOW" || state === "ENFORCE";
			expect(canClaudeMemRecall(state)).toBe(live);
			expect(canClaudeMemCapture(state)).toBe(live);
			if (!live) {
				for (const guard of [guardClaudeMemRecall(state), guardClaudeMemCapture(state)]) {
					expect(guard.ok).toBe(false);
					if (!guard.ok) {
						expect(guard.error.kind).toBe("claude-mem-guard");
						expect(guard.error.state).toBe(state);
						expect(guard.error.message).toContain(state);
					}
				}
			}
		}
	});
});

describe("recall × state (recording stub)", () => {
	test("SHADOW and ENFORCE recall through the connector, carrying provenance", async () => {
		for (const state of ["SHADOW", "ENFORCE"] as const) {
			const { connector, calls } = recordingConnector();
			const out = await recallClaudeMem(connector, state, "query");
			expect(out.outcome).toBe("ok");
			if (out.outcome === "ok") {
				expect(out.items).toHaveLength(1);
				expect(out.items[0]?.provenance).toEqual({ plane: "claude-mem", kind: "observation", id: "obs-1" });
			}
			expect(calls).toEqual(["search"]);
		}
	});
	test("NOT_CONFIGURED and DISABLED refuse recall and never call the connector", async () => {
		for (const state of ["NOT_CONFIGURED", "DISABLED"] as const) {
			const { connector, calls } = recordingConnector();
			const out = await recallClaudeMem(connector, state, "query");
			expect(out.outcome).toBe("refused");
			if (out.outcome === "refused") {
				expect(out.error.kind).toBe("claude-mem-guard");
				expect(out.error.operation).toBe("recall");
				expect(out.error.state).toBe(state);
			}
			expect(calls).toEqual([]);
		}
	});
	test("a connector error is a failed outcome, not a throw", async () => {
		const { connector } = recordingConnector();
		connector.search = () => Promise.resolve({ ok: false, error: { kind: "auth", message: "nope" } });
		const out = await recallClaudeMem(connector, "ENFORCE", "q");
		expect(out.outcome).toBe("failed");
	});
});

describe("capture × state (recording stub)", () => {
	const input = { kind: "observation", observations: [{ text: "saw a thing" }] } as const;
	test("ENFORCE sends through the connector and returns the receipt", async () => {
		const { connector, calls } = recordingConnector();
		const out = await captureClaudeMem(connector, "ENFORCE", input);
		expect(out.outcome).toBe("sent");
		if (out.outcome === "sent") expect(out.receipt.acknowledged).toBe(true);
		expect(calls).toEqual(["save_observations"]);
	});
	test("SHADOW mirrors: records the would-write with provenance and sends NOTHING", async () => {
		const { connector, calls } = recordingConnector();
		const out = await captureClaudeMem(connector, "SHADOW", input);
		expect(out.outcome).toBe("mirrored");
		if (out.outcome === "mirrored") {
			expect(out.would_write.tool).toBe("save_observations");
			expect(out.would_write.payload).toEqual({ observations: [{ text: "saw a thing" }] });
			expect(out.would_write.provenance).toEqual({ plane: "claude-mem", kind: "observation" });
		}
		expect(calls).toEqual([]);
	});
	test("NOT_CONFIGURED and DISABLED refuse capture and never call the connector", async () => {
		for (const state of ["NOT_CONFIGURED", "DISABLED"] as const) {
			const { connector, calls } = recordingConnector();
			const out = await captureClaudeMem(connector, state, input);
			expect(out.outcome).toBe("refused");
			if (out.outcome === "refused") expect(out.error.operation).toBe("capture");
			expect(calls).toEqual([]);
		}
	});
	test("every capture kind mirrors in SHADOW with its own tool and provenance kind", async () => {
		const { connector, calls } = recordingConnector();
		const summary = await captureClaudeMem(connector, "SHADOW", { kind: "summary", summary: { text: "s" } });
		const memory = await captureClaudeMem(connector, "SHADOW", { kind: "memory", memory: { text: "m" } });
		const session = await captureClaudeMem(connector, "SHADOW", { kind: "session", session: { id: "x" } });
		expect(summary.outcome === "mirrored" && summary.would_write.tool).toBe("save_session_summary");
		expect(summary.outcome === "mirrored" && summary.would_write.provenance.kind).toBe("summary");
		expect(memory.outcome === "mirrored" && memory.would_write.tool).toBe("save_memory");
		expect(session.outcome === "mirrored" && session.would_write.tool).toBe("session_start");
		expect(session.outcome === "mirrored" && session.would_write.provenance.kind).toBe("session");
		expect(calls).toEqual([]);
	});
});

describe("against the recording fake through the real client", () => {
	test("ENFORCE capture reaches the provider (fake records save_observations); SHADOW capture records no request at all", async () => {
		const fake = new ClaudeMemFake();
		const enforce = claudeMemConnectorFromConfig({ ...CONFIG, mode: "enforce" }, { fetchImpl: fake.fetch });
		const sent = await captureClaudeMem(enforce, "ENFORCE", { kind: "observation", observations: [{ text: "x" }] });
		expect(sent.outcome).toBe("sent");
		expect(fake.toolCalls()).toContain("save_observations");

		const fake2 = new ClaudeMemFake();
		const shadow = claudeMemConnectorFromConfig(CONFIG, { fetchImpl: fake2.fetch });
		const mirrored = await captureClaudeMem(shadow, "SHADOW", { kind: "observation", observations: [{ text: "x" }] });
		expect(mirrored.outcome).toBe("mirrored");
		expect(fake2.requests).toEqual([]);
	});
	test("recall through the fake carries three-part provenance", async () => {
		const fake = new ClaudeMemFake();
		const connector = claudeMemConnectorFromConfig(CONFIG, { fetchImpl: fake.fetch });
		const out = await recallClaudeMem(connector, "SHADOW", "anything");
		expect(out.outcome).toBe("ok");
		if (out.outcome === "ok") {
			expect(out.items.length).toBeGreaterThan(0);
			for (const item of out.items) {
				expect(item.provenance.plane).toBe("claude-mem");
				expect(item.provenance.id.length).toBeGreaterThan(0);
			}
		}
	});
});
