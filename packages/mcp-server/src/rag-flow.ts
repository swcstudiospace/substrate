/**
 * The RAG flows both doors run: the MCP tools in `mcp.ts` and the REST routes in `server.ts`. Each door keeps its own
 * gate, validation, audit and reply rendering; admission, retry, fallback, breaker reports and the replay cache live
 * here. Where the doors report different reason strings, the door passes them in.
 */
import type { RagMachineSettings, SubstrateConfig } from "./config.ts";
import { primaryDidNotServe } from "./docs-search.ts";
import { LIGHTRAG_CIRCUIT_OPEN, type LightragQueryMode } from "./planes/lightrag.ts";
import { LiveSessionBoundaryError } from "./planning/steering-tools.ts";
import {
	augmentRagQuery,
	getCachedRagResult,
	hindsightRagFallback,
	ingestRefusalIsGate,
	lightragReplayKey,
	ragGraphCounts,
	ragMachine,
	setCachedRagResult,
} from "./rag-machine.ts";
import { ragRetryDelay } from "./rag-retry.ts";
import type { Substrate } from "./service.ts";
import type { PlanningGraphRelation, RagLightragResult, Surface } from "./types.ts";

type SearchDocsReply = Awaited<ReturnType<Substrate["searchDocs"]>>;

/**
 * One docs search reported into the RAG machine. Admission is as for a LightRAG query: after the cooldown one search is
 * the half-open probe and leaves ERROR through STEERING and CONTEXT_REFRESH. A refused search runs but reports nothing,
 * so it cannot clear ERROR or disturb a probe in flight. A live (private) search is served without admission, and a
 * live boundary denial is rethrown without touching the shared machine.
 */
export async function searchThroughRag<T>(options: {
	settings: RagMachineSettings;
	backend: SubstrateConfig["docsBackend"];
	live: boolean;
	reasons: { probeSteer: string; steer: string; retrieve: string };
	/** Whether a live search refreshes the machine once its reply is in. */
	refreshAfterLiveReply: boolean;
	degradedReason: (reply: SearchDocsReply) => string;
	failedReason: string;
	search: (probe: boolean, cooling: boolean) => Promise<SearchDocsReply>;
	/** Renders the reply; it runs inside the attempt, so a render that throws is counted as a failure. */
	respond: (reply: SearchDocsReply) => T;
}): Promise<T> {
	const { settings, live, reasons } = options;
	const admission = live ? "serve" : ragMachine.admitQuery(settings.halfOpenMs);
	const report = { probe: admission === "probe" };
	try {
		if (admission === "probe") {
			ragMachine.transition("STEERING", reasons.probeSteer);
			ragMachine.transition("CONTEXT_REFRESH", reasons.retrieve);
		} else if (admission === "serve" && !live) {
			ragMachine.enterRefresh(reasons.steer, reasons.retrieve);
		}
		const reply = await options.search(admission === "probe", admission === "refuse");
		if (admission !== "refuse") {
			if (live && options.refreshAfterLiveReply) ragMachine.enterRefresh(reasons.steer, reasons.retrieve);
			if (primaryDidNotServe(reply, options.backend)) ragMachine.recordFailure(settings, options.degradedReason(reply), report);
			else ragMachine.recordSuccess("docs_search:served", report);
		}
		return options.respond(reply);
	} catch (cause) {
		if (!(cause instanceof LiveSessionBoundaryError) && admission !== "refuse") ragMachine.recordFailure(settings, options.failedReason, report);
		throw cause;
	} finally {
		if (admission === "probe") ragMachine.settleProbe();
	}
}

/**
 * One docs ingest reported into the same machine as search, so the RAG replacement stays observable. The outcome is
 * unchanged; only transitions are reported.
 */
