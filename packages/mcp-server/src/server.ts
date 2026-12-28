/**
 * HTTP surface for substrate-mcp.
 *
 *   POST /mcp           MCP over streamable HTTP, for agents
 *   POST /brief         the same briefing as plain text, for hooks
 *   POST /events        append an event, for hooks
 *   POST /events/query  read a window of the ledger
 *   GET  /events/stream replay the ledger as Server-Sent Events, loopback only
 *   POST /memory        write a memory entry through the governance gate
 *   POST /skills/propose propose a skill as a reviewable PR on the skills library
 *   POST /skills/approve approve, decline or retire a skill pull request in the skills registry, operators only
 *   GET  /skills        the skills registry: approved skills by default, `?state=` for the rest (operators only)
 *   POST /verify        recompute a graph's hash chain
 *   POST /evidence      the per-graph evidence bundle, as JSON or HTML
 *   GET  /healthz       store reachability, whether events can actually be written, each plane's breaker, and the ledger jobs' coverage
 *   GET  /metrics       the OTLP metric snapshot this process holds (counters, histograms, registry gauges), plus the labelled docs gauges
 *   GET  /slo           the SLO verdicts computed from it, plus burn and per-plane availability
 *   GET  /slo/history   the durable metrics history behind /slo (uplift-4 S6), metered as a `read`, off unless the history is on
 *   GET  /livez         process liveness for the systemd watchdog: uptime and event-loop lag, no store I/O, local peers only
 *
 * Hooks get REST because a hook process cannot call an MCP tool — it has no
 * client. Both paths run the same service code.
 *
 * Every request is one server span and one latency observation, and every tool call
 * passes the MCP audit gate *before* it is dispatched — see `observe.ts`. That holds
 * for both transports: every route that reaches the service goes through `auditedRest`
 * under the same tool name and the same audit mode its MCP equivalent has, and a
 * fail-closed route whose record the chain refuses is answered 503 rather than served.
 * Only `/healthz`, `/metrics`, `/slo`, `/slo/history` and `/livez` are exempt, and no agent action is behind them.
 * `/slo/history` is served beside `/slo` under the same bearer rule (a token, unless `SUBSTRATE_ALLOW_ANONYMOUS=1`)
 * and is admission-metered as a `read` (`ROUTE_CLASSES`). `/livez` is also answered before the bearer check, to a peer that is this host only.
 *
 * Since uplift-3 N3 every other request also passes the admission budget of its
 * bearer's surface — after the 401, before the handler and before the audit —
 * so one surface's storm cannot spend another's brief budget. See `admission.ts`.
 */
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport, TransportSendOptions } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage, MessageExtraInfo } from "@modelcontextprotocol/sdk/types.js";
import { randomBytes, randomUUID } from "node:crypto";
import { alertRoute, viewRoute } from "./superset/routes.ts";
import { BASIC_CHALLENGE, effectiveAuthorization, isSupersetWebhook, offersBrowserSignIn, SUPERSET_WEBHOOK_SURFACE } from "./superset/sign-in.ts";
import { withProvenanceExport } from "./recall-provenance-export.ts";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import { auditMode } from "@substrate/audit";
import { MAX_NEARDUP_ITEMS, MAX_NEARDUP_TEXT_CHARS } from "@substrate/corpus";
import {
	classifyEventRefusal,
	evaluateAdmissionSlo,
	evaluateDocsFreshnessSlo,
	evaluateErrorBurnFromSnapshot,
	type ErrorBurnResult,
	type EventRefusalReason,
	FORECAST_HORIZON_MS,
	FORECAST_STEP_S,
	FORECAST_WINDOW,
	type ForecastDirection,
	forecastHistoryOff,
	type ForecastRow,
	forecastRow,
	loadBurnThresholds,
	runInSpanScope,
	safeCorrelationId,
} from "@substrate/observability";
import {
	anonymousBridge,
	isOperatorFor,
	operatorScopeFor,
	surfaceForToken,
	tokenedSurfaces,
	unmappedBearer,
	type SubstrateConfig,
} from "./config.ts";
import { primaryDidNotServe } from "./docs-search.ts";
import { startedFabricViewCache, resolveFabricAuth } from "./fabric-auth.ts";
import { Admission, admitBatch, budgetBody, budgetRefusal, isRefusal, LONG_POLL_RETRY_AFTER_S, longPollBody, LongPollSlots, routeClass, type AdmissionVerdict } from "./admission.ts";
import type { SteeringAcknowledgeReply } from "./planning/steering-delivery.ts";
import { LeaseExpirySweeper, loadLeaseReapSettings } from "./lease-sweeper.ts";
import { parseAcknowledgeBody, parseDirectivesQuery, parseQueueBody, parseSessionsQuery, parseWaitQuery, restDirective, steeringHttpStatus, steeringRetryAfterS, SteeringReadUnavailableError } from "./planning/steering-rest.ts";
import { acknowledgeSteeringWithState, DOCS_SEARCH_INPUT, LIVE_SESSION_TARGET_INPUT, LIVE_SESSION_UPDATE_INPUT, LiveSessionBoundaryError, queueSteering, type LiveCallFailure, type PreparedLiveDispatch, type SteeringWriteResult } from "./planning/steering-tools.ts";
import { z, ZodError } from "zod";
import { parseSessionContextArgs, SESSION_CONTEXT_DISABLED, SESSION_CONTEXT_DISABLED_MESSAGE } from "./session-context.ts";
import type { EventBus } from "./event-bus.ts";
import { buildAgentCard, isKnownCardSurface } from "./agent-card.ts";
import { parseBriefProfile } from "./brief-profile.ts";
import { syncLagSeconds } from "./corpus/sync-event.ts";
import { freshnessGauges } from "./docs-freshness.ts";
import { scanIngestPages, readSkillsCheckoutPages, skillsCheckoutRoots, type IngestPage } from "./docs-ingest.ts";
import { formatDrift } from "./drift.ts";
import { IdempotencyRefusal, InvalidEventError } from "./event.ts";
import { checkoutHead } from "./git.ts";
import { emitWithLoopFanout, loopFanoutStubWriters } from "./loop-fanout-wire.ts";
import type { CursorPosition, GreptimeClient } from "./greptime.ts";
import { InvalidHandoffError } from "./handoff.ts";
import {
	attributedSurface,
	augmentRagQuery,
	createMcpServer,
	getCachedRagResult,
	hindsightRagFallback,
	ingestRefusalIsGate,
	lightragReplayKey,
	ragGraphCounts,
	ragMachine,
	setCachedRagResult,
	surfaceClaimRefusal,
	type McpCaller,
	withLightragNotice,
} from "./mcp.ts";
import { isLightragQueryMode, LIGHTRAG_CIRCUIT_OPEN } from "./planes/lightrag.ts";
import {
	auditRefusal,
	auditToolCalls,
	measureToolDispatch,
	buildGraphEvidence,
	normalizeRoute,
	renderEvidenceHtml,
	startRequestSpan,
	toolCallsIn,
	type Observability,
} from "./observe.ts";
import { MetricHistoryMemo, bucketedValues, metricHistoryAnswer } from "./metrics-history.ts";
import { registeredClients } from "./client-registry.ts";
import { redact } from "./redact.ts";
import { restDeclaration, toolDeclaration } from "./route-policy.ts";
// insights:begin
import { insightIdOf } from "./insights/route.ts";
import { insightIndexResponse, insightResponse } from "./insights/serve.ts";
// insights:end
import { refusalDigest } from "./repo-scope.ts";
import { BRIEF_TRACE_HEADER, BRIEF_TRACE_PAST_HEADER, chainBriefTrace } from "./brief.ts";
import { LIVE_BRIEF_INPUT, type DeadLetterListResult, type Substrate } from "./service.ts";
import {
	isProposalBatch,
	proposalBatchProblem,
	proposalBatchSizeProblem,
	proposalBodyProblem,
	proposalBodySizeProblem,
	proposalFailure,
	toProposalRequest,
	toProposalRequests,
	toProposalShared,
} from "./skills/request.ts";
import { PROPOSE_BATCH_MAX } from "./skills/propose.ts";
import { approvalBodyProblem, approvalFailure, toApprovalRequest } from "./skills/registry.ts";
import { EVENT_KINDS, isGuestSurface, SURFACES, type Surface } from "./types.ts";
import { guestMcpRefusal, guestRouteRefusal } from "./guest-tenants.ts";
import { parseClaimsQuery } from "./worktree-claims.ts";
import { parseWorktreeListQuery, validateWorktreeReport, WORKTREE_REPORT_MAX_BYTES } from "./worktree-registry.ts";
import { isLocalPeer, livezBody, LoopLagMonitor } from "./watchdog.ts";
import { ragRetryDelay } from "./rag-retry.ts";
import { reservedEmitRefusal } from "./reserved-actions.ts";

/** One hour. Anonymous callers are logged once per window, not once per request. */
const ANONYMOUS_LOG_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Routes an anonymous caller can hit. Anything else folds through `normalizeRoute`,
 * so a scanner cannot mint a series per path on this counter either.
 */
const ANONYMOUS_ROUTES = new Set([
	"/.well-known/agent-card.json",
	"/brief",
	"/events",
	"/events/query",
	"/memory",
	"/handoff",
	"/drift",
	"/verify",
	"/healthz",
	"/mcp",
	"/metrics",
	"/slo",
	"/evidence",
	"/slo/history",
	"/livez",
]);

function anonymousRoute(pathname: string): string {
	return ANONYMOUS_ROUTES.has(pathname) ? pathname : normalizeRoute(pathname);
}

/** A claimed surface, bounded: a known surface, `none`, or `unrecognised`. */
function boundClaim(value: unknown): string {
	if (typeof value !== "string" || value.length === 0) return "none";
	return (SURFACES as readonly string[]).includes(value) ? value : "unrecognised";
}

/** The surface a body tried to name, including an MCP tool argument. Null when it named none. */
function findClaim(body: unknown): string | null {
	if (!body || typeof body !== "object") return null;
	const record = body as Record<string, unknown>;
	if ("surface" in record) return boundClaim(record.surface);
	const params = record.params;
	if (!params || typeof params !== "object") return null;
	const args = (params as { arguments?: unknown }).arguments;
	if (!args || typeof args !== "object" || !("surface" in args)) return null;
	return boundClaim((args as { surface: unknown }).surface);
}

/**
 * What a refused event looked like, bounded so the log line carries no payload: a known
 * surface or kind verbatim, an unknown one as `unrecognised:<name>` only when the name is a
 * short slug (so the sender can be found), and `invalid` otherwise.
 */
export function refusalShape(body: unknown): { surface: string; kind: string } {
	const record = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
	const bound = (value: unknown, known: readonly string[]): string => {
		if (typeof value !== "string" || value.length === 0) return "none";
		if (known.includes(value)) return value;
		return /^[a-z0-9][a-z0-9._-]{0,39}$/.test(value) ? `unrecognised:${value}` : "unrecognised:invalid";
	};
	return { surface: bound(record.surface, SURFACES), kind: bound(record.kind, EVENT_KINDS) };
}

function rememberClaim(claim: { surface: string }, body: unknown): void {
	const found = findClaim(body);
	if (found !== null) claim.surface = found;
}

/**
 * One stderr line per hour naming which routes and surfaces still arrive without a token.
 *
 * The counts themselves are in `/metrics` immediately. The line is the thing an
 * operator grepping the unit log sees without scraping, and it carries no payload.
 */
export class AnonymousCallerLog {
	private readonly counts = new Map<string, number>();
	private windowStart: number;
	private readonly intervalMs: number;
	private readonly now: () => number;
	private readonly write: (line: string) => void;
	private readonly label: string;
	private timer: ReturnType<typeof setInterval> | null = null;

	constructor(intervalMs?: number, now?: () => number, write?: (line: string) => void, label = "anonymous callers") {
		this.label = label;
		this.intervalMs = intervalMs ?? ANONYMOUS_LOG_INTERVAL_MS;
		this.now = now ?? Date.now;
		this.write = write ?? ((line) => process.stderr.write(line));
		this.windowStart = this.now();
	}

	/** Flush on the hour even when no later request arrives to notice it. */
	start(): void {
		if (this.timer) return;
		this.timer = setInterval(() => {
			if (this.counts.size > 0 && this.now() - this.windowStart >= this.intervalMs) this.flush();
		}, this.intervalMs);
		this.timer.unref?.();
	}

	/** Drop the timer and write whatever this window still holds. */
	stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		this.flush();
	}

	record(route: string, claimedSurface: string): void {
		this.recordKey(`${route} claimed=${claimedSurface}`);
	}

	/** Write the window if it is over. Called on every request so a quiet route still flushes. */
	tick(): void {
		if (this.counts.size > 0 && this.now() - this.windowStart >= this.intervalMs) this.flush();
	}

	/** Count one occurrence of an already-bounded key. */
	recordKey(key: string): void {
		// A flood of distinct keys must not grow the map without limit.
		if (!this.counts.has(key) && this.counts.size >= MAX_LOG_KEYS) key = "other";
		this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
		if (this.now() - this.windowStart >= this.intervalMs) this.flush();
	}

	flush(): void {
		if (this.counts.size > 0) {
			const parts = [...this.counts.entries()]
				.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
				.map(([key, count]) => `${key} ${count}`)
				.join(", ");
			this.write(`[substrate] ${this.label}: ${parts}\n`);
		}
		this.counts.clear();
		this.windowStart = this.now();
	}
}

export interface HttpServerOptions {
	now?: () => number;
	anonymousLog?: (line: string) => void;
	anonymousIntervalMs?: number;
	/** Lease reap interval in ms; production uses `SUBSTRATE_LEASE_REAP_INTERVAL_MS`. `0` disables the sweeper. */
	leaseReapIntervalMs?: number;
	/** Where the hourly refused-event line goes. Defaults to stderr. */
	refusalLog?: (line: string) => void;
	/** `/events/stream` poll interval; production uses `STREAM_POLL_MS`. */
	streamPollMs?: number;
	/** `/events/stream` idle close; production uses `STREAM_IDLE_MS`. */
	streamIdleMs?: number;
	/** `/events/stream` slow-consumer cap; production uses `STREAM_MAX_BACKLOG_BYTES`. */
	streamMaxBacklogBytes?: number;
	/** Directory the merge-trigger's local docs ingest scans; production runs from the repo root. */
	docsIngestBaseDir?: string;
}

/** Distinct keys one hourly line may hold before the rest are counted as `other`. */
const MAX_LOG_KEYS = 50;

const MAX_BODY_BYTES = 1_000_000;

/**
 * Room for the documented ingest call cap (5 MB of pages plus JSON
 * overhead). `/docs/ingest` and `/mcp` read with this; every other route
 * keeps the 1 MB cap. The MCP door serves loopback callers and the buffer
 * is transient, so the wider cap buys ingest without opening a new
 * amplification path.
 */
const DOCS_MAX_BODY_BYTES = 6_000_000;
/** A reconcile request is `{protocol, execute}`; a body past this is not one. */
const RECONCILE_MAX_BODY_BYTES = 4096;

/**
 * `POST /corpus/neardup` carries up to 1000 excerpts of 4000 characters. Four bytes per character covers any UTF-8 text with the
 * usual JSON escapes; the room beyond that is each item's repo, path and member names. A larger body is refused 413.
 */
const NEARDUP_MAX_BODY_BYTES = MAX_NEARDUP_ITEMS * (MAX_NEARDUP_TEXT_CHARS * 4 + 2_500);

/** How long a request may take to arrive: its headers, then the whole request. Bounds a slow client, not a response. */
const HEADERS_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 120_000;

/** One stderr line for a caught cause: redacted, stripped of every control character (C0, DEL/C1 and the Unicode line separators, not just CR/LF, so an upstream message cannot rewrite the terminal line) and capped, so it can neither forge log lines nor grow the log without bound. Exported for the plane-error redaction regression test. */
export function stderrCause(cause: unknown): string {
	// C0, DEL and C1 controls and the Unicode line and paragraph separators, so untrusted error text stays on one line.
	return redact(String(cause)).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").slice(0, 200);
}

/** Hostnames a loopback caller uses. The bound port is checked beside them. */
const LOOPBACK_HOSTNAMES: Record<string, true> = { "127.0.0.1": true, localhost: true, "[::1]": true };

/** POST routes whose body is parsed as JSON. Any other media type is refused with 415. */
const JSON_BODY_ROUTES: Record<string, true> = {
	"/evidence": true,
	"/superset/alert": true,
	"/brief": true,
	"/events": true,
	"/events/query": true,
	"/memory": true,
	"/memory/recall": true,
	"/handoff": true,
	"/drift": true,
	"/verify": true,
	"/docs/search": true,
	"/docs/ingest": true,
	"/docs/merge-trigger": true,
	"/docs/feedback": true,
	"/corpus/reflect": true,
	"/skills/propose": true,
	"/skills/approve": true,
	"/steering/queue": true,
	"/steering/acknowledge": true,
	"/steering/sessions": true,
	"/steering/sessions/heartbeat": true,
	"/steering/sessions/close": true,
	"/worktrees/report": true,
	"/corpus/neardup": true,
	"/cross-repo/fanout": true,
	"/cross-repo/compensate": true,
	"/mcp": true,
};

/**
 * A body over the route's cap. Final for that body: every route answers it 413.
 */
export class BodyTooLargeError extends Error {
	constructor() {
		super("request body too large");
		this.name = "BodyTooLargeError";
	}
}

/** Why an anonymous proposal is refused, even on a run that allows anonymous callers. */
const PROPOSAL_NEEDS_SURFACE = "skills_propose needs an authenticated surface; nothing was proposed";
/** Why an anonymous approval is refused, even on a run that allows anonymous callers. */
const APPROVAL_NEEDS_SURFACE = "skills_approve needs an authenticated surface; nothing was changed";
/** Why a non-operator approval is refused: the same words the service uses. */
const APPROVAL_NEEDS_OPERATOR = "skills_approve needs an operator token; nothing was changed";
/** Why an anonymous cross-repository call is refused, even on a run that allows anonymous callers. Nothing is read or changed. */
const CROSS_REPO_NEEDS_SURFACE = "cross-repo operations need an authenticated surface; nothing was changed";
/** Why an anonymous compensation is refused, even on a run that allows anonymous callers. */
const COMPENSATE_NEEDS_SURFACE = "cross_repo_compensate needs an authenticated surface; nothing was changed";
/** Why a non-operator compensation is refused: compensating a stored operation is an operator's decision. */
const COMPENSATE_NEEDS_OPERATOR = "cross_repo_compensate needs an operator token; nothing was changed";
/** Why an anonymous dead-letter read or replay is refused, even on a run that allows anonymous callers. */
const DEAD_LETTER_NEEDS_SURFACE = "events_dead_letter needs an authenticated surface; nothing was read or changed";
/** Why a non-operator dead-letter read or replay is refused: the records are another session's content, and a replay writes to the ledger. */
const DEAD_LETTER_NEEDS_OPERATOR = "events_dead_letter needs an operator token; nothing was read or changed";
/** Why an anonymous registry read is refused, even on a run that allows anonymous callers. */
const LIST_NEEDS_SURFACE = "skills_list needs an authenticated surface";
/** Why an anonymous ingest is refused, even on a run that allows anonymous callers. */
const INGEST_NEEDS_SURFACE = "docs_ingest needs an authenticated surface; nothing was ingested";
/** Why a non-operator ingest is refused: a page overwrites a shared corpus every agent reads. */
const INGEST_NEEDS_OPERATOR = "docs_ingest needs an operator token; nothing was ingested";
/** Why an anonymous corpus request is refused, even on a run that allows anonymous callers. */
const CORPUS_NEEDS_SURFACE = "the corpus needs an authenticated surface; nothing was read or changed";

