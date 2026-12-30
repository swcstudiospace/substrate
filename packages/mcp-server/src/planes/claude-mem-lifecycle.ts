/**
 * The claude-mem plane lifecycle (W3): the state the plane is in, derived
 * from config alone, and the guards every recall and capture must pass.
 *
 * States, mapped onto the W2 shapes (`SUBSTRATE_CLAUDE_MEM` mode flag plus
 * `claudeMemFromEnv`, which returns null when no connection is configured):
 *
 *   - `DISABLED`       — mode `off`: the kill switch. Nothing is read or written.
 *   - `NOT_CONFIGURED` — mode `shadow`/`enforce` but `claudeMemFromEnv` is null
 *                        (no credential, or a URL the W2 parser refused).
 *   - `SHADOW`         — mode `shadow`, configured.
 *   - `ENFORCE`        — mode `enforce`, configured.
 *
 * Guards fail closed: any state other than `SHADOW`/`ENFORCE` refuses BOTH
 * recall and capture with a typed guard error. An unknown/garbled mode parses
 * to `off` (W2's `parseClaudeMemMode`, relied on here and tested), so a
 * garbled flag lands in `DISABLED`, never in a live state.
 *
 * Capture semantics follow `SUBSTRATE_LESSONS` shadow semantics exactly:
 * in `SHADOW`, capture is MIRRORED — recorded as a would-write (what would
 * be sent, with its provenance) and NOT sent to the provider; it "records
 * what would be written, writing nothing". In `ENFORCE`, capture goes
 * through the connector. Capture NEVER promotes observations into facts:
 * the only port this module can reach is the claude-mem connector itself —
 * there is no Hindsight or ledger port here, so no code path can write
 * claude-mem content into Hindsight or the ledger as facts.
 */
import {
	claudeMemFromEnv,
	memorySearch,
	parseClaudeMemMode,
	timeline as timelineCall,
	saveMemory,
	saveObservations,
	saveSessionSummary,
	sessionStart,
	type ClaudeMemCallOptions,
	type ClaudeMemConfig,
	type ClaudeMemError,
	type ClaudeMemItem,
	type ClaudeMemMode,
	type ClaudeMemProvenance,
	type ClaudeMemReceipt,
	type ClaudeMemResult,
} from "./claude-mem.ts";

export type ClaudeMemLifecycleState = "NOT_CONFIGURED" | "DISABLED" | "SHADOW" | "ENFORCE";

/** The config section the lifecycle derives from: the parsed mode plus the resolved connection (W2, `config.ts`). */
export interface ClaudeMemSettingsLike {
	mode: ClaudeMemMode;
	config: ClaudeMemConfig | null;
}

/**
 * Derive the lifecycle state from config. `off` is `DISABLED` even if a
 * config object is handed in beside it (the kill switch wins); an engaged
 * mode with a null config is `NOT_CONFIGURED`; otherwise the configured
 * mode names the state.
 */
export function claudeMemLifecycleState(settings: ClaudeMemSettingsLike): ClaudeMemLifecycleState {
	if (settings.mode === "off") return "DISABLED";
	if (settings.config === null) return "NOT_CONFIGURED";
	// F-3 (review round 1): the state comes from the ASKED mode, never from
	// the config alone. A config whose mode disagrees with the asked mode is
	// a mismatched pair - fail closed as NOT_CONFIGURED rather than silently
	// upgrading shadow to enforce (which would send captures meant to be
	// mirrored).
	if (settings.config.mode !== settings.mode) return "NOT_CONFIGURED";
	return settings.mode === "enforce" ? "ENFORCE" : "SHADOW";
}

/** Resolve settings and state from env alone (the W2 reads, in their one place). */
export function claudeMemLifecycleFromEnv(env: Record<string, string | undefined> = process.env): { settings: ClaudeMemSettingsLike; state: ClaudeMemLifecycleState } {
	const settings: ClaudeMemSettingsLike = { mode: parseClaudeMemMode(env.SUBSTRATE_CLAUDE_MEM), config: claudeMemFromEnv(env) };
	return { settings, state: claudeMemLifecycleState(settings) };
}

export type ClaudeMemOperation = "recall" | "capture";