export async function ingestThroughRag(
	settings: RagMachineSettings,
	reasons: { steer: string; upload: string },
	ingest: () => ReturnType<Substrate["ingestDocs"]>,
): ReturnType<Substrate["ingestDocs"]> {
	ragMachine.enterRefresh(reasons.steer, reasons.upload);
	const outcome = await ingest();
	if (outcome.ok) {
		ragMachine.recordSuccess("docs_ingest:served");
	} else if (!ingestRefusalIsGate(outcome.reason)) {
		// A refused request never reached the plane, so it says nothing about the plane's health. A request that
		// throws is a bad request, not a plane outcome, so it is not counted either.
		ragMachine.recordFailure(settings, `docs_ingest: ${outcome.reason}`);
	}
	return outcome;
}

/**
 * One LightRAG query (SPE-19388, the SPE-19384 RAG replacement): replay cache, breaker admission, retry and Hindsight
 * fallback. The caller has already passed its door's gate.
 */
export async function queryLightragThroughRag(
	substrate: Substrate,
	callerSurface: Surface | null,
	config: Pick<SubstrateConfig, "ragMachine" | "docsBackend" | "lightrag">,
	request: {
		question: string;
		mode?: LightragQueryMode;
		topK?: number;
		entities: readonly string[];
		relations: readonly PlanningGraphRelation[];
	},
	idempotencyKey?: string,
): Promise<RagLightragResult> {
	const settings = config.ragMachine;
	const backend = config.docsBackend;
	const { question, mode, topK, entities, relations } = request;
	const key = lightragReplayKey(callerSurface, request, idempotencyKey);
	const replayed = getCachedRagResult(key);
	if (replayed !== undefined) {
		process.stderr.write(
			`${JSON.stringify({ source: "substrate", event: "rag-state", from: replayed.state.state, to: replayed.state.state, reason: "idempotent-replay", duplicate: true })}\n`,
		);
		return replayed;
	}
	const fallback = async (cause: string): Promise<RagLightragResult> => {
		const degraded = await hindsightRagFallback(substrate, callerSurface, question, entities, relations, cause);
		setCachedRagResult(key, degraded);
		return degraded;
	};
	const admission = ragMachine.admitQuery(settings.halfOpenMs);
	if (admission === "refuse") return fallback("rag breaker open");
	const report = { probe: admission === "probe" };
	// A probe's attempt ends here, whatever it found: until then no other query reaches the plane.
	try {
		ragMachine.transition("STEERING", `lightrag_query:${backend}`);
		const lightrag = config.lightrag;
		if (!substrate.docsBackendReady()) {
			ragMachine.transition("CONTEXT_REFRESH", "lightrag_query:unconfigured");
			return await fallback("lightrag-not-configured");
		}
		const augmented = augmentRagQuery(question, entities, relations);
		ragMachine.transition("CONTEXT_REFRESH", "lightrag_query:retrieve");
		let lastReason = "lightrag unreachable";
		for (let attempt = 0; attempt <= settings.maxRetries; attempt += 1) {
			if (attempt > 0) await ragRetryDelay(settings.retryBaseMs, attempt);
			const answered = await substrate.lightragQuery(lightrag, { question: augmented, ...(mode !== undefined ? { mode } : {}), ...(topK !== undefined ? { topK } : {}) });
			if (answered.ok) {
				const state = ragMachine.recordSuccess("lightrag_query:served", report);
				const result: RagLightragResult = {
					backend,
					chunks: answered.chunks,
					graph: ragGraphCounts(answered.chunks, entities, relations),
					state,
					degraded: answered.partial !== undefined,
					...(answered.partial === undefined ? {} : { reason: answered.partial }),
				};
				// A partial answer is not kept for replay: the next call may have the whole ranking.
				if (answered.partial === undefined) setCachedRagResult(key, result);
				return result;
			}
			lastReason = answered.reason;
			// An open plane breaker refused the call without reaching LightRAG: another attempt would be refused too, so it is not retried.
			// A call that consumed the whole query budget is not retried either: the budget already priced one cold graph query.
			if (answered.reason === LIGHTRAG_CIRCUIT_OPEN || answered.timedOut === true) break;
		}
		ragMachine.recordFailure(settings, `lightrag_query: ${lastReason}`, report);
		return await fallback(lastReason);
	} finally {
		if (admission === "probe") ragMachine.settleProbe();
	}
}