/** How many items the named member of a request body holds, for an audit record that must not carry the items. */
function listLength(body: unknown, member: string): number {
	if (body === null || typeof body !== "object" || Array.isArray(body)) return 0;
	const list: unknown = (body as Record<string, unknown>)[member];
	return Array.isArray(list) ? list.length : 0;
}

/** A string member of a request body cut to 200 characters for an audit record, or an empty string when it is not one. */
function stringMember(body: unknown, member: string): string {
	if (body === null || typeof body !== "object" || Array.isArray(body)) return "";
	const value: unknown = (body as Record<string, unknown>)[member];
	return typeof value === "string" ? value.slice(0, 200) : "";
}
/** Why an anonymous merge-trigger is refused, even on a run that allows anonymous callers. */
const MERGE_TRIGGER_NEEDS_SURFACE = "docs merge-trigger needs an authenticated surface; nothing was refreshed";
/** Why an anonymous call to a steering route is refused, even on a run that allows anonymous callers. */
const STEERING_NEEDS_SURFACE = "the steering routes need an authenticated surface";
/** Why an anonymous session-context read is refused, even on a run that allows anonymous callers. */
const SESSION_CONTEXT_NEEDS_SURFACE = "session_context needs an authenticated surface";
/** Why an anonymous worktree report is refused, even on a run that allows anonymous callers. */
const WORKTREE_REPORT_NEEDS_SURFACE = "worktree report needs an authenticated surface; nothing was stored";
/** Why an anonymous claims read is refused: it names the sessions holding a graph's nodes. */
const WORKTREE_CLAIMS_NEEDS_SURFACE = "worktree claims need an authenticated surface";
/** Why an anonymous handoff replay is refused: the packets name who handed what to whom. */
const HANDOFFS_NEEDS_SURFACE = "handoff replay needs an authenticated surface";
/** The dataset a post-merge hook triggers when the body names none (DOCS-03's own repo row). */
const MERGE_TRIGGER_DATASET = "agent-substrate";

/**
 * A dataset's local checkout (phase 42): where its refresh reads pages, and how. `roots` is read when the
 * job runs, so a checkout that cannot be read fails that job alone. `pages` reads the files under those
 * roots; `head`, when present, reads the checkout's HEAD commit, which the job must match before it ingests.
 */
interface LocalIngestSource {
	roots: () => Promise<readonly string[]>;
	pages: (roots: readonly string[]) => Promise<IngestPage[]>;
	head?: () => Promise<string | null>;
}

/**
 * The local checkout a dataset's refresh reads (D42-3), or undefined when this server holds none.
 * `agent-substrate` reads the directory the server runs from with `config.docsIngestRoots`, as it always
 * has. `agent-skills` reads the checkout named by `SUBSTRATE_AGENT_SKILLS_ROOT`, fail-closed on an
 * unreadable skill and checked against the checkout's HEAD. Any other dataset gets a truthful noop: the
 * other rows name checkouts this server does not hold, and a recorded version over documents that were
 * never ingested would only lie to search.
 */
function localIngestSource(dataset: string, config: SubstrateConfig, agentSubstrateBaseDir: string): LocalIngestSource | undefined {
	if (dataset === MERGE_TRIGGER_DATASET) {
		const substrateRoots = config.docsIngestRoots;
		return { roots: async () => substrateRoots, pages: (roots) => scanIngestPages(agentSubstrateBaseDir, roots) };
	}
	const skillsCheckout = config.agentSkillsRoot;
	if (dataset === "agent-skills" && skillsCheckout !== null) {
		return {
			roots: () => skillsCheckoutRoots(skillsCheckout),
			pages: (roots) => readSkillsCheckoutPages(skillsCheckout, roots),
			head: async () => checkoutHead(skillsCheckout),
		};
	}
	return undefined;
}

/** Why an anonymous stream is refused, even on a run that allows anonymous callers. */
const STREAM_NEEDS_SURFACE = "events stream needs an authenticated surface; nothing was streamed";

/*
 * The bounds of one `/events/stream` connection. Deliberately constants, not
 * configuration: a poll interval a config file can crank down is a ledger load it
 * can silently multiply, and the bounds exist so a stream never costs more than
 * the polling it replaces. Tests inject smaller values through `HttpServerOptions`.
 */

/** How often one connection polls the ledger for rows after its cursor. */
export const STREAM_POLL_MS = 500;
/** Close a connection that has delivered nothing for this long; the client reconnects with Last-Event-ID and resumes. */
export const STREAM_IDLE_MS = 5 * 60_000;
/** Rows one poll may deliver: the ledger is the buffer, so no connection reads past this per tick. */
export const STREAM_BATCH = 200;
/** Unflushed bytes past which a slow consumer is cut off instead of buffered without limit. */
export const STREAM_MAX_BACKLOG_BYTES = 1_000_000;

/**
 * The refusals a `/events/stream` connection is answered with before anything
 * opens, in the order they are checked. The 401 is the same door decision
 * `/docs/merge-trigger` makes: an unauthenticated caller is refused even on a run
 * that allows anonymous callers, because a stream is a standing read of the whole
 * trail and no bridge run should hand that to whoever can reach the port. Only
 * then the loopback check, for the same reason the merge-trigger is loopback-only.
 * Null when the connection may proceed.
 */
export function streamRefusal(
	surface: Surface | null,
	remoteAddress: string | undefined,
	headers: IncomingHttpHeaders = {},
): { status: number; error: string } | null {
	if (surface === null) return { status: 401, error: STREAM_NEEDS_SURFACE };
	if (!isLoopbackRemote(remoteAddress) || isProxied(headers)) {
		return { status: 403, error: "events stream is a loopback route; the caller is not loopback" };
	}
	return null;
}

/** Most `/events/stream` connections one surface may hold at once. */
export const STREAM_MAX_PER_SURFACE = 8;
/** Most `/events/stream` connections the server holds at once, over all surfaces. */
export const STREAM_MAX_TOTAL = 64;
/** `Retry-After` of a refused stream: a slot frees when a client leaves or idles out, which has no computed wait. */
const STREAM_RETRY_AFTER_S = 5;

/** The open-stream slots of one server: a cap per surface and one over all. */
export class StreamSlots {
	private readonly total = new LongPollSlots(STREAM_MAX_TOTAL);
	private readonly surfaces = new Map<Surface, LongPollSlots>();

	/** Takes one slot and returns its release (safe to call twice), or null when either cap is full. */
	acquire(surface: Surface): (() => void) | null {
		let own = this.surfaces.get(surface);
		if (own === undefined) {
			own = new LongPollSlots(STREAM_MAX_PER_SURFACE);
			this.surfaces.set(surface, own);
		}
		const releaseOwn = own.acquire();
		if (releaseOwn === null) return null;
		const releaseTotal = this.total.acquire();
		if (releaseTotal === null) {
			releaseOwn();
			return null;
		}
		return () => {
			releaseOwn();
			releaseTotal();
		};
	}
}

/** Set by the public nginx vhost only. Local clients never send it, so the anonymous bridge stays on loopback. */
export const PUBLIC_EDGE_HEADER = "x-substrate-edge";

/** Headers a reverse proxy or the public edge adds. Their presence means the socket peer is the proxy, not the caller. */
const PROXY_HEADERS = ["x-forwarded-for", "x-real-ip", "forwarded", PUBLIC_EDGE_HEADER] as const;

/** Whether the request was relayed, so a loopback `remoteAddress` says nothing about where the caller is. */
function isProxied(headers: IncomingHttpHeaders): boolean {
	return PROXY_HEADERS.some((name) => headers[name] !== undefined);
}

/**
 * A request that arrived through the public edge without a surface token.
 * `GET /healthz` stays open: it carries no lesson or session content.
 * Every other route needs a bearer even while `SUBSTRATE_ALLOW_ANONYMOUS=1`.
 */
export function publicEdgeNeedsBearer(
	edgeHeader: string | string[] | undefined,
	method: string | undefined,
	pathname: string,
	surface: Surface | null,
): boolean {
	const edge = Array.isArray(edgeHeader) ? edgeHeader[0] : edgeHeader;
	if (edge !== "public" || surface !== null) return false;
	return !((method ?? "GET") === "GET" && pathname === "/healthz");
}

/**
 * Whether the request arrived over the loopback interface.
 *
 * The whole 127/8 in every notation (`::ffff:`-mapped IPv6 included) plus
 * `::1` — the same loopback set `parseRedisUrl` refuses plaintext redis
 * outside of. Node writes IPv4 remotes as a dotted quad and IPv6 remotes
 * either bare or v4-mapped; a DNS name never appears in `remoteAddress`.
 */
export function isLoopbackRemote(remoteAddress: string | undefined): boolean {
	const address = (remoteAddress ?? "").toLowerCase().replace(/^::ffff:/, "");
	if (address === "::1") return true;
	const octets = address.split(".");
	return octets.length === 4 && octets[0] === "127" && octets.slice(1).every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255);
}

/** The configured public origin as a URL, or null when it does not parse. */
function parsePublicOrigin(value: string): URL | null {
	try {
		return new URL(value);
	} catch {
		return null;
	}
}

/**
 * Whether a Host header names this listener: loopback on the bound port, or the public origin's host.
 * Throws on a malformed authority, which the caller answers 400.
 */
function hostAllowed(hostHeader: string, boundPort: number, publicOrigin: URL | null): boolean {
	const authority = new URL(`http://${hostHeader}`);
	if (publicOrigin !== null && authority.host === publicOrigin.host) return true;
	return LOOPBACK_HOSTNAMES[authority.hostname] === true && Number(authority.port || "80") === boundPort;
}

/** Whether an Origin names the public origin or a loopback origin. `null`, junk and other hosts are refused. */
function originAllowed(origin: string, publicOrigin: URL | null): boolean {
	let parsed: URL;
	try {
		parsed = new URL(origin);
	} catch {
		return false;
	}
	if (publicOrigin !== null && parsed.origin === publicOrigin.origin) return true;
	return (parsed.protocol === "http:" || parsed.protocol === "https:") && LOOPBACK_HOSTNAMES[parsed.hostname] === true;
}

/**
 * The status `/healthz` answers with.
 *
 * A deployment that configured a ledger and cannot write to it is **not** healthy,
 * even while the brief still composes from the index: appends are fail-closed, so
 * every event is being dropped on the floor and a monitor watching only the status
 * code has to see that. Reporting it in the body alone would leave the one state
 * this hardening exists to catch looking like 200.
 *
 * A run with no `GREPTIME_URL` is a different thing — local dev, or a deployment
 * that deliberately has no ledger — and is judged on its remaining stores, as
 * before.
 */
export function healthStatus(
	health: { index: boolean; greptime: boolean; eventsWritable: boolean },
	ledgerConfigured: boolean,
): number {
	if (ledgerConfigured && !health.eventsWritable) return 503;
	return health.index || health.greptime ? 200 : 503;
}

/**
 * Who a memory write is attributed to, and therefore whose grants it gets.
 *
 * Only a token names a writer. `bodyWriter` is taken as a parameter so that
 * discarding it is a thing a test can assert rather than a line somebody has to
 * notice is missing.
 *
 * It used to be honoured on a deployment that configured no tokens, on the reasoning
 * that a local run has no token to beat. But "no tokens configured" is exactly the
 * state in which the 401 above is not applied, so that condition read: any anonymous
 * caller may name itself `hermes` and collect hermes's graph, repo and `agent:hermes`
 * grants. Default-deny that a request parameter defeats is not default-deny, and the
 * convenience is not worth the hole — `unknown` holds no grants, matches no wildcard,
 * and the denial's remedy says how to fix it.
 *
 * A local run that genuinely wants ungoverned memory says so out loud, with a grant
 * naming `unknown` in `SUBSTRATE_MEMORY_GRANTS` or a surface token in
 * `SUBSTRATE_TOKEN_<SURFACE>`.
 * Both are one line, and both leave a record of the decision.
 */
export function memoryWriter(surface: Surface | null, _bodyWriter: unknown): string {
	return surface ?? "unknown";
}

/**
 * The status code for a governed memory write.
 *
 * Only a write that was accepted *and* read back gets a 2xx a caller may rely on;
 * an accepted-but-unverified write is 202, the same "taken, not confirmed" this
 * server already uses for an event. The refusals are distinguishable without
 * parsing the body, because a hook that can only see the status code still has to
 * be able to tell "you may not" from "the index is down".
 */
export function memoryWriteStatus(result: { outcome: string; reason: string; verified_persisted: boolean }): number {
	switch (result.outcome) {
		case "accepted":
			return result.verified_persisted ? 200 : 202;
		case "conflict":
			return 409;
		case "quarantined":
			return 422;
		default:
			// A store that is missing or refusing is an outage, not a policy decision, and
			// a monitor must not read it as "this agent lacks permission".
			return result.reason.startsWith("store.") ? 503 : 403;
	}
}

async function readBody(req: IncomingMessage, maxBytes: number = MAX_BODY_BYTES): Promise<string> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += (chunk as Buffer).length;
		if (size > maxBytes) throw new BodyTooLargeError();
		chunks.push(chunk as Buffer);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function send(
	res: ServerResponse,
	status: number,
	body: string,
	contentType = "text/plain; charset=utf-8",
	headers: Record<string, string> = {},
): void {
	res.writeHead(status, { "content-type": contentType, ...headers });
	res.end(body);
}

/** `GET /healthz` as last computed, for pollers (uplift-2 R1). */
interface HealthMemo {
	status: number;
	body: Record<string, unknown>;
	/** Epoch ms when the body was computed. */
	at: number;
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
	send(res, status, JSON.stringify(value), "application/json");
}

/**
 * The refusal of an enforced budget: 429 for a spent bucket, 503 for a fail-closed class while the cache plane is open;
 * with an integer `Retry-After` and the bounded body from `admission.ts`. Sent before the handler and before the audit — a refused
 * request did nothing, so there is no action to record, only a decision to count.
 */
function sendBudgetRefusal(res: ServerResponse, verdict: AdmissionVerdict, body: unknown = budgetBody(verdict)): void {
	send(res, verdict.decision === "refused" ? 503 : 429, JSON.stringify(body), "application/json", { "retry-after": String(verdict.retryAfterS) });
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/** The fields of a JSON request body. A scalar has none; malformed JSON is the 400 and `null` the 500 these routes have always answered. */
function bodyFields(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	if (parsed === null) throw new TypeError("request body is null");
	return isObject(parsed) ? parsed : {};
}

/** A surface named in a request body. Only ever trusted on an unauthenticated run. */
function bodySurface(body: Record<string, unknown>): Surface | null {
	return typeof body.surface === "string" ? (body.surface as Surface) : null;
}

/**
 * Audit a REST route the same way the MCP gate audits a tool call, and report a denial.
 *
 * Both transports are covered on purpose. If MCP tool calls were audited and the
 * equivalent REST route were not, `/events` would be an unaudited door to the same
 * action — the exact shape of hole the store lock exists to close, and one a hook
 * would walk through by design, since a hook cannot call an MCP tool.
 *
 * **The denial is returned, not swallowed.** This used to discard it, which made every
 * REST route effectively fail-open whatever its tool's audit mode said: an unwritable
 * audit file refused MCP `memory_write` and let the same write through `POST /memory`,
 * so the fail-closed policy had a door beside it that was always unlocked. `auditedRest`
 * is the wrapper every route goes through, so honouring it is not a line a future route
 * has to remember.
 *
 * `/healthz`, `/metrics`, `/slo`, `/slo/history` and `/livez` are not audited: they are monitoring traffic, no
 * agent action is behind them, and a trail dominated by a Prometheus scrape is a
 * trail nobody reads.
 */
async function auditRest(
	observability: Observability,
	surface: Surface | null,
	tool: string,
	body: Record<string, unknown>,
): Promise<string | null> {
	const outcome = await auditToolCalls(observability, surface, [{ id: null, tool, args: body }], "rest").catch(
		(cause: unknown) => {
			// `auditToolCalls` turns an `AuditUnavailableError` into a denial itself, so
			// reaching here means something else threw — a body that overflows the argument
			// encoder, say, which a caller can produce with deep enough nesting inside the
			// body-size limit.
			//
			// **The tool's mode still decides.** Denying unconditionally made a fault in the
			// audit path able to refuse `/brief`, which is fail-open precisely so that the
			// substrate cannot fail an agent's turn — the audit becoming a new way to lose a
			// brief is the thing the mode exists to prevent. A fail-closed route is refused,
			// because there the unrecorded write is the worse outcome; a fail-open route is
			// served, with the fault on stderr where an operator sees it.
			process.stderr.write(`[substrate] audit of ${tool} failed unexpectedly: ${stderrCause(cause)}\n`);
			const refused = auditMode(tool) === "fail-closed";
			// The decision recorded is the decision taken. Counting a refused write as
			// `allowed` made the audit-failure metric disagree with what the caller was
			// answered, which is the one thing that metric exists to show.
			observability.instruments.recordAudit({ decision: refused ? "denied" : "allowed", written: false });
			return refused
				? { denials: new Map<string, string>([["null", `the MCP audit chain could not take the record for ${tool}`]]) }
				: { denials: new Map<string, string>() };
		},
	);
	return outcome.denials.get("null") ?? null;
}

/**
 * Audit a route, and answer the caller ourselves if the audit refuses.
 *
 * `true` means the handler may proceed. The 503 is deliberate: an audit sink that
 * cannot take the record is an outage of this substrate, not a permission decision
 * about the caller, and a hook reading only the status code must not learn "you may
 * not" from it. It matches the code `/events` already answers with when the ledger
 * will not take an append.
 */
async function auditedRest(
	res: ServerResponse,
	observability: Observability,
	surface: Surface | null,
	tool: string,
	body: Record<string, unknown>,
): Promise<boolean> {
	const denial = await auditRest(observability, surface, tool, body);
	if (denial === null) return true;
	sendJson(res, 503, { error: denial });
	return false;
}

/**
 * The shared opening of a steering route (phase 67): a bearer that names a surface, and steering switched on. Answers 401 or 404
 * itself and returns false when it refuses. The anonymous bridge does not reach these routes: a directive and a session list are
 * both about who is asking.
 */
function steeringRouteOpen(res: ServerResponse, substrate: Substrate, surface: Surface | null): boolean {
	if (surface === null) {
		sendJson(res, 401, { error: STEERING_NEEDS_SURFACE });
		return false;
	}
	if (!substrate.steering.enabled) {
		sendJson(res, 404, { error: "live steering is off (SUBSTRATE_PLANNING_STEERING)" });
		return false;
	}
	return true;
}

/** A steering write's typed result as the response: the tool's own reply body, with the status its refusal maps to and `Retry-After` when rate-limited. */
function sendSteeringResult(res: ServerResponse, result: SteeringWriteResult | SteeringAcknowledgeReply): void {
	const retryAfterS = steeringRetryAfterS(result);
	send(res, steeringHttpStatus(result), JSON.stringify(result), "application/json", retryAfterS === null ? {} : { "retry-after": String(retryAfterS) });
}
function sessionBindingOf(req: IncomingMessage): string | undefined {
	const value = req.headers["x-substrate-session-binding"];
	return typeof value === "string" ? (value.length <= 128 ? value : "invalid") : value === undefined ? undefined : "invalid";
}
/** A live batch that failed before any call ran, as its caller reads it: the arguments it could not parse, or an internal fault under its correlation id. */
type LiveBatchFault = { error: "invalid arguments"; problem: string } | { error: "internal error"; correlation_id: string };
function liveBatchRefusal(body: unknown, refusal: LiveCallFailure | LiveBatchFault): unknown {
	const elements = Array.isArray(body) ? body : [body];
	const replies = elements.flatMap((element: unknown) => {
		const message = element !== null && typeof element === "object" ? element as Record<string, unknown> : {};
		if (!Object.hasOwn(message, "id")) return [];
		const params = message.params !== null && typeof message.params === "object" ? message.params as Record<string, unknown> : {};
		const args = params.arguments !== null && typeof params.arguments === "object" ? params.arguments as Record<string, unknown> : {};
		const live = typeof params.name === "string" && (["docs_steering_session", "steering_session_heartbeat", "steering_session_close", "steering_queue", "steering_acknowledge", "steering_list"].includes(params.name) || (["docs_search", "memory_brief"].includes(params.name) && args.steering_session_id !== undefined));
		return [live
			? { jsonrpc: "2.0", id: message.id ?? null, result: { content: [{ type: "text", text: JSON.stringify(refusal, null, 2) }], isError: true } }
			: { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32000, message: "batch not dispatched", data: { code: "batch-not-dispatched" } } }];
	});
	return Array.isArray(body) ? replies : replies[0];
}