/** A guard refusal: typed, redacted by construction (it carries no credential and no provider payload). */
export interface ClaudeMemGuardError {
	kind: "claude-mem-guard";
	operation: ClaudeMemOperation;
	state: ClaudeMemLifecycleState;
	message: string;
}

export type ClaudeMemGuard = { ok: true } | { ok: false; error: ClaudeMemGuardError };

function guard(state: ClaudeMemLifecycleState, operation: ClaudeMemOperation): ClaudeMemGuard {
	if (state === "SHADOW" || state === "ENFORCE") return { ok: true };
	return {
		ok: false,
		error: {
			kind: "claude-mem-guard",
			operation,
			state,
			message: `claude-mem ${operation} refused: plane is ${state}`,
		},
	};
}

/** Recall is allowed in `SHADOW` and `ENFORCE` only. */
export function guardClaudeMemRecall(state: ClaudeMemLifecycleState): ClaudeMemGuard {
	return guard(state, "recall");
}

/** Capture is allowed in `SHADOW` (mirrored) and `ENFORCE` (sent) only. */
export function guardClaudeMemCapture(state: ClaudeMemLifecycleState): ClaudeMemGuard {
	return guard(state, "capture");
}

export const canClaudeMemRecall = (state: ClaudeMemLifecycleState): boolean => guardClaudeMemRecall(state).ok;
export const canClaudeMemCapture = (state: ClaudeMemLifecycleState): boolean => guardClaudeMemCapture(state).ok;

/**
 * The connector surface the lifecycle talks to: the W2 plane client's
 * recall and capture calls, nothing else. Tests substitute a recording
 * stub or the fake-backed adapter; production uses
 * {@link claudeMemConnectorFromConfig}.
 */
export interface ClaudeMemConnector {
	search(query: string, limit?: number, signal?: AbortSignal): Promise<ClaudeMemResult<ClaudeMemItem[]>>;
	/** The account-level read (most recent items, no query): the health probe's shape - an empty timeline is an empty account, unlike an empty search. */
	timeline(limit?: number, signal?: AbortSignal): Promise<ClaudeMemResult<ClaudeMemItem[]>>;
	saveObservations(observations: readonly Record<string, unknown>[]): Promise<ClaudeMemResult<ClaudeMemReceipt>>;
	saveSessionSummary(summary: Record<string, unknown>): Promise<ClaudeMemResult<ClaudeMemReceipt>>;
	saveMemory(memory: Record<string, unknown>): Promise<ClaudeMemResult<ClaudeMemReceipt>>;
	sessionStart(session: Record<string, unknown>): Promise<ClaudeMemResult<ClaudeMemReceipt>>;
}

/** The production connector: the W2 client over one config, with the caller's fetch/timeout options. */
export function claudeMemConnectorFromConfig(config: ClaudeMemConfig, options: ClaudeMemCallOptions = {}): ClaudeMemConnector {
	return {
		search: (query, limit, signal) => memorySearch(config, query, { ...options, ...(limit === undefined ? {} : { limit }), ...(signal ? { signal } : {}) }),
		timeline: (limit, signal) => timelineCall(config, { ...options, ...(limit === undefined ? {} : { limit }), ...(signal ? { signal } : {}) }),
		saveObservations: (observations) => saveObservations(config, observations, options),
		saveSessionSummary: (summary) => saveSessionSummary(config, summary, options),
		saveMemory: (memory) => saveMemory(config, memory, options),
		sessionStart: (session) => sessionStart(config, session, options),
	};
}

export type ClaudeMemRecallOutcome =
	| { outcome: "refused"; error: ClaudeMemGuardError }
	| { outcome: "failed"; error: ClaudeMemError }
	| { outcome: "ok"; state: "SHADOW" | "ENFORCE"; items: ClaudeMemItem[] };