/**
 * Answers a live batch whose preparation or audit threw. A boundary refusal and an invalid argument list are tool errors the
 * caller can act on. Any other throw is a dependency failure: it is logged under a correlation id and answered the same way,
 * so the caller gets a reply rather than a crashed request.
 */
function sendLiveFault(res: ServerResponse, body: unknown, cause: unknown): void {
	if (cause instanceof LiveSessionBoundaryError) {
		sendLiveRefusal(res, liveBatchRefusal(body, cause.refusal));
		return;
	}
	if (cause instanceof ZodError) {
		const problem = cause.issues.map((issue) => `${issue.path.map(String).join(".") || "arguments"}: ${issue.message}`).join("; ");
		sendLiveRefusal(res, liveBatchRefusal(body, { error: "invalid arguments", problem }));
		return;
	}
	const correlationId = randomUUID();
	process.stderr.write(`[substrate] POST /mcp correlation=${correlationId}: ${stderrCause(cause)}\n`);
	sendLiveRefusal(res, liveBatchRefusal(body, { error: "internal error", correlation_id: correlationId }));
}

/** Runs one live step of an MCP batch. A throw is answered by `sendLiveFault`; `undefined` tells the caller it was answered. */
async function settleLiveStep<T>(res: ServerResponse, body: unknown, step: () => Promise<T>): Promise<T | undefined> {
	try {
		return await step();
	} catch (cause) {
		sendLiveFault(res, body, cause);
		return undefined;
	}
}

/** A live batch's answer: `202` when no call expects a reply, otherwise its JSON-RPC replies at `200`. */
function sendLiveRefusal(res: ServerResponse, answer: unknown, headers: Record<string, string> = {}): void {
	if (answer === undefined || (Array.isArray(answer) && answer.length === 0)) {
		res.writeHead(202).end();
		return;
	}
	send(res, 200, JSON.stringify(answer), "application/json", headers);
}

/** Audit tool names of the Superset routes, for their denial records, keyed by `method pathname`. */
const SUPERSET_AUDIT_TOOLS: Readonly<Record<string, "superset_view" | "superset_alert">> = { "GET /superset/view": "superset_view", "POST /superset/alert": "superset_alert" };
const SUPERSET_DENIAL_RECORDS_PER_MINUTE = 30;

export function createHttpServer(
	substrate: Substrate,
	config: SubstrateConfig,
	observability: Observability,
	options: HttpServerOptions = {},
) {
	const anonymousLog = new AnonymousCallerLog(options.anonymousIntervalMs, options.now, options.anonymousLog);
	anonymousLog.start();
	// `/livez` (uplift-4 S3) answers from this monitor alone: no store, no plane.
	const loopLag = new LoopLagMonitor();
	loopLag.start();
	// Read once here so a malformed `SUBSTRATE_BURN_*` ceiling warns at boot, not on
	// the first scrape; the route re-reads the environment per request and the
	// reader warns once per variable, so this line never repeats itself.
	loadBurnThresholds();
	// Same hourly window. `/metrics` counts refusals by reason; this line says which
	// sender to fix (claimed surface, kind, tokened or not) without carrying a payload.
	const refusalLog = new AnonymousCallerLog(options.anonymousIntervalMs, options.now, options.refusalLog, "refused events");
	refusalLog.start();
	// Lease expiry is lazy everywhere, so without this a lapsed lease stays a row until somebody asks:
	// reap lapsed leases on an unref'd timer so the warning lands within about one interval.
	const leaseReapIntervalMs = options.leaseReapIntervalMs ?? loadLeaseReapSettings(process.env).intervalMs;
	const leaseSweeper = leaseReapIntervalMs > 0 ? new LeaseExpirySweeper({ service: substrate, intervalMs: leaseReapIntervalMs }) : null;
	leaseSweeper?.start();
	// Dataset versions live in the service since uplift-2 R6, hydrated from and
	// saved to the docs state file with the ingest records; the merge-trigger
	// asks the service for the newest one and dedupes by content hash.
	// The last `/healthz` body, served again for `config.healthzCacheMs` (uplift-2 R1).
	const now = options.now ?? Date.now;
	let healthMemo: HealthMemo | null = null;
	// uplift-5 U5-3: the computation in flight. Pollers that arrive while it runs inside the memo window
	// join it instead of starting their own (each compute is a round trip per configured plane on the
	// same small pool); cleared in `finally`, so a compute that throws is not joined by the next poll.
	let healthFlight: Promise<HealthMemo> | null = null;
	// uplift-4 S6: `/slo/history` answers, 15 s per validated request, one read per key in flight.
	const historyMemo = new MetricHistoryMemo(now);
	// XFD-84: a denied `/superset/*` call leaves a `denied` audit record. An unauthenticated caller triggers it, so each
	// route keeps at most 30 in any 60 seconds, then one saying later ones are only counted (in the audit metric). The
	// append is not awaited, so a slow or hung audit chain never delays the 401.
	const supersetDenialTimes: Record<"superset_view" | "superset_alert", number[]> = { superset_view: [], superset_alert: [] };
	const recordSupersetDenial = (tool: "superset_view" | "superset_alert"): void => {
		const at = now();
		const recent = supersetDenialTimes[tool];
		while ((recent[0] ?? at) <= at - 60_000) recent.shift();
		if (recent.length > SUPERSET_DENIAL_RECORDS_PER_MINUTE) {
			observability.instruments.recordAudit({ decision: "denied", written: false });
			return;
		}
		recent.push(at);
		const reason = recent.length > SUPERSET_DENIAL_RECORDS_PER_MINUTE ? "unauthenticated; limit reached, later denials are counted only" : "unauthenticated";
		void observability.audit
			.append({ surface: "unknown", tool, transport: "rest", graph_id: null, node_id: null, session_id: null, decision: "denied", mode: "fail-open", reason, args: {} })
			.then(
				(appended) => appended.written,
				() => false,
			)
			.then((written) => observability.instruments.recordAudit({ decision: "denied", written }));
	};
	// uplift-3 N3: the bucket per surface × class, on the cache plane. The
	// decision is recorded through the same observer the service reports to.
	const admission = new Admission(config.admission, {
		script: (script, keys, args) => substrate.cacheScript(script, keys, args),
		now,
		record: (verdict) => observability.observer.admission?.(verdict),
	});
	// The held long polls: their own slots, not a token of the shared budget (`admission.ts`, `LongPollSlots`).
	const longPolls = new LongPollSlots();
	const streams = new StreamSlots();
	// The configured public origin, parsed once. When it does not parse, only loopback is answered.
	const publicOrigin = parsePublicOrigin(config.publicOrigin);
	// XFD-41: a scope per request, so the plane calls it makes are children of its span.
	const server = createServer((req, res) => void runInSpanScope(() => handleRequest(req, res)));
	async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
		// A malformed Host or request target is the caller's error: a 400, not a throw out of this async listener,
		// which used to take the process down. A Host that is neither loopback on the bound port nor the public
		// origin's host is a 421 (DNS rebinding); an Origin that is neither is a 403.
		let url: URL;
		let hostOk: boolean;
		try {
			const host = req.headers.host;
			if (host === undefined) throw new TypeError("the Host header is required");
			const address = server.address();
			hostOk = hostAllowed(host, typeof address === "object" && address !== null ? address.port : 0, publicOrigin);
			url = new URL(req.url ?? "/", `http://${host}`);
		} catch {
			sendJson(res, 400, { error: "malformed Host header or request target" });
			return;
		}
		if (!hostOk) {
			sendJson(res, 421, { error: "Host does not name this substrate" });
			return;
		}
		const origin = req.headers.origin;
		if (origin !== undefined && !originAllowed(origin, publicOrigin)) {
			sendJson(res, 403, { error: "Origin is not allowed" });
			return;
		}
		const authorization = effectiveAuthorization(config.superset, req.method, url.pathname, req.headers.authorization);
		const legacySurface: Surface | null = surfaceForToken(config, authorization);
		// The Identity Fabric branch (fabric-auth.ts, W2-DESIGN §8): a second
		// credential system resolved beside the legacy one, per-surface by
		// SUBSTRATE_FABRIC_MODE_<SURFACE>. With every mode off — the shipped
		// state — this returns the legacy outcome untouched, and no fabric
		// state is consulted at all.
		// F-3: known REST operations are checked against the credential;
		// MCP tool operations are gated downstream via McpCaller.fabric.
		const fabricPath = normalizeRoute(url.pathname) !== "other" ? normalizeRoute(url.pathname) : url.pathname.replace(/\/+$/, "");
		// F-2: map REST routes to the operation a fabric credential must
		// grant; an unmapped non-/mcp route gets a sentinel no credential
		// grants, so dual/enforce refuse it. /mcp is gated per-tool in
		// mcp.ts; global probe routes carry no agent action.
		const REST_FABRIC_OPS: Record<string, string> = {
			"/brief": "memory_brief", "/events": "events_emit", "/events/stream": "events_stream_read", "/events/query": "events_query",
			"/memory": "memory_write", "/memory/recall": "memory_recall", "/handoff": "coord_handoff", "/handoffs": "coord_handoff_list",
			"/drift": "coord_drift_scan", "/verify": "memory_verify", "/evidence": "evidence", "/docs/search": "docs_search",
			"/docs/ingest": "docs_ingest", "/docs/feedback": "docs_feedback", "/docs/lightrag/query": "docs_lightrag_query",
			"/corpus/ingest": "corpus_ingest", "/corpus/reflect": "corpus_ingest",
			// `/corpus/reconcile` stays unmapped (`rest:/corpus/reconcile`): one route serves a dry run
			// (a read, audited `corpus_status`) and `execute` (audited `corpus_ingest`), which the body
			// decides after this gate, and reconcile reads no operator authority from the route.
			"/corpus/status": "corpus_status", "/corpus/plan": "corpus_status", "/corpus/neardup": "corpus_status", "/corpus/gaps": "corpus_status", "/corpus/root": "corpus_status", "/corpus/proof": "corpus_status", "/corpus/anchor": "corpus_status",
			"/skills/propose": "skills_propose", "/skills/approve": "skills_approve", "/skills": "skills_list",
			"/session/context": "session_context", "/worktrees": "worktree_list", "/worktrees/report": "worktree_report",
			"/cross-repo/fanout": "cross_repo_fanout", "/cross-repo/status": "cross_repo_status", "/cross-repo/compensate": "cross_repo_compensate",
			"/repo-scope/status": "repo_scope_status", "/insights": "insight_list",
		};
		const fabricExempt = fabricPath === "/mcp" || fabricPath === "/healthz" || fabricPath === "/livez" || fabricPath === "/metrics" || fabricPath === "/slo" || fabricPath === "/slo/history" || fabricPath === "/.well-known/agent-card.json";
		const fabricOperation = fabricExempt ? undefined
			: fabricPath.startsWith("/insights/") ? "insight_run"
			: REST_FABRIC_OPS[fabricPath] ?? `rest:${fabricPath}`;
		// FR-19: a scoped operator surface (SUBSTRATE_OPERATOR_SCOPES) holds operator
		// authority on this route only when the route's operation is in its scope;
		// on an exempt route (no operation) a scoped surface is not an operator.
		const operatorForRoute = isOperatorFor(config, authorization, fabricOperation);
		const fabric = resolveFabricAuth({
			config: config.fabric,
			authorization,
			legacySurface,
			legacyIsOperator: operatorForRoute,
			view: startedFabricViewCache(config.fabric)?.current() ?? null,
			nowUnix: Math.floor(Date.now() / 1000),
			...(fabricOperation !== undefined ? { operation: fabricOperation } : {}),
		});
		if (fabric.audit) {
			const audit = fabric.audit;
			// F-6: shadow is legacy-decides, so its audit is fail-open even
			// on a fabric denial; only dual/enforce admissions fail closed.
			// Await fail-closed appends to completion (no race, so no late
			// append after a 503); shadow appends are fire-and-forget.
			const auditMode: "fail-open" | "fail-closed" = audit.mode === "shadow" || audit.mode === "off" ? "fail-open" : "fail-closed";
			const appendFabricAudit = () => observability.audit.append({
				surface: audit.surface ?? legacySurface ?? "unknown",
				tool: "fabric_present",
				decision: audit.decision,
				mode: auditMode,
				reason: audit.reason,
				actor: audit.principalId,
				args: { principal_id: audit.principalId, credential_id: audit.credentialId, fabric_mode: audit.mode },
			});
			if (auditMode === "fail-open" && !fabric.refuse) {
				void appendFabricAudit().catch(() => {});
			} else {
				try { await appendFabricAudit(); } catch {
					sendJson(res, 503, { error: "fabric audit unavailable" });
					return;
				}
			}
		}
		if (fabric.refuse) {
			sendJson(res, 401, { error: fabric.refuse.reason });
			return;
		}
		const surface: Surface | null = fabric.surface;
		// Superset's alert webhook, admitted by its own secret. It names no surface and opens no other route. It passes the public
		// edge on purpose: the twin is another host and Superset can sign in only from the URL. A holder of that secret can publish a
		// numbers-only alert event and nothing more; docs/runbooks/cloud-accounts.md says where to narrow who can reach the route.
		const supersetWebhook = isSupersetWebhook(config.superset, req.method, url.pathname, req.headers.authorization);
		if (offersBrowserSignIn(config.superset, req.method, url.pathname) && surface === null) res.setHeader("www-authenticate", BASIC_CHALLENGE);
		// What the transport establishes about the caller, before any request body is
		// read. A signed handoff's sender and a forced release's authority are decided
		// from this and never from an argument.
		const caller: McpCaller = {
			surface,
			// FR-19: a scoped operator credential's authority names REST operations; on the
			// MCP surface it is a plain surface token and no tool inherits operator from it.
			isOperator: fabric.isOperator && operatorScopeFor(config, surface) === undefined,
			...(fabric.attribution ? { fabric: fabric.attribution } : {}),
			// Only while the bridge is on. A bare local run keeps the MCP defaults.
			...(anonymousBridge(config) ? { tokenedSurfaces: new Set([...tokenedSurfaces(config), ...(surface !== null ? [surface] : [])]) } : {}),
		};
		const route = normalizeRoute(url.pathname);

		// Measured from `close` rather than at each `send` call site: that way every
		// exit — a 401 below, a thrown handler, the MCP transport writing its own
		// response, a stream cut off mid-flight for backpressure — lands in the
		// histogram with the status the client actually saw. `finish` would miss the
		// last one: a response destroyed before it drained never finishes, and the
		// exit still happened. `close` always fires, after `end` and after a destroy.
		const started = performance.now();
		const span = startRequestSpan(observability, req, route, surface);
		// Set before the response is finished. `close` reads both.
		let eventRefusal: EventRefusalReason | null = null;
		let eventShape: { surface: string; kind: string } = { surface: "none", kind: "none" };
		const claim = { surface: "none" };
		// Set when the request is answered as the host's own liveness probe.
		let selfProbe = false;
		res.on("close", () => {
			span.setAttribute("http.response.status_code", res.statusCode);
			if (res.statusCode >= 500) span.fail(`HTTP ${res.statusCode}`);
			span.end();
			observability.instruments.recordRequest({
				surface: surface ?? "unattributed",
				route,
				status: res.statusCode,
				durationMs: performance.now() - started,
			});
			refusalLog.tick();
			// POST only. A GET or a probe of the path is not a refused event post.
			if (req.method === "POST" && route === "/events" && eventRefusal) {
				observability.instruments.recordEventRefusal({ reason: eventRefusal });
				refusalLog.recordKey(
					`reason=${eventRefusal} status=${res.statusCode} caller=${surface ?? (authorization ? "unmapped-bearer" : "untokened")} surface=${eventShape.surface} kind=${eventShape.kind}`,
				);
			}
			// Accepted untokened callers only. A 401 was refused, not served anonymously.
			// The watchdog's own `/livez` probe is not a caller: counting it would keep
			// "any anonymous callers left?" above zero for as long as the host runs.
			if (config.allowAnonymous && surface === null && res.statusCode !== 401 && !selfProbe && !supersetWebhook) {
				const anonRoute = anonymousRoute(url.pathname);
				observability.instruments.recordAnonymous({ route: anonRoute, claimedSurface: claim.surface });
				anonymousLog.record(anonRoute, claim.surface);
			}
		});

		// `GET /livez` (uplift-4 S3): the systemd watchdog's probe. Answered before
		// the bearer check because the watchdog sends none, and only to a peer that
		// is this host (a loopback client, or a client at the address it connected
		// to); anyone else falls through to the checks below. It reads the lag
		// monitor and the process clock and touches no store, plane, cache or audit
		// chain, so a store outage can never fail it. No agent action is behind it.
		if (req.method === "GET" && url.pathname === "/livez" && !isGuestSurface(surface) && isLocalPeer(req.socket.remoteAddress, req.socket.localAddress) && !isProxied(req.headers)) {
			selfProbe = true;
			sendJson(res, 200, livezBody(loopLag));
			return;
		}

		// A configured deployment requires a token that names a surface, unless
		// `SUBSTRATE_ALLOW_ANONYMOUS=1` is keeping untokened callers during migration.
		// Unset, a bare local run (no tokens) does not require one, otherwise the
		// operator is locked out of their own machine. `0` requires a bearer even then.
		//
		// Every authenticated caller therefore has a surface. That is deliberate and
		// load-bearing: a caller with none would reach the authoring routes with no
		// identity, and each of them falls back to the body — so an operator
		// credential could have signed a handoff as any agent it named. An operator
		// token is a *surface* token that is also listed in
		// SUBSTRATE_OPERATOR_TOKENS, so its extra authority never comes at the cost
		// of knowing who used it.
		// A bearer that names no surface is not an untokened caller. The bridge
		// accepts the absence of a token; this used to be 401 and still is.
		// GET /healthz stays open with no bearer: it names the origin and the
		// store state, and it carries no lesson or session content. A present
		// bearer that names no surface is still refused above.
		const openHealth = (req.method ?? "GET") === "GET" && url.pathname === "/healthz";
		if (
			!supersetWebhook &&
			(unmappedBearer(config, authorization) ||
				publicEdgeNeedsBearer(req.headers[PUBLIC_EDGE_HEADER], req.method, url.pathname, surface) ||
				(!openHealth && !config.allowAnonymous && surface === null))
		) {
			if (req.method === "POST" && url.pathname === "/events") eventRefusal = "auth";
			const supersetTool = SUPERSET_AUDIT_TOOLS[`${req.method ?? ""} ${url.pathname}`];
			// Off, the routes do not exist (404 to a known caller), so there is nothing to record a denial of.
			if (supersetTool !== undefined && substrate.superset !== null) recordSupersetDenial(supersetTool);
			sendJson(res, 401, { error: "unknown or missing bearer token" });
			return;
		}
		// The guest chokepoint for REST: every route but /mcp and /healthz, and everything for a guest no tenant holds.
		// Within /mcp, `handleMcp` judges the messages and `createMcpServer` the tool registry.
		if (isGuestSurface(surface)) {
			const refusal = guestRouteRefusal(config.guests, surface, url.pathname);
			if (refusal !== null) {
				sendJson(res, 403, refusal);
				return;
			}
		}
		// Every POST that parses a JSON body answers 415 to any other media type. This runs after the bearer, so a
		// caller with none still gets its 401, and before admission, so a refused request spends no budget.
		const jsonBody = /^application\/json\s*(;|$)/i.test((req.headers["content-type"] ?? "").trim());
		if (req.method === "POST" && JSON_BODY_ROUTES[url.pathname] === true && !jsonBody) {
			sendJson(res, 415, { error: "request body must be application/json" });
			return;
		}
		// Phase 72, default deny: under scoping a route no declaration names is refused to every caller before its handler runs.
		if (config.repoScope.enforced && restDeclaration(url.pathname) === undefined) {
			if (surface === null) await auditRest(observability, null, "not-declared-for-scope", { route_sha256: refusalDigest(url.pathname) });
			const refusal = await substrate.refuseUndeclared(url.pathname, surface);
			sendJson(res, refusal.status, refusal.body);
			return;
		}

		// uplift-3 N3: admission, after the bearer is known and before any handler.
		// Monitor GETs are not metered; `/mcp` is metered per tool call in
		// `handleMcp`, where the batch is parsed. A refusal (`limited`, or `refused` for a fail-closed class) only exists in
		// `enforce`; `shadow` and every bypass fall through to the handler.
		const klass = routeClass(req.method ?? "GET", url.pathname);
		if (klass !== null) {
			const verdict = await admission.admit({ surface, klass, cost: 1 });
			if (isRefusal(verdict)) {
				sendBudgetRefusal(res, verdict);
				return;
			}
		}
		try {
			if (req.method === "GET" && url.pathname === "/healthz") {
				// Memoised for `healthzCacheMs` (uplift-2 R1): every collector polls this
				// route, and each computation costs one round trip per configured plane.
				// The status code is derived from the cached body by the same rule, so a
				// poller sees the same verdict a fresh computation gave at `cachedAt`.
				// `/metrics` and `/slo` are not memoised.
				const ttl = config.healthzCacheMs;
				const nowMs = now();
				const stale = ttl > 0 && healthMemo !== null && nowMs - healthMemo.at < ttl;
				const compute = async (): Promise<HealthMemo> => {
					const health = await substrate.health();
					const hindsight = substrate.hindsightInventoryHealth();
					const recall = substrate.recallHealth();
					// DG-1a (phase 80): the gate verdict is body-only; it never takes the status code, which `healthStatus` already derived. A probe failure reads as no field, never an error.
					const readiness = await substrate.dragonflyReadiness().catch(() => null);
					return {
						status: healthStatus(health, config.greptime !== null),
						at: nowMs,
						body: {
							...health,
							cache: readiness !== null ? { ...health.cache, readiness } : health.cache,
							publicOrigin: config.publicOrigin,
							// U5-4a: what a replaying client may rely on. It MUST NOT replay against `off` (or a body
							// without this field); the mode is static config, so the memo cannot make it stale.
							idempotency: config.eventIdempotency,
							// A deployment whose audit chain is in memory is one restart from having no
							// trail. That is a fact about the deployment, so it is reported — but it is
							// not a 503: the substrate is serving, and refusing would be worse.
							auditDurable: observability.audit.durable,
							auditRecords: observability.audit.seq,
							// Reported here as well as in every verification verdict, because a monitor is
							// what notices it: the audit file was deleted or truncated after records were
							// written to it, and nobody is going to ask `/evidence` about a graph until they
							// already have a reason to.
							...(observability.audit.missingHistory
								? { auditMissingHistory: observability.audit.missingHistory }
								: {}),
							// The read-only Hindsight inventory (uplift-4 S5): the newest probe, from memory. Absent when
							// SUBSTRATE_HINDSIGHT_INVENTORY is off; no existing field changes.
							...(hindsight !== null ? { hindsight } : {}),
							// Recall in the brief (uplift-4 S5): how many pairs the prefetcher can keep fresh; absent while it is off.
							...(recall !== null ? { recall } : {}),
						},
					};
				};
				let memo: HealthMemo;
				if (stale && healthMemo !== null) {
					memo = healthMemo;
				} else if (ttl > 0 && healthFlight !== null) {
					// A caller that joins a compute waited for it: its body is fresh, not memoised (`stale: false`).
					memo = await healthFlight;
				} else if (ttl > 0) {
					const flight = compute().then((computed) => {
						healthMemo = computed;
						return computed;
					});
					healthFlight = flight;
					try {
						memo = await flight;
					} finally {
						if (healthFlight === flight) healthFlight = null;
					}
				} else {
					memo = await compute();
					healthMemo = memo;
				}
				// Phase 86 (E5): per-request, never memoised. The validated incoming
				// correlation id is echoed body-only so a caller can join this poller's
				// pass to its plane calls; raw header values never reach the body.
				const rawCorrelation = req.headers["x-correlation-id"];
				const correlationId = safeCorrelationId(Array.isArray(rawCorrelation) ? rawCorrelation[0] : rawCorrelation);
				// Phase 86 (E5): the plane error/timeout burn rides beside the body,
				// never the status — a breached burn is information, not an outage.
				let errorBurn: ErrorBurnResult;
				try {
					errorBurn = evaluateErrorBurnFromSnapshot(observability.snapshot());
				} catch {
					errorBurn = evaluateErrorBurnFromSnapshot([]);
				}
				sendJson(res, memo.status, { ...memo.body, ...(correlationId !== null ? { correlationId } : {}), errorBurn, cachedAt: new Date(memo.at).toISOString(), stale });
				return;
			}

			if (req.method === "GET" && url.pathname === "/metrics") {
				// The snapshot this process holds, in the shape `otlp.ts` encodes. Served
				// whether or not a collector is configured, so an operator can read the same
				// numbers the SLOs are computed from without standing one up.
				// The docs gauges ride beside the snapshot (uplift-4 S7). `metrics` holds
				// counters, histograms and the registry's unlabelled gauges; the labelled docs
				// gauges (`substrate.docs.freshness_seconds`, `substrate.docs.trigger_lag_seconds`)
				// are served ONLY here, under `gauges`, and are not in OTLP. The key is absent
				// until a dataset has data. A read: nothing is settled or written here.
				// The Hindsight per-bank gauges (uplift-4 S5) ride in the same key. The outbox gauges are in
				// the snapshot below: the call refreshes them first, from in-process state, with no plane call.
				// The plane gauges (XFD-42) are refreshed the same way, from bounded reads; with no OTLP metrics endpoint there are none.
				// `clients` names the registered surfaces; the key is absent when the registry cannot be read. Surface names
				// are already public on this route: the counters are keyed by them.
				const bankGauges = substrate.hindsightGauges();
				await observability.refreshPlaneGauges();
				const gauges = [...freshnessGauges(await substrate.evaluateDocsFreshness().catch(() => [])), ...bankGauges];
				const clients = registeredClients();
				sendJson(res, 200, {
					startedAt: new Date(observability.startedAt).toISOString(),
					metrics: observability.snapshot(),
					...(gauges.length > 0 ? { gauges } : {}),
					...(clients !== null ? { clients } : {}),
				});
				return;
			}

			if (req.method === "GET" && url.pathname === "/slo") {
				const results = observability.evaluate();
				// The quota-burn objectives ride beside the catalogue, never inside it: the
				// catalogue is exactly SPE-4793's four. Every read both feeds and reads the
				// rolling-hour ledger, so scrape frequency is the sample rate — the
				// dispatcher's storm-breaker polls this same array. The ledger is the
				// observability's own since uplift-3 N2, so a restart restores it.
				const burn = observability.evaluateBurn();
				// The per-plane availability objectives ride beside it the same way
				// (uplift-2 R2): judged over the rolling hour, `unconfigured` for a plane
				// the deployment does not have.
				const planes = observability.evaluatePlanes(substrate.planesConfigured());
				// The admission refusal rate (uplift-3 N3) rides beside the catalogue
				// the same way: one objective, `insufficient-data` under 100 decisions.
				const admissionSlo = evaluateAdmissionSlo(observability.snapshot());
				// The docs-search latency objective (uplift-3 N5) rides beside it too:
				// one row, `docs.search.p95`, in the catalogue's entry shape, never
				// folded into `breached`.
				// `docs.freshness` (uplift-4 S7) joins it when a dataset has data: report-only too.
				const freshness = await substrate.evaluateDocsFreshness().catch(() => []);
				const docs = [
					...observability.evaluateDocs(),
					...evaluateDocsFreshnessSlo(
						freshness.map((row) => ({
							dataset: row.dataset,
							freshnessSeconds: row.freshness_seconds,
							triggerLagSeconds: row.trigger_lag_seconds,
							stale: row.stale,
							lagging: row.lagging,
						})),
						config.docsFreshness,
					),
				];
				// `brief.p95` per surface (uplift-3 N7): one row per surface with enough
				// samples, same shape plus `surface`; empty until a surface qualifies and
				// never folded into `breached` — the global row is still the catalogue's.
				const surfaces = observability.evaluateBriefSurfaces();
				// The capacity runway (uplift-3 N2): one row over the `/healthz` size ring.
				const capacity = observability.evaluateCapacity();
				// The estimated-spend row per surface (uplift-4 S1): what was served, by
				// bytes/4, against SUBSTRATE_SERVED_TOKENS_PER_HOUR. Beside the catalogue,
				// never folded into `breached`, and never part of `burn` — those are
				// model-reported tokens.
				const served = observability.evaluateServedTokens();
				// The index archive age (uplift-4 S2): one row, present only when an archive directory is configured; report-only until its ceiling is set.
				const indexArchive = await substrate.indexArchiveSlo();
				// The Railway cost report (Phase 45, D45-d and D45-g): report-only, so it is never folded into `breached`. The
				// client caches it for 15 minutes and reports a Railway failure as `unavailable`; the catch keeps a regression from
				// taking `/slo` down.
				const railwayCost = await substrate.railway.costReport().catch(() => null);
				// Predictive rows (phase 47, D47-a to D47-c): one per catalogue objective, Holt smoothing over the history
				// `/slo/history` reads, through the same answer and memo. Report-only: `breached` below never reads them.
				// An objective no recorded series covers is insufficient-data, never a guessed value.
				// brief.p95 is the largest surface value per bucket (basis worst-surface); the other objectives are service-wide (basis service).
				type ForecastSource = { series: string | null; direction: ForecastDirection; basis: ForecastRow["basis"] };
				const forecastSources: Readonly<Record<string, ForecastSource>> = {
					"brief.p95": { series: "brief.p95", direction: "maximum", basis: "worst-surface" },
					"emit.success": { series: "emit.success", direction: "minimum", basis: "service" },
					"lease.steal_rate": { series: null, direction: "maximum", basis: "service" },
					"quarantine.rate": { series: null, direction: "maximum", basis: "service" },
				};
				const historyOn = config.metricsHistory.enabled && substrate.greptime !== null;
				const forecast: ForecastRow[] = await Promise.all(
					results.map(async (result) => {
						const source: ForecastSource = forecastSources[result.id] ?? { series: null, direction: "maximum", basis: "service" };
						if (!historyOn) return forecastHistoryOff(result.id, result.target, source.basis);
						const answer =
							source.series === null
								? null
								: await metricHistoryAnswer(
										{ settings: config.metricsHistory, greptime: substrate.greptime, now, memo: historyMemo },
										new URLSearchParams({ series: source.series, window: FORECAST_WINDOW, step: String(FORECAST_STEP_S) }),
									).catch(() => null);
						const read = bucketedValues(answer);
						if (read === null) return forecastRow(result.id, result.target, source.direction, [], 1, source.basis);
						return forecastRow(result.id, result.target, source.direction, read.values, Math.round(FORECAST_HORIZON_MS / 1000 / read.stepS), source.basis);
					}),
				);
				// 200 either way. A breached objective is information, not a broken service,
				// and a monitor that read this as an outage would page on a slow hour.
				//
				// `breached` lists the catalogue's breaches first, then (uplift-3 N2) the
				// plane and burn ones: the storm-breaker and the runbook read this one
				// list, and a plane that was unavailable for an hour is as much a breach
				// as a slow brief. The per-array detail is unchanged beside it.
				sendJson(res, 200, {
					results,
					breached: [
						...results.filter((result) => result.status === "breached").map((result) => result.id),
						...planes.filter((result) => result.status === "breached").map((result) => result.id),
						...burn.filter((result) => result.status === "breached").map((result) => result.id),
					],
					burn,
					planes,
					admission: admissionSlo,
					docs,
					// phase-G20:begin
					publishing: observability.evaluatePublishing(),
					// phase-G20:end
					// XFD-40: consistency error budgets per data class, report-only, never folded into `breached`.
					consistency: await substrate.consistencySlos(planes),
					surfaces,
					capacity,
					served,
					...(indexArchive !== null ? { indexArchive: [indexArchive] } : {}),
					railwayCost,
					forecast,
					history: observability.history(),
				});
				return;
			}

			// v1.19 phase 133: the Superset alert webhook (XFD-48) and the embedded ops view (XFD-49). 404 while SUBSTRATE_SUPERSET is off.
			if (req.method === "POST" && url.pathname === "/superset/alert") {
				const answer = await alertRoute({ plane: substrate.superset, alerts: substrate.supersetAlerts }, supersetWebhook ? { surface: SUPERSET_WEBHOOK_SURFACE } : caller, () => readBody(req));
				if (answer.status === 401) recordSupersetDenial("superset_alert");
				send(res, answer.status, answer.body, answer.contentType, answer.headers);
				return;
			}
			if (req.method === "GET" && url.pathname === "/superset/view") {
				const answer = await viewRoute({ plane: substrate.superset, alerts: substrate.supersetAlerts }, caller, url.searchParams.get("dashboard"), randomBytes(16).toString("base64"));
				if (answer.status === 401) recordSupersetDenial("superset_view");
				send(res, answer.status, answer.body, answer.contentType, answer.headers);
				return;
			}

			// uplift-4 S6: the durable metrics history, aggregated numbers only. 404 with
			// the history off or no ledger; the answer (and its validation) lives in `metrics-history.ts`.
			if (req.method === "GET" && url.pathname === "/slo/history") {
				const answer = await metricHistoryAnswer({ settings: config.metricsHistory, greptime: substrate.greptime, now, memo: historyMemo }, url.searchParams);
				send(res, answer.status, JSON.stringify(answer.body), "application/json", answer.headers);
				return;
			}

			// Per-surface A2A Agent Card (Phase 29, CARD-01). Unauthenticated
			// discovery, same exemption class as /healthz: no agent action sits
			// behind it, no audit record, emits nothing. One route serves all 27
			// surfaces; the ?surface= parameter demultiplexes, and its absence
			// is a 400, never a silent default.
			if (req.method === "GET" && url.pathname === "/.well-known/agent-card.json") {
				const cardSurface = url.searchParams.get("surface");
				if (!cardSurface) {
					sendJson(res, 400, { error: "surface query parameter is required" });
					return;
				}
				if (!isKnownCardSurface(cardSurface)) {
					sendJson(res, 400, { error: `unknown surface ${JSON.stringify(cardSurface.slice(0, 80))}` });
					return;
				}
				// A tokened caller's card is its own surface's: another surface's is refused, not described.
				const cardRefusal = surfaceClaimRefusal(surface, cardSurface);
				if (cardRefusal !== null) {
					sendJson(res, 403, { error: cardRefusal });
					return;
				}
				sendJson(res, 200, buildAgentCard(cardSurface, await substrate.teachablesForSurface(cardSurface)));
				return;
			}

			if (req.method === "POST" && url.pathname === "/evidence") {
				const raw = await readBody(req);
				const body = raw ? bodyFields(raw) : {};
				rememberClaim(claim, body);
				if (typeof body.graph_id !== "string" || body.graph_id.length === 0) {
					sendJson(res, 400, { error: "graph_id is required" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "evidence", body))) return;
				const bundle = await buildGraphEvidence(observability, substrate, body.graph_id);
				if (body.format === "html") {
					send(res, 200, renderEvidenceHtml(bundle), "text/html; charset=utf-8");
					return;
				}
				if (typeof body.node_id === "string" && body.node_id.length > 0) {
					const node = await substrate.nodeArtifactOf(body.graph_id, body.node_id);
					sendJson(res, 200, { ...bundle, node: "error" in node ? { error: node.error } : node.artifact });
					return;
				}
				sendJson(res, 200, bundle);
				return;
			}

			if (req.method === "POST" && url.pathname === "/brief") {
				const raw = await readBody(req);
				// REST historically permits arbitrary attribution labels; MCP keeps its closed surface enum.
				// This label never supplies the separately resolved live caller or binding credential.
				// Phase 98 U1: explicit chain params (`last_trace_id` + `past_trace_ids`). An `If-None-Match`-style header was
				// rejected — that header is the ETag cache validator, and a 304 still mints and links a fresh trace.
				const body = LIVE_BRIEF_INPUT.omit({ session_binding: true, if_none_match: true }).extend({ surface: z.string().optional(), last_trace_id: z.string().optional(), past_trace_ids: z.array(z.string()).optional() }).parse(raw ? JSON.parse(raw) : {});
				rememberClaim(claim, body);
				// A tokened caller's brief is its own surface's: a body naming another is refused, not served as theirs.
				const briefRefusal = surfaceClaimRefusal(surface, body.surface);
				if (briefRefusal !== null) {
					sendJson(res, 403, { error: briefRefusal });
					return;
				}
				// Phase 72: a brief names a repository and an unnamed brief can span them, so a scoped caller must name a granted one.
				const briefScope = await substrate.scopedBriefRefusal(surface, { repo: typeof body.repo === "string" ? body.repo : null, graph_id: typeof body.graph_id === "string" ? body.graph_id : null });
				if (briefScope !== null) {
					sendJson(res, briefScope.status, briefScope.body);
					return;
				}
				if (body.steering_session_id === undefined && !(await auditedRest(res, observability, surface, "brief", body))) return;
				// uplift-4 S1: an unknown profile is the caller's mistake, refused here
				// and never coerced to one the caller did not ask for.
				const requested = parseBriefProfile(body.profile);
				if (!requested.ok) {
					sendJson(res, 400, { error: requested.error });
					return;
				}
				const { detail: brief, notModified } = await substrate.briefConditional(
					{
						...(typeof body.repo === "string" ? { repo: body.repo } : {}),
						...(typeof body.branch === "string" ? { branch: body.branch } : {}),
						...(typeof body.graph_id === "string" ? { graph_id: body.graph_id } : {}),
						...(typeof body.session_id === "string" ? { session_id: body.session_id } : {}),
						...(typeof body.steering_session_id === "string" ? { steering_session_id: body.steering_session_id } : {}),
						surface: (typeof body.surface === "string" ? (body.surface as Surface) : null) ?? surface ?? "claude-code",
					},
					req.headers["if-none-match"],
					requested.profile,
					// The profile follows the resolved bearer, never the body's `surface` (attribution only).
					surface,
					{ caller: { surface, isOperator: caller.isOperator }, sessionBinding: sessionBindingOf(req), invocationArgs: { repo: body.repo, branch: body.branch, graph_id: body.graph_id, session_id: body.session_id, steering_session_id: body.steering_session_id, surface: body.surface, profile: body.profile }, transport: "rest" },
				);
				// uplift-2 R1: the caller can tell a degraded or snapshot brief from a
				// complete one and skip one it already holds. A degraded answer is still
				// 200 — the fail-open contract is unchanged; only the headers say so.
				// `no-cache` means revalidate, not "do not store": the ETag is the validator.
				// Phase 98 U1: one fresh trace id per answer (304s included), linked to the chain the caller offered. It rides
				// headers only — the markdown body (and so the ETag) is untouched, so caching semantics are unchanged.
				const trace = chainBriefTrace({ last_trace_id: body.last_trace_id, past_trace_ids: body.past_trace_ids });
				const headers: Record<string, string> = {
					etag: brief.etag,
					"cache-control": "no-cache",
					"x-substrate-brief": brief.state,
					"x-substrate-brief-profile": brief.profile,
					...(brief.failed.length > 0 ? { "x-substrate-brief-failed": brief.failed.join(",") } : {}),
					// uplift-4 S4: additive; present only when the text is a last-good served inside the stale window.
					...(brief.ageS !== undefined ? { "x-substrate-brief-age": String(brief.ageS) } : {}),
					[BRIEF_TRACE_HEADER]: trace.trace_id,
					...(trace.past_trace_ids.length > 0 ? { [BRIEF_TRACE_PAST_HEADER]: trace.past_trace_ids.join(",") } : {}),
				};
				if (notModified) {
					res.writeHead(304, headers);
					res.end();
					return;
				}
				send(res, 200, brief.text, "text/markdown; charset=utf-8", headers);
				return;
			}

			if (req.method === "POST" && url.pathname === "/events") {
				const raw = await readBody(req);
				const parsed: unknown = JSON.parse(raw);
				// `"graph_id" in 42` throws, and that throw used to become a 500.
				// A scalar or an array is the caller's mistake.
				if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
					eventRefusal = "validation";
					sendJson(res, 400, { error: "event must be an object" });
					return;
				}
				const body = parsed as Record<string, unknown>;
				eventShape = refusalShape(body);
				rememberClaim(claim, body);
				// A non-string graph id used to fall through to redaction and come back as a
				// 500 that echoed the throw. It is the caller's mistake, and it is its own
				// refusal reason so a bad id is not hidden inside validation.
				if ("graph_id" in body && body.graph_id != null && typeof body.graph_id !== "string") {
					eventRefusal = "graph_id";
					sendJson(res, 400, { error: "graph_id must be a string" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "events", body))) return;
				// A swarm token is its surface: naming another one is refused, not re-attributed.
				// Every other caller keeps the body-first attribution collectors rely on — see
				// `attributedSurface`. An untokened caller on the bridge may not use that to
				// name a surface that has a token, including the claude-code default when that
				// surface itself has one.
				const supplied = typeof body.surface === "string" ? body.surface : null;
				const attribution = attributedSurface(surface, supplied);
				if ("refused" in attribution) {
					eventRefusal = "attribution";
					sendJson(res, 403, { error: attribution.refused });
					return;
				}
				if (surface === null && anonymousBridge(config) && tokenedSurfaces(config).has(attribution.surface)) {
					eventRefusal = "attribution";
					sendJson(res, 403, { error: "an untokened caller cannot emit as a surface that has a token" });
					return;
				}
				// A note a reader trusts by its action alone is the server's or an operator's to write (see `reserved-actions.ts`).
				const reserved = reservedEmitRefusal({ payload: body.payload, surface: attribution.surface, callerSurface: surface, isOperator: caller.isOperator });
				if (reserved !== null) {
					eventRefusal = "attribution";
					sendJson(res, 403, { error: reserved });
					return;
				}
				// `x-substrate-replay: 1` marks a re-send of an earlier attempt (U5-4a). Read here, honoured
				// (or ignored, under `off`) by `Substrate.emit`.
				// Phase 72: an event is a write to the repository it names, or to its graph's repository; under scope it must be granted.
				const writeGate = await substrate.scopedWriteRefusal("events", surface, { repo: typeof body.repo === "string" ? body.repo : null, graph_id: typeof body.graph_id === "string" ? body.graph_id : null });
				if (writeGate !== null) {
					sendJson(res, writeGate.status, writeGate.body);
					return;
				}
				const result = await emitWithLoopFanout(
					{
						...(body as object),
						surface: attribution.surface,
					} as Parameters<Substrate["emit"]>[0],
					{
						emit: (input: Parameters<Substrate["emit"]>[0]) => substrate.emit(input, { replay: req.headers["x-substrate-replay"] === "1", gate: true }),
						writers: loopFanoutStubWriters,
					},
				);
				// The sync lag the CLI reports, as a gauge: bounded and sanitised, read only from a stored `docs.sync` note.
				if (result.stored) {
					const lag = syncLagSeconds(body.payload);
					if (lag !== null) observability.instruments.setCorpusSyncLag(lag);
				}
				// 503 when the ledger did not take it. The `substrate` CLI ignores the
				// status and exits 0 either way — failing open is the client's job, and
				// this surface owes its caller the truth about durability.
				sendJson(res, result.stored ? 202 : 503, {
					id: result.event.id,
					ts: result.event.ts,
					hash: result.event.hash,
					stored: result.stored,
					...(result.error ? { error: result.error } : {}),
					...(result.warning ? { warning: result.warning } : {}),
					...(result.deduplicated ? { deduplicated: true } : {}),
					...(result.buffered ? { buffered: true } : {}),
					...(result.deadLettered ? { deadLettered: true } : {}),
				});
				return;
			}

			// The read counterpart of `POST /events`, for callers that cannot speak MCP.
			// Same service call as the `events_query` tool, so the two cannot drift.
			if (req.method === "POST" && url.pathname === "/events/query") {
				const raw = await readBody(req);
				const body = raw ? bodyFields(raw) : {};
				rememberClaim(claim, body);
				// A read, so fail-open — but recorded. `/events/query` was the one REST door
				// to a store that left no trace of who read it.
				if (!(await auditedRest(res, observability, surface, "events_query", body))) return;
				const outcome = await substrate.queryEventsFor(body as Parameters<Substrate["queryEvents"]>[0], surface);
				if (!outcome.ok) {
					sendJson(res, outcome.status, outcome.body);
					return;
				}
				const result = outcome.result;
				// An empty window is a real answer, so 200; 503 is the ledger not answering.
				sendJson(res, result.error ? 503 : 200, result);
				return;
			}

			// Phase 76 dead letters, the REST half of `events_dead_letter_list` / `events_dead_letter_replay`. Both
			// are an operator's decision (the records are another session's content; a replay writes to the
			// ledger), so an unauthenticated caller is refused 401 and a non-operator 403, both before the body
			// is read or audited — the same posture as `/cross-repo/compensate`.
			if (req.method === "GET" && url.pathname === "/events/dead-letters") {
				if (surface === null) {
					sendJson(res, 401, { error: DEAD_LETTER_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				if (!caller.isOperator) {
					sendJson(res, 403, { error: DEAD_LETTER_NEEDS_OPERATOR, reason: "operator-required" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "events_dead_letter_list", { op: "list" }))) return;
				const limitRaw = url.searchParams.get("limit");
				const limit = limitRaw === null ? undefined : Number(limitRaw);
				// An unparseable or out-of-range limit is the caller's bug, not a silent default.
				if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) {
					sendJson(res, 400, { error: "limit must be an integer between 1 and 1000" });
					return;
				}
				const cause = url.searchParams.get("cause");
				const sessionId = url.searchParams.get("session_id");
				let result: DeadLetterListResult;
				try {
					result = substrate.listDeadLetters({
						...(limit === undefined ? {} : { limit }),
						...(sessionId === null ? {} : { session_id: sessionId }),
						...(cause === null ? {} : { cause: cause as "exhausted" | "overflow" | "chain-blocked" | "abandoned" }),
					});
				} catch (cause) {
					sendJson(res, 400, { error: redact(String(cause)) });
					return;
				}
				sendJson(res, 200, result);
				return;
			}
			if (req.method === "POST" && url.pathname === "/events/dead-letters/replay") {
				if (surface === null) {
					sendJson(res, 401, { error: DEAD_LETTER_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				if (!caller.isOperator) {
					sendJson(res, 403, { error: DEAD_LETTER_NEEDS_OPERATOR, reason: "operator-required" });
					return;
				}
				const raw = await readBody(req);
				let parsed: unknown;
				try {
					parsed = JSON.parse(raw);
				} catch {
					sendJson(res, 400, { error: "the body is not valid JSON" });
					return;
				}
				const id = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>).id : null;
				if (typeof id !== "string" || id === "") {
					sendJson(res, 400, { error: "id must be a non-empty string" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "events_dead_letter_replay", { op: "replay" }))) return;
				const result = await substrate.replayDeadLetter(id);
				// 200 when the event is in the ledger; 404 when nothing is parked under that id; 503 when the
				// ledger could not take it again (breaker open, unconfigured, or a re-parked failure).
				sendJson(res, result.ok ? 200 : result.reason === "not-found" ? 404 : 503, result);
				return;
			}

			// U7: the push seam. Every consumer polled the ledger before this — collectors
			// reconciled on timers — and the stream changes only the transport: the ledger
			// stays the buffer, each connection keeps its own cursor and one poll timer,
			// and no emit path ever touches subscriber state, so a broken or vanished
			// subscriber costs the server a bounded backlog and nothing else.
			if (req.method === "GET" && url.pathname === "/events/stream") {
				const refusal = streamRefusal(surface, req.socket.remoteAddress, req.headers);
				// The refusal already answers 401 to a caller with no surface; the null check only narrows the type.
				if (refusal || surface === null) {
					sendJson(res, refusal?.status ?? 401, { error: refusal?.error ?? STREAM_NEEDS_SURFACE });
					return;
				}
				// A client gone before this point has already emitted `close`, so a slot taken now would never be released.
				if (res.destroyed) return;
				const releaseStream = streams.acquire(surface);
				if (releaseStream === null) {
					send(res, 429, JSON.stringify({ error: "too many open event streams" }), "application/json", { "retry-after": String(STREAM_RETRY_AFTER_S) });
					return;
				}
				res.once("close", releaseStream);
				// Last-Event-ID is what an EventSource sends back on reconnect;
				// `?cursor=` is the same name for a consumer that cannot set headers.
				const headerId = req.headers["last-event-id"];
				const requested = (Array.isArray(headerId) ? headerId[0] : headerId) ?? url.searchParams.get("cursor") ?? "";
				const cursorId = requested.trim().slice(0, 128);
				// Audited once per connection, under the name `/events/query` is audited
				// under — the same read, so the trail never grows a second name for one
				// action. Never per frame.
				if (!(await auditedRest(res, observability, surface, "events_query", { cursor: cursorId === "" ? null : cursorId }))) {
					return;
				}
				const greptime = substrate.greptime;
				if (!greptime) {
					sendJson(res, 503, { error: "GREPTIME_URL is not set; there is no ledger to stream" });
					return;
				}
				try {
					await openEventStream(res, greptime, cursorId, {
						pollMs: options.streamPollMs ?? STREAM_POLL_MS,
						idleMs: options.streamIdleMs ?? STREAM_IDLE_MS,
						batch: STREAM_BATCH,
						maxBacklogBytes: options.streamMaxBacklogBytes ?? STREAM_MAX_BACKLOG_BYTES,
					}, substrate.eventBus);
				} catch (cause) {
					// Setup failed before the stream opened, so an ordinary error response
					// is still available — fail-open here means the caller learns the
					// stream did not open, and a 503 names the ledger, not the caller,
					// as the thing that failed.
					if (res.headersSent) throw cause;
					sendJson(res, 503, { error: redact(String(cause)) });
				}
				return;
			}

			if (req.method === "POST" && url.pathname === "/memory") {
				const parsed: unknown = JSON.parse(await readBody(req));
				// Refused before the audit and the gate, as every other REST write route does. A
				// `null` body used to write its audit record and then answer 500 on `body.writer`,
				// and an array or scalar reached the gate and came back as a policy refusal.
				if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
					sendJson(res, 400, { error: "request body must be a JSON object" });
					return;
				}
				const body = parsed as Record<string, unknown>;
				rememberClaim(claim, body);
				// Audited as `memory_write`, the name the MCP tool is audited under, so one
				// action does not appear in the trail twice under two names. That tool is
				// fail-closed and this route is the same action: auditing the tool and not the
				// route meant an unwritable audit file refused `memory_write` over MCP and let
				// the identical write through here, so the policy had an unlocked door beside it.
				if (!(await auditedRest(res, observability, surface, "memory_write", body))) return;
				const result = await substrate.writeMemory({
					...(body as object),
					writer: memoryWriter(surface, body.writer),
				} as Parameters<Substrate["writeMemory"]>[0], surface);
				sendJson(res, memoryWriteStatus(result), result);
				return;
			}

		// A read inside an agent's turn: fail-open, so anonymous callers reach
		// the audit gate like every other read and an unreachable plane
		// answers degraded rather than refusing the turn.
		if (req.method === "POST" && url.pathname === "/memory/recall") {
			const parsed: unknown = JSON.parse(await readBody(req));
			if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
				sendJson(res, 400, { error: "request body must be a JSON object" });
				return;
			}
			if (!("query" in parsed) || typeof parsed.query !== "string") {
				sendJson(res, 400, { error: "query is required" });
				return;
			}
			const repo = "repo" in parsed && typeof parsed.repo === "string" ? parsed.repo : undefined;
			const fields: Record<string, unknown> = { query: parsed.query };
			if (!(await auditedRest(res, observability, surface, "memory_recall", repo === undefined ? fields : { ...fields, repo }))) return;
			const memoryScope = await substrate.scopedRepoRefusal("memory_recall", surface, repo ?? null, true);
			if (memoryScope !== null) {
				sendJson(res, memoryScope.status, memoryScope.body);
				return;
			}
			const exportProvenance = "export_provenance" in parsed && parsed.export_provenance === true;
			sendJson(res, 200, withProvenanceExport(await substrate.recallMemories(fields, surface, repo), exportProvenance));
			return;
		}

			// Hooks get the coordination paths over REST for the same reason they get
			// the brief: a hook process has no MCP client. Same service code beneath.
			if (req.method === "POST" && url.pathname === "/handoff") {
				const body = bodyFields(await readBody(req));
				rememberClaim(claim, body);
				// A tokened caller hands off as its own surface. A body naming another is refused, never re-attributed.
				const handoffRefusal = surfaceClaimRefusal(surface, body.surface);
				if (handoffRefusal !== null) {
					sendJson(res, 403, { error: handoffRefusal });
					return;
				}
				// `coord_handoff`, as MCP audits it, and fail-closed for the same reason: a
				// handoff transfers work and a lease to another agent, and one nobody recorded
				// is a transfer that cannot be reconstructed afterwards.
				if (!(await auditedRest(res, observability, surface, "coord_handoff", body))) return;
				const to = typeof body.to === "string" ? (body.to as Surface) : null;
				if (typeof body.goal !== "string" || !to) {
					sendJson(res, 400, { error: "handoff needs `goal` and `to`" });
					return;
				}
				// The sender is the token's surface, never the body's. A packet naming
				// another agent would verify under a false identity — a forgery with a
				// valid seal on it. The body is consulted only when *nothing* is
				// authenticated, and never merely because this particular token named
				// no surface.
				//
				// On the bridge that "nothing" is an untokened caller beside real tokens.
				// They may name a surface that has no token of its own. They may not name
				// one that does, and a missing name is not filled in with claude-code —
				// that default would be a privileged surface the moment claude-code has a
				// token, and it is the wrong sender even before then.
				const claimed = bodySurface(body);
				let sender: Surface | null = surface;
				if (sender === null && config.allowAnonymous) {
					if (anonymousBridge(config) && claimed !== null && tokenedSurfaces(config).has(claimed)) {
						sendJson(res, 403, {
							error: "an untokened caller cannot hand off as a surface that has a token",
						});
						return;
					}
					sender = claimed;
				}
				if (!sender) {
					sendJson(res, 403, {
						error: anonymousBridge(config)
							? "an untokened handoff must name its surface and cannot default to claude-code"
							: "this token names no surface, so it cannot be a handoff sender",
					});
					return;
				}
				// Phase 72: a handoff is a write to the repository it names or to its graph's; the one it lands in must be granted, and a
				// named graph must belong to the named repository.
				const handoffScope = await substrate.scopedWriteRefusal("handoff", surface, { repo: typeof body.repo === "string" ? body.repo : null, graph_id: typeof body.graph_id === "string" ? body.graph_id : null });
				if (handoffScope !== null) {
					sendJson(res, handoffScope.status, handoffScope.body);
					return;
				}
				const result = await substrate.handoff({
					from: { surface: sender, session_id: typeof body.session_id === "string" ? body.session_id : null },
					to: { surface: to, session_id: typeof body.to_session_id === "string" ? body.to_session_id : null },
					goal: body.goal,
					...(Array.isArray(body.files) ? { files: body.files as string[] } : {}),
					...(Array.isArray(body.dod) ? { dod: body.dod as string[] } : {}),
					...(Array.isArray(body.blockers) ? { blockers: body.blockers as string[] } : {}),
					graph_id: typeof body.graph_id === "string" ? body.graph_id : null,
					node_id: typeof body.node_id === "string" ? body.node_id : null,
					linear_identifier: typeof body.linear_identifier === "string" ? body.linear_identifier : null,
					repo: typeof body.repo === "string" ? body.repo : null,
					branch: typeof body.branch === "string" ? body.branch : null,
					notes: typeof body.notes === "string" ? body.notes : null,
					handover_lease_id: typeof body.lease_id === "string" ? body.lease_id : null,
					release_lease: body.release_lease === true,
					// Handoff v2 (F4): passed through so that, with SUBSTRATE_HANDOFF_V2 off, the service refuses them as coord_handoff does rather than dropping them.
					...(body.decisions !== undefined || body.open_threads !== undefined ? { v2: { decisions: body.decisions, open_threads: body.open_threads } } : {}),
				});
				// 503 when the ledger did not take it, matching /events: the packet is
				// still returned, because an unstorable handoff is better handed to the
				// caller than lost, and the caller owes its user the truth either way.
				sendJson(res, result.stored ? 202 : 503, result);
				return;
			}

			// The replay of a graph's handoffs (SPE-5714): the REST door on `coord_handoff_list`, for a hook with no MCP client. Same audit
			// name, same graph gate, same packets; each comes back with the verdict it verifies under.
			if (req.method === "GET" && url.pathname === "/handoffs") {
				if (surface === null) {
					sendJson(res, 401, { error: HANDOFFS_NEEDS_SURFACE });
					return;
				}
				const query = parseClaimsQuery(url.searchParams.get("graph") ?? undefined);
				if (!query.ok) {
					sendJson(res, 400, { error: "handoffs.invalid", problem: query.problem });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "coord_handoff_list", { graph_id: query.value }))) return;
				const graphScope = await substrate.scopedGraphRefusal("handoffs_for_graph", surface, query.value);
				if (graphScope !== null) {
					sendJson(res, graphScope.status, graphScope.body);
					return;
				}
				// The same full-history read as the `coord_handoff_list` tool, oldest first, so both doors return one chain. Each packet
				// comes back with the verdict it verifies under; a packet that does not verify is listed with its reason.
				sendJson(res, 200, await substrate.handoffsForGraph(query.value));
				return;
			}

			if (req.method === "POST" && url.pathname === "/drift") {
				const raw = await readBody(req);
				const body = raw ? bodyFields(raw) : {};
				rememberClaim(claim, body);
				if (typeof body.repo !== "string") {
					sendJson(res, 400, { error: "drift needs `repo`" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "drift", body))) return;
				const outcome = await substrate.scopedDriftScan({
					repo: body.repo,
					path: typeof body.path === "string" ? body.path : null,
					git_tip: typeof body.git_tip === "string" ? body.git_tip : null,
					branch: typeof body.branch === "string" ? body.branch : null,
					...(typeof body.idle_seconds === "number" ? { idle_seconds: body.idle_seconds } : {}),
					...(typeof body.limit === "number" ? { limit: body.limit } : {}),
				}, surface);
				if (!outcome.ok) {
					sendJson(res, outcome.status, outcome.body);
					return;
				}
				const report = outcome.report;
				if (body.format === "text") {
					send(res, 200, `${formatDrift(report)}\n`, "text/plain; charset=utf-8");
					return;
				}
				sendJson(res, 200, report);
				return;
			}

			if (req.method === "POST" && url.pathname === "/verify") {
				const raw = await readBody(req);
				const body = bodyFields(raw);
				rememberClaim(claim, body);
				if (typeof body.graph_id !== "string") {
					sendJson(res, 400, { error: "graph_id is required" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "verify", body))) return;
				sendJson(res, 200, await substrate.verifyGraph(body.graph_id));
				return;
			}

			// A read inside an agent's turn: fail-open, so anonymous callers reach
			// the audit gate like every other read and an unreachable plane
			// answers degraded rather than refusing the turn.
			if (req.method === "POST" && url.pathname === "/docs/search") {
				const fields = DOCS_SEARCH_INPUT.omit({ session_binding: true }).parse(JSON.parse(await readBody(req)));
				// Phase 72: the docs corpus spans every repository, so a scoped caller is refused before any retrieval.
				const docsScope = await substrate.scopedDocsRefusal("docs_search", surface);
				if (docsScope !== null) {
					sendJson(res, docsScope.status, docsScope.body);
					return;
				}
				if (fields.steering_session_id === undefined && !(await auditedRest(res, observability, surface, "docs_search", fields))) return;
				// SPE-19388: the REST search reports into the same process-wide
				// RAG machine as the MCP tool. Replies are unchanged.
				const searchBackend = config.docsBackend;
				const admission = fields.steering_session_id === undefined ? ragMachine.admitQuery(config.ragMachine.halfOpenMs) : "serve";
				const report = { probe: admission === "probe" };
				try {
					// Admission as docs_lightrag_query: after the cooldown one search is the half-open probe and leaves ERROR
					// through STEERING and CONTEXT_REFRESH. A refused search runs but reports nothing, so it cannot clear ERROR
					// or disturb a probe in flight.
					if (admission === "probe") {
						ragMachine.transition("STEERING", `docs_search:${searchBackend}`);
						ragMachine.transition("CONTEXT_REFRESH", `docs_search:retrieve:${searchBackend}`);
					} else if (admission === "serve" && fields.steering_session_id === undefined) {
						ragMachine.enterRefresh(`docs_search:${searchBackend}`, `docs_search:retrieve:${searchBackend}`);
					}
					const reply = await substrate.searchDocs({ ...fields, probe: admission === "probe", cooling: admission === "refuse" }, surface, { caller: { surface, isOperator: caller.isOperator }, sessionBinding: sessionBindingOf(req), invocationArgs: fields, transport: "rest" });
					if (admission !== "refuse") {
						if (primaryDidNotServe(reply, searchBackend)) {
							ragMachine.recordFailure(config.ragMachine, fields.steering_session_id === undefined ? `docs_search: ${reply.reason ?? "degraded"}` : "docs_search: degraded", report);
						} else {
							ragMachine.recordSuccess("docs_search:served", report);
						}
					}
					sendJson(res, 200, reply);
				} catch (cause) {
					if (cause instanceof LiveSessionBoundaryError) throw cause;
					if (admission !== "refuse") {
						ragMachine.recordFailure(
							config.ragMachine,
							"docs_search failed",
							report,
						);
					}
					throw cause;
				} finally {
					if (admission === "probe") ragMachine.settleProbe();
				}
				return;
			}

			// A publication path other agents read from, so an anonymous caller is
			// refused before the body is read, even on a run that otherwise allows
			// untokened callers. Audited fail-closed under the tool's own name.
			if (req.method === "POST" && url.pathname === "/docs/ingest") {
				if (surface === null) {
					sendJson(res, 401, { error: INGEST_NEEDS_SURFACE });
					return;
				}
				if (!caller.isOperator) {
					sendJson(res, 403, { error: INGEST_NEEDS_OPERATOR });
					return;
				}
				const parsed: unknown = JSON.parse(await readBody(req, DOCS_MAX_BODY_BYTES));
				if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
					sendJson(res, 400, { error: "request body must be a JSON object" });
					return;
				}
				if (!("dataset" in parsed) || typeof parsed.dataset !== "string") {
					sendJson(res, 400, { error: "dataset is required" });
					return;
				}
				// An empty name names no dataset: refused with the ingest's own unknown-dataset reason, before any audit or ingest.
				if (parsed.dataset.length === 0) {
					sendJson(res, 400, { ok: false, refused: true, reason: "unknown-dataset", changed: false });
					return;
				}
				const commit = "commit" in parsed ? parsed.commit : undefined;
				const pages = "pages" in parsed ? parsed.pages : undefined;
				const ingestSession = "session_id" in parsed ? parsed.session_id : undefined;
				const pagesValid =
					Array.isArray(pages) &&
					pages.every(
						(page) =>
							page !== null &&
							typeof page === "object" &&
							!Array.isArray(page) &&
							"path" in page &&
							typeof page.path === "string" &&
							"body" in page &&
							typeof page.body === "string" &&
							(!("source_url" in page) || typeof page.source_url === "string") &&
							(!("real_path" in page) || typeof page.real_path === "string") &&
							(!("heading_path" in page) || typeof page.heading_path === "string") &&
							(!("expected_version" in page) || (typeof page.expected_version === "number" && Number.isInteger(page.expected_version) && page.expected_version >= 0)),
				);
				if (!pagesValid || (commit !== undefined && typeof commit !== "string") || (ingestSession !== undefined && typeof ingestSession !== "string")) {
					sendJson(res, 400, { error: "pages must carry string path and body, and expected_version a non-negative integer; commit and session_id must be strings" });
					return;
				}
				const ingestFields: Record<string, unknown> = {
					dataset: parsed.dataset,
					pages,
					...(commit !== undefined ? { commit } : {}),
					...(ingestSession !== undefined ? { session_id: ingestSession } : {}),
				};
				if (!(await auditedRest(res, observability, surface, "docs_ingest", ingestFields))) return;
				// SPE-19388: the REST ingest reports into the same process-wide
				// RAG machine as the MCP tool. Outcomes are unchanged.
				ragMachine.enterRefresh(`docs_ingest:${config.docsBackend}`, `docs_ingest:upload:${config.docsBackend}`);
				const outcome = await substrate.ingestDocs(ingestFields, surface);
				if (outcome.ok) {
					ragMachine.recordSuccess("docs_ingest:served");
				} else if (!ingestRefusalIsGate(outcome.reason)) {
					// A refused request never reached the plane, so it says nothing about the plane's health. A request that
					// throws is a bad request, not a plane outcome, so it is not counted either.
					ragMachine.recordFailure(config.ragMachine, `docs_ingest: ${outcome.reason}`);
				}
				if (!outcome.ok) {
					sendJson(res, outcome.reason === "vm-guest" ? 403 : outcome.reason === "version.stale" ? 409 : 400, outcome);
					return;
				}
				sendJson(res, 200, outcome);
				return;
			}

			// The corpus atlas doors (v1.7 phase 63): plan and status are reads (fail-open audit under `corpus_status`), ingest is
			// the write (fail-closed audit under `corpus_ingest`). An anonymous caller is refused before the body is read. With
			// `SUBSTRATE_CORPUS` off each answers 503 `corpus.disabled` from `substrate.corpus*` and nothing is read or sent.
			if (req.method === "POST" && url.pathname === "/corpus/plan") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				const parsed: unknown = JSON.parse(await readBody(req, DOCS_MAX_BODY_BYTES));
				if (!(await auditedRest(res, observability, surface, "corpus_status", { op: "plan", entries: listLength(parsed, "entries") }))) return;
				const reply = await substrate.corpusPlan(parsed, surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			// Advisory near-duplicate pairs (phase 64): the excerpts go to the operator's TEI service through the cached embedding
			// service and nowhere else. Same gating and audit name as the plan (a read, `corpus_status`); the audit record carries
			// the item count only, never a text.
			if (req.method === "POST" && url.pathname === "/corpus/neardup") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				const parsed: unknown = JSON.parse(await readBody(req, NEARDUP_MAX_BODY_BYTES));
				if (!(await auditedRest(res, observability, surface, "corpus_status", { op: "neardup", items: listLength(parsed, "items") }))) return;
				const reply = await substrate.corpusNeardup(parsed, surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			if (req.method === "POST" && url.pathname === "/corpus/ingest") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				const parsed: unknown = JSON.parse(await readBody(req, DOCS_MAX_BODY_BYTES));
				// Counts only: the audit record never carries a document body.
				const fields = { documents: listLength(parsed, "documents"), tombstones: listLength(parsed, "tombstones") };
				if (!(await auditedRest(res, observability, surface, "corpus_ingest", fields))) return;
				const reply = await substrate.corpusIngest(parsed, surface, caller.isOperator);
				sendJson(res, reply.status, reply.body);
				return;
			}
			// The reconcile compares the manifest with the docs plane. A dry run only reads both (fail-open audit under
			// `corpus_status`); `execute` marks rows removed and deletes `corpus:` plane documents, the ingest's own write
			// (fail-closed audit under `corpus_ingest`). The class is `write` either way, so a dry run cannot exhaust a read budget.
			if (req.method === "POST" && url.pathname === "/corpus/reconcile") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				const parsed: unknown = JSON.parse(await readBody(req, RECONCILE_MAX_BODY_BYTES));
				const execute = typeof parsed === "object" && parsed !== null && "execute" in parsed && parsed.execute === true;
				if (!(await auditedRest(res, observability, surface, execute ? "corpus_ingest" : "corpus_status", { op: "reconcile", execute }))) return;
				const reply = await substrate.corpusReconcile(parsed, surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			if (req.method === "GET" && url.pathname === "/corpus/status") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "corpus_status", { op: "status" }))) return;
				const reply = await substrate.corpusStatus(surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			// Phase 74: a branch fan-out across registered repositories, and the stored status of one. The engine gates each
			// repository on the caller's surface grant, so an anonymous caller is refused here and before the engine. The start is a
			// write, audited fail-closed under `cross_repo_fanout`; the status is a read, audited under `cross_repo_status`.
			if (req.method === "POST" && url.pathname === "/cross-repo/fanout") {
				if (surface === null) {
					sendJson(res, 401, { error: CROSS_REPO_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				const raw = await readBody(req);
				let parsed: unknown;
				try {
					parsed = JSON.parse(raw);
				} catch {
					sendJson(res, 400, { ok: false, reason: "request-invalid", problem: "the body is not valid JSON" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "cross_repo_fanout", { op: "fanout" }))) return;
				const reply = await substrate.crossRepoFanout(parsed, surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			if (req.method === "GET" && url.pathname === "/cross-repo/status") {
				if (surface === null) {
					sendJson(res, 401, { error: CROSS_REPO_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "cross_repo_status", { op: "status" }))) return;
				const reply = await substrate.crossRepoStatus(url.searchParams.get("key"), surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			// A caller with no surface (the anonymous bridge) is answered 401 below with nothing read and no audit row, as the other
			// surface-only reads here answer it: a row is attributed to a surface.
			// insights:begin
			// The crossover insights (docs/insights.md). Off, the routes do not exist. The registry refuses a caller below an insight's authority.
			if (substrate.config.insights && req.method === "GET" && url.pathname === "/insights") {
				if (surface !== null && !(await auditedRest(res, observability, surface, "insight_list", {}))) return;
				const reply = insightIndexResponse(caller, req.headers.accept ?? "");
				send(res, reply.status, reply.body, reply.contentType);
				return;
			}
			// Only a slug is an id: an empty, nested or percent-encoded tail is no route, so it never reaches the audit or the registry.
			const id = insightIdOf(url.pathname);
			if (substrate.config.insights && req.method === "GET" && id !== null) {
				if (surface !== null && !(await auditedRest(res, observability, surface, "insight_run", { id }))) return;
				const reply = await insightResponse(substrate, caller, id, url.searchParams, req.headers.accept ?? "");
				send(res, reply.status, reply.body, reply.contentType);
				return;
			}
			// insights:end
			// The operator-only, read-only repository scope status: registry roots and their existence, every surface's grant and
			// the session allowlist's names and credential presence. A caller with no surface is refused 401 and a non-operator
			// 403 before anything is described; the read is audited fail-closed under `repo_scope_status`.
			if (req.method === "GET" && url.pathname === "/repo-scope/status") {
				if (surface === null) {
					sendJson(res, 401, { error: "repository scope status needs an authenticated surface", reason: "unauthenticated" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "repo_scope_status", { op: "status" }))) return;
				const reply = substrate.repoScopeStatus(surface, caller.isOperator);
				sendJson(res, reply.status, reply.body);
				return;
			}
			// Phase 74: the operator's compensation of a stored operation: undo only, under the key's lock, never a forward apply. This is an
			// operator's decision, so a caller with no surface is refused 401 and one that is not an operator 403, both before the body is
			// read or audited. It is not an MCP tool. The engine repeats the operator check, so a refusal never reaches the store or git.
			if (req.method === "POST" && url.pathname === "/cross-repo/compensate") {
				if (surface === null) {
					sendJson(res, 401, { error: COMPENSATE_NEEDS_SURFACE });
					return;
				}
				if (!caller.isOperator) {
					sendJson(res, 403, { error: COMPENSATE_NEEDS_OPERATOR });
					return;
				}
				const raw = await readBody(req);
				let parsed: unknown;
				try {
					parsed = JSON.parse(raw);
				} catch {
					sendJson(res, 400, { ok: false, reason: "request-invalid", problem: "the body is not valid JSON" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "cross_repo_compensate", { op: "compensate" }))) return;
				const reply = await substrate.crossRepoCompensate(parsed, surface, caller.isOperator);
				sendJson(res, reply.status, reply.body);
				return;
			}
			// The docs learning loop (v1.7 phase 66). Feedback is a write with a fail-open audit (a verdict must not fail an agent's turn);
			// the digest reflect is a corpus ingest, audited fail-closed under `corpus_ingest`; the gap report is a read, audited under
			// `corpus_status`. An anonymous caller is refused before the body is read. With `SUBSTRATE_CORPUS` off each answers 503
			// `corpus.disabled` from `substrate.*` and nothing is read or stored.
			if (req.method === "POST" && url.pathname === "/docs/feedback") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				const parsed: unknown = JSON.parse(await readBody(req));
				// The note is never audited or stored; the audit record names the document and the verdict only.
				const fields = { document: stringMember(parsed, "document"), verdict: stringMember(parsed, "verdict") };
				if (!(await auditedRest(res, observability, surface, "docs_feedback", fields))) return;
				const reply = await substrate.docsFeedback(parsed, surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			if (req.method === "POST" && url.pathname === "/corpus/reflect") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				const parsed: unknown = JSON.parse(await readBody(req, DOCS_MAX_BODY_BYTES));
				// Counts only: the audit record never carries a digest.
				if (!(await auditedRest(res, observability, surface, "corpus_ingest", { op: "reflect", digests: listLength(parsed, "digests") }))) return;
				const reply = await substrate.corpusReflect(parsed, surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			if (req.method === "GET" && url.pathname === "/corpus/gaps") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "corpus_status", { op: "gaps" }))) return;
				const reply = await substrate.corpusGaps(url.searchParams.get("limit"), surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			// Corpus proofs (v1.7 phase 69): the root, one document's inclusion proof and a root's anchor status. Reads, audited under
			// `corpus_status` (fail-open) like the plan and the status; an anonymous caller is refused first.
			if (req.method === "GET" && url.pathname === "/corpus/root") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "corpus_status", { op: "root" }))) return;
				const reply = await substrate.corpusRoot(surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			if (req.method === "GET" && url.pathname === "/corpus/proof") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "corpus_status", { op: "proof" }))) return;
				const reply = await substrate.corpusProof({ repo: url.searchParams.get("repo"), path: url.searchParams.get("path") }, surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			if (req.method === "GET" && url.pathname === "/corpus/anchor") {
				if (surface === null) {
					sendJson(res, 401, { error: CORPUS_NEEDS_SURFACE, reason: "unauthenticated" });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "corpus_status", { op: "anchor" }))) return;
				const reply = await substrate.corpusAnchor(url.searchParams.get("root"), surface);
				sendJson(res, reply.status, reply.body);
				return;
			}
			// SPE-19388 LightRAG query surface (SPE-19384 RAG replacement):
			// REST/JSON over `POST /query`, same Hindsight fallback and
			// idempotency as the `docs_lightrag_query` MCP tool. Read-only
			// like `/docs/search`: anonymous callers reach the audit gate and
			// an unreachable plane degrades rather than refusing the turn.
			if (req.method === "POST" && url.pathname === "/docs/lightrag/query") {
				// Phase 72: the LightRAG corpus and its Hindsight fallback span every repository, so a scoped caller is refused first.
				const lightragScope = await substrate.scopedDocsRefusal("docs_lightrag_query", surface);
				if (lightragScope !== null) {
					sendJson(res, lightragScope.status, lightragScope.body);
					return;
				}
				const parsed: unknown = JSON.parse(await readBody(req));
				if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
					sendJson(res, 400, { error: "request body must be a JSON object" });
					return;
				}
				if (!("question" in parsed) || typeof parsed.question !== "string" || parsed.question.trim().length === 0) {
					sendJson(res, 400, { error: "question is required" });
					return;
				}
				const record = parsed as Record<string, unknown>;
				const mode = "mode" in record ? record.mode : undefined;
				const topK = "top_k" in record ? record.top_k : undefined;
				const entities = "entities" in record ? record.entities : undefined;
				const relations = "relations" in record ? record.relations : undefined;
				const idempotencyKey = "idempotency_key" in record ? record.idempotency_key : undefined;
				const shapeOk =
					(mode === undefined || (typeof mode === "string" && ["naive", "local", "global", "hybrid", "mix"].includes(mode))) &&
					(topK === undefined || typeof topK === "number") &&
					(entities === undefined || (Array.isArray(entities) && entities.every((entry) => typeof entry === "string"))) &&
					(relations === undefined ||
						(Array.isArray(relations) &&
							relations.every(
								(relation) =>
									relation !== null &&
									typeof relation === "object" &&
									!Array.isArray(relation) &&
									typeof (relation as Record<string, unknown>).source === "string" &&
									typeof (relation as Record<string, unknown>).target === "string" &&
									typeof (relation as Record<string, unknown>).kind === "string",
							))) &&
					(idempotencyKey === undefined || typeof idempotencyKey === "string");
				if (!shapeOk) {
					sendJson(res, 400, { error: "mode/top_k/entities/relations/idempotency_key have the wrong shape" });
					return;
				}
				const fields: Record<string, unknown> = {
					question: record.question,
					...(mode !== undefined ? { mode } : {}),
					...(topK !== undefined ? { top_k: topK } : {}),
					...(entities !== undefined ? { entities } : {}),
					...(relations !== undefined ? { relations } : {}),
					...(idempotencyKey !== undefined ? { idempotency_key: idempotencyKey } : {}),
				};
				if (!(await auditedRest(res, observability, surface, "docs_lightrag_query", fields))) return;
				const entityList = Array.isArray(entities) ? (entities as string[]) : [];
				const relationList = Array.isArray(relations)
					? (relations as Array<{ source: string; target: string; kind: string }>)
					: [];
				const key = lightragReplayKey(
					surface,
					{
						question: record.question as string,
						...(typeof mode === "string" ? { mode } : {}),
						...(typeof topK === "number" ? { topK } : {}),
						entities: entityList,
						relations: relationList,
					},
					typeof idempotencyKey === "string" ? idempotencyKey : undefined,
				);
				const replayed = getCachedRagResult(key);
				if (replayed !== undefined) {
					process.stderr.write(
						`${JSON.stringify({ source: "substrate", event: "rag-state", from: replayed.state.state, to: replayed.state.state, reason: "idempotent-replay", duplicate: true })}\n`,
					);
					sendJson(res, 200, withLightragNotice(replayed));
					return;
				}
				const admission = ragMachine.admitQuery(config.ragMachine.halfOpenMs);
				if (admission === "refuse") {
					const held = await hindsightRagFallback(substrate, surface, record.question as string, entityList, relationList, "rag breaker open");
					setCachedRagResult(key, held);
					sendJson(res, 200, withLightragNotice(held));
					return;
				}
				const report = { probe: admission === "probe" };
				// A probe's attempt ends here, whatever it found: until then no other query reaches the plane.
				try {
					ragMachine.transition("STEERING", `lightrag_query:${config.docsBackend}`);
					const lightrag = config.lightrag;
					if (!substrate.docsBackendReady()) {
						ragMachine.transition("CONTEXT_REFRESH", "lightrag_query:unconfigured");
						const degraded = await hindsightRagFallback(
							substrate,
							surface,
							record.question as string,
							entityList,
							relationList,
							"lightrag-not-configured",
						);
						setCachedRagResult(key, degraded);
						sendJson(res, 200, withLightragNotice(degraded));
						return;
					}
					const augmented = augmentRagQuery(record.question as string, entityList, relationList);
					ragMachine.transition("CONTEXT_REFRESH", "lightrag_query:retrieve");
					let lastReason = "lightrag unreachable";
					for (let attempt = 0; attempt <= config.ragMachine.maxRetries; attempt += 1) {
						if (attempt > 0) await ragRetryDelay(config.ragMachine.retryBaseMs, attempt);
						const answered = await substrate.lightragQuery(lightrag, {
							question: augmented,
							...(isLightragQueryMode(mode) ? { mode } : {}),
							...(typeof topK === "number" ? { topK } : {}),
						});
						if (answered.ok) {
							const state = ragMachine.recordSuccess("lightrag_query:served", report);
							const result = {
								backend: config.docsBackend,
								chunks: answered.chunks,
								graph: ragGraphCounts(answered.chunks, entityList, relationList),
								state,
								degraded: answered.partial !== undefined,
								...(answered.partial === undefined ? {} : { reason: answered.partial }),
							};
							// A partial answer is not kept for replay: the next call may have the whole ranking.
							if (answered.partial === undefined) setCachedRagResult(key, result);
							sendJson(res, 200, withLightragNotice(result));
							return;
						}
						lastReason = answered.reason;
						// An open plane breaker refused the call without reaching LightRAG: another attempt would be refused too, so it is not retried.
						// A call that consumed the whole query budget is not retried either: the budget already priced one cold graph query.
						if (answered.reason === LIGHTRAG_CIRCUIT_OPEN || answered.timedOut === true) break;
					}
					ragMachine.recordFailure(config.ragMachine, `lightrag_query: ${lastReason}`, report);
					const degraded = await hindsightRagFallback(
						substrate,
						surface,
						record.question as string,
						entityList,
						relationList,
						lastReason,
					);
					setCachedRagResult(key, degraded);
					sendJson(res, 200, withLightragNotice(degraded));
				} finally {
					if (admission === "probe") ragMachine.settleProbe();
				}
				return;
			}

			// SPE-19388: the RAG machine snapshot for pollers. Behind the bearer like
			// any other route; it carries counters and a hash, no lesson content.
			// Pollers detect change by comparing `stateHash`.
			if (req.method === "GET" && url.pathname === "/rag/state") {
				sendJson(res, 200, ragMachine.snapshot());
				return;
			}

			// U6 (DOCS-03): the documented refresh triggers, wired. A post-merge hook asks
			// for the `agent-substrate` dataset (the default); the skills-sync tick names
			// `agent-skills`. A refresh first moves documents through the guarded ingest
			// `docs_ingest` serves — the same redaction, refusals and content-hash
			// idempotency, so the conventions cannot drift apart — and only then records
			// the version: a trigger that answered ok while search still held the old
			// files would be recording a refresh that never happened. This deployment
			// ingests the dataset whose checkout it holds; a dataset with no configured
			// ingest root here is a truthful noop, not a fake refresh. Three doors are
			// deliberate: an unauthenticated caller is refused before the body is read,
			// a remote caller is refused even with a valid token (the trigger drives
			// host-local automation and is loopback-only by design), and a repeat
			// carrying the newest version's own commit and content hash re-answers it
			// without ingesting or recording a second version — a webhook retry is
			// cheap by hash. Since uplift-2 R6 the ingest runs in the background: the
			// route answers 202 with a job id at once (its caller, the skills-sync
			// tick, gives up after 3 s while a real parse takes up to a minute per
			// page), and `?wait=1` keeps the synchronous answer for operators.
			if (req.method === "POST" && url.pathname === "/docs/merge-trigger") {
				if (surface === null) {
					sendJson(res, 401, { error: MERGE_TRIGGER_NEEDS_SURFACE });
					return;
				}
				if (!isLoopbackRemote(req.socket.remoteAddress) || isProxied(req.headers)) {
					sendJson(res, 403, { error: "docs merge-trigger is a loopback route; the caller is not loopback" });
					return;
				}
				// DOCS-02: ingestion accepts only authenticated callers that are not VM
				// guests — a guest that could drive ingest could also create a missing
				// shared dataset through the ensure step below. Same door as
				// memory-retain's guest refusal.
				if (config.vmGuest) {
					sendJson(res, 403, { error: "docs merge-trigger refuses VM guests: guests do not drive ingest" });
					return;
				}
				const parsed: unknown = JSON.parse(await readBody(req));
				if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
					sendJson(res, 400, { error: "request body must be a JSON object" });
					return;
				}
				const body = parsed as Record<string, unknown>;
				const dataset = typeof body.dataset === "string" ? body.dataset : MERGE_TRIGGER_DATASET;
				// The known datasets are the planning registry's repos, the skills library and the corpus (`knownDocsDatasets`).
				// An array lookup takes no inherited name ("constructor", "__proto__"), so an unknown name cannot reach the refresh.
				const known = await substrate.knownDocsDatasets();
				if (!known.includes(dataset)) {
					sendJson(res, 400, {
						error: `unknown dataset ${JSON.stringify(dataset.slice(0, 80))}; known: ${known.join(", ")}`,
					});
					return;
				}
				if (typeof body.commit !== "string" || body.commit.length === 0 || typeof body.content_sha256 !== "string" || body.content_sha256.length === 0) {
					sendJson(res, 400, { error: "commit and content_sha256 are required" });
					return;
				}
				const fields = { dataset, commit: body.commit, content_sha256: body.content_sha256 };
				// Audited under `docs_ingest`, the fail-closed name the write it performs
				// is decided under — a merge-trigger nobody recorded is an unrecorded
				// publication, same as an ingest nobody recorded.
				if (!(await auditedRest(res, observability, surface, "docs_ingest", fields))) return;
				// The selected plane decides: a LightRAG deployment with lightrag unset still refreshes.
				if (!substrate.docsBackendReady()) {
					// The null-block idiom: no docs plane is configured, so the trigger
					// asks for nothing that exists — answered quietly, no plane call made.
					sendJson(res, 200, { ok: true, dataset, noop: true, reason: "docs-plane-unconfigured" });
					return;
				}
				const newest = await substrate.latestDocsVersion(dataset);
				if (newest && newest.commit === fields.commit && newest.content_sha256 === fields.content_sha256) {
					sendJson(res, 200, { ok: true, version: newest, created: false, idempotent: true });
					return;
				}
				const source = localIngestSource(dataset, config, options.docsIngestBaseDir ?? process.cwd());
				if (source === undefined) {
					// This server holds no checkout of that dataset, so there is nothing it
					// can truthfully ingest: a noop that says so, and no version recorded.
					// The trigger itself is still evidence (skills-sync fast-forwarded).
					substrate.noteDocsTrigger(dataset);
					sendJson(res, 200, { ok: true, dataset, noop: true, reason: "no-configured-ingest-root" });
					return;
				}
				substrate.noteDocsTrigger(dataset);
				// The service reads the checkout's roots and pages, ensures the dataset, runs
				// the guarded ingest and records the version, in that order, in the
				// background; the 202 is audited above like the 200 was. A plane
				// refusal under `?wait=1` is an outage of the docs plane, not a
				// permission decision about the caller: 503 with the reason. A checkout that
				// cannot be read fails the job the same way and the pinned version keeps serving.
				const accepted = await substrate.startDocsRefresh(
					{ ...fields, roots: source.roots, pages: source.pages, ...(source.head === undefined ? {} : { head: source.head }) },
					surface,
					{ wait: url.searchParams.get("wait") === "1" },
				);
				sendJson(res, accepted.status, accepted.body);
				return;
			}

			// A proposal spends the owner's GitHub credential, so an anonymous caller is refused
			// before the body is read, even on a run that otherwise allows untokened callers.
			// A batch of up to PROPOSE_BATCH_MAX proposals is read to the batch cap; the single
			// 1 MB cap still holds for one proposal, and the batch has its own total.
			if (req.method === "POST" && url.pathname === "/skills/propose") {
				if (surface === null) {
					sendJson(res, 401, { error: PROPOSAL_NEEDS_SURFACE });
					return;
				}
				const raw = await readBody(req, MAX_BODY_BYTES * PROPOSE_BATCH_MAX);
				let body: unknown;
				try {
					body = JSON.parse(raw);
				} catch (cause) {
					if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
						sendJson(res, 413, { error: "request body too large" });
						return;
					}
					throw cause;
				}
				const fields = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
				// Audited under the tool's own name, fail-closed, before the field check and before any git work.
				// A parsed object that will be rejected (`mode: "merge"`) is still a proposal attempt.
				if (fields && !(await auditedRest(res, observability, surface, "skills_propose", fields))) return;
				const batch = isProposalBatch(body);
				const problem = batch ? proposalBatchProblem(body) : proposalBodyProblem(body);
				if (problem) {
					sendJson(res, 400, { error: problem });
					return;
				}
				const sizeProblem = batch
					? proposalBatchSizeProblem(body as object)
					: proposalBodySizeProblem((fields ?? {}) as object);
				if (sizeProblem) {
					sendJson(res, 413, { error: "request body too large" });
					return;
				}
				try {
					sendJson(
						res,
						200,
						batch
							? await substrate.proposeSkills(toProposalRequests(fields ?? {}), { surface, isOperator: caller.isOperator }, toProposalShared(fields ?? {}))
							: await substrate.proposeSkill(toProposalRequest(fields ?? {}), { surface, isOperator: caller.isOperator }),
					);
				} catch (cause) {
					const failure = proposalFailure(cause);
					if (failure === null) throw cause;
					sendJson(res, failure.status, failure.body);
				}
				return;
			}

			// An approval is an operator's decision on what the registry says is published, and it asks the owner's
			// GitHub credential about a pull request. A caller with no surface (401) and one that is not an operator (403;
			// a swarm surface and `substrate` never are) are both refused before the body is read, parsed or audited: an
			// oversize or malformed body, or an audit outage, never changes a refusal into another status.
			if (req.method === "POST" && url.pathname === "/skills/approve") {
				if (surface === null) {
					sendJson(res, 401, { error: APPROVAL_NEEDS_SURFACE });
					return;
				}
				if (!caller.isOperator) {
					sendJson(res, 403, { error: APPROVAL_NEEDS_OPERATOR });
					return;
				}
				const body = JSON.parse(await readBody(req)) as unknown;
				const fields = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
				if (fields && !(await auditedRest(res, observability, surface, "skills_approve", fields))) return;
				const problem = approvalBodyProblem(body);
				if (problem) {
					sendJson(res, 400, { error: problem });
					return;
				}
				try {
					sendJson(res, 200, await substrate.approveSkill(toApprovalRequest(fields ?? {}), { surface, isOperator: caller.isOperator }));
				} catch (cause) {
					const failure = approvalFailure(cause);
					if (failure === null) throw cause;
					sendJson(res, failure.status, failure.body);
				}
				return;
			}

			// The registry read: approved skills by default, any authenticated surface (the projector's is `substrate`).
			// A caller with no surface is refused before the audit and the read.
			if (req.method === "GET" && url.pathname === "/skills") {
				if (surface === null) {
					sendJson(res, 401, { error: LIST_NEEDS_SURFACE });
					return;
				}
				const state = url.searchParams.get("state") ?? undefined;
				if (!(await auditedRest(res, observability, surface, "skills_list", state === undefined ? {} : { state }))) return;
				try {
					sendJson(res, 200, await substrate.listSkills(state === undefined ? {} : { state }, { surface, isOperator: caller.isOperator }));
				} catch (cause) {
					const failure = approvalFailure(cause);
					if (failure === null) throw cause;
					sendJson(res, failure.status, failure.body);
				}
				return;
			}

			// ── live steering GA (phase 67): the steering tools as REST routes, running the tools' own functions with the tools' own
			// audit class, admission class (`ROUTE_CLASSES`) and operator rule. Each needs a bearer that names a surface, and answers
			// 404 while SUBSTRATE_PLANNING_STEERING is off, as the tools are not registered then. The author of a directive is the
			// bearer's surface and only an operator may write: no route takes an author field.
			if (req.method === "POST" && url.pathname === "/steering/sessions") {
				if (!steeringRouteOpen(res, substrate, surface)) return;
				const input = LIVE_SESSION_UPDATE_INPUT.omit({ session_binding: true, session_id: true, previous_state: true }).parse(JSON.parse(await readBody(req)));
				sendJson(res, 200, await substrate.updateLiveSession({ surface, isOperator: caller.isOperator }, input, { transport: "rest" }));
				return;
			}
			if (req.method === "POST" && (url.pathname === "/steering/sessions/heartbeat" || url.pathname === "/steering/sessions/close")) {
				if (!steeringRouteOpen(res, substrate, surface)) return;
				const input = LIVE_SESSION_TARGET_INPUT.omit({ session_binding: true }).parse(JSON.parse(await readBody(req)));
				const options = { sessionBinding: sessionBindingOf(req), transport: "rest" as const };
				const result = url.pathname === "/steering/sessions/close"
					? await substrate.closeLiveSession({ surface, isOperator: caller.isOperator }, input, options)
					: await substrate.heartbeatLiveSession({ surface, isOperator: caller.isOperator }, input, options);
				sendJson(res, 200, result);
				return;
			}
			if (req.method === "GET" && url.pathname === "/steering/sessions") {
				if (!steeringRouteOpen(res, substrate, surface)) return;
				const query = parseSessionsQuery(url.searchParams);
				if (!query.ok) {
					sendJson(res, 400, { error: query.error });
					return;
				}
				sendJson(res, 200, await substrate.listLiveSessions({ surface, isOperator: caller.isOperator }, query.value));
				return;
			}

			if (req.method === "GET" && url.pathname === "/steering/directives") {
				if (!steeringRouteOpen(res, substrate, surface)) return;
				const query = parseDirectivesQuery(url.searchParams);
				if (!query.ok) {
					sendJson(res, 400, { error: query.error });
					return;
				}
				const listed = await substrate.readLiveDirectives({ surface, isOperator: caller.isOperator }, query.value, sessionBindingOf(req));
				sendJson(res, 200, listed);
				return;
			}

			if (req.method === "POST" && url.pathname === "/steering/queue") {
				if (!steeringRouteOpen(res, substrate, surface)) return;
				const input = parseQueueBody(JSON.parse(await readBody(req)));
				if (!input.ok) {
					sendJson(res, 400, { error: input.error });
					return;
				}
				const queued = await queueSteering(substrate.steering, { surface, isOperator: caller.isOperator }, { ...input.value, session_binding: sessionBindingOf(req) }, undefined, "rest");
				sendSteeringResult(res, queued);
				return;
			}

			if (req.method === "POST" && url.pathname === "/steering/acknowledge") {
				if (!steeringRouteOpen(res, substrate, surface)) return;
				const input = parseAcknowledgeBody(JSON.parse(await readBody(req)));
				if (!input.ok) {
					sendJson(res, 400, { error: input.error });
					return;
				}
				sendSteeringResult(res, await acknowledgeSteeringWithState(substrate.steering, { surface, isOperator: caller.isOperator }, { ...input.value, session_binding: sessionBindingOf(req) }, substrate.sessionState, undefined, "rest"));
				return;
			}

			if (req.method === "GET" && url.pathname === "/steering/wait") {
				if (!steeringRouteOpen(res, substrate, surface)) return;
				const query = parseWaitQuery(url.searchParams, config.steeringWaitMaxMs);
				if (!query.ok) {
					sendJson(res, 400, { error: query.error });
					return;
				}
				// The poll's own slot, not a token of the shared budget: a full class refuses in the budget's shape, before any hold.
				const release = longPolls.acquire();
				if (release === null) {
					send(res, 429, JSON.stringify(longPollBody()), "application/json", { "retry-after": String(LONG_POLL_RETRY_AFTER_S) });
					return;
				}
				try {
					// A client that goes away ends its wait: the waiter leaves the registry with its timer and listener.
					const gone = new AbortController();
					res.on("close", () => gone.abort());
					const { timeoutMs } = query.value;
					const waited = await substrate.waitLiveDirectives({ surface, isOperator: caller.isOperator }, query.value, sessionBindingOf(req), gone.signal);
					switch (waited.status) {
						case "directive":
							sendJson(res, 200, { directive: restDirective(waited.record, substrate.steering.inbox?.sequenceOf(waited.record.directive.id) ?? null), wait_ms: timeoutMs });
							return;
						case "busy":
							send(res, 429, JSON.stringify({ error: `too many waiters for this ${waited.scope === "session" ? "session" : "server"}` }), "application/json", { "retry-after": "1" });
							return;
						case "aborted":
							return;
						case "timeout":
						case "closed":
							// No body to carry `wait_ms`, so the wait this request got rides a header.
							res.writeHead(204, { "x-steering-wait-ms": String(timeoutMs) });
							res.end();
							return;
					}
				} finally {
					// Every exit ends here: a directive, the timeout, a disconnect, a busy or closed registry, or a throw.
					release();
				}
			}

			if (req.method === "GET" && url.pathname === "/session/context") {
				if (surface === null) {
					sendJson(res, 401, { error: SESSION_CONTEXT_NEEDS_SURFACE });
					return;
				}
				// Opt-in with the sessions feature set: off, the route refuses with the typed reason the tool answers, and the call is
				// audited as that refusal. It reads nothing.
				if (!config.briefSessions) {
					if (!(await auditedRest(res, observability, surface, "session_context", { refused: SESSION_CONTEXT_DISABLED }))) return;
					sendJson(res, 503, { refused: true, reason: SESSION_CONTEXT_DISABLED, error: SESSION_CONTEXT_DISABLED_MESSAGE });
					return;
				}
				const parsed = parseSessionContextArgs({
					repo_id: url.searchParams.get("repo_id") ?? undefined,
					session_id: url.searchParams.get("session_id") ?? undefined,
					limit: url.searchParams.get("limit") ?? undefined,
				});
				if (!parsed.ok) {
					sendJson(res, 400, { error: parsed.error });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "session_context", { repo_id: parsed.value.repoId, session_id: parsed.value.sessionId, limit: parsed.value.limit ?? null }))) return;
				const contextScope = await substrate.scopedRepoRefusal("session_context", surface, parsed.value.repoId, true);
				if (contextScope !== null) {
					sendJson(res, contextScope.status, contextScope.body);
					return;
				}
				sendJson(res, 200, await substrate.sessionContext(parsed.value));
				return;
			}

			// The worktree registry (phase 68). A report names a host's checkouts, so an anonymous caller is refused before the body
			// is read, even on a run that allows untokened callers. A registry that is off, a VM guest and a server with no index are
			// refused just as early, so nothing is read, audited or stored. The accepted report is audited fail-closed.
			if (req.method === "POST" && url.pathname === "/worktrees/report") {
				if (surface === null) {
					sendJson(res, 401, { error: WORKTREE_REPORT_NEEDS_SURFACE });
					return;
				}
				const refusal = substrate.worktreeGate(true);
				if (refusal !== null) {
					sendJson(res, refusal.status, refusal.body);
					return;
				}
				// The cap is the contract's own constant, which the CLI's report splitter reads too, so the two cannot drift.
				const checked = validateWorktreeReport(JSON.parse(await readBody(req, WORKTREE_REPORT_MAX_BYTES)));
				if (!checked.ok) {
					sendJson(res, 400, { error: "worktrees.invalid", problem: checked.problem });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "worktree_report", { host: checked.value.host, worktrees: checked.value.worktrees.length }))) return;
				const outcome = await substrate.reportWorktrees(checked.value, surface);
				if (!outcome.ok) {
					sendJson(res, outcome.status, outcome.body);
					return;
				}
				sendJson(res, 200, { stored: outcome.stored, removed: outcome.removed });
				return;
			}

			// The prune guard's question (phase 68): the unexpired leases of one graph. It reads graph data the `graph_get` tool
			// already serves and writes nothing, so it is audited under that tool's name (fail-open, class `read`) and is not
			// behind SUBSTRATE_WORKTREE_REGISTRY. An index that is missing or did not answer is 503, never an empty list.
			if (req.method === "GET" && url.pathname === "/worktrees/claims") {
				if (surface === null) {
					sendJson(res, 401, { error: WORKTREE_CLAIMS_NEEDS_SURFACE });
					return;
				}
				const query = parseClaimsQuery(url.searchParams.get("graph_id") ?? undefined);
				if (!query.ok) {
					sendJson(res, 400, { error: "worktrees.invalid", problem: query.problem });
					return;
				}
				if (!(await auditedRest(res, observability, surface, "graph_get", { graph_id: query.value }))) return;
				const outcome = await substrate.worktreeClaims(query.value);
				if (!outcome.ok) {
					sendJson(res, outcome.status, outcome.body);
					return;
				}
				sendJson(res, 200, { graph_id: outcome.graph_id, claims: outcome.claims });
				return;
			}

			// The registry read, the same filters as the `worktree_list` tool and audited under its name, fail-open.
			if (req.method === "GET" && url.pathname === "/worktrees") {
				const refusal = substrate.worktreeGate(false);
				if (refusal !== null) {
					sendJson(res, refusal.status, refusal.body);
					return;
				}
				const query = parseWorktreeListQuery({
					repo: url.searchParams.get("repo") ?? undefined,
					host: url.searchParams.get("host") ?? undefined,
					state: url.searchParams.get("state") ?? undefined,
					limit: url.searchParams.get("limit") ?? undefined,
				});
				if (!query.ok) {
					sendJson(res, 400, { error: "worktrees.invalid", problem: query.problem });
					return;
				}
				const { repo, host, state, limit } = query.value;
				if (!(await auditedRest(res, observability, surface, "worktree_list", { ...(repo === null ? {} : { repo }), ...(host === null ? {} : { host }), state, limit }))) return;
				const outcome = await substrate.listWorktrees(query.value, surface);
				if (!outcome.ok) {
					sendJson(res, outcome.status, outcome.body);
					return;
				}
				sendJson(res, 200, { worktrees: outcome.worktrees, truncated: outcome.truncated });
				return;
			}

			if (url.pathname === "/mcp") {
				await handleMcp(req, res, substrate, caller, observability, claim, admission);
				return;
			}

			sendJson(res, 404, { error: `no route for ${req.method} ${url.pathname}` });
		} catch (cause) {
			if (cause instanceof LiveSessionBoundaryError) { sendSteeringResult(res, cause.refusal); return; }
			if (cause instanceof SteeringReadUnavailableError) { sendJson(res, 503, cause.result); return; }
			if (cause instanceof ZodError) { sendJson(res, 400, { error: "invalid request fields" }); return; }
			if (cause instanceof BodyTooLargeError) {
				sendJson(res, 413, { error: cause.message });
				return;
			}
			if (cause instanceof InvalidEventError || cause instanceof InvalidHandoffError) {
				if (req.method === "POST" && url.pathname === "/events" && cause instanceof InvalidEventError) {
					eventRefusal = classifyEventRefusal(400, cause.message) ?? "validation";
				}
				sendJson(res, 400, { error: cause.message, ...(cause instanceof IdempotencyRefusal ? { rule: cause.rule } : {}) });
				return;
			}
			if (cause instanceof SyntaxError) {
				if (req.method === "POST" && url.pathname === "/events") eventRefusal = "validation";
				sendJson(res, 400, { error: "request body is not valid JSON" });
				return;
			}
			const correlationId = randomUUID();
			process.stderr.write(
				`[substrate] ${req.method} ${url.pathname} correlation=${correlationId}: ${stderrCause(cause)}\n`,
			);
			if (!res.headersSent) sendJson(res, 500, { error: "internal error", correlation_id: correlationId });
		}
	}
	// These bound how long a request may take to arrive, not how long a response may run. There is no connection
	// cap: `/events/stream` holds its connection open by design.
	server.headersTimeout = HEADERS_TIMEOUT_MS;
	server.requestTimeout = REQUEST_TIMEOUT_MS;
	const close = server.close.bind(server);
	server.close = ((callback?: (err?: Error) => void) => {
		anonymousLog.stop();
		refusalLog.stop();
		loopLag.stop();
		leaseSweeper?.stop();
		// A held `GET /steering/wait` would keep `close` waiting for its connection: end every waiter so none outlives the server.
		substrate.steeringWaiters.closeAll();
		// A request still in flight can finish after the timers stop. Flush once more when
		// the server has actually closed, so its count still reaches stderr.
		return close((err?: Error) => {
			anonymousLog.flush();
			refusalLog.flush();
			callback?.(err);
		});
	}) as typeof server.close;
	return server;
}