/** Recall through the guard. A refusal never touches the connector. Never throws. */
export async function recallClaudeMem(connector: ClaudeMemConnector, state: ClaudeMemLifecycleState, query: string, limit?: number, signal?: AbortSignal): Promise<ClaudeMemRecallOutcome> {
	const allowed = guardClaudeMemRecall(state);
	if (!allowed.ok) return { outcome: "refused", error: allowed.error };
	if (state !== "SHADOW" && state !== "ENFORCE") return { outcome: "refused", error: { kind: "claude-mem-guard", operation: "recall", state, message: `claude-mem recall refused: plane is ${state}` } };
	try {
		const reply = await connector.search(query, limit, signal);
		if (!reply.ok) return { outcome: "failed", error: reply.error };
		return { outcome: "ok", state, items: reply.value };
	} catch (cause) {
		// Fixed message (F-5, review round 1): a thrown connector error can
		// carry request URLs or provider detail, so it is never embedded.
		void cause;
		return { outcome: "failed", error: { kind: "network", message: "claude-mem recall: connector threw" } };
	}
}

/** One capture request, discriminated by the provider tool it maps to. */
export type ClaudeMemCaptureInput =
	| { kind: "observation"; observations: readonly Record<string, unknown>[] }
	| { kind: "summary"; summary: Record<string, unknown> }
	| { kind: "memory"; memory: Record<string, unknown> }
	| { kind: "session"; session: Record<string, unknown> };

/** The provider tool a capture kind maps to, and the provenance kind its receipt/would-write carries. */
export function captureToolOf(input: ClaudeMemCaptureInput): { tool: string; provenanceKind: ClaudeMemProvenance["kind"] } {
	switch (input.kind) {
		case "observation":
			return { tool: "save_observations", provenanceKind: "observation" };
		case "summary":
			return { tool: "save_session_summary", provenanceKind: "summary" };
		case "memory":
			return { tool: "save_memory", provenanceKind: "observation" };
		case "session":
			return { tool: "session_start", provenanceKind: "session" };
	}
}

/** The payload that would be (or was) sent for one capture input, in the provider's argument shape. */
export function capturePayloadOf(input: ClaudeMemCaptureInput): unknown {
	switch (input.kind) {
		case "observation":
			return { observations: input.observations };
		case "summary":
			return input.summary;
		case "memory":
			return input.memory;
		case "session":
			return input.session;
	}
}

export type ClaudeMemCaptureOutcome =
	| { outcome: "refused"; error: ClaudeMemGuardError }
	| {
			outcome: "mirrored";
			state: "SHADOW";
			/** What would be sent, with provenance — recorded, NOT sent. The connector was never called. */
			would_write: { tool: string; payload: unknown; provenance: { plane: "claude-mem"; kind: ClaudeMemProvenance["kind"] } };
	  }
	| { outcome: "sent"; state: "ENFORCE"; receipt: ClaudeMemReceipt }
	| { outcome: "failed"; state: "ENFORCE"; error: ClaudeMemError };

/**
 * Capture through the guard, with the shadow semantics in the module header:
 * `SHADOW` mirrors (records the would-write, calls nothing), `ENFORCE` sends
 * through the connector, every other state refuses before any call. The
 * mirrored payload is the caller's record as given; the connector's own
 * sanitization (W2) applies on the `ENFORCE` path before anything leaves.
 * Never throws.
 */
export async function captureClaudeMem(connector: ClaudeMemConnector, state: ClaudeMemLifecycleState, input: ClaudeMemCaptureInput): Promise<ClaudeMemCaptureOutcome> {
	const allowed = guardClaudeMemCapture(state);
	if (!allowed.ok) return { outcome: "refused", error: allowed.error };
	const { tool, provenanceKind } = captureToolOf(input);
	if (state === "SHADOW") {
		return {
			outcome: "mirrored",
			state,
			would_write: { tool, payload: capturePayloadOf(input), provenance: { plane: "claude-mem", kind: provenanceKind } },
		};
	}
	try {
		const reply =
			input.kind === "observation"
				? await connector.saveObservations(input.observations)
				: input.kind === "summary"
					? await connector.saveSessionSummary(input.summary)
					: input.kind === "memory"
						? await connector.saveMemory(input.memory)
						: await connector.sessionStart(input.session);
		if (!reply.ok) return { outcome: "failed", state: "ENFORCE", error: reply.error };
		return { outcome: "sent", state: "ENFORCE", receipt: reply.value };
	} catch (cause) {
		void cause;
		return { outcome: "failed", state: "ENFORCE", error: { kind: "network", message: "claude-mem capture: connector threw" } };
	}
}