/**
 * The body of one stream frame: the same event shape `/events/query` returns for
 * a read without payload. Mirrors `rowToEvent` in `service.ts` — Greptime hands
 * back loosely typed rows and epoch millis — and adds no redaction of its own,
 * because these rows were redacted on the write path, exactly as for every other
 * read of them. `payload` is not selected, the read path's default.
 */
function ledgerEventFrame(row: Record<string, unknown>): string {
	const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
	return JSON.stringify({
		id: String(row.id),
		ts: new Date(Number(row.ts)).toISOString(),
		surface: String(row.surface),
		session_id: text(row.session_id),
		graph_id: text(row.graph_id),
		node_id: text(row.node_id),
		linear_identifier: text(row.linear_identifier),
		step: row.step === null || row.step === undefined ? null : Number(row.step),
		repo: text(row.repo),
		branch: text(row.branch),
		actor: String(row.actor),
		kind: String(row.kind),
		summary: String(row.summary),
		hash: String(row.hash),
		prev: text(row.prev),
	});
}

/**
 * Open one Server-Sent Events response: resolve the cursor, then hand the
 * response to a poll loop that writes one `id:`/`data:` frame per ledger event,
 * in (ingested_at, id) order, until the client goes away or the stream idles out.
 *
 * Everything before the response headers is setup: a failure there throws, and
 * the route answers an ordinary error — fail-open means the caller learns the
 * stream did not open, not that it silently got nothing. Once the headers are
 * written the failure rule inverts: a ledger that will not answer skips its tick
 * and the connection stays open, because tearing down every consumer on one
 * blip would make the stream less reliable than the polling it replaces.
 *
 * The ledger is the buffer. No fan-out list, no queue beyond the socket's own,
 * and no shared state an emit path could touch: each connection's whole
 * footprint is its cursor, one unref'd interval, and whatever it has not yet
 * flushed.
 */
/**
 * The position an empty ledger starts a cursorless stream at: before every
 * record the ledger can ever hold, so the first later event is strictly after
 * it and is delivered. A null with no boundary would mean "read the tip at the
 * first tick" — and the tip would then name the very event that arrived first.
 */
const LEDGER_START: CursorPosition = { id: "", ingestedAt: 0 };

async function openEventStream(
	res: ServerResponse,
	greptime: GreptimeClient,
	cursorId: string,
	bounds: { pollMs: number; idleMs: number; batch: number; maxBacklogBytes: number },
	bus: EventBus | null,
): Promise<void> {
	// The connection-life listeners go on before any await, because the setup
	// reads below are the first async steps and a cursorless client can vanish
	// while `latestPosition()` is still pending — before the headers, and
	// before anything else would notice. Ending the socket during setup has to
	// leave no timer behind.
	let timer: ReturnType<typeof setInterval> | null = null;
	let closed = false;
	let unsubscribe: (() => void) | null = null;

	const cleanup = (): void => {
		if (closed) return;
		closed = true;
		if (timer !== null) {
			clearInterval(timer);
			timer = null;
		}
		if (unsubscribe !== null) {
			unsubscribe();
			unsubscribe = null;
		}
	};
	// Both ends of the connection's life — a normal end, a client that vanished,
	// a socket error — land here, and the timer never outlives any of them.
	res.on("close", cleanup);
	res.on("error", cleanup);

	// Setup. An id the ledger does not know replays nothing: the stream starts
	// live from the tip, which is also the honest answer for a cursor older than
	// the ledger's memory — there is nothing behind it left to replay.
	let resolved: CursorPosition | null = null;
	if (cursorId !== "") {
		try {
			resolved = await greptime.cursorPosition(cursorId);
		} catch (cause) {
			throw new Error(`the ledger would not resolve the stream cursor: ${redact(String(cause))}`);
		}
	}
	// The live start is captured before the response opens, not on the first
	// tick: a tip read after the first poll would adopt the events that arrived
	// between connect and that tick as the starting cursor — sent to no one —
	// and an empty ledger read late would swallow its first event. "Live" means
	// everything after the position the ledger already had when the caller
	// connected, or from the very first event when it was empty.
	let cursor: CursorPosition;
	if (resolved !== null) {
		cursor = resolved;
	} else {
		try {
			cursor = (await greptime.latestPosition()) ?? LEDGER_START;
		} catch (cause) {
			throw new Error(`the ledger would not resolve the stream start: ${redact(String(cause))}`);
		}
	}
	// The socket died during those reads: the response has nobody left to open
	// for, and a setup that went on to write headers and start the interval
	// would create a timer whose cleanup had already fired. Returning here is
	// the whole point of the listeners sitting above the setup.
	if (closed || res.destroyed) return;

	res.writeHead(200, {
		"content-type": "text/event-stream; charset=utf-8",
		"cache-control": "no-cache, no-transform",
		// The stream *is* the response; when it ends the connection has no further
		// use, and closing it lets a server shutdown wait on no idle socket.
		connection: "close",
	});
	// A reconnect hint an EventSource honours; custom consumers ignore it.
	res.write("retry: 5000\n\n");

	let polling = false;
	let wakeAgain = false;
	let lastActivity = Date.now();

	const tick = (): void => {
		if (closed || polling) return;
		polling = true;
		void (async () => {
			try {
				// Checked after the read on purpose, not before it: a client that
				// vanished mid-poll still made its last read, which is what keeps a
				// leaked timer observable — the disconnect test counts ledger reads,
				// and a timer nobody cleared would keep counting after the socket
				// closed.
				if (res.destroyed || res.writableEnded) return;
				if (Date.now() - lastActivity >= bounds.idleMs) {
					// Idle close. The client reconnects with Last-Event-ID and resumes
					// exactly where this cursor stopped; the ledger held the gap, not
					// this process.
					res.end();
					cleanup();
					return;
				}
				const positions = await greptime.eventIdsAfter(cursor, bounds.batch);
				if (positions.length === 0) return;
				// Positions, not ids: each carries `eventTs`, which bounds the row read in time (uplift-2 R5).
				const rows = await greptime.eventsByIds(positions);
				const byId = new Map(rows.map((row) => [String(row.id), row]));
				for (const position of positions) {
					const row = byId.get(position.id);
					// The event row is written before its ingest record, so a position
					// without a row is not a state storage reaches; if it ever lies,
					// stop on it and retry the same cursor rather than skip a frame in
					// silence.
					if (!row || !Number.isFinite(Number(row.ts))) return;
					res.write(`id: ${position.id}\ndata: ${ledgerEventFrame(row)}\n\n`);
					cursor = position;
					lastActivity = Date.now();
					// Slow consumer: the unflushed backlog is the memory this one
					// connection costs the server, and past the cap the connection is
					// worth less than the memory. Destroying it fires `close`, clears
					// the timer, and the client replays from its Last-Event-ID.
					if (res.writableLength > bounds.maxBacklogBytes) {
						res.destroy();
						cleanup();
						return;
					}
				}
			} catch {
				// A ledger that will not answer is a skipped tick, not a torn-down
				// stream: the cursor stays put, and the next poll retries it.
			} finally {
				polling = false;
				if (wakeAgain) {
					wakeAgain = false;
					tick();
				}
			}
		})();
	};

	// Phase 50: a hint reads the ledger now instead of at the next poll. It only wakes the loop; the ledger
	// decides what is sent, so a lost or late hint costs latency and nothing else.
	const wake = (): void => {
		if (polling) wakeAgain = true;
		else tick();
	};

	// The subscription lives as long as the response: cleanup releases it on close, error and idle close alike.
	if (bus !== null) unsubscribe = bus.subscribe(() => wake());
	// Unref'd, like every other timer this server holds: an open stream must not
	// be the thing keeping a closing process alive.
	timer = setInterval(tick, bounds.pollMs);
	timer.unref?.();
}

/**
 * The SDK's Node transport in stateless mode (no session id generator), behind the `Transport` interface.
 *
 * The SDK declares that transport's three callbacks as accessors typed `T | undefined`, which the interface's
 * optional fields refuse under `exactOptionalPropertyTypes`. This holds the callbacks as plain optional fields
 * and forwards each callback and each call to the SDK transport one for one, so the wire behaviour is the SDK's.
 */
class StatelessHttpTransport implements Transport {
	onclose?: () => void;
	onerror?: (error: Error) => void;
	onmessage?: <T extends JSONRPCMessage>(message: T, extra?: MessageExtraInfo) => void;
	readonly inner = new StreamableHTTPServerTransport({});

	constructor() {
		this.inner.onclose = () => this.onclose?.();
		this.inner.onerror = (error) => this.onerror?.(error);
		this.inner.onmessage = (message, extra) => this.onmessage?.(message, extra);
	}

	start(): Promise<void> {
		return this.inner.start();
	}

	send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
		return this.inner.send(message, options);
	}

	close(): Promise<void> {
		return this.inner.close();
	}
}

/**
 * Stateless MCP: a fresh server and transport per request. The substrate holds
 * no per-session state of its own — everything it knows lives in Postgres and
 * Greptime — so there is nothing for a long-lived session to protect.
 *
 * The audit gate runs here, between reading the body and connecting the transport.
 * Putting it in front of the dispatcher rather than inside each tool is what makes
 * "a fail-closed tool cannot run unaudited" structural instead of a rule every
 * future tool has to remember — the same reasoning as `assertAppendOnly` living in
 * the ledger client rather than at each call site.
 */
async function handleMcp(
	req: IncomingMessage,
	res: ServerResponse,
	substrate: Substrate,
	caller: McpCaller,
	observability: Observability,
	claim: { surface: string },
	admission: Admission,
): Promise<void> {
	if (req.method !== "POST") {
		// Stateless mode has no server-initiated stream to attach to.
		res.writeHead(405, { allow: "POST" }).end();
		return;
	}
	// Refused on the declared size before a byte of the body is read. `readBody`'s cap still holds for a body
	// that declares less than it sends.
	const declared = Number(req.headers["content-length"] ?? 0);
	if (declared > DOCS_MAX_BODY_BYTES) {
		send(res, 413, JSON.stringify({ error: `request body is over ${DOCS_MAX_BODY_BYTES} bytes` }), "application/json", { connection: "close" });
		return;
	}
	const raw = await readBody(req, DOCS_MAX_BODY_BYTES);
	const body: unknown = raw ? JSON.parse(raw) : undefined;
	rememberClaim(claim, body);

	// uplift-3 N3: the batch is costed here, where its members are known — one
	// token per `tools/call` of each member's class — and refused whole before
	// any member runs and before the audit, which records actions, not refusals.
	// One request token alone would let a batch of fifty calls cost one.
	const calls = toolCallsIn(body);
	// Refused before admission and the audit, and with a reply that says why: the registry alone would answer "not found".
	if (isGuestSurface(caller.surface)) {
		const answer = guestMcpRefusal(body);
		if (answer !== undefined) {
			sendLiveRefusal(res, answer);
			return;
		}
	}
	// Phase 72, default deny: under scoping a tool no declaration names is refused before any member of the batch runs.
	if (substrate.config.repoScope.enforced) {
		for (const call of calls) {
			if (toolDeclaration(call.tool) === undefined) {
				if (caller.surface === null) await auditRest(observability, null, "not-declared-for-scope", { tool_sha256: refusalDigest(call.tool) });
				const refusal = await substrate.refuseUndeclared(call.tool, caller.surface);
				sendJson(res, refusal.status, refusal.body);
				return;
			}
		}
	}
	const refused = await admitBatch(admission, caller.surface, calls);
	if (refused !== null) {
		sendBudgetRefusal(res, refused, budgetRefusal(body, refused));
		return;
	}

	const prepared = await settleLiveStep(res, body, () => substrate.prepareLiveBatch(caller, calls));
	if (prepared === undefined) return;
	if (!prepared.ok) {
		const retry: Record<string, string> = prepared.refusal.status === "refused" && prepared.refusal.error.code === "principal-rate-limited" ? { "retry-after": String(prepared.refusal.error.retry_after_s) } : {};
		sendLiveRefusal(res, liveBatchRefusal(body, prepared.refusal), retry);
		return;
	}
	let preparedLiveDispatch: PreparedLiveDispatch | undefined;
	if (prepared.live) {
		const batch = prepared.batch;
		const audited = await settleLiveStep(res, body, () => substrate.auditPreparedBatch(batch, calls, "mcp"));
		if (audited === undefined) return;
		if (!audited.ok) { sendJson(res, 200, auditRefusal(body, audited.denials)); return; }
		preparedLiveDispatch = audited.dispatch;
	} else {
		const { denials } = await auditToolCalls(observability, caller.surface, calls);
		if (denials.size > 0) { sendJson(res, 200, auditRefusal(body, denials)); return; }
	}
	const server = createMcpServer(substrate, caller, { preparedLiveDispatch });
	const transport = new StatelessHttpTransport();
	res.on("close", () => {
		void transport.close();
		void server.close();
	});
	await server.connect(transport);
	await measureToolDispatch(observability, caller.surface, calls, () => transport.inner.handleRequest(req, res, body));
}
