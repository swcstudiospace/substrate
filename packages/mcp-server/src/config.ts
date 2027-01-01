/** LightRAG is the docs backend. */
/**
 * Configuration, loaded from the environment.
 *
 * Deployment reads /etc/substrate/substrate.env via the systemd unit's
 * EnvironmentFile. Nothing here ever reads a secret from the repo.
 */
import { type AnalyticsSettings, loadAnalyticsSettings } from "./analytics-settings.ts";
import { DEFAULT_TOKEN_REVOCATIONS_PATH, TokenRevocationStore, tokenRevocationStoreFor } from "./token-revocations.ts";
import { FABRIC_MODES, type FabricConfig, type FabricMode } from "./fabric-auth.ts";
import { type CognitionSettings, loadCognitionSettings } from "./cognition-settings.ts";
import type { BankTopologyMode } from "./memory-banks.ts";
import { parseMemoryQuota } from "./memory-quota.ts";
import { PlaneConfigError } from "./planes/plane-kit.ts";
import { parseNudgeMode, type NudgeMode } from "./nudges/types.ts";
import { workDriftFromEnv, type WorkDriftSettings } from "./work-drift.ts";
import { ConfigError } from "./config-error.ts";
import { FEATURE_SURFACES, type FeatureSurface } from "./dataplane/catalogue/spec.ts";
/** `loadConfig` refuses with this; `scripts/deploy-preflight.ts` reads it from the release's `config.ts`. */
export { ConfigError };
import {
	boundedInt,
	loadIndexArchiveSettings,
	loadLedgerSettings,
	loadMetricsHistorySettings,
	type IndexArchiveSettings,
	type LedgerSettings,
	type MetricsHistorySettings,
} from "./ledger-settings.ts";
import { loadCloudPlaneSettings, type CloudPlaneSettings } from "./planes/cloud-settings.ts";
import { type WriteGuardMode, parseWriteGuardMode } from "./write-guard.ts";
import { type RecallEnhanceSettings, loadRecallEnhanceSettings } from "./recall-enhance.ts";
import { type ExtraPlaneSettings, loadExtraPlaneSettings } from "./planes/plane-settings.ts";
import { loadSupersetSettings, type SupersetSettings } from "./planes/superset.ts";
import { loadSpacetimeSettings, type SpacetimeSettings } from "./planes/spacetime.ts";
import { loadSpacetimeControlSettings, type SpacetimeControlSettings } from "./planes/spacetime-control.ts";
import { type GpcSettings, loadGpcSettings } from "./gpc/settings.ts";
import { loadR2Settings, type R2Settings } from "./r2.ts";
import { createHash, timingSafeEqual } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { assertDevnetRpcUrl, assertEvmRpcUrl, CAST_DEFAULT, EVM_NETWORKS, isEvmAddress, isBase58Pubkey, isEvmHash, parseSignerSet, SignerSetError, SOLANA_CLI_DEFAULT, type EvmNetwork, type SignerSet } from "@substrate/ledger";
import type { EvmAnchorConfig } from "./evm-anchor.ts";
import { loadSloThresholds, type SloThresholds } from "@substrate/corpus";
import { ADMISSION_CLASSES, loadBreakerSettings, type AdmissionClass, type BreakerSettings } from "@substrate/observability";
import { loadBriefProfileConfig, type BriefProfileConfig } from "./brief-profile.ts";
import { ADMISSION_BREAKER_POLICIES, ADMISSION_MODES, type AdmissionBreakerPolicy, type AdmissionMode, type AdmissionSettings, type BucketLimit } from "./admission.ts";
import { classifyEndpoint, cloudEndpoint, hasEndpointTarget, parseCloudSuffixes, parseProxyAllow, pgRedirectTargetsLoopback, pgUrlHasHostRedirect, type CloudSuffixes, type DbPlane, type EndpointClass, type ProxyAllow } from "./db-endpoints.ts";
import { parseWriteAdmissionMode, type WriteAdmissionMode } from "./anda/write-admission.ts";
import { DEFAULT_INGEST_ROOTS } from "./docs-ingest.ts";
import { envFlag } from "./env-flag.ts";
import { loadInventoryConfig, type InventoryConfig } from "./hindsight-inventory.ts";
import { normalizeTtlSeconds } from "./lease.ts";
import { parseNatsMode, type NatsMode } from "./planes/nats.ts";
import { CONSUMER_LAG_COOLDOWN_MS, CONSUMER_LAG_THRESHOLD } from "./jetstream-lag.ts";
import { LEGACY_ENV_KEYS } from "./legacy-env.ts";
import { LINEAR_API_URL } from "./linear.ts";
import { parseContradictionMode, type ContradictionMode } from "./memory-contradiction.ts";
import { parseGrants, type MemoryGrant } from "./memory-policy.ts";
import { clampRecallBudgetMs, DEFAULT_RECALL_BUDGET_MS } from "./memory-recall.ts";
import { assertGreptimeEnforceAllowed, greptimeEvidenceRow, parseGreptimeRecallMode, type GreptimeRecallMode } from "./greptime-mode.ts";
import { NOTION_API_URL } from "./notion.ts";
import { DEFAULT_RETRIEVAL_KNOBS, type RetrievalKnobs } from "./planes/docs-wire.ts";
import { DEFAULT_LIGHTRAG_QUERY_TIMEOUT_MS, isLightragQueryMode, type LightragQueryMode } from "./planes/lightrag.ts";
import { railwayFromEnv, type RailwayConfig } from "./railway.ts";
import { hindsightBanksFromEnv } from "./planes/hindsight.ts";
import { claudeMemFromEnv, parseClaudeMemMode, type ClaudeMemConfig, type ClaudeMemMode } from "./planes/claude-mem.ts";
import { CLAUDE_MEM_WITHHELD_IDS_ENV, parseClaudeMemWithheldIds } from "./claude-mem-governance.ts";
import { loadRecallConfig, parseRecallScope, type RecallConfig, type RecallScope } from "./recall-snapshot.ts";
import { DEFAULT_TANDEM_OPTIONS, parseTandemOptions, type TandemOptions } from "./tandem-recall.ts";
import { loadCheckpointDirectory, loadPlanningSettings, planningPassSetting, type CheckpointDirectoryResult, type PlanningCheckout, type PlanningConfigResult } from "./planning/config.ts";
import { parseSubmitMode, type SubmitMode } from "./anda/ledger-submit.ts";
import { loadSteeringExpirySettings, loadSteeringSettings, steeringToolsRegistered, type SteeringConfigResult, type SteeringExpiryConfigResult } from "./planning/steering.ts";
import { steeringAuditTableEnabled } from "./planning/steering-store.ts";
import { STEERING_ANONYMOUS_ENV, STEERING_ANONYMOUS_MODES, steeringAnonymousMode, type SteeringAnonymousMode } from "./planning/steering-anonymous-mode.ts";
import { loadBaselineDirectory, type BaselineDirectoryResult } from "./planning/baseline-store.ts";
import { loadLivenessSettings, type LivenessConfigResult } from "./planning/observer.ts";
import { DEFAULT_RETAIN_DRAIN_MS, DEFAULT_RETAIN_MAX_ATTEMPTS, DEFAULT_RETAIN_OUTBOX_MAX } from "./retain-outbox.ts";
import { DEFAULT_DEAD_LETTER_MAX, DEFAULT_EVENT_BUFFER_MAX, DEFAULT_EVENT_BUFFER_MAX_ATTEMPTS } from "./event-buffer.ts";
import { ANONYMOUS_SURFACE, EVENT_IDEMPOTENCY_MODES, MEMORY_EXPIRY_MODES, SURFACES, SWARM_SURFACES, isGuestSurface, isSwarmSurface, type EventIdempotencyMode, type MemoryExpiryMode, type Surface } from "./types.ts";
import { DEFAULT_WORKTREE_IDLE_DAYS, DEFAULT_WORKTREE_REGISTRY_TTL_S, type WorktreeRegistryMode } from "./worktree-registry.ts";
import { repoScopeFromEnv, type ParseOutcome, type RepoScope } from "./repo-scope.ts";
import { memoryScopeFromEnv, type MemoryScopeConfig } from "./memory-scope.ts";
// phase-F1:begin
import { presenceFromEnv, type PresenceSettings } from "./presence.ts";
// phase-F1:end
// phase-F13:begin
import { parseShadowGrantSeed, type SessionShadowSettings } from "./session-shadow.ts";
// phase-F13:end
// phase-F11:begin
import { steeringMessagingFromEnv, type SteeringMessagingSettings } from "./steering-messaging.ts";
// phase-F11:end
// phase-F24:begin
import { steeringPhasesFromEnv, type SteeringPhasesSettings } from "./steering-phase.ts";
// phase-F24:end
// phase-F19:begin
import { htilFromEnv, type HtilSettings } from "./htil-settings.ts";
// phase-F19:end
// phase-F15:begin
import { type MemoryDigestSettings, parseSubscriptionSeed } from "./memory-digest.ts";
// phase-F15:end
// phase-117c:begin (v117 phase 117, MF30 self-learning lessons; off by default)
import { parseLessonsMode, type LessonsMode } from "./lessons.ts";
// phase-F5:begin
import { type CourtMode, parseCourtMode } from "./court.ts";
// phase-F5:end
// phase-F21:begin
import { type CheckpointMode, parseCheckpointMode } from "./loop-phase-checkpoint.ts";
// phase-G5:begin
import { eventSeqFromEnv } from "./event-seq.ts";
// phase-G5:end
// phase-G4:begin
import { eventIdDeterministicFromEnv } from "./event-id.ts";
// phase-G4:end
// phase-G13:begin
import { type EventGateMode, parseEventGateMode } from "./event-gate.ts";
// phase-G13:end
// phase-G15:begin
import { type LeaseMode, parseLeaseMode } from "./aggregate-lease.ts";
// phase-G15:end
// phase-J1:begin
import { type LoopHealthSettings, loopHealthFromEnv } from "./loop-health.ts";
// phase-J1:end
// phase-J2:begin
import { loopBudgetFromEnv } from "./loop-budget.ts";
// phase-J2:end
// phase-J7:begin
import { failureModesFromEnv } from "./failure-modes.ts";
// phase-J7:end
// phase-J8:begin
import { phaseEntryFromEnv } from "./phase-entry.ts";
// phase-J8:end
// phase-J10:begin
import { programmeFromEnv } from "./programme-graph.ts";
// phase-J10:end
// phase-J9:begin
import { type DependencyMode, dependencyModeFromEnv } from "./loop-dependencies.ts";
// phase-J9:end
// phase-J11:begin
import { subgraphFromEnv } from "./subgraph-library.ts";
// phase-J11:end
// phase-J5:begin
import { gatePrecedentFromEnv } from "./gate-precedent.ts";
// phase-J5:end
// phase-J6:begin
import { diffRiskFromEnv } from "./diff-risk.ts";
import { insightsFromEnv } from "./insights/flag.ts";
// phase-J6:end
// phase-J3:begin
import { loopReplayFromEnv } from "./loop-replay-trace.ts";
// phase-J3:end
// phase-J4:begin
import { verdictsFromEnv } from "./verdict-graph.ts";
// phase-J4:end
// phase-G11:begin
import { type EventSchemaMode, parseEventSchemaMode } from "./event-schema.ts";
// phase-G11:end
// phase-G19:begin
import { type DrillSettings, drillsFromEnv } from "./drills.ts";
// phase-G19:end
// phase-G12:begin
import { eventSignFromEnv } from "./event-attest.ts";
// phase-G12:end
// phase-G1:begin
import { type EventOutboxSettings, eventOutboxFromEnv } from "./event-outbox.ts";
// phase-G1:end
// phase-G8:begin
import { type EventStreamSettings, eventStreamFromEnv } from "./event-stream.ts";
// phase-G8:end
// phase-G18:begin
import { type RetentionPolicy, retentionFromEnv } from "./retention-plan.ts";
// phase-G18:end
// phase-G14:begin
import { eventAckFromEnv } from "./event-ack.ts";
// phase-G14:end
// phase-G6:begin
import { consumersFromEnv } from "./consumer-registry.ts";
// phase-G6:end
// phase-F21:end
// phase-F22:begin
import { type FsmBinding, type FsmMode, parseFsmBindings, parseFsmMode } from "./fsm-contract-gate.ts";
// phase-F22:end
// phase-F34:begin
import { type CrewMode, parseCrewMode, parseCrewPhaseRequires } from "./crew-loops.ts";
import type { LoopPhase } from "./loop-event.ts";
// phase-F34:end
// phase-F23:begin
import { type FenceMode, parseFenceMode } from "./lease-fence.ts";
// phase-F23:end
// phase-F2:begin
import { type BlackboardMode, parseBlackboardMode } from "./blackboard.ts";
import { type DeltaRoomsConfig, parseDeltaRoomsConfig } from "./delta-rooms.ts";
import { type HuddleMode, parseHuddleMode } from "./huddle.ts";
import { type GuestTenants, parseGuestTenants } from "./guest-tenants.ts";
// phase-F2:end
// phase-F6:begin
import { type CapabilitySettings, parseCapabilityMode, parseCapabilityRegistry } from "./capability-routing.ts";
// phase-F6:end
// phase-F12:begin
import { type ArtefactSettings, parseArtefactSettings } from "./artefact-store.ts";
// phase-F12:end
// phase-F16:begin
import { parseSkillLendSeed, type SkillLendingSettings } from "./skill-lending.ts";
// phase-F16:end
// phase-F9:begin
import { trustWeightFromEnv } from "./trust-weight.ts";
// phase-F9:end
// phase-F3:begin
import { memoryPushFromEnv, type MemoryPushSettings } from "./memory-push.ts";
import { eventTypedFieldsFromEnv } from "./event.ts";
import { uiCardsFromEnv } from "./ui-cards.ts";
// phase-F3:end
// phase-117c:end

/** Default hermes-linear-connector base URL (D23-25). */
export const DEFAULT_HERMES_LINEAR_URL = "http://127.0.0.1:8792";
/** Default DoD gate wait: above the connector's own 30 s Linear call (D23-15.4). */
export const DEFAULT_DOD_GATE_TIMEOUT_MS = 35000;

/** Positive finite milliseconds, floored; anything else is the default. */
function parseDodGateTimeoutMs(raw: string | undefined): number {
	const ms = Number(raw?.trim());
	return Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : DEFAULT_DOD_GATE_TIMEOUT_MS;
}

/** The docs planes that can serve `docs_search` / `docs_ingest`: LightRAG, or the document index in the substrate's own Postgres (ADR 0029). */
export const DOCS_BACKENDS = ["lightrag", "index"] as const;
export type DocsBackend = (typeof DOCS_BACKENDS)[number];

/**
 * LightRAG reach. `LIGHTRAG_URL` names it; `LIGHTRAG_API_KEY` is sent when
 * the deployment guards reads/writes. Null leaves the LightRAG path
 * unconfigured: search degrades and ingest refuses.
 *
 * `queryMode` is the default mode for a query that names none and has no
 * `/mix` or `/hybrid` prefix (`SUBSTRATE_LIGHTRAG_QUERY_MODE`); absent means
 * `hybrid`. A LightRAG with no real LLM builds no knowledge graph and must use
 * `naive`.
 */
export interface LightragConfig {
	url: string;
	apiKey?: string;
	queryMode?: LightragQueryMode;
	/**
	 * Budget for one tool-door query (`docs_lightrag_query`), ms
	 * (`SUBSTRATE_LIGHTRAG_QUERY_TIMEOUT_MS`). `lightragFromEnv` resolves
	 * it when the variable is set; a config built without it falls back
	 * to `DEFAULT_LIGHTRAG_QUERY_TIMEOUT_MS` at the call site.
	 */
	queryTimeoutMs?: number;
}

/**
 * `SUBSTRATE_LIGHTRAG_QUERY_MODE`, case- and space-insensitive. Unset or blank
 * is no default (`mode` null); an unrecognised value is no default too, and is
 * carried back as `rejected` so a typo never silently picks a mode.
 */
export function resolveLightragQueryMode(env: Record<string, string | undefined> = process.env): { mode: LightragQueryMode | null; rejected: boolean } {
	const raw = env.SUBSTRATE_LIGHTRAG_QUERY_MODE?.trim().toLowerCase();
	if (!raw) return { mode: null, rejected: false };
	return isLightragQueryMode(raw) ? { mode: raw, rejected: false } : { mode: null, rejected: true };
}

/**
 * The substrate's LightRAG reach, or null when it has none.
 *
 * Reads `LIGHTRAG_URL` / `LIGHTRAG_API_KEY` and the `SUBSTRATE_LIGHTRAG_QUERY_MODE` default only.
 */
export function lightragFromEnv(env: Record<string, string | undefined> = process.env): LightragConfig | null {
	const url = env.LIGHTRAG_URL?.trim().replace(/\/+$/, "");
	if (!url) return null;
	const apiKey = env.LIGHTRAG_API_KEY?.trim();
	const { mode } = resolveLightragQueryMode(env);
	const queryTimeoutRaw = env.SUBSTRATE_LIGHTRAG_QUERY_TIMEOUT_MS;
	return {
		url,
		...(apiKey ? { apiKey } : {}),
		...(mode !== null ? { queryMode: mode } : {}),
		...(queryTimeoutRaw !== undefined && queryTimeoutRaw.trim() !== ""
			? { queryTimeoutMs: boundedInt(queryTimeoutRaw, DEFAULT_LIGHTRAG_QUERY_TIMEOUT_MS, 1_000, 240_000) }
			: {}),
	};
}

/** The LightRAG graph side-channel (ADR 0035). Both switches are off unless an `envFlag` on spelling. */
export interface DocsGraphSettings {
	/** `SUBSTRATE_DOCS_GRAPH`: `docs_search {graph: true}` and the recall `related` lines read the graph. */
	read: boolean;
	/** `SUBSTRATE_DOCS_GRAPH_FEED`: `packages/mcp-server/src/docs-graph-feed-run.ts` sends changed pages to LightRAG. */
	feed: boolean;
	/** `SUBSTRATE_DOCS_GRAPH_FEED_MAX_DOCS`: most pages one feed run sends. */
	feedMaxDocs: number;
	/** `SUBSTRATE_DOCS_GRAPH_FEED_PATHS`: the path prefixes a fed page must be under. */
	feedPaths: string[];
	/** The OpenAI-compatible endpoint probed before a feed run (`LIGHTRAG_EXTRACT_PROBE_URL`, `_MODEL`, `_API_KEY`); null without both URL and model. */
	probe: { url: string; model: string; apiKey?: string } | null;
}

export const DEFAULT_DOCS_GRAPH_FEED_PATHS: readonly string[] = [".planning/", "docs/adr/", "docs/"];

export function docsGraphFromEnv(env: Record<string, string | undefined> = process.env): DocsGraphSettings {
	const paths = (env.SUBSTRATE_DOCS_GRAPH_FEED_PATHS ?? "")
		.split(",")
		.map((path) => path.trim())
		.filter((path) => path !== "");
	const url = env.LIGHTRAG_EXTRACT_PROBE_URL?.trim();
	const model = env.LIGHTRAG_EXTRACT_PROBE_MODEL?.trim();
	const apiKey = env.LIGHTRAG_EXTRACT_PROBE_API_KEY?.trim();
	return {
		read: envFlag(env.SUBSTRATE_DOCS_GRAPH),
		feed: envFlag(env.SUBSTRATE_DOCS_GRAPH_FEED),
		feedMaxDocs: boundedInt(env.SUBSTRATE_DOCS_GRAPH_FEED_MAX_DOCS, 20, 1, 500),
		feedPaths: paths.length > 0 ? paths : [...DEFAULT_DOCS_GRAPH_FEED_PATHS],
		probe: url && model ? { url, model, ...(apiKey ? { apiKey } : {}) } : null,
	};
}

/** Default per-request timeout of the TEI client, ms (`SUBSTRATE_TEI_TIMEOUT_MS`). */
export const DEFAULT_TEI_TIMEOUT_MS = 10_000;
/** Default most texts per `/embed` request (`SUBSTRATE_TEI_BATCH`); the server's own limit can only lower it. */
export const DEFAULT_TEI_BATCH = 32;
/** Default seconds a cached embedding lives (`SUBSTRATE_EMBED_CACHE_TTL_S`): one week. */
export const DEFAULT_EMBED_CACHE_TTL_S = 604_800;

/**
 * The TEI (text-embeddings-inference) reach. `TEI_URL` names it; `TEI_API_KEY` is sent as a bearer token when set and
 * is never logged or reported. `model` and `dim` are the pins (`SUBSTRATE_TEI_MODEL`, `SUBSTRATE_TEI_DIM`): vectors of
 * two models are not comparable, so a server whose `/info` or answers differ from a pin is refused. A pin left unset is
 * learned from the first good answer and then held for the life of the process.
 */
export interface TeiConfig {
	url: string;
	apiKey?: string;
	model?: string;
	dim?: number;
	timeoutMs: number;
	batch: number;
}

/** The substrate's TEI reach, or null when `TEI_URL` is unset. A bad number falls back to its default, never a crash. */
export function teiFromEnv(env: Record<string, string | undefined> = process.env): TeiConfig | null {
	const url = env.TEI_URL?.trim().replace(/\/+$/, "");
	if (!url) return null;
	const apiKey = env.TEI_API_KEY?.trim();
	const model = env.SUBSTRATE_TEI_MODEL?.trim();
	const dimRaw = env.SUBSTRATE_TEI_DIM?.trim() ?? "";
	const dim = /^\d+$/.test(dimRaw) && Number(dimRaw) >= 1 && Number(dimRaw) <= 8192 ? Number(dimRaw) : undefined;
	return {
		url,
		...(apiKey ? { apiKey } : {}),
		...(model ? { model } : {}),
		...(dim !== undefined ? { dim } : {}),
		timeoutMs: boundedInt(env.SUBSTRATE_TEI_TIMEOUT_MS, DEFAULT_TEI_TIMEOUT_MS, 100, 120_000),
		batch: boundedInt(env.SUBSTRATE_TEI_BATCH, DEFAULT_TEI_BATCH, 1, 512),
	};
}

/** Default per-request timeout of the Databend warehouse client, ms (`SUBSTRATE_DATABEND_TIMEOUT_MS`). */
export const DEFAULT_DATABEND_TIMEOUT_MS = 4000;
/** Default warehouse freshness bound, s (`SUBSTRATE_DATABEND_FRESHNESS_S`): ingests older than this read stale in the fabric. */
export const DEFAULT_DATABEND_FRESHNESS_S = 86400;
/** Default warehouse database (`SUBSTRATE_DATABEND_DB`): the ADR 0016 shared contract name. */
export const DEFAULT_DATABEND_DATABASE = "substrate_warehouse";

/**
 * The Databend derived-warehouse reach (ADR 0016). `DATABEND_URL` names the HTTP query endpoint;
 * `DATABEND_USER` (default `root`) and `DATABEND_PASSWORD` (may be empty on loopback) go out as Basic
 * auth and are never logged or reported. `database` is `SUBSTRATE_DATABEND_DB`.
 */
export interface DatabendConfig {
	url: string;
	user: string;
	password?: string;
	database: string;
	timeoutMs: number;
}

/** The Databend warehouse reach, or null when `DATABEND_URL` is unset. A bad number falls back to its default, never a crash. */
export function databendFromEnv(env: Record<string, string | undefined> = process.env): DatabendConfig | null {
	const url = env.DATABEND_URL?.trim().replace(/\/+$/, "");
	if (!url) return null;
	return {
		url,
		user: env.DATABEND_USER?.trim() || "root",
		password: env.DATABEND_PASSWORD ?? "",
		database: env.SUBSTRATE_DATABEND_DB?.trim() || DEFAULT_DATABEND_DATABASE,
		timeoutMs: boundedInt(env.SUBSTRATE_DATABEND_TIMEOUT_MS, DEFAULT_DATABEND_TIMEOUT_MS, 100, 120_000),
	};
}

/** How far a warehouse feature may go: `off` never calls the warehouse, `shadow` calls and only reports, `enforce` lets its answers count. */
export type WarehouseFeatureMode = "off" | "shadow" | "enforce";

/** A warehouse feature mode from an env value: `shadow` or `enforce` (case- and space-insensitive); anything else is `off`, so a typo never switches a feature on (the `SUBSTRATE_ANDA` rule, per feature). */
function warehouseFeatureMode(raw: string | undefined): WarehouseFeatureMode {
	const value = raw?.trim().toLowerCase() ?? "";
	return value === "shadow" || value === "enforce" ? value : "off";
}

/** `SUBSTRATE_WAREHOUSE_BRIEF` (F2): the warehouse line in the brief, default `off` (no warehouse call, byte-identical brief). */
export function warehouseBriefFromEnv(env: typeof process.env = process.env): WarehouseFeatureMode {
	return warehouseFeatureMode(env.SUBSTRATE_WAREHOUSE_BRIEF);
}

/** `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` (F3): warehouse hits merged into `memory_search`, default `off` (no warehouse call, unchanged reply). */
export function warehouseMemoryMergeFromEnv(env: typeof process.env = process.env): WarehouseFeatureMode {
	return warehouseFeatureMode(env.SUBSTRATE_WAREHOUSE_MEMORY_MERGE);
}

/** Default per-request timeout of the Anda client, ms (`SUBSTRATE_ANDA_TIMEOUT_MS`). */
export const DEFAULT_ANDA_TIMEOUT_MS = 4000;

/** Default salience threshold for Feature B decision ledgering (`SUBSTRATE_ANDA_LEDGER_THRESHOLD`): a write whose Nexus salience scores at or above it is ledgered. */
export const DEFAULT_ANDA_LEDGER_THRESHOLD = 0.5;

/** How far the Anda brain may go: `off` never calls it, `shadow` calls and only reports, `enforce` lets its answers count. */
export type AndaMode = "off" | "shadow" | "enforce";

/**
 * The Anda brain reach (the third application on the memory stack; docs/anda-brain.md). `ANDA_NEXUS_URL` names
 * the Nexus; `ANDA_BRAIN_URL` names the Brain sidecar beside it ({@link AndaBrainConfig}). `ANDA_API_KEY` is sent
 * to the Nexus as a bearer token when set
 * and is never logged or reported. `mode` is `SUBSTRATE_ANDA` (off | shadow | enforce, case- and
 * space-insensitive): unset or anything else is `off`, like `SUBSTRATE_DOCS_RERANK` — a typo never switches
 * the brain on.
 */
export interface AndaConfig {
	url: string;
	apiKey?: string;
	timeoutMs: number;
	mode: AndaMode;
	/** Feature A (recall composition) reach: `SUBSTRATE_ANDA_RECALL`, following `mode` when unset. */
	recallMode: AndaMode;
	/** Feature B (decision ledgering) reach: `SUBSTRATE_ANDA_LEDGER`, following `mode` when unset. */
	ledgerMode: AndaMode;
	/** Feature B's salience threshold, 0..1 (`SUBSTRATE_ANDA_LEDGER_THRESHOLD`). */
	ledgerThreshold: number;
	/** The devnet decision submitter's mode (`SUBSTRATE_ANDA_LEDGER_SUBMIT`, default off), read by the service wiring. */
	ledgerSubmitMode?: SubmitMode;
	/** The Brain sidecar beside the Nexus; null unless `ANDA_BRAIN_URL` is set and both modes are on. */
	brain: AndaBrainConfig | null;
}

/**
 * The Brain sidecar's reach. `mode` is `SUBSTRATE_ANDA_BRAIN`: `shadow` mirrors formation and runs maintenance,
 * `enforce` also serves probe hits in recall. It does not follow `SUBSTRATE_ANDA`, because the Brain spends model
 * calls; unset or anything else is off, and `SUBSTRATE_ANDA=off` turns it off too.
 */
export interface AndaBrainConfig {
	url: string;
	mode: "shadow" | "enforce";
	/** `SUBSTRATE_ANDA_BRAIN_TIMEOUT_MS`. */
	timeoutMs: number;
	/** `ANDA_BRAIN_TOKEN`: the CWT a Brain with `ED25519_PUBKEYS` requires. Sent as a bearer, never logged. */
	token?: string;
}

/** Default per-request timeout of the Brain client, ms: a maintenance POST settles before it answers. */
export const DEFAULT_ANDA_BRAIN_TIMEOUT_MS = 10_000;

/**
 * One feature's Anda mode: unset follows the global `mode`; a named mode wins; anything else is `off`,
 * so a typo never switches a feature on (the `SUBSTRATE_ANDA` rule, per feature).
 */
function andaFeatureMode(raw: string | undefined, global: AndaMode): AndaMode {
	const value = raw?.trim().toLowerCase() ?? "";
	if (value === "") return global;
	return value === "shadow" || value === "enforce" || value === "off" ? value : "off";
}

/** The Feature B threshold the environment names: a finite number in 0..1, else the default — a bad value never crashes a boot. */
function andaLedgerThreshold(raw: string | undefined): number {
	const parsed = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
	return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : DEFAULT_ANDA_LEDGER_THRESHOLD;
}

/** One Anda URL as the environment spells it, or null when unset. Trailing slashes stripped, like TEI. */
function andaUrl(raw: string | undefined): string | null {
	return raw?.trim().replace(/\/+$/, "") || null;
}

/** The Anda cognition switches (v1.17 phase 114). Each is off unless an `envFlag` on spelling, so a typo never switches a feature on. */
export interface AndaCognitionSettings {
	/** `SUBSTRATE_ANDA_DOCS`: doc references become Nexus observations through the consumer kit (MF14). */
	docs: boolean;
	/** `SUBSTRATE_ANDA_ATTENTION`: the Nexus's attention items are ranked into steering directives (MF15). */
	attention: boolean;
	/** `SUBSTRATE_ANDA_PLAYBOOK`: a claimed lane's outcomes are tallied and surface a `playbook:` hint (MF16). */
	playbook: boolean;
	/** `SUBSTRATE_ANDA_EXACT_READ`: the Nexus port's point read of one assertion by id (MF16 verification). */
	exactRead: boolean;
}

export function andaCognitionFromEnv(env: Record<string, string | undefined> = process.env): AndaCognitionSettings {
	return {
		docs: envFlag(env.SUBSTRATE_ANDA_DOCS),
		attention: envFlag(env.SUBSTRATE_ANDA_ATTENTION),
		playbook: envFlag(env.SUBSTRATE_ANDA_PLAYBOOK),
		exactRead: envFlag(env.SUBSTRATE_ANDA_EXACT_READ),
	};
}

/** The substrate's Anda reach, or null when `ANDA_NEXUS_URL` is unset. A bad number falls back to its default, never a crash. */
export function andaFromEnv(env: Record<string, string | undefined> = process.env): AndaConfig | null {
	const url = andaUrl(env.ANDA_NEXUS_URL);
	const modeRaw = env.SUBSTRATE_ANDA?.trim().toLowerCase() ?? "";
	const mode: AndaMode = modeRaw === "shadow" || modeRaw === "enforce" ? modeRaw : "off";
	const brainUrl = andaUrl(env.ANDA_BRAIN_URL);
	if (url === null) {
		// ANDA_BRAIN_URL used to stand in for the Nexus: a host that still relies on that must hear it.
		if (mode !== "off" && brainUrl !== null) process.stderr.write("[substrate] warning: the Anda Nexus is off: ANDA_NEXUS_URL is unset, and ANDA_BRAIN_URL no longer stands in for it\n");
		return null;
	}
	const apiKey = env.ANDA_API_KEY?.trim();
	const brainMode = env.SUBSTRATE_ANDA_BRAIN?.trim().toLowerCase() ?? "";
	const brainToken = env.ANDA_BRAIN_TOKEN?.trim();
	return {
		url,
		brain:
			brainUrl !== null && mode !== "off" && (brainMode === "shadow" || brainMode === "enforce")
				? { url: brainUrl, mode: brainMode, timeoutMs: boundedInt(env.SUBSTRATE_ANDA_BRAIN_TIMEOUT_MS, DEFAULT_ANDA_BRAIN_TIMEOUT_MS, 100, 120_000), ...(brainToken ? { token: brainToken } : {}) }
				: null,
		...(apiKey ? { apiKey } : {}),
		timeoutMs: boundedInt(env.SUBSTRATE_ANDA_TIMEOUT_MS, DEFAULT_ANDA_TIMEOUT_MS, 100, 120_000),
		mode,
		recallMode: andaFeatureMode(env.SUBSTRATE_ANDA_RECALL, mode),
		ledgerMode: andaFeatureMode(env.SUBSTRATE_ANDA_LEDGER, mode),
		ledgerThreshold: andaLedgerThreshold(env.SUBSTRATE_ANDA_LEDGER_THRESHOLD),
		ledgerSubmitMode: parseSubmitMode(env.SUBSTRATE_ANDA_LEDGER_SUBMIT),
	};
}

/** The embedding cache switch and TTL: `SUBSTRATE_EMBED_CACHE` is off unless an `envFlag` on spelling, the TTL is seconds. */
export interface EmbedCacheSettings {
	enabled: boolean;
	ttlS: number;
}

export function embedCacheFromEnv(env: Record<string, string | undefined> = process.env): EmbedCacheSettings {
	return {
		enabled: envFlag(env.SUBSTRATE_EMBED_CACHE),
		ttlS: boundedInt(env.SUBSTRATE_EMBED_CACHE_TTL_S, DEFAULT_EMBED_CACHE_TTL_S, 60, 2_592_000),
	};
}

/**
 * Which docs plane serves this process: `SUBSTRATE_DOCS_BACKEND` (`lightrag` or `index`, case-insensitive). Unset is
 * `lightrag` where `LIGHTRAG_URL` names one, else `index`: no LightRAG service ships, so a host without a URL has none to ask.
 * Any other value is rejected, named in a boot warning, and treated as unset.
 */
export function resolveDocsBackend(env: Record<string, string | undefined> = process.env): { backend: DocsBackend; rejected: string | null } {
	const raw = env.SUBSTRATE_DOCS_BACKEND?.trim();
	// A value that names no plane counts as unset: a typo must not pick a LightRAG that is not there.
	const unset: DocsBackend = lightragFromEnv(env) === null ? "index" : "lightrag";
	if (!raw) return { backend: unset, rejected: null };
	const wanted = DOCS_BACKENDS.find((backend) => backend === raw.toLowerCase());
	return wanted === undefined ? { backend: unset, rejected: raw } : { backend: wanted, rejected: null };
}

/**
 * Whether the document index is set up in this database: only when `SUBSTRATE_DOCS_BACKEND=index` names it. Its
 * migration needs `pgvector` and would hold back every later step where the extension is missing, so a default asks
 * the database for nothing.
 */
export function docIndexEnabled(config: Pick<SubstrateConfig, "docsBackend" | "docsBackendDefaulted">): boolean {
	return config.docsBackend === "index" && !config.docsBackendDefaulted;
}

/** Default ms between LightRAG planning polls (SPE-19385). */
export const DEFAULT_LIGHTRAG_POLL_MS = 5_000;
/** Default roots a LightRAG planning poll sweeps. */
export const DEFAULT_LIGHTRAG_PLANNING_ROOTS: readonly string[] = [".planning/"];

/**
 * LightRAG hosting on Railway, in the same project that already runs lightrag.
 *
 * The shared plane null-condition is untouched: `lightragFromEnv` alone
 * decides whether the retrieval plane is configured. This block only layers
 * the hosting overrides the orchestrator needs — `SUBSTRATE_LIGHTRAG_URL` /
 * `SUBSTRATE_LIGHTRAG_API_KEY` win over `LIGHTRAG_URL` / `LIGHTRAG_API_KEY`
 * when set, and `SUBSTRATE_LIGHTRAG_PROJECT` scopes ingest/search the way a
 * dataset name does for lightrag. Null when nothing hosting-related is set.
 */
export interface RailwayHostingConfig {
	/** `RAILWAY_TOKEN`: the Railway API token that manages the project. */
	token: string | null;
	/** `RAILWAY_PROJECT_ID`: the "Agent Substrate" project. */
	projectId: string | null;
	/** `RAILWAY_ENVIRONMENT_ID`: the target environment. */
	environmentId: string | null;
	/** `RAILWAY_SERVICE_ID`: the LightRAG service, when pinned. */
	serviceId: string | null;
	/** `RAILWAY_SERVICE_NAME`: the LightRAG service name for private DNS. */
	serviceName: string | null;
	/** `RAILWAY_PRIVATE_DOMAIN`: Railway-injected private domain, when present. */
	privateDomain: string | null;
	/** Effective LightRAG reach after the `SUBSTRATE_LIGHTRAG_*` overrides. */
	lightrag: LightragConfig | null;
	/** Effective LightRAG API key (`SUBSTRATE_LIGHTRAG_API_KEY` over `LIGHTRAG_API_KEY`), kept even when no URL is configured: private-DNS deployments send it on the health probe. */
	apiKey: string | null;
	/** `SUBSTRATE_LIGHTRAG_PROJECT`: ingest/search scope; null means unscoped. */
	lightragProject: string | null;
}

/**
 * The substrate's Railway hosting reach, or null when it has none.
 *
 * Reads `RAILWAY_TOKEN` / `RAILWAY_PROJECT_ID` / `RAILWAY_ENVIRONMENT_ID` /
 * `RAILWAY_SERVICE_ID` / `RAILWAY_SERVICE_NAME` / `RAILWAY_PRIVATE_DOMAIN`
 * plus the `SUBSTRATE_LIGHTRAG_URL` / `SUBSTRATE_LIGHTRAG_API_KEY` /
 * `SUBSTRATE_LIGHTRAG_PROJECT` hosting overrides. Never throws: blank means
 * absent, and absent everything means null (the orchestrator reports
 * `railway-not-configured`).
 */
export function railwayHostingFromEnv(env: Record<string, string | undefined> = process.env): RailwayHostingConfig | null {
	const base = lightragFromEnv(env);
	const overrideUrl = env.SUBSTRATE_LIGHTRAG_URL?.trim().replace(/\/+$/, "") || null;
	const overrideKey = env.SUBSTRATE_LIGHTRAG_API_KEY?.trim() || null;
	const project = env.SUBSTRATE_LIGHTRAG_PROJECT?.trim() || null;
	const token = env.RAILWAY_TOKEN?.trim() || null;
	const projectId = env.RAILWAY_PROJECT_ID?.trim() || null;
	const environmentId = env.RAILWAY_ENVIRONMENT_ID?.trim() || null;
	const serviceId = env.RAILWAY_SERVICE_ID?.trim() || null;
	const serviceName = env.RAILWAY_SERVICE_NAME?.trim() || null;
	const privateDomain = env.RAILWAY_PRIVATE_DOMAIN?.trim() || null;
	const url = overrideUrl ?? base?.url ?? null;
	if (!token && !projectId && !environmentId && !serviceId && !serviceName && !privateDomain && !url && !project) return null;
	const apiKey = overrideKey ?? (env.LIGHTRAG_API_KEY?.trim() || null);
	return {
		token,
		projectId,
		environmentId,
		serviceId,
		serviceName,
		privateDomain,
		lightrag: url ? (apiKey ? { url, apiKey } : { url }) : null,
		apiKey,
		lightragProject: project,
	};
}

 export interface GreptimeConfig {
 	url: string;
 	user: string | undefined;
 	password: string | undefined;
 	db: string;
 }

export interface SubstrateConfig {
	host: string;
	port: number;
	/**
	 * Canonical public origin. The process still binds `host` (loopback).
	 * nginx terminates TLS for this name and proxies to the loopback port.
	 */
	publicOrigin: string;
	greptime: GreptimeConfig | null;
	postgresUrl: string | undefined;
	/**
	 * Dragonfly URL. Cache only. Unset leaves the read-through cache off.
	 * `SUBSTRATE_CACHE=0` turns it off even when this is set.
	 */
	dragonflyUrl: string | undefined;
	/** True only when `dragonflyUrl` is set and `SUBSTRATE_CACHE` is not `0`. */
	cacheEnabled: boolean;
	/**
	 * Why the cache is off despite `DRAGONFLY_URL` being set (DOCS-06).
	 *
	 * A `redis://` or `rediss://` URL to a host that is neither loopback nor listed in
	 * `SUBSTRATE_DB_PROXY_ALLOW` is refused fail-open: the cache stays off, answers come
	 * back uncached, and the reason is logged at boot.
	 * Null when the cache was not refused.
	 */
	dragonflyRefused: string | null;
	/** The endpoint policy, the allow list, and each configured plane's endpoint class (phase 48). */
	dbEndpoints: DbEndpointSettings;
	linearApiKey: string | undefined;
	/**
	 * Phase 93: the Linear team the ingest-freshness alert files in
	 * (`SUBSTRATE_FRESHNESS_LINEAR_TEAM`). Null when unset: the production
	 * alerter stays null and the scheduled tick is a no-op, as today.
	 */
	freshnessLinearTeam: string | null;
	notionApiKey: string | undefined;
	notionTaskGraphDataSource: string;
	/**
	 * Base URL of the hermes-linear-connector DoD gate. Trailing slashes are
	 * trimmed at load. Unset in production substrate.env today, so the default
	 * (the connector's loopback address) applies.
	 */
	hermesLinearUrl: string;
	/** How long the DoD gate waits for the connector before settling via Linear state. */
	dodGateTimeoutMs: number;
	/**
	 * Linear GraphQL endpoint. Defaults to the real API; the harness rehearsal
	 * points it at a loopback fake. Production never sets this.
	 */
	linearApiUrl: string;
	/**
	 * Notion API base. Defaults to the real API; the harness rehearsal points
	 * it at a loopback fake. Production never sets this.
	 */
	notionApiUrl: string;
	/**
	 * Which docs plane serves `docs_search` / `docs_ingest` (LightRAG cutover).
	 *
	 * From `SUBSTRATE_DOCS_BACKEND` (`lightrag` or `index`); unset follows `LIGHTRAG_URL` (`resolveDocsBackend`).
	 */
	docsBackend: DocsBackend;
	/** `SUBSTRATE_DOCS_BACKEND` is unset, blank or rejected, so `docsBackend` was chosen from `LIGHTRAG_URL`. */
	docsBackendDefaulted: boolean;
	/**
	 * The rejected `SUBSTRATE_DOCS_BACKEND` value, when one was set. A mode
	 * name, never a credential, so the boot warning may quote it.
	 */
	docsBackendRejected: string | null;
	/**
	 * The LightRAG reach, or null when the plane is unconfigured.
	 *
	 * Read from `LIGHTRAG_URL` / `LIGHTRAG_API_KEY` only. Null leaves the
	 * LightRAG path degraded rather than broken.
	 */
	lightrag: LightragConfig | null;
	/**
	 * Whether `SUBSTRATE_LIGHTRAG_QUERY_MODE` was set to a value that is not a
	 * LightRAG query mode (it then falls back to hybrid). A flag, not the value:
	 * the boot warning names the key only.
	 */
	lightragQueryModeRejected: boolean;
	/** The LightRAG graph side-channel (ADR 0035): `SUBSTRATE_DOCS_GRAPH*` and the extraction probe. */
	docsGraph: DocsGraphSettings;
	/** The TEI reach, or null when `TEI_URL` is unset (`teiFromEnv`). Null makes every embed answer `not-configured`. */
	tei: TeiConfig | null;
	/** The Databend warehouse reach, or null when `DATABEND_URL` is unset (`databendFromEnv`). Null makes every warehouse call answer `not-configured` and sends nothing. */
	databend: DatabendConfig | null;
	/** Warehouse freshness bound, s (`SUBSTRATE_DATABEND_FRESHNESS_S`, clamped 60..2592000, default 86400): the fabric's warehouse-stale bound. Read even while the warehouse is unconfigured, so the bound is in the config view whenever the fabric is. */
	databendFreshnessS: number;
	/** Warehouse brief (F2, `SUBSTRATE_WAREHOUSE_BRIEF`): `off` (the default) never calls the warehouse from a brief and the text is byte-identical; `shadow` composes and counts only; `enforce` serves the derived warehouse line, fail-open. */
	warehouseBrief: WarehouseFeatureMode;
	/** Warehouse memory merge (F3, `SUBSTRATE_WAREHOUSE_MEMORY_MERGE`): `off` (the default) leaves `memory_search` unchanged; `shadow` runs the warehouse search and counts would-add hits only; `enforce` merges up to 5 deduped warehouse hits, fail-open. */
	warehouseMemoryMerge: WarehouseFeatureMode;
	/** The Anda brain reach, or null when `ANDA_NEXUS_URL` is unset (`andaFromEnv`). Null, or a mode of off, means the brain is never called. */
	anda: AndaConfig | null;
	/** `SUBSTRATE_EMBED_CACHE` and its TTL: the Dragonfly cache of embeddings, off by default. */
	embedCache: EmbedCacheSettings;
	/**
	 * Ms between LightRAG planning polls (SPE-19385).
	 *
	 * From `SUBSTRATE_LIGHTRAG_POLL_MS`, default 5000. The poller sleeps
	 * this long between `pollPlanningRefresh` ticks; the module only
	 * scans once per call, so this never changes tick cost.
	 */
	lightragPollMs: number;
	/**
	 * Roots a planning poll sweeps (SPE-19385).
	 *
	 * From `SUBSTRATE_LIGHTRAG_PLANNING_ROOTS` (comma-separated) or
	 * `[".planning/"]` when unset. Narrowed from the ingest roots so a
	 * planning poll never reads `docs/` or `README.md`.
	 */
	lightragPlanningRoots: readonly string[];
	/**
	 * The Railway hosting reach for LightRAG, or null when unconfigured.
	 *
	 * From `RAILWAY_*` plus the `SUBSTRATE_LIGHTRAG_*` hosting overrides
	 * (`railwayHostingFromEnv`). Null leaves the orchestrator reporting
	 * `railway-not-configured`; the docs plane selection is unchanged.
	 */
	railwayHosting: RailwayHostingConfig | null;
	/**
	 * The Railway control plane (Phase 45, D45-a).
	 *
	 * Control calls go to the Railway public API with `RAILWAY_API_TOKEN`,
	 * never through the tailnet forwarders. Writes stay refused unless
	 * `SUBSTRATE_RAILWAY_WRITES` is exactly `on` (D45-c). Always present;
	 * an empty token makes every Railway tool refuse or report unconfigured.
	 */
	railway: RailwayConfig;
	/**
	 * Path prefixes a docs_ingest page may come from (D25-05).
	 *
	 * From `SUBSTRATE_DOCS_INGEST_ROOTS` (comma-separated) or the dataset
	 * sources in `docs/data-planes.md` when unset. A page outside these
	 * roots is refused before anything is read from lightrag.
	 */
	docsIngestRoots: readonly string[];
	/**
	 * True when this instance runs inside a VM guest (D25-05).
	 *
	 * From `SUBSTRATE_VM_GUEST=1`. A guest instance refuses every
	 * docs_ingest before any network call, so guest bytes can never be
	 * published to a shared dataset.
	 */
	vmGuest: boolean;
	/**
	 * Where docs_ingest records live across restarts (Greptile P1).
	 *
	 * From `SUBSTRATE_DOCS_STATE_FILE`; null keeps the records process-local.
	 * A path, never a credential, so boot warnings may quote it. The file
	 * holds content hashes and document ids only — the same locators the
	 * ingest events already carry.
	 */
	docsStateFile: string | null;
	/**
	 * The local checkout of swcstudiospace/agent-skills (`SUBSTRATE_AGENT_SKILLS_ROOT`, D42-1): an
	 * absolute path, or null. Set, the `agent-skills` merge-trigger ingests each skill's
	 * `<name>/SKILL.md` and `<name>/references/` from it; unset, that trigger is a noop.
	 */
	agentSkillsRoot: string | null;
	/** The relative `SUBSTRATE_AGENT_SKILLS_ROOT` value, refused and carried back for the boot warning; null otherwise. */
	agentSkillsRootRejected: string | null;
	/** bearer token → surface. Lets every event be attributed to a caller. */
	tokens: Map<string, Surface>;
	/**
	 * When true, an unauthenticated caller is accepted.
	 *
	 * Unset `SUBSTRATE_ALLOW_ANONYMOUS` keeps today's rule: true only when no
	 * surface token is configured. `1` is the migration bridge — configured tokens
	 * are still recognised, and untokened callers stay accepted. `0` requires a
	 * bearer even when no token is configured.
	 */
	allowAnonymous: boolean;
	/**
	 * Surface tokens that may also take a node off its holder.
	 *
	 * A forced release breaks the guarantee every other agent is relying on, so it
	 * is not a peer's to use: with every surface's token equally privileged, an
	 * agent could evict any other and the lease would be advisory again for
	 * anyone who chose. It is an operator action, and this is who the operators
	 * are. Empty on a bare local run, where `allowAnonymous` already means the
	 * machine's owner is the only caller.
	 *
	 * These are **also** `SUBSTRATE_TOKEN_*` values, not a separate class of
	 * credential. A token that authenticated but named no surface would reach the
	 * authoring routes with no identity, and each of those falls back to the
	 * request body — so an operator credential could sign a handoff as any agent
	 * it cared to name. Operator authority is an attribute of a surface token, so
	 * a forced release is always attributable to whoever used it.
	 */
	operatorTokens: Set<string>;
	/**
	 * Per-surface operator scopes (FR-19), from `SUBSTRATE_OPERATOR_SCOPES`
	 * (`surface=op1,op2;...`). An operator surface with no entry holds operator
	 * authority for every operation; a scoped surface holds it only for the named
	 * operations — the corpus credential is the first: it may ingest, and nothing
	 * else an operator can do. Keyed by surface name.
	 */
	operatorScopes: Map<string, Set<string>>;
	/**
	 * FR-20.2: the token revocations store path (`SUBSTRATE_TOKEN_REVOCATIONS_PATH`,
	 * default `/var/lib/substrate/token-revocations.json`). The file holds SHA-256
	 * digests only; it is validated at boot (a corrupt file refuses the boot) and
	 * mtime-checked on the auth path, so revocation and expiry land without a restart.
	 */
	tokenRevocationsPath: string;
	/**
	 * The Identity & Capability Fabric middleware (Identity Fabric W2):
	 * per-surface modes (`SUBSTRATE_FABRIC_MODE_<SURFACE>`), the pinned
	 * root fingerprint, the fabricd URL and the operator-class
	 * operations. Every mode is off unless configured, and a configured
	 * mode without the root fingerprint refuses the boot — a fabric
	 * branch that cannot verify its trust chain must not half-exist.
	 * Parsed by {@link parseFabricConfig}; the seam lives in
	 * `fabric-auth.ts` and is applied in server.ts.
	 */
	fabric: FabricConfig;
	/**
	 * Accept a ledger that is not provably append-only.
	 *
	 * The default is to refuse: an `agent_events` without `append_mode` drops one
	 * of two rows sharing a primary key and a millisecond, and a ledger that loses
	 * rows while answering `stored: true` is worse than one that says it cannot
	 * take the write. Recreating the table is the fix and is out of band — the
	 * client refuses `RENAME` and every `ALTER` but the guarded TTL one by design.
	 *
	 * This exists so an operator can knowingly accept that loss while the recreate
	 * is pending, rather than having no lever at all. It is never the quiet path:
	 * the state is in `/healthz` and on every append either way.
	 */
	allowDeduplicatingLedger: boolean;
	/**
	 * Tokens that carry reviewer authority over memory.
	 *
	 * A reviewer's token is the only thing that installs a `global` memory, records
	 * `human-confirmed` trust, claims `actor: "human"` or releases a reviewable
	 * quarantine. It is deliberately not a surface token: a surface token says *who
	 * is writing*, and this says *a person checked this*. Configuring none leaves
	 * every one of those paths closed, which is the correct default — the queue
	 * fills, nothing forged gets through.
	 */
	memoryReviewTokens: Set<string>;
	/**
	 * Grants appended to the default-deny memory policy, from JSON.
	 *
	 * They only ever widen it. There is no env var that narrows the defaults,
	 * because a policy you can loosen by deleting a variable is not one.
	 */
	memoryGrants: readonly MemoryGrant[];
	/** Default node-lease TTL in seconds. A caller may ask for less or more, within bounds. */
	leaseTtlSeconds: number;
	/**
	 * Keys a handoff packet's signature is verified against, by key id.
	 *
	 * More than one so a key can be rotated without invalidating the packets
	 * already in the ledger: the new key signs, the old one still verifies.
	 */
	handoffKeys: Map<string, string>;
	/** The key id new packets are signed with. Null when no key is configured. */
	handoffKeyId: string | null;
	/**
	 * Where the hash-chained MCP audit is written. `null` keeps it in memory.
	 *
	 * Separate from the Greptime ledger on purpose — see `docs/mcp-audit.md`. A
	 * deployment sets `SUBSTRATE_AUDIT_PATH`; a bare local run does not, and boots
	 * with a warning rather than refusing every fail-closed tool because
	 * `/var/lib/substrate` does not exist.
	 */
	audit: { path: string | null };
	/**
	 * Which skill library proposals target, and where their state lives.
	 *
	 * Production defaults are September's library. A non-default repo or remote
	 * is accepted only for a local `file://` remote with an absolute non-default
	 * `gh`, so a typo can never send the real `gh` and the owner's credential at
	 * another repository. Any other combination sets `problem` — the
	 * invalid-combination reason, naming the bad key — and every proposal is
	 * refused until it is fixed, without crashing the server.
	 */
	skills: { repo: string; remoteUrl: string; stateDir: string; gh: string; problem: string | null };
	/**
	 * Skills governance (uplift-5 S5a, `SUBSTRATE_SKILLS_GOVERNANCE`): `off` (the default) leaves
	 * `skills_propose` exactly as it was and writes nothing to the registry; `report` and `enforce`
	 * make `skills_propose` record a `proposed` row (the projector slice reads the mode; `enforce`
	 * is what lets it filter). `skills_approve` and `skills_list` exist in every mode. Anything else
	 * is `off`, named at boot by `skillsGovernanceConfigWarnings`.
	 */
	skillsGovernance: SkillsGovernanceMode;
	/** The unrecognised `SUBSTRATE_SKILLS_GOVERNANCE` value, for the boot warning; null when the key parsed or was unset. */
	skillsGovernanceRejected: string | null;
	/**
	 * The worktree registry (phase 68). `mode` is `SUBSTRATE_WORKTREE_REGISTRY`: `off` (the default, and anything that is not an `envFlag` on spelling)
	 * answers `POST /worktrees/report`, `GET /worktrees` and `worktree_list` with 503 `worktrees.disabled` and writes nothing.
	 * `ttlS` is `SUBSTRATE_WORKTREE_REGISTRY_TTL_S`, the age at which a report sweeps its own host's unrefreshed rows. `idleDays`
	 * is `SUBSTRATE_WORKTREE_IDLE_DAYS`, how long a worktree's last commit may age before a listing calls it `stale`.
	 */
	worktreeRegistry: { mode: WorktreeRegistryMode; ttlS: number; idleDays: number };
	/**
	 * Phase 72: which repositories each surface may address and where each lives, from `SUBSTRATE_REPO_SCOPES` and
	 * `SUBSTRATE_REPO_REGISTRY`. Scoping is off unless the scopes variable is set; a malformed value refuses the boot.
	 */
	repoScope: RepoScope;
	/**
	 * F14 (SPE-51519): the registered memory scopes and their sharing grants, from `SUBSTRATE_MEMORY_SCOPE_REGISTRY`
	 * and `SUBSTRATE_MEMORY_SCOPE_GRANTS`. An empty registry governs nothing; a malformed value refuses the boot.
	 */
	memoryScope: MemoryScopeConfig;
	/**
	 * Surfaces allowed to call `desktop_run`, from `SUBSTRATE_DESKTOP_SURFACES`.
	 *
	 * The operator allowlist is the only gate (D30-01): unset or empty means
	 * nobody may call `desktop_run`. A name that is not in `SURFACES` is dropped
	 * — it never widens the list — and reported at boot by
	 * `desktopConfigWarnings`. An operator token grants nothing here:
	 * `isOperator` is never consulted by the gate.
	 */
	desktopSurfaces: ReadonlySet<Surface>;
	/**
	 * Directory screenshots are stored under, from `SUBSTRATE_DESKTOP_DIR`.
	 *
	 * Only an absolute path overrides the default `/var/lib/substrate/desktop`
	 * (D30-09). A relative value keeps the default and is reported at boot by
	 * `desktopConfigWarnings`, so screenshots can never land in the repo by
	 * typo — and `loadConfig` never throws over it.
	 */
	desktopDir: string;
	/**
	 * Allowlist names that named no known surface, dropped at parse time.
	 *
	 * Names only, never token values: the boot warning logs them. Empty when
	 * the allowlist itself is empty — an empty allowlist is the fail-closed
	 * default, not a misconfiguration, and warns nothing.
	 */
	desktopIgnored: readonly string[];
	/**
	 * The rejected `SUBSTRATE_DESKTOP_DIR` value, when it was set but relative.
	 *
	 * A path, not a credential, so the boot warning may quote it. `null` when
	 * the variable was unset, empty or absolute.
	 */
	desktopDirRejected: string | null;
	/**
	 * Withdraw a claim whose event did not reach the ledger.
	 *
	 * `null` means "decide from the deployment": on when a ledger is configured, off
	 * when there is none, because a local run with no `GREPTIME_URL` would otherwise
	 * have every claim withdrawn. `SUBSTRATE_CLAIM_REQUIRE_LEDGER` forces either way.
	 */
	requireRecordedClaims: boolean | null;
	/**
	 * The hourly anchor job's devnet identity (Phase 28).
	 *
	 * `rpcUrl` defaults to the public devnet endpoint and `cli` to the
	 * installed solana binary; `keypairPath` and `pubkey` are null unless the
	 * operator sets them, and the job exits 2 with usage until they do. The
	 * keypair is only ever a path the CLI reads — it is never opened or
	 * logged here. `pubkey` is non-secret.
	 *
	 * `problem` is null unless `rpcUrl` is refused by the devnet-only URL guard
	 * (`assertDevnetRpcUrl`: not http(s), userinfo, a fragment, or a mainnet/testnet
	 * host). It never crashes boot; `configWarnings` reports it, and the anchor job
	 * and the verify read-back refuse to touch the network while it is set.
	 *
	 * `signerSet` is the parsed `SUBSTRATE_ANCHOR_SIGNER_SET` (null when unset): the verifier's bootstrap signer set,
	 * which REPLACES `[pubkey]` so a rotated job key does not drop the keys that signed earlier anchors. A malformed
	 * value is `signerSetProblem` (a rule and a field path, NEVER the value) with `signerSet` null; verification then
	 * answers `unverified` with a fixed reason instead of judging against a missing or empty set.
	 */
	solana: {
		rpcUrl: string;
		keypairPath: string | null;
		pubkey: string | null;
		cli: string;
		problem: string | null;
		signerSet: SignerSet | null;
		signerSetProblem: string | null;
	};
	/** Chain B of the two-chain anchor (`SUBSTRATE_EVM_ANCHOR`); null when it is off (or `auto` at quorum 1 with no genesis pinned yet), and then this process does no EVM I/O. */
	evmAnchor: EvmAnchorConfig | null;
	/** The zk proof of each anchored hour (`SUBSTRATE_ZK_PROOF`); null when it is off. */
	zkProof: ZkProofConfig | null;
	/** The operator-run SOON witness (`SUBSTRATE_SOON_ANCHOR`); null when it is off. */
	soonAnchor: SoonAnchorConfig | null;
	/**
	 * Whole-verify devnet budget in milliseconds (D28-18).
	 *
	 * Per-hour reads already carry their own per-call timeout with bounded
	 * attempts; this caps the hour loop as a whole, so one slow hour cannot
	 * hold a `/verify` request open. Hours never reached read `unverified`.
	 */
	verifyTimeoutMs: number;
	/**
	 * Per-plane circuit breaker settings (uplift-2 R2), from `SUBSTRATE_BREAKER`,
	 * `SUBSTRATE_BREAKER_FAILURES` and `SUBSTRATE_BREAKER_OPEN_MS`.
	 *
	 * `SUBSTRATE_BREAKER=0` is the kill switch: every plane call runs unwrapped,
	 * exactly as before the breakers existed, and is still measured.
	 */
	breaker: BreakerSettings;
	// uplift-2 R1 — brief fast path and cache effectiveness. Every knob is
	// default-on and `0` switches it off; none needs a redeploy of code.
	/** Shared deadline for the four brief source reads, ms (`SUBSTRATE_BRIEF_BUDGET_MS`, default 1200; 0 = none). */
	briefBudgetMs: number;
	/** How far back the recent-actions query looks, days (`SUBSTRATE_BRIEF_RECENT_WINDOW_DAYS`, default 30). */
	briefRecentWindowDays: number;
	/** TTL of the last-good brief snapshot, s (`SUBSTRATE_BRIEF_SNAPSHOT_TTL_S`, default 3600; 0 = no snapshots). */
	briefSnapshotTtlS: number;
	/** Per-command cache timeout, ms (`SUBSTRATE_CACHE_COMMAND_TIMEOUT_MS`, default 250). */
	cacheCommandTimeoutMs: number;
	/** Cache connect timeout, ms (`SUBSTRATE_CACHE_CONNECT_TIMEOUT_MS`, default 250). */
	cacheConnectTimeoutMs: number;
	/** How long a computed `/healthz` body is served to pollers, ms (`SUBSTRATE_HEALTHZ_CACHE_MS`, default 5000; 0 = recompute per call). */
	healthzCacheMs: number;
	// uplift-4 S4
	/** Stale-while-revalidate for the brief (`SUBSTRATE_CACHE_SWR=off|shadow|enforce`, default shadow: counts `would_serve_stale`, serves live). */
	cacheSwr: "off" | "shadow" | "enforce";
	/** How old a last-good brief may be and still be served stale, s (`SUBSTRATE_CACHE_SWR_WINDOW_S`, default 30, max 300). */
	cacheSwrWindowS: number;
	// phase-113a:begin
	/** `SUBSTRATE_RECALL_FEEDBACK=on`: `memory_feedback` stores verdicts and recall ids are recorded as issued (v117 phase 113, MF6). Off by default. */
	recallFeedback: boolean;
	// phase-113g:begin
	/** `SUBSTRATE_RECALL_GREPTIME=on` (default off): a memory search also offers up to five of the caller's own surface's recent events from its served graphs that name a query term (MF7). */
	recallGreptime: boolean;
	/** XFD-76: `off | on | enforce`. `enforce` requires a recorded `SUBSTRATE_RECALL_GREPTIME_EVIDENCE` row; without one `loadConfig` refuses boot naming `SUBSTRATE_RECALL_GREPTIME`. `recallGreptime` is true for `on` and a recorded `enforce`. */
	recallGreptimeMode: GreptimeRecallMode;
	/** XFD-76: the evidence row snapshot taken by `loadConfig` from the same env, so the boot re-check in index.ts judges the validated snapshot, never a later process.env mutation. Absent on hand-built configs (the re-check then reads the given env). */
	recallGreptimeEvidence?: string | undefined;
	// phase-113g:end
	// phase-121e:begin
	/** `SUBSTRATE_RECALL_REPLAY=on` (default off): each recall the substrate computes publishes one replay record to `fabric-cdc.recall` (NF21). */
	recallReplay: boolean;
	// phase-121e:end
	/** `SUBSTRATE_RECALL_BANDIT`: `shadow` or `enforce` (v117 phase 113, MF8). Unset, blank or anything else is `off`. */
	recallBandit: "off" | "shadow" | "enforce";
	/** `SUBSTRATE_RECALL_BANDIT_FLOOR`: the least share of the mix any source keeps under enforce, in [0, 1]. Default 0.05. */
	recallBanditFloor: number;
	/** `SUBSTRATE_RECALL_BANDIT_MIN_SAMPLES`: outcomes an intent needs before the bandit may move its mix. Default 30. */
	recallBanditMinSamples: number;
	// phase-113a:end
	// phase-116c:begin
	/** `SUBSTRATE_RECALL_DECAY=on`: memory search ranks a hit by its class's utility-driven decay, reading `recall_decay_state` (v117 phase 116, MF26). Off by default. */
	recallDecay: boolean;
	/** `HINDSIGHT_BANK_TOPOLOGY`: one-hop recall along memory bank edges. `shadow` only counts what `enforce` would add. Off by default. */
	bankTopology: BankTopologyMode;
	// phase-F37:begin
	/** F37 (SPE-51555): semantic phase retrieval. Off by default (`SUBSTRATE_PHASE_RETRIEVAL`). */
	phaseRetrieval: boolean;
	// phase-F37:end
	// phase-F5:begin
	/** F5 (SPE-51533): the contradiction court. Off by default (`SUBSTRATE_MEMORY_COURT`). */
	memoryCourt: CourtMode;
	// phase-F5:end
	// phase-F2:begin
	/** F2 (SPE-51528): programme blackboards. Off by default (`SUBSTRATE_BLACKBOARD`). */
	blackboard: BlackboardMode;
	/** Delta rooms: agent-to-agent messages over private Delta threads. Off by default (`SUBSTRATE_DELTA_ROOMS`). */
	deltaRooms: DeltaRoomsConfig;
	/** Huddles in Delta rooms. Off by default (`SUBSTRATE_HUDDLE`). */
	huddle: HuddleMode;
	/** A closed huddle's summary is also kept at the task's repository, so a later task finds it. Off by default (`SUBSTRATE_HUDDLE_RECALL`). */
	huddleRecall: boolean;
	/** Guest tenants and the graphs shared with them. Empty by default, which refuses every guest surface. */
	guests: GuestTenants;
	// phase-F2:end
	// phase-F6:begin
	/** F6 (SPE-51534): capability-aware routing. Off by default (`SUBSTRATE_CAPABILITY_ROUTING`). */
	capabilityRouting: CapabilitySettings;
	// phase-F6:end
	// phase-F18:begin
	/** F18 (SPE-51532): concurrent planning-doc co-editing. Off by default (`SUBSTRATE_PLANNING_COEDIT`). */
	planningCoedit: boolean;
	// phase-F18:end
	// phase-F21:begin
	/** F21 (SPE-51539): phase-state checkpointing. Off by default (`SUBSTRATE_LOOP_CHECKPOINT`). */
	loopCheckpoint: CheckpointMode;
	/** `SUBSTRATE_GPC` and the Langfuse trace target (ADR 0028). */
	gpc: GpcSettings;
	// phase-G5:begin
	/** G5: every event of a session carries its own position in the chain as `payload._seq`. Off by default (`SUBSTRATE_EVENT_SEQ`). */
	eventSeq: boolean;
	// phase-G5:end
	// phase-G4:begin
	/** G4: event ids derived from the event instead of drawn at random. Off by default (`SUBSTRATE_EVENT_ID=deterministic`). */
	eventIdDeterministic: boolean;
	// phase-G4:end
	// phase-G16:begin
	/** G16: `events_emit_batch`, an atomic multi-event write. Off by default (`SUBSTRATE_EVENT_BATCH`). */
	eventBatch: boolean;
	// phase-G16:end
	// phase-G13:begin
	/** G13: the secret gate on external emits. Off by default (`SUBSTRATE_EVENT_GATE=off|shadow|enforce`). */
	eventGate: EventGateMode;
	// phase-G13:end
	// phase-G15:begin
	/** G15: single-writer leases per aggregate (session): off, shadow or enforce (`SUBSTRATE_AGGREGATE_LEASE`). */
	aggregateLease: LeaseMode;
	// phase-G15:end
	// phase-J1:begin
	/** J1: loop health (F10, F25, F40): `SUBSTRATE_LOOP_HEALTH` and the default convergence policy. Off by default. */
	loopHealth: LoopHealthSettings;
	// phase-J1:end
	// phase-J2:begin
	/** J2: the loop budget governor (F35). Off by default (`SUBSTRATE_LOOP_BUDGET`). */
	loopBudget: boolean;
	// phase-J2:end
	// phase-J7:begin
	/** J7: the failure-mode library (F32). Off by default (`SUBSTRATE_FAILURE_MODES`). */
	failureModes: boolean;
	// phase-J7:end
	// phase-J8:begin
	/** J8: memory-conditioned phase entry (F31). Off by default (`SUBSTRATE_PHASE_ENTRY`). */
	phaseEntry: boolean;
	// phase-J8:end
	// phase-J10:begin
	/** J10: graph-native programme memory (F27). Off by default (`SUBSTRATE_PROGRAMME_GRAPH`). */
	programmeGraph: boolean;
	// phase-J10:end
	// phase-J9:begin
	/** J9: cross-loop dependencies (F28). Off by default (`SUBSTRATE_LOOP_DEPENDENCIES`: shadow | enforce). */
	loopDependencies: DependencyMode;
	// phase-J9:end
	// phase-J11:begin
	/** J11: the phase subgraph library (F38). Off by default (`SUBSTRATE_SUBGRAPH_LIBRARY`). */
subgraphLibrary: boolean;
	// phase-J11:end
	// phase-J5:begin
	/** J5: gate precedent over the HTIL bus (F30). Off by default (`SUBSTRATE_GATE_PRECEDENT`). */
	gatePrecedent: boolean;
	// phase-J5:end
	// phase-J6:begin
	/** J6: diff-risk memory (F33). Off by default (`SUBSTRATE_DIFF_RISK`). */
	diffRisk: boolean;
	/** SUBSTRATE_INSIGHTS: the insight crossovers (docs/insights.md). Off by default: no tools, no routes. */
	insights: boolean;
	// phase-J6:end
	// phase-J3:begin
	/** J3: deterministic loop replay (F29). Off by default (`SUBSTRATE_LOOP_REPLAY`). */
	loopReplay: boolean;
	// phase-J3:end
	// phase-J4:begin
	/** J4: the verdict provenance graph (F26). Off by default (`SUBSTRATE_VERDICTS`). */
	verdicts: boolean;
	// phase-J4:end
	// phase-G11:begin
	/** G11: payload schema enforcement for registered (kind, action) pairs: off, shadow or enforce (`SUBSTRATE_EVENT_SCHEMA`). */
	eventSchema: EventSchemaMode;
	// phase-E1:begin
	/** Phase 1 (E1/E2/E5): typed event fields promoted at ingest. Off by default (`SUBSTRATE_EVENT_TYPED_FIELDS`). */
	eventTypedFields: boolean;
	// phase-UI:begin
	/** Omp UI cards: markdown `card` fields on participating replies. Off by default (`SUBSTRATE_UI_CARDS`). */
	uiCards: boolean;
	// phase-UI:end
	// phase-E1:end
	// phase-G11:end
	// phase-G19:begin
	/** G19: scheduled reconciliation drills. Off by default (`SUBSTRATE_DRILLS`). */
	drills: DrillSettings;
	// phase-G19:end
	// phase-G12:begin
	/** G12: `events_attest`, signed envelopes for events. Off by default (`SUBSTRATE_EVENT_SIGN`); needs the coord_handoff key. */
	eventSign: boolean;
	// phase-G12:end
	// phase-G1:begin
	/** G1/G2/G3: announce every stored event through the dataplane outbox, and sweep for the ones that were not. Off by default (`SUBSTRATE_EVENT_OUTBOX`). */
	eventOutbox: EventOutboxSettings;
	// phase-G1:end
	// phase-G8:begin
	/** G8: the Dragonfly Stream hot tier of stored-event identities (`SUBSTRATE_EVENT_STREAM`). Off by default. */
	eventStream: EventStreamSettings;
	// phase-G8:end
	// phase-G18:begin
	/** G18: the tiered-retention plan report (plan-only; nothing is moved or deleted). Off by default (`SUBSTRATE_RETENTION_PLAN`). */
	retentionPlan: RetentionPolicy;
	// phase-G18:end
	// phase-G14:begin
	/** G14: `events_ack` and `events_acks`. Off by default (`SUBSTRATE_EVENT_ACK`). */
	eventAck: boolean;
	// phase-G14:end
	// phase-G6:begin
	/** G6: the subscriber registry (`consumer_register`, `consumer_retire`, `consumer_list`). Off by default (`SUBSTRATE_CONSUMERS`). */
	consumers: boolean;
	// phase-G6:end
	// phase-G17:begin
	/** G17: seconds between consumer-lag samples written to the metric history; 0 is off (`SUBSTRATE_CONSUMER_LAG_SAMPLE_S`). */
	consumerLagSampleS: number;
	// phase-G17:end
	// phase-F21:end
	// phase-F22:begin
	/** F22 (SPE-51540): the FSM contract registry pipeline and run gate. Off by default (`SUBSTRATE_FSM_CONTRACT`); the repository to table bindings the gate checks (`SUBSTRATE_FSM_CONTRACT_BINDINGS`). */
	fsmContract: FsmMode;
	fsmContractBindings: ReadonlyMap<string, FsmBinding>;
	// phase-F22:end
	// phase-F34:begin
	/** F34 (SPE-51552): multi-agent loop crews. Off by default (`SUBSTRATE_CREW_LOOPS`); the operator-declared per-phase capability requirements (`SUBSTRATE_CREW_PHASE_REQUIRES`). */
	crewLoops: CrewMode;
	crewPhaseRequires: ReadonlyMap<LoopPhase, string[]>;
	// phase-F34:end
	// phase-F23:begin
	/** F23 (SPE-51541): lease fencing for writes that are not lease calls. Off by default (`SUBSTRATE_LEASE_FENCE`). */
	leaseFence: FenceMode;
	// phase-F23:end
	// phase-F8:begin
	/** F8 (SPE-51536): governed forgetting (plan, commit, per-layer receipt). Off by default (`SUBSTRATE_GOVERNED_FORGET`). */
	governedForget: boolean;
	// phase-F8:end
	// phase-F4:begin
	/** F4 (SPE-51529): handoff protocol v2 (decisions, open threads, receipts, acknowledgements). Off by default (`SUBSTRATE_HANDOFF_V2`). */
	handoffV2: boolean;
	// phase-F4:end
	// phase-F12:begin
	/** F12 (SPE-51530): the binary artefact store. Off by default (`SUBSTRATE_ARTEFACTS`). */
	artefacts: ArtefactSettings;
	// phase-F12:end
	// phase-F16:begin
	/** F16 (SPE-51531): cross-agent skill lending. Off by default (`SUBSTRATE_SKILL_LENDING`). */
	skillLending: SkillLendingSettings;
	// phase-F16:end
	// phase-F9:begin
	/** F9 (SPE-51537): recall is ranked by the author surface's verdict track record. Off by default (`SUBSTRATE_RECALL_TRUST_WEIGHT`). */
	recallTrustWeight: boolean;
	// phase-F9:end
	// phase-116c:end
	// phase-116a:begin (v117 phase 116, learning loops and cache intelligence; both off by default)
	/** `SUBSTRATE_CACHE_ADAPTIVE=on`: each adaptive cache class's write cap is learned from its hit and stale telemetry, and each adaptive entry carries its expiry (v117 phase 116, MF22). Off by default. */
	cacheAdaptive: boolean;
	/** `SUBSTRATE_RECALL_PREFETCH=on`: a recall's likely follow-up queries are published on `fabric.learn.prefetch` (v117 phase 116, MF23). Off by default. */
	predictivePrefetch: boolean;
	// phase-116a:end
	// phase-117b:begin (v117 phase 117, MF29 anomaly detection; off by default)
	/** `SUBSTRATE_ANOMALY_DETECT=on`: each source's latency p95 and error rate are scored against an EWMA baseline and an alert is published on `fabric.alert.anomaly` (v117 phase 117, MF29). Off by default: no series read, no publish. */
	anomalyDetect: boolean;
	// phase-117b:end
	/** DG-1b (`SUBSTRATE_DRAGONFLY_GATE=off|enforce`, default off: advisory only). Under `enforce` the read-through cache bypasses to its durable read while the last DG-1a verdict is neither `ok` nor `degraded`; `degraded` still serves, `off` never changes behaviour. */
	dragonflyGate: "off" | "enforce";
	/** Pattern-based cache preload (phase 47): `SUBSTRATE_CACHE_PRELOAD` (on | off, default off), `_TOP` (1..20, default 3) and `_S` (10..3600, default 300). See `preload.ts`. */
	cachePreload: CachePreloadSettings;
	// uplift-5 U5-3
	/**
	 * Request-path flags, each defaulting to today's behaviour: `SUBSTRATE_BRIEF_GRAPH_READ=full|lite`,
	 * `SUBSTRATE_CACHE_BUMP_SCOPE=legacy|narrow`, `SUBSTRATE_HEALTHZ_INDEX_CAPACITY_MEMO_S` (0 = unmemoised, at most 300).
	 * `problems` are the boot warnings for a value that was refused or capped (`requestPathConfigWarnings`).
	 */
	requestPath: RequestPathSettings;
	// v1.6 phase 57c
	/**
	 * The off-by-default recall flags: `SUBSTRATE_DOCS_TANDEM=off|on` with `SUBSTRATE_DOCS_TANDEM_LIMIT` (1..10, default 5)
	 * and `SUBSTRATE_DOCS_TANDEM_BUDGET_MS` (50..10000, default 1500), and `SUBSTRATE_BRIEF_RECALL_SCOPE=off|graph`.
	 * `problems` are the boot warnings for a value that was refused or capped (`contextualRecallConfigWarnings`).
	 */
	contextualRecall: ContextualRecallSettings;
	/** MF7 / MF10: `SUBSTRATE_RECALL_INTENT` routes the recall fan-out by query intent; `SUBSTRATE_RECALL_CAUSAL` adds verified `because:` lines. Both off unless on. */
	recallRouting: { intent: boolean; causal: boolean };
	// uplift-2 R5
	/**
	 * Ledger chain cache, chain-tip lookback, write-probe cadence and opt-in TTL,
	 * from `SUBSTRATE_LEDGER_*`. See `docs/greptime-ledger.md`.
	 */
	ledger: LedgerSettings;
	// uplift-4 S2
	/** Index archive directory, SLO age and export bounds, and the opt-in lease-table tune, from `SUBSTRATE_INDEX_ARCHIVE_*` and `SUBSTRATE_INDEX_TUNE`. See `docs/runbooks/index-archive.md`. */
	indexArchive: IndexArchiveSettings;
	// uplift-2 R3
	/**
	 * Hindsight time bounds (uplift-2 R3): the `memory_recall` fan-out budget
	 * (`HINDSIGHT_RECALL_BUDGET_MS`), the shorter recall leg inside
	 * `memory_search` (`HINDSIGHT_SEARCH_RECALL_BUDGET_MS`) and the retain POST
	 * bound (`HINDSIGHT_RETAIN_TIMEOUT_MS`). Milliseconds; non-positive or
	 * unparsable values fall back to the defaults. The URL and key are still
	 * read by `planes/hindsight.ts` alone (D26-02).
	 */
	hindsightBudgets: { recallBudgetMs: number; searchRecallBudgetMs: number; retainTimeoutMs: number };
	/**
	 * The retain outbox (uplift-2 R3): `path` from `SUBSTRATE_RETAIN_OUTBOX_PATH`
	 * (null = memory-only queue), `max` entries, the attempt ceiling and the
	 * drain interval. A path, never a credential, so boot output may quote it.
	 */
	retainOutbox: { path: string | null; max: number; maxAttempts: number; drainMs: number };
	/**
	 * The ledger event buffer and dead-letter store (phase 76). `path` from `SUBSTRATE_LEDGER_BUFFER_PATH` and
	 * `deadLetterPath` from `SUBSTRATE_LEDGER_DEAD_LETTER_PATH` (null = memory-only); `max` parked events and
	 * `deadLetterMax` records bound each store; `maxAttempts` is the write budget per event, the live one included.
	 */
	eventBuffer: { path: string | null; max: number; maxAttempts: number; deadLetterPath: string | null; deadLetterMax: number };
	/**
	 * Which Hindsight routing keys were present, for the boot warnings only:
	 * the legacy single-bank key is unread, and a URL without a bank list means
	 * recall reads the caller's own bank only. Presence, never a value.
	 */
	hindsightEnv: { legacyBankSet: boolean; urlSet: boolean; banksSet: boolean };
	// uplift-2 R6 — lightrag docs plane
	/**
	 * Delete a superseded document after its replacement parsed
	 * (`SUBSTRATE_DOCS_PRUNE_SUPERSEDED=1`). Off by default: nothing on the
	 * plane is deleted unless the operator turns this on.
	 */
	docsPruneSuperseded: boolean;
	/** The corpus atlas bulk ingest (v1.7 phase 63): closed unless `SUBSTRATE_CORPUS=on`, with the batching knobs it runs under. */
	corpus: CorpusSettings;
	/** `SUBSTRATE_CORPUS_MIRROR_DIR`: the corpus watcher's bare mirrors, a text source for documents the docs plane does not hand back. */
	corpusMirrorDir: string;
	/** The fabric dataplane switches (v1.17 phase 112): NATS mode, the outbox relay and the ledger archive gate. */
	fabricDataplane: FabricDataplaneSettings;
	// phase-F1:begin
	/** F1 (SPE-51522): presence & attention. Off by default (`SUBSTRATE_PRESENCE`). */
	presence: PresenceSettings;
	/** AW-168-03: when an unchanged in_progress work item counts as drifting (`SUBSTRATE_WORK_STALL_MINUTES`). */
	workDrift: WorkDriftSettings;
	/** NG-169: tool nudges (`SUBSTRATE_NUDGES`). Off by default. */
	nudges: NudgeMode;
	// phase-F1:end
	// phase-F13:begin
	/** F13 (SPE-51525): live session shadowing. Off by default (`SUBSTRATE_SESSION_SHADOW`). */
	sessionShadow: SessionShadowSettings;
	/** Where the sessions surface keeps capsule bytes (CF-SESSIONS-16, 17); null stores none. */
	sessionBlobDir: string | null;
	// phase-F13:end
	// phase-F11:begin
	/** F11 (SPE-51524): agent-to-agent messaging with receipts. Off by default (`SUBSTRATE_STEERING_MESSAGING`). */
	steeringMessaging: SteeringMessagingSettings;
	/** ADR 0036: whether an agent with no token may take part in live steering, and from where (`SUBSTRATE_STEERING_ANONYMOUS`). */
	steeringAnonymous: SteeringAnonymousMode;
	// phase-F11:end
	// phase-F24:begin
	/** F24 (SPE-51542): phase-addressed steering directives held until the target's own seam. Off by default (`SUBSTRATE_STEERING_PHASES`). */
	steeringPhases: SteeringPhasesSettings;
	// phase-F24:end
	// phase-F19:begin
	/** F19 (SPE-51527): HTIL escalation and routing. Both off by default. */
	htil: HtilSettings;
	// phase-F19:end
	// phase-F15:begin
	/** F15 (SPE-51526): subscription digests in the brief. Off by default (`SUBSTRATE_MEMORY_DIGEST`). */
	memoryDigest: MemoryDigestSettings;
	// phase-F15:end
	/** v1.18 phase 119: the Qdrant, Redpanda and ClickHouse planes and their toggles. All off by default. */
	extraPlanes: ExtraPlaneSettings;
	/** `SUBSTRATE_SUPERSET=on` (v1.19 phase 133): the read-only Superset twin, or null while off. */
	superset: SupersetSettings | null;
	/** The SpacetimeDB live board mirror (ADR 0030); null while `SUBSTRATE_SPACETIME` is off. */
	spacetime: SpacetimeSettings | null;
	/** The control-plane module's live steering layer (ADR 0030 amendment); null while `SUBSTRATE_SPACETIME_CONTROL` is off. */
	spacetimeControl: SpacetimeControlSettings | null;
	/** The hosted read copies (v1.19 phase 131): the index copy and the warehouse twin. Both off by default. */
	cloudPlanes: CloudPlaneSettings;
	/** v1.18 phase 120: the recall intelligence switches. All off by default. */
	recallEnhance: RecallEnhanceSettings;
	/** v1.18 phase 121: the cognition switches. All off by default. */
	cognition: CognitionSettings;
	/** v1.18 phase 122: the analytics switches. All off by default. */
	analytics: AnalyticsSettings;
	// phase-F3:begin
	/** F3 (SPE-51523): memory push to live sessions. Off by default (`SUBSTRATE_MEMORY_PUSH`). */
	memoryPush: MemoryPushSettings;
	// phase-F3:end
	/** The Anda cognition switches (v1.17 phase 114): docs formation, attention steering and the swarm-lane playbook. Each off by default. */
	andaCognition: AndaCognitionSettings;
	/** The docs learning loop (v1.7 phase 66): telemetry, the authority re-rank and the gap threshold. Every switch is off by default. */
	docsReflect: DocsReflectSettings;
	/** The scheduled reconcile (Phase 78, D78-7): `SUBSTRATE_RECONCILE_INTERVAL_S` and `SUBSTRATE_RECONCILE_WINDOW_HOURS`. Off by default. */
	reconcile: ReconcileSettings;
	/** The docs plane's three objectives (v1.7 phase 70): `SUBSTRATE_DOCS_SLO_FRESHNESS_S`, `SUBSTRATE_DOCS_SLO_RECALL5`, `SUBSTRATE_DOCS_SLO_INGEST_DOCS_PER_S`. */
	docsSlo: SloThresholds;
	/**
	 * `SUBSTRATE_PLANNING_HASH_STORE` (v1.7 phase 65): the planning refresh keeps its per-page hashes in a store (the index
	 * when there is one, else this process's memory) and loads them at its first pass, so a restart ingests only the pages
	 * that changed. On by default; off keeps the hashes in a map in memory, and every restart re-ingests every page.
	 */
	planningHashStore: boolean;
	/**
	 * The three documented retrieval knobs sent on every `docs_search`
	 * retrieval, from `SUBSTRATE_DOCS_SIMILARITY_THRESHOLD` (0.2),
	 * `SUBSTRATE_DOCS_VECTOR_WEIGHT` (0.3) and `SUBSTRATE_DOCS_TOP_K` (1024).
	 * The weight is `SUBSTRATE_DOCS_VECTOR_WEIGHT` when set, else `SUBSTRATE_lightrag_VECTOR_WEIGHT`; junk or out-of-range docs values fall back to that. `rerankId` comes only from `SUBSTRATE_lightrag_RERANK_ID`.
	 */
	docsRetrieval: RetrievalKnobs;
	// uplift-3 N3 — admission budgets
	/**
	 * `SUBSTRATE_BUDGETS` (`off` | `shadow` | `enforce`, default `shadow`) and
	 * the per-class buckets from `SUBSTRATE_BUDGET_<CLASS>_RPS` / `_BURST`, with
	 * per-surface `SUBSTRATE_BUDGET_<SURFACE>_<CLASS>_RPS` / `_BURST` overrides
	 * and the shared `SUBSTRATE_BUDGET_ANONYMOUS_RPS` / `_BURST`, and each class's `SUBSTRATE_BUDGET_<CLASS>_BREAKER` (what an open cache breaker does to it). See `admission.ts`.
	 */
	admission: AdmissionSettings;
	/**
	 * One shared deadline for every dataset's retrieval in one `docs_search`,
	 * ms (`SUBSTRATE_DOCS_SEARCH_BUDGET_MS`, default 4000; 0 = no shared
	 * deadline, each retrieval bounded only by its own 4 s call timeout —
	 * uplift-3 N5). A dataset that misses it is degraded alone; the others
	 * still answer.
	 */
	docsSearchBudgetMs: number;
	// SPE-19388 — RAG state machine tuning (additive; junk falls back silently)
	/**
	 * Retry/backoff and circuit-breaker bounds for the explicit RAG state
	 * machine (`SUBSTRATE_RAG_MAX_RETRIES` default 2, `SUBSTRATE_RAG_RETRY_BASE_MS`
	 * default 200, `SUBSTRATE_RAG_BREAKER_THRESHOLD` default 3 consecutive
	 * failures, `SUBSTRATE_RAG_HALF_OPEN_MS` default 30000). Out-of-range or
	 * unparsable values fall back to the defaults, like `docsSearchBudgetMs`.
	 */
	ragMachine: RagMachineSettings;
	// uplift-3 N4 — memory lifetime
	/**
	 * What the index's serving reads do with an entry past its `ttl`
	 * (`SUBSTRATE_MEMORY_EXPIRY`): `report` (the default) serves it tagged
	 * `expired` and counts it; `enforce` hides it unless an operator asks, and
	 * lets the sweeper's two `entries-ttl-*` classes delete under `apply`. The
	 * retain forward refuses an expired entry in both modes. Anything else is
	 * `report`, named at boot by `memoryExpiryConfigWarnings`.
	 */
	memoryExpiry: MemoryExpiryMode;
	/** The unrecognised `SUBSTRATE_MEMORY_EXPIRY` value, for the boot warning; null when the key parsed or was unset. */
	memoryExpiryRejected: string | null;
	/** D16: Realm state directory (`SUBSTRATE_REALM_STATE_DIR`); null = no realm line in the brief. */
	realmStateDir: string | null;
	/**
	 * Which preimage `memory.write` hashes (`SUBSTRATE_HASH_VERSION`). `v1` (the
	 * default, and the value of anything that is not `v2`) is today's object.
	 * `v2` adds `hv` and `tenant` inside the hash only. An unrecognised non-empty
	 * value is named at boot by `hashVersionConfigWarnings`.
	 */
	hashVersion: HashVersion;
	/** The unrecognised `SUBSTRATE_HASH_VERSION` value, for the boot warning; null when the key parsed or was unset. */
	hashVersionRejected: string | null;
	/**
	 * What the index sweep prints about expired memory (`SUBSTRATE_MEMORY_LIFECYCLE`).
	 * `report` (the default) lists candidate ids and document ids and deletes nothing.
	 * `off` skips that read. There is no enforce mode. Anything else is `report`,
	 * named at boot by `memoryLifecycleConfigWarnings`.
	 */
	memoryLifecycle: MemoryLifecycleMode;
	/** The unrecognised `SUBSTRATE_MEMORY_LIFECYCLE` value, for the boot warning; null when the key parsed or was unset. */
	memoryLifecycleRejected: string | null;
	// U5-4a — idempotent event replay
	/**
	 * `SUBSTRATE_EVENT_IDEMPOTENCY`: `off` (the default) ignores an event's `idempotency_key` and the
	 * `x-substrate-replay` header entirely; `accept` stores a valid key and looks it up only for a
	 * replay-marked request; `enforce` looks up every keyed request. Anything else is `off`, named
	 * at boot by `eventIdempotencyConfigWarnings`. `GET /healthz` reports the mode as `idempotency`.
	 */
	eventIdempotency: EventIdempotencyMode;
	/** The unrecognised `SUBSTRATE_EVENT_IDEMPOTENCY` value, for the boot warning; null when the key parsed or was unset. */
	eventIdempotencyRejected: string | null;
	/** `SUBSTRATE_EVENT_BUS` (phase 50, D50-g): the Dragonfly wake-up hints. See `EventBusSettings`. */
	eventBus: EventBusSettings;
	/** `SUBSTRATE_PLANNING_*` (phase 52, SOTA-08; multi-root v1.7): the planning roots, presence window and read bounds. See `planning/config.ts`. */
	planning: PlanningConfigResult;
	/** `SUBSTRATE_PLANNING_ROOTS`: the checkouts whose `.planning/` the plane reads, each keyed by `planningSessionId`. Empty when the plane is off or its settings are refused. */
	planningCheckouts: readonly PlanningCheckout[];
	/** `SUBSTRATE_PLANNING_PASS=off` (planning/config.ts): no planning pass runs, so nothing under `.planning/` is read or written for LightRAG. The checkouts and the dataset registry are unchanged. */
	planningPassOn: boolean;
	/** `SUBSTRATE_PLANNING_CHECKPOINT_DIR` (phase 53, SOTA-09): where completion checkpoints are kept durably. Unset keeps them in memory. See `planning/checkpoint-store.ts`. */
	planningCheckpoint: CheckpointDirectoryResult;
	/** `SUBSTRATE_PLANNING_STEERING*` (phase 53, SOTA-09): the steering switch, principal allowlist and rate. See `planning/steering.ts`. */
	steering: SteeringConfigResult;
	/** `SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE` (phase 53, SOTA-09): on lets `migrate()` create `planning_steering_audit`. Off by default. */
	steeringAuditTable: boolean;
	/** Historical migration-37 selection only; no runtime session cache or live authorization role. */
	steeringSessionsTable: boolean;
	/** `SUBSTRATE_TOOL_RECEIPTS`: on lets `migrate()` create `tool_call_receipts` (step 74) and each tool receipt event write one row. Off by default. */
	toolReceipts: boolean;
	/** `SUBSTRATE_DATAPLANE` and `SUBSTRATE_DATAPLANE_SURFACES`: the data plane feature engine (ADR 0033). Off by default. */
	dataplane: DataplaneSettings;
	/** CF-LOOPS-04 `SUBSTRATE_LOOP_RETRY_HOLD`: whether a node out of retries is held from claims. Off by default. */
	loopRetryHold: "off" | "shadow" | "enforce";
	/** CF-LOOPS-14 `SUBSTRATE_LOOP_BUDGET_HOLD`: whether a node over budget is held from claims. Off by default. */
	loopBudgetHold: "off" | "shadow" | "enforce";
	/** `SUBSTRATE_PLANNING_WRITE_GATE`: whether a planning section write naming a contended phase is refused. Off by default. */
	planningWriteGate: "off" | "shadow" | "enforce";
	/** `SUBSTRATE_PLANNING_LANDING_GATE`: whether a landing with an outstanding blocker or missing receipt is refused. Off by default. */
	planningLandingGate: "off" | "shadow" | "enforce";
	/** `SUBSTRATE_CONTEXT_WINDOW`: the per-session context window (`context-window/`). Off by default. */
	contextWindow: boolean;
	/** `SUBSTRATE_BANK_TREE`: retain events and memory writes into the ct2 bank tree; `shadow` only counts. Off by default. */
	bankTree: BankTopologyMode;
	/** `SUBSTRATE_MEMORY_RECEIPTS` (MF21): on lets `migrate()` create `memory_receipts` (step 66) and the gate record one receipt per accepted write. Off by default. */
	memoryReceipts: boolean;
	/** `SUBSTRATE_RECALL_ANCHOR_PROOF` (MF17): on attaches `provenance.anchor` to each recall hit from the existing anchors rows. Off by default. */
	recallAnchorProof: boolean;
	/** `SUBSTRATE_RECALL_AS_OF` (MF20): on lets `memory_recall` answer `as_of` from the receipt log. Off by default. */
	recallAsOf: boolean;
	/** `SUBSTRATE_LIVE_SESSION_LEASE_S` (phase 71): authoritative live-session lease, whole seconds 60..86400; default 3600. */
	liveSessionLeaseS: number;
	/** `SUBSTRATE_STEERING_WAIT_MAX_MS` (phase 67): the longest `GET /steering/wait` holds a request. Default 30000, bound 1000..120000. */
	steeringWaitMaxMs: number;
	/** `SUBSTRATE_BRIEF_SESSIONS` (phase 67): on adds the `sessions`, `steering` and `handoffs` sections to the brief. Off by default: the brief is exactly what it was. */
	briefSessions: boolean;
	/** `SUBSTRATE_ANDA_SLEEP` (MF12): on lets the host register the Anda sleep job; off (the default) registers none. */
	andaSleep: boolean;
	/** `SUBSTRATE_ANDA_WRITE_JOURNAL` (FR-31b): on attributes every settled Nexus write to the Greptime `anda_write_journal`; off (the default) reports none. */
	andaWriteJournal: boolean;
	/** `SUBSTRATE_ANDA_BRIEF` (MF13): on lets the brief composer render the Anda cognitive section; off (the default) leaves the brief byte-identical. */
	andaBrief: boolean;
	/** `SUBSTRATE_SESSION_SNAPSHOT` (phase 103, F4): on serves the read-only `session_snapshot` digest. Off by default: the tool refuses with `session-snapshot.disabled` and reads nothing. */
	sessionSnapshot: boolean;
	/** Whether the steering tools are registered: the switch is on, or it is malformed and so answered as `misconfigured`. Off registers none. */
	steeringRegistered: boolean;
	/** `SUBSTRATE_PLANNING_STEERING_ACK_TTL_S` and `SUBSTRATE_PLANNING_STEERING_EXPIRY_SWEEP_S` (phase 58): the acknowledgement deadline and the expiry sweep interval. A bad value is a typed result, and the steering tools answer `misconfigured`. See `planning/steering.ts`. */
	steeringExpiry: SteeringExpiryConfigResult;
	/** `SUBSTRATE_PLANNING_BASELINE_DIR` (phase 58): where the observer keeps its publish baseline durably. Unset keeps it in memory. See `planning/baseline-store.ts`. */
	planningBaseline: BaselineDirectoryResult;
	/** `SUBSTRATE_PLANNING_LIVENESS_INTERVAL_MS` (phase 58): how often a quiet checkout refreshes its presence record. See `planning/observer.ts`. */
	planningLiveness: LivenessConfigResult;
	// uplift-3 N2 — restart-durable SLO history and notifications
	/**
	 * Where the SLO checkpoint is written and restored from
	 * (`SUBSTRATE_SLO_CHECKPOINT`): an absolute path, or `null` when disabled.
	 * Unset, it is `DEFAULT_SLO_CHECKPOINT_PATH` only when that file's directory
	 * exists on this host — asked of the `directoryExists` probe `loadConfig` is
	 * given, which the entry point supplies and tests do not, so a bare
	 * `loadConfig({})` never reads or writes under `/var/lib`. `off`, `0`, `none`
	 * or a relative value disable it; the relative one is named at boot by
	 * `sloConfigWarnings`, since a typo must not land a checkpoint in the repo.
	 */
	sloCheckpointPath: string | null;
	/** The rejected relative `SUBSTRATE_SLO_CHECKPOINT`, for the boot warning; null otherwise. */
	sloCheckpointRejected: string | null;
	/** Seconds between checkpoint writes (`SUBSTRATE_SLO_CHECKPOINT_S`, default 60); `0` writes only at shutdown. */
	sloCheckpointS: number;
	/**
	 * The transition notifier (`SUBSTRATE_SLO_NOTIFY=1`, default off): every
	 * `intervalS` it judges the catalogue, planes, burn, capacity and breakers,
	 * and a condition held for `sustainS` becomes one `warning` event on the
	 * ledger (and one POST to `webhookUrl` when set). See `slo-notify.ts`.
	 */
	sloNotify: SloNotifySettings;
	/**
	 * The brief profile (uplift-4 S1): `SUBSTRATE_BRIEF_PROFILE` (off | shadow |
	 * enforce, default shadow), `SUBSTRATE_BRIEF_PROFILE_SURFACES` and the three
	 * `SUBSTRATE_BRIEF_COMPACT_*` limits. Parsed by `brief-profile.ts`; its
	 * `warnings` are printed at boot.
	 */
	briefProfile: BriefProfileConfig;
	// uplift-4 S7 — docs freshness SLI and merge-trigger lag
	/**
	 * `SUBSTRATE_DOCS_FRESHNESS_MAX_AGE_H` (default 168; `0` reports freshness
	 * without judging it) and `SUBSTRATE_DOCS_TRIGGER_LAG_MIN` (default 15; `0`
	 * stops recording accepted triggers and detecting lag). `lagCheckS` is
	 * `SUBSTRATE_DOCS_LAG_CHECK_S` (default 60, 15..3600): how often the timer
	 * settles the lag warning, so `/slo` and `/metrics` only read. Report-only:
	 * nothing is refused or deleted, a breach is a `/slo` row and one `warning` event.
	 */
	docsFreshness: { maxAgeHours: number; triggerLagMinutes: number; lagCheckS: number };
	// uplift-4 S6
	/** The durable metrics history (`SUBSTRATE_METRICS_HISTORY*`, default off). See `metrics-history.ts`. */
	metricsHistory: MetricsHistorySettings;
	// uplift-4 S5
	/**
	 * Cross-session recall in the brief: `SUBSTRATE_BRIEF_RECALL` (off | shadow | enforce, default off),
	 * `SUBSTRATE_BRIEF_RECALL_INTERVAL_S`, `_TTL_S` and `_BUDGET_MS`. Parsed by `recall-snapshot.ts`.
	 */
	briefRecall: RecallConfig;
	/** The read-only Hindsight inventory (`SUBSTRATE_HINDSIGHT_INVENTORY=on`, default off). Parsed by `hindsight-inventory.ts`. */
	hindsightInventory: InventoryConfig;
	/** `HINDSIGHT_MENTAL_MODELS`: the models the weekly refresh names (fail-open). Parsed by `loadMentalModelConfig` below. */
	mentalModels: MentalModelSettings;
	/** `SUBSTRATE_MEMORY_REFLECT=on` (default off): the daily consolidation pass (MF9). Read by `memory-reflect.ts`. */
	memoryReflect: boolean;
	/** `SUBSTRATE_MEMORY_CONTRADICTIONS` (off | shadow | enforce, default off): the contradiction pass and the brief's marks (MF11). */
	memoryContradictions: ContradictionMode;
	/** `SUBSTRATE_MEMORY_ADMISSION` (off | shadow | enforce, default off): the write-admission score on each new memory write (MF24). */
	memoryAdmission: WriteAdmissionMode;
	/** v1.18 phase 123: the write guard mode and the per-writer quota (`SUBSTRATE_WRITE_GUARD`, `SUBSTRATE_MEMORY_QUOTA`). */
	writeGuard: WriteGuardMode;
	memoryQuota: number | null;
	// phase-117c:begin
	/** `SUBSTRATE_LESSONS` (off | shadow | enforce, default off): distilled session-outcome lessons written through the governed gate (MF30). */
	lessons: LessonsMode;
	// phase-117c:end
	/** The claude-mem hosted plane (`SUBSTRATE_CLAUDE_MEM`, off | shadow | enforce, default off): the lifecycle mode plus the resolved connection, null (NOT_CONFIGURED) when the mode is off or no credential is present. Resolved by `claudeMemSettingsFromEnv` below over `planes/claude-mem.ts`. */
	claudeMem: ClaudeMemSettings;
	// phase-117a:begin (v117 phase 117A, memory health scorecard and canary golden set; both off by default)
	/** `SUBSTRATE_MEMORY_HEALTH=on` (default off): the per-bank memory health scorecard (MF27). Off reads nothing. */
	memoryHealth: boolean;
	/** `SUBSTRATE_CANARY_GOLDEN=on` (default off): the nightly golden-set canary across the recall planes (MF28). Off runs nothing and arms no timer. */
	canaryGolden: boolean;
	/** `SUBSTRATE_CANARY_GOLDEN_FILE`: the operator's golden set the canary reads (MF28). Unset or blank is no run; an unusable file is a skipped run. */
	canaryGoldenFile: string | null;
	// phase-117a:end
}

/** The claude-mem plane's config section: the parsed lifecycle mode, and the connection when one is configured. */
export interface ClaudeMemSettings {
	mode: ClaudeMemMode;
	/** Null is NOT_CONFIGURED: the mode is off, or an engaged mode has no credential present. */
	config: ClaudeMemConfig | null;
	/**
	 * W4.4: the withholding mapping (`CLAUDE_MEM_WITHHELD_IDS`) parse outcome.
	 * A failed parse is carried, not dropped: the recall leg reads it as
	 * fail-closed (nothing served) rather than serving unwithheld.
	 */
	withheld: ParseOutcome<ReadonlySet<string>>;
}

/** Resolve the claude-mem section from env alone: the mode via `parseClaudeMemMode`, the connection via `claudeMemFromEnv` (which itself refuses an off mode or a missing credential, fail-closed). */
export function claudeMemSettingsFromEnv(env: Record<string, string | undefined>): ClaudeMemSettings {
	return { mode: parseClaudeMemMode(env.SUBSTRATE_CLAUDE_MEM), config: claudeMemFromEnv(env), withheld: parseClaudeMemWithheldIds(env[CLAUDE_MEM_WITHHELD_IDS_ENV]) };
}

/** The knobs behind `SUBSTRATE_SLO_NOTIFY*` and `SUBSTRATE_SLO_WEBHOOK_URL` (uplift-3 N2). */
export interface SloNotifySettings {
	enabled: boolean;
	/** Seconds between evaluations (`SUBSTRATE_SLO_NOTIFY_S`, default 60, floor 5). */
	intervalS: number;
	/** Seconds a breach or an open breaker must hold before it is announced (`SUBSTRATE_SLO_NOTIFY_SUSTAIN_S`, default 300; 0 announces at once). */
	sustainS: number;
	/** `SUBSTRATE_SLO_WEBHOOK_URL`, an `http(s)` URL given the same payload, or `null`. A URL, never a credential, but never printed either. */
	webhookUrl: string | null;
}

/** Where the SLO checkpoint lives when `SUBSTRATE_SLO_CHECKPOINT` is unset and the state directory exists. */
export const DEFAULT_SLO_CHECKPOINT_PATH = "/var/lib/substrate/slo-checkpoint.json";

/**
 * What `loadConfig` may ask the host. Only the entry point supplies a probe;
 * everything else gets the fail-safe answer, so no test harness discovers a
 * state directory on the machine it runs on.
 */
export interface ConfigProbes {
	directoryExists?: (path: string) => boolean;
}

/** Production defaults: September's library, so the host ledger keeps deduplicating. */
export const DEFAULT_SKILLS_REPO = "swcstudiospace/agent-skills";
export const DEFAULT_SKILLS_REMOTE_URL = "https://github.com/swcstudiospace/agent-skills.git";
export const DEFAULT_SKILLS_STATE = "/var/lib/substrate/skills";
export const DEFAULT_SKILLS_GH = "gh";

/**
 * The skills library block, in the `loadConfig` trim-or-default style.
 *
 * Never throws: an invalid combination sets `problem` (naming the bad key) and
 * `configWarnings` reports it at boot, because a throw here would crash-loop
 * every deployment under `Restart=always`.
 */
function readSkills(env: Record<string, string | undefined>): SubstrateConfig["skills"] {
	const repo = env.SUBSTRATE_SKILLS_REPO?.trim() || DEFAULT_SKILLS_REPO;
	const remoteUrl = env.SUBSTRATE_SKILLS_REMOTE_URL?.trim() || DEFAULT_SKILLS_REMOTE_URL;
	const stateDir = env.SUBSTRATE_SKILLS_STATE?.trim() || DEFAULT_SKILLS_STATE;
	const gh = env.SUBSTRATE_SKILLS_GH?.trim() || DEFAULT_SKILLS_GH;
	let problem: string | null = null;
	if (repo !== DEFAULT_SKILLS_REPO || remoteUrl !== DEFAULT_SKILLS_REMOTE_URL) {
		if (!remoteUrl.startsWith("file://")) {
			problem = "SUBSTRATE_SKILLS_REMOTE_URL must be a file:// path to propose to a non-default library";
		} else if (gh === DEFAULT_SKILLS_GH || !gh.startsWith("/")) {
			problem = "SUBSTRATE_SKILLS_GH must be an absolute path to a non-default gh to propose to a non-default library";
		}
	}
	return { repo, remoteUrl, stateDir, gh, problem };
}
function isEvmNetwork(name: string): name is EvmNetwork {
	return Object.hasOwn(EVM_NETWORKS, name);
}

/**
 * Chain B of the two-chain anchor. Off (null) unless `SUBSTRATE_EVM_ANCHOR` is on or `auto`. Never throws: anything refused sets
 * `problem` (variable names and rules, never values) and chain B is then not touched. An unreadable quorum is 2, the stricter.
 *
 * In `auto` a network with no genesis hash yet is not a problem: `genesisHash` is the pin the anchor job wrote, else null.
 */
export function readEvmAnchor(env: Record<string, string | undefined>): EvmAnchorConfig | null {
	const isAuto = env.SUBSTRATE_EVM_ANCHOR?.trim().toLowerCase() === "auto";
	if (!isAuto && !envFlag(env.SUBSTRATE_EVM_ANCHOR)) return null;
	const problems: string[] = [];
	const named = env.SUBSTRATE_EVM_ANCHOR_NETWORK?.trim().toLowerCase() || "amoy";
	const network: EvmNetwork = isEvmNetwork(named) ? named : "amoy";
	if (network !== named) problems.push("SUBSTRATE_EVM_ANCHOR_NETWORK must be amoy, sepolia or expchain");
	const preset = EVM_NETWORKS[network];
	const rpcUrl = env.SUBSTRATE_EVM_RPC_URL?.trim() || preset.rpcUrl;
	try {
		assertEvmRpcUrl(rpcUrl);
	} catch (cause) {
		problems.push(`SUBSTRATE_EVM_RPC_URL refused: ${cause instanceof Error ? cause.message : String(cause)}`);
	}
	const witnessRpcUrl = env.SUBSTRATE_EVM_WITNESS_RPC_URL?.trim() || null;
	if (witnessRpcUrl !== null) {
		try {
			assertEvmRpcUrl(witnessRpcUrl);
			// The same host twice is one source, not a witness.
			if (URL.canParse(rpcUrl) && new URL(witnessRpcUrl).hostname === new URL(rpcUrl).hostname) problems.push("SUBSTRATE_EVM_WITNESS_RPC_URL must name another host than the primary RPC URL");
		} catch (cause) {
			problems.push(`SUBSTRATE_EVM_WITNESS_RPC_URL refused: ${cause instanceof Error ? cause.message : String(cause)}`);
		}
	}
	let genesis: string | null = env.SUBSTRATE_EVM_GENESIS?.trim().toLowerCase() || preset.genesisHash;
	let auto: EvmAnchorConfig["auto"];
	if (isAuto) {
		const genesisFile = env.SUBSTRATE_EVM_GENESIS_FILE?.trim() || DEFAULT_EVM_GENESIS_FILE;
		auto = { genesisFile, pinned: false };
		if (genesis === null) {
			try {
				genesis = readEvmGenesisPin(genesisFile, preset.chainId);
				auto.pinned = genesis !== null;
			} catch {
				problems.push(`SUBSTRATE_EVM_GENESIS_FILE is unreadable or does not hold the genesis pin of ${network}`);
			}
		}
	}
	const genesisHash = genesis !== null && isEvmHash(genesis) ? genesis : null;
	if (genesisHash === null && (!isAuto || genesis !== null)) problems.push(`SUBSTRATE_EVM_GENESIS must be the 0x genesis block hash of ${network}`);
	const listed = (env.SUBSTRATE_EVM_ANCHOR_ADDRESS ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter((entry) => entry !== "");
	if (listed.length === 0 || !listed.every(isEvmAddress)) problems.push("SUBSTRATE_EVM_ANCHOR_ADDRESS must be one or more 0x addresses, comma-separated");
	const quorum = env.SUBSTRATE_ANCHOR_QUORUM?.trim() || "1";
	if (quorum !== "1" && quorum !== "2") problems.push("SUBSTRATE_ANCHOR_QUORUM must be 1 or 2");
	return {
		network,
		chainId: preset.chainId,
		genesisHash,
		rpcUrl,
		witnessRpcUrl,
		addresses: listed.filter(isEvmAddress),
		keystorePath: env.SUBSTRATE_EVM_KEYSTORE?.trim() || null,
		passwordFile: env.SUBSTRATE_EVM_PASSWORD_FILE?.trim() || null,
		cast: env.SUBSTRATE_EVM_CAST?.trim() || CAST_DEFAULT,
		quorum: quorum === "1" ? 1 : 2,
		problem: problems.length === 0 ? null : problems.join("; "),
		...(auto === undefined ? {} : { auto }),
	};
}

export const DEFAULT_EVM_GENESIS_FILE = "/var/lib/substrate/evm-genesis.json";

/** The pinned genesis hash, or null when no pin was written yet. Throws on a file that is not this chain's pin. */
function readEvmGenesisPin(path: string, chainId: number): string | null {
	let raw: string;
	try {
		raw = readFileSync(path, "utf8");
	} catch (cause) {
		if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return null;
		throw cause;
	}
	const pin: unknown = JSON.parse(raw);
	if (typeof pin === "object" && pin !== null && "chain_id" in pin && pin.chain_id === chainId && "genesis_hash" in pin && typeof pin.genesis_hash === "string" && isEvmHash(pin.genesis_hash)) {
		return pin.genesis_hash.toLowerCase();
	}
	throw new Error("not a genesis pin of this chain");
}

/**
 * Chain B as a long-running process sees it at boot, with no network: `auto` with no genesis pinned yet is off at quorum 1.
 * At quorum 2 it stays, so verification answers `unverified` instead of accepting chain A alone.
 */
function bootEvmAnchor(env: Record<string, string | undefined>): EvmAnchorConfig | null {
	const evm = readEvmAnchor(env);
	return evm?.auto !== undefined && evm.genesisHash === null && evm.problem === null && evm.quorum === 1 ? null : evm;
}

export interface ZkProofConfig {
	/** The verifier program on devnet; null while unset or refused. */
	programId: string | null;
	/** Absolute path of the `ledger-root-zk` binary; only the proof job needs it. */
	prover: string | null;
	problem: string | null;
}

/** Never throws: a refused value sets `problem` (variable names and rules, never values). */
export function readZkProof(env: Record<string, string | undefined>): ZkProofConfig | null {
	if (!envFlag(env.SUBSTRATE_ZK_PROOF)) return null;
	const programId = env.SUBSTRATE_ZK_PROGRAM_ID?.trim() || "";
	const valid = isBase58Pubkey(programId);
	return {
		programId: valid ? programId : null,
		prover: env.SUBSTRATE_ZK_PROVER?.trim() || null,
		problem: valid ? null : "SUBSTRATE_ZK_PROGRAM_ID must be the base58 id of the verifier program",
	};
}

export interface SoonAnchorConfig {
	rpcUrl: string;
	/** The cluster pin: nothing is sent to, or believed from, another genesis. */
	genesis: string;
	problem: string | null;
}

export const DEFAULT_SOON_RPC_URL = "http://127.0.0.1:8899";

/** Never throws: a refused value sets `problem` (variable names and rules, never values). */
export function readSoonAnchor(env: Record<string, string | undefined>): SoonAnchorConfig | null {
	if (!envFlag(env.SUBSTRATE_SOON_ANCHOR)) return null;
	const rpcUrl = env.SUBSTRATE_SOON_RPC_URL?.trim() || DEFAULT_SOON_RPC_URL;
	const genesis = env.SUBSTRATE_SOON_GENESIS?.trim() || "";
	const problems: string[] = [];
	try {
		assertDevnetRpcUrl(rpcUrl);
		// The witness chain is this host's own; signed memos go nowhere else.
		if (!isLoopbackHost(new URL(rpcUrl).hostname)) problems.push("SUBSTRATE_SOON_RPC_URL refused: it must be a loopback address");
	} catch (cause) {
		problems.push(`SUBSTRATE_SOON_RPC_URL refused: ${cause instanceof Error ? cause.message : String(cause)}`);
	}
	if (!isBase58Pubkey(genesis)) problems.push("SUBSTRATE_SOON_GENESIS must be the base58 genesis hash of the SOON chain");
	return { rpcUrl, genesis, problem: problems.length === 0 ? null : problems.join("; ") };
}

/**
 * The anchor job's devnet identity, in the `loadConfig` trim-or-default style.
 *
 * Never throws: a refused `SOLANA_RPC_URL` sets `problem` (the guard's own message, which never
 * echoes the URL) and is kept as given rather than silently replaced by the default, because a
 * fallback would anchor to a cluster the operator did not choose.
 */
function readSolana(env: Record<string, string | undefined>): SubstrateConfig["solana"] {
	const rpcUrl = env.SOLANA_RPC_URL?.trim() || "https://api.devnet.solana.com";
	let problem: string | null = null;
	try {
		assertDevnetRpcUrl(rpcUrl);
	} catch (cause) {
		problem = `SOLANA_RPC_URL refused: ${cause instanceof Error ? cause.message : String(cause)}`;
	}
	const { signerSet, signerSetProblem } = readAnchorSignerSet(env.SUBSTRATE_ANCHOR_SIGNER_SET);
	return {
		rpcUrl,
		keypairPath: env.SOLANA_ANCHOR_KEYPAIR?.trim() || null,
		pubkey: env.SOLANA_ANCHOR_PUBKEY?.trim() || null,
		cli: env.SOLANA_CLI?.trim() || SOLANA_CLI_DEFAULT,
		problem,
		signerSet,
		signerSetProblem,
	};
}

/**
 * `SUBSTRATE_ANCHOR_SIGNER_SET`: unset or blank is no set (the verifier's bootstrap stays `[SOLANA_ANCHOR_PUBKEY]`). A value
 * that `parseSignerSet` refuses, and an empty array, is a problem naming the rule and the field path, never the value: an
 * env value can be a pasted secret, and a path that would be an unknown key's own text is left out. The set is then null,
 * never silently empty.
 */
function readAnchorSignerSet(raw: string | undefined): { signerSet: SignerSet | null; signerSetProblem: string | null } {
	const text = raw?.trim() ?? "";
	if (text === "") return { signerSet: null, signerSetProblem: null };
	try {
		const set = parseSignerSet(text);
		if (set.length === 0) return { signerSet: null, signerSetProblem: "SUBSTRATE_ANCHOR_SIGNER_SET is not a valid signer set: it names no signer" };
		return { signerSet: set, signerSetProblem: null };
	} catch (cause) {
		if (!(cause instanceof SignerSetError)) return { signerSet: null, signerSetProblem: "SUBSTRATE_ANCHOR_SIGNER_SET could not be read as a signer set" };
		const where = cause.rule === "unknown_key" || cause.path === "" ? "" : ` at ${cause.path}`;
		return { signerSet: null, signerSetProblem: `SUBSTRATE_ANCHOR_SIGNER_SET is not a valid signer set: ${cause.rule}${where}` };
	}
}
/** "swarm-a05-be" → "SUBSTRATE_TOKEN_SWARM_A05_BE": the inverse of the suffix mapping in `tokenConfig`. */
export function tokenEnvName(surface: Surface): string {
	return `SUBSTRATE_TOKEN_${surface.toUpperCase().replace(/-/g, "_")}`;
}

/** "swarm-a05-be" → "SUBSTRATE_FABRIC_MODE_SWARM_A05_BE": the fabric mode variable for a surface. */
export function fabricModeEnvName(surface: Surface): string {
	return `SUBSTRATE_FABRIC_MODE_${surface.toUpperCase().replace(/-/g, "_")}`;
}

/**
 * The fabric middleware configuration (Identity Fabric W2). Modes are
 * named per surface; an unknown mode value refuses the boot, as does
 * any engaged mode without the pinned root fingerprint — both are
 * operator errors that must surface at boot, not as a silent legacy
 * fallback at request time. Messages name variables, never values.
 */
export function parseFabricConfig(env: Record<string, string | undefined>): FabricConfig {
	const modes: Partial<Record<Surface, FabricMode>> = {};
	for (const surface of SURFACES) {
		const raw = env[fabricModeEnvName(surface)]?.trim().toLowerCase();
		if (raw === undefined || raw === "") continue;
		if (!(FABRIC_MODES as readonly string[]).includes(raw)) {
			throw new ConfigError(
				`${fabricModeEnvName(surface)} must be one of ${FABRIC_MODES.join(" | ")}; fix it or unset it (unset is off)`,
			);
		}
		if (raw !== "off") modes[surface] = raw as FabricMode;
	}
	const rootFingerprint = env.SUBSTRATE_FABRIC_ROOT_FINGERPRINT?.trim().toLowerCase() || null;
	if (rootFingerprint !== null && !/^[0-9a-f]{64}$/.test(rootFingerprint)) {
		throw new ConfigError(
			"SUBSTRATE_FABRIC_ROOT_FINGERPRINT must be the root key's SHA-256 fingerprint (64 hex characters); fix it or unset it",
		);
	}
	if (Object.keys(modes).length > 0 && rootFingerprint === null) {
		throw new ConfigError(
			"a SUBSTRATE_FABRIC_MODE_* is engaged but SUBSTRATE_FABRIC_ROOT_FINGERPRINT is not set: a fabric mode without the pinned root cannot verify anything; set the fingerprint or unset the modes (fail closed)",
		);
	}
	const rawUrl = env.SUBSTRATE_FABRIC_URL?.trim() || "http://127.0.0.1:7460";
	let parsedUrl: URL;
	try {
		parsedUrl = new URL(rawUrl);
	} catch {
		throw new ConfigError("SUBSTRATE_FABRIC_URL must be a URL (the fabricd base; loopback by default)");
	}
	const hasControlChar = [...rawUrl].some((c) => { const n = c.codePointAt(0) ?? 0; return n <= 0x1f || n === 0x7f; });
	if ((parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") || parsedUrl.username !== "" || parsedUrl.password !== "" || parsedUrl.search !== "" || parsedUrl.hash !== "" || parsedUrl.pathname !== "/" || /[\s\\]/.test(rawUrl) || hasControlChar) {
		throw new ConfigError("SUBSTRATE_FABRIC_URL must be an origin-only http(s) base URL with no credentials, path, query, or fragment");
	}
	// F-8: use the normalized href fetch will parse, never the raw text.
	const url = parsedUrl.href.replace(/\/+$/, "");
	if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(parsedUrl.host) && parsedUrl.protocol === "http:") {
		// F-1: enforce must not trust a plaintext non-loopback fabricd.
		if (Object.values(modes).includes("enforce")) {
			throw new ConfigError("SUBSTRATE_FABRIC_URL is non-loopback http while a fabric surface is enforce; use https or loopback");
		}
		process.stderr.write("[substrate] warning: SUBSTRATE_FABRIC_URL is non-loopback http; use https or loopback\n");
	}
	const operatorOps = (env.SUBSTRATE_FABRIC_OPERATOR_OPS ?? "")
		.split(",")
		.map((op) => op.trim())
		.filter((op) => op.length > 0);
	return { modes, rootFingerprint, url, operatorOps };
}

/** The repository scope from the environment. A problem is a boot refusal: a scope that cannot be read must not default to open. */
function repoScopeOrRefuse(env: Record<string, string | undefined>): RepoScope {
	const parsed = repoScopeFromEnv(env);
	if (!parsed.ok) throw new ConfigError(`${parsed.problem}; fix it or unset it (unset scoping is off)`);
	return parsed.value;
}

/** The memory scope from the environment. A problem is a boot refusal: a registry that cannot be read must not default to ungoverned. */
// phase-F15:begin
/** `SUBSTRATE_MEMORY_DIGEST` (off unless an `envFlag` on spelling) and the optional boot seed `SUBSTRATE_MEMORY_SUBSCRIPTIONS`; a malformed seed refuses the boot. */
function memoryDigestOrRefuse(env: Record<string, string | undefined>): MemoryDigestSettings {
	const parsed = parseSubscriptionSeed(env.SUBSTRATE_MEMORY_SUBSCRIPTIONS, new Date().toISOString());
	if (!parsed.ok) throw new ConfigError(`${parsed.problem}; fix it or unset it`);
	return { enabled: envFlag(env.SUBSTRATE_MEMORY_DIGEST), seed: parsed.value };
}
// phase-F15:end
// phase-F13:begin
/** `SUBSTRATE_SESSION_SHADOW` (off unless an `envFlag` on spelling) and the boot seed `SUBSTRATE_SHADOW_GRANTS`; a malformed seed refuses the boot. */
/** `SUBSTRATE_SESSION_BLOB_DIR`, else `sessions/` under the artefact directory; null with neither. */
function sessionBlobDirOrRefuse(env: Record<string, string | undefined>): string | null {
	const named = env.SUBSTRATE_SESSION_BLOB_DIR?.trim();
	if (named !== undefined && named !== "") {
		if (!isAbsolute(named)) throw new ConfigError("SUBSTRATE_SESSION_BLOB_DIR must be an absolute directory; fix it or unset it");
		return named;
	}
	const artefacts = artefactsOrRefuse(env);
	return artefacts.enabled && artefacts.dir !== null ? join(artefacts.dir, "sessions") : null;
}

function sessionShadowOrRefuse(env: Record<string, string | undefined>): SessionShadowSettings {
	const parsed = parseShadowGrantSeed(env.SUBSTRATE_SHADOW_GRANTS);
	if (!parsed.ok) throw new ConfigError(`${parsed.problem}; fix it or unset it`);
	return { enabled: envFlag(env.SUBSTRATE_SESSION_SHADOW), seed: parsed.value };
}
// phase-F13:end

// phase-F6:begin
/** The routing mode and the operator-declared registry; a malformed registry refuses the boot, a mode with an empty registry is allowed (every surface is then undeclared). */
function capabilityRoutingOrRefuse(env: Record<string, string | undefined>): CapabilitySettings {
	const registry = parseCapabilityRegistry(env.SUBSTRATE_CAPABILITY_REGISTRY);
	if (!registry.ok) throw new ConfigError(`${registry.problem}; fix it or unset it`);
	return { mode: parseCapabilityMode(env.SUBSTRATE_CAPABILITY_ROUTING), registry: registry.value };
}
// phase-F6:end

// phase-F12:begin
/** The artefact settings from the environment; a malformed value (or `on` without an absolute directory) refuses the boot. */
function artefactsOrRefuse(env: Record<string, string | undefined>): ArtefactSettings {
	const parsed = parseArtefactSettings(env);
	if (!parsed.ok) throw new ConfigError(`${parsed.problem}; fix it or unset it`);
	return parsed.value;
}
// phase-F12:end

// phase-F16:begin
/** `SUBSTRATE_SKILL_LENDING` (off unless an `envFlag` on spelling) and the boot seed `SUBSTRATE_SKILL_LENDING_GRANTS`; a malformed seed refuses the boot. */
function skillLendingOrRefuse(env: Record<string, string | undefined>): SkillLendingSettings {
	const parsed = parseSkillLendSeed(env.SUBSTRATE_SKILL_LENDING_GRANTS);
	if (!parsed.ok) throw new ConfigError(`${parsed.problem}; fix it or unset it`);
	return { enabled: envFlag(env.SUBSTRATE_SKILL_LENDING), seed: parsed.value };
}
// phase-F16:end

// phase-F22:begin
/** The repository to table bindings from the environment; a malformed value refuses the boot. */
function fsmBindingsOrRefuse(env: Record<string, string | undefined>): Map<string, FsmBinding> {
	const parsed = parseFsmBindings(env.SUBSTRATE_FSM_CONTRACT_BINDINGS);
	if (!parsed.ok) throw new ConfigError(`${parsed.problem}; fix it or unset it`);
	return parsed.value;
}
// phase-F22:end

// phase-F34:begin
/** The per-phase requirements from the environment; a malformed value refuses the boot. */
function crewPhaseRequiresOrRefuse(env: Record<string, string | undefined>): Map<LoopPhase, string[]> {
	const parsed = parseCrewPhaseRequires(env.SUBSTRATE_CREW_PHASE_REQUIRES);
	if (!parsed.ok) throw new ConfigError(`${parsed.problem}; fix it or unset it`);
	return parsed.value;
}
// phase-F34:end

export interface DataplaneSettings {
	/** On registers the dataplane_* tools, runs the engine's observers and sweeps, and applies migration 75. */
	readonly enabled: boolean;
	/** The catalogue surfaces whose features are on; null is every surface. */
	readonly surfaces: ReadonlySet<FeatureSurface> | null;
	/** Surfaces whose CI and runner results features act on, beside operators' and the server's own. */
	readonly runners: ReadonlySet<Surface>;
	/** The Hindsight version the running release pins, for the planes version check; absent or null pins none. */
	readonly pinnedHindsightVersion?: string | null;
}

/** `SUBSTRATE_STEERING_ANONYMOUS`: unset is `off`; anything that is not a mode refuses boot rather than widening or silently closing the door. */
function steeringAnonymousOrRefuse(env: Record<string, string | undefined>): SteeringAnonymousMode {
	const mode = steeringAnonymousMode(env[STEERING_ANONYMOUS_ENV]);
	if (mode === null) throw new ConfigError(`${STEERING_ANONYMOUS_ENV} must be one of ${STEERING_ANONYMOUS_MODES.join(" | ")}; fix it or unset it (unset is off)`);
	return mode;
}

/** `SUBSTRATE_DATAPLANE_SURFACES`: comma separated catalogue surfaces. Unset or blank is all; an unknown name refuses boot. */
function dataplaneSurfacesOrRefuse(raw: string | undefined): ReadonlySet<FeatureSurface> | null {
	const names = (raw ?? "").split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "");
	if (names.length === 0) return null;
	const known = (name: string): name is FeatureSurface => Object.hasOwn(FEATURE_SURFACES, name);
	const surfaces = names.filter(known);
	if (surfaces.length !== names.length) throw new ConfigError(`SUBSTRATE_DATAPLANE_SURFACES names an unknown surface; use ${Object.keys(FEATURE_SURFACES).join(", ")}, or unset it for all`);
	return new Set(surfaces);
}

/** `SUBSTRATE_DATAPLANE_RUNNERS`: comma separated surfaces. An unknown, guest or `substrate` name refuses boot. */
function dataplaneRunnersOrRefuse(raw: string | undefined): ReadonlySet<Surface> {
	const names = (raw ?? "").split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "");
	const runners = SURFACES.filter((surface) => surface !== "substrate" && surface !== ANONYMOUS_SURFACE && !isGuestSurface(surface) && names.includes(surface));
	if (runners.length !== new Set(names).size) throw new ConfigError("SUBSTRATE_DATAPLANE_RUNNERS names a surface that cannot be a runner; use surface names other than substrate and guests, or unset it");
	return new Set(runners);
}

function guestTenantsOrRefuse(env: Record<string, string | undefined>): GuestTenants {
	const parsed = parseGuestTenants(env);
	if (!parsed.ok) throw new ConfigError(`${parsed.problem}; fix it or unset it (unset refuses every guest)`);
	return parsed.value;
}

function memoryScopeOrRefuse(env: Record<string, string | undefined>): MemoryScopeConfig {
	const parsed = memoryScopeFromEnv(env);
	if (!parsed.ok) throw new ConfigError(`${parsed.problem}; fix it or unset it (unset registry governs nothing)`);
	return parsed.value;
}

/**
 * bearer token → surface, from every `SUBSTRATE_TOKEN_*` variable.
 *
 * Each variable holds a comma-separated list, so one surface can have several
 * values — the operator, the gateway and the connector each hold their own —
 * and one value stays valid, so the change is backward compatible. Entries
 * split on commas and whitespace like the reviewer tokens, trimmed with
 * empties dropped; a repeat under one variable is silently one entry.
 *
 * Pure, so boot and `identity:check --values` share it. It throws ConfigError,
 * naming variables only, when a variable names no surface in SURFACES or when
 * one value is listed under two surfaces: today's Map.set would silently
 * re-attribute that token to whichever variable came last.
 */
export function tokenConfig(env: Record<string, string | undefined>): Map<string, Surface> {
	const prefix = "SUBSTRATE_TOKEN_";
	const tokens = new Map<string, Surface>();
	const firstVar = new Map<string, string>();
	for (const [key, value] of Object.entries(env)) {
		if (!key.startsWith(prefix)) continue;
		const surface = key.slice(prefix.length).toLowerCase().replace(/_/g, "-");
		if (!(SURFACES as readonly string[]).includes(surface)) {
			throw new ConfigError(
				`${key} names no known surface; remove it or rename it to the SUBSTRATE_TOKEN_<SURFACE> ` +
					`of the surface its value authenticates as`,
			);
		}
		if (surface === ANONYMOUS_SURFACE && value) {
			throw new ConfigError(`${key} is not allowed: ${ANONYMOUS_SURFACE} is the surface of a caller with no token; remove it`);
		}
		if (!value) continue;
		for (const entry of new Set(
			value
				.split(/[\s,]+/)
				.map((token) => token.trim())
				.filter((token) => token.length > 0),
		)) {
			const other = firstVar.get(entry);
			if (other === undefined) {
				firstVar.set(entry, key);
				// Narrowed by the SURFACES membership throw above; the cast says
				// so at the one place a Surface is produced.
				tokens.set(entry, surface as Surface);
			} else if (other !== key) {
				throw new ConfigError(
					`the same token value is listed under both ${other} and ${key}; a token names exactly ` +
						`one surface, so the server refuses to choose between them`,
				);
			}
		}
	}
	return tokens;
}

/**
 * The signing key and whatever previous key is still being honoured.
 *
 * A packet names the key id it was signed with, so rotation is: move the live
 * key to `SUBSTRATE_HANDOFF_KEY_PREV`, put the new one in
 * `SUBSTRATE_HANDOFF_KEY`, give it a new id. Packets signed either side of that
 * still verify, and nothing in the append-only ledger becomes unreadable.
 */
function readHandoffKeys(env: Record<string, string | undefined>): {
	handoffKeys: Map<string, string>;
	handoffKeyId: string | null;
} {
	const keys = new Map<string, string>();
	const active = env.SUBSTRATE_HANDOFF_KEY?.trim();
	const activeId = env.SUBSTRATE_HANDOFF_KEY_ID?.trim() || "k1";
	const previous = env.SUBSTRATE_HANDOFF_KEY_PREV?.trim();
	const previousId = env.SUBSTRATE_HANDOFF_KEY_PREV_ID?.trim() || "k0";
	if (previous) keys.set(previousId, previous);
	// Set last, so a misconfiguration that gives both keys the same id leaves the
	// live key in place rather than the retired one.
	if (active) keys.set(activeId, active);
	return { handoffKeys: keys, handoffKeyId: active ? activeId : null };
}

/**
 * `SUBSTRATE_ALLOW_ANONYMOUS`: unset keeps today's rule, `1` keeps untokened
 * callers alongside tokens, `0` forces a bearer. Anything else is unset — a typo
 * must not open a deployment that already has tokens.
 */
function allowAnonymousFrom(env: Record<string, string | undefined>, tokenCount: number): boolean {
	const value = env.SUBSTRATE_ALLOW_ANONYMOUS?.trim() ?? "";
	if (/^(1|true|yes)$/i.test(value)) return true;
	if (/^(0|false|no)$/i.test(value)) return false;
	return tokenCount === 0;
}

/** True while the migration bridge is on: tokens exist and untokened callers are still accepted. */
export function anonymousBridge(config: SubstrateConfig): boolean {
	return config.allowAnonymous && config.tokens.size > 0;
}

/** Surfaces that have a configured token. An untokened caller may not claim one of these. */
export function tokenedSurfaces(config: SubstrateConfig): ReadonlySet<Surface> {
	return new Set(config.tokens.values());
}

/** Where screenshots land unless `SUBSTRATE_DESKTOP_DIR` says otherwise (D30-09). */
export const DEFAULT_DESKTOP_DIR = "/var/lib/substrate/desktop";

function isKnownDesktopSurface(value: string): value is Surface {
	return (SURFACES as readonly string[]).includes(value);
}

/** Retry/backoff and breaker bounds for the explicit RAG state machine (SPE-19388). */
export interface RagMachineSettings {
	maxRetries: number;
	retryBaseMs: number;
	breakerThreshold: number;
	halfOpenMs: number;
}

/** Defaults: two retries, 200 ms base backoff, trip after 3 failures, 30 s open. */
export const DEFAULT_RAG_MACHINE_SETTINGS: RagMachineSettings = {
	maxRetries: 2,
	retryBaseMs: 200,
	breakerThreshold: 3,
	halfOpenMs: 30_000,
};

/**
 * `SUBSTRATE_RAG_*` as the machine reads them. Never throws: junk falls
 * back to the defaults, so a typo cannot disable retries or pin the
 * breaker open.
 */
export function loadRagMachineSettings(env: Record<string, string | undefined> = process.env): RagMachineSettings {
	return {
		maxRetries: nonNegativeOr(env.SUBSTRATE_RAG_MAX_RETRIES, DEFAULT_RAG_MACHINE_SETTINGS.maxRetries),
		retryBaseMs: positiveOr(env.SUBSTRATE_RAG_RETRY_BASE_MS, DEFAULT_RAG_MACHINE_SETTINGS.retryBaseMs),
		breakerThreshold: positiveOr(env.SUBSTRATE_RAG_BREAKER_THRESHOLD, DEFAULT_RAG_MACHINE_SETTINGS.breakerThreshold),
		halfOpenMs: nonNegativeOr(env.SUBSTRATE_RAG_HALF_OPEN_MS, DEFAULT_RAG_MACHINE_SETTINGS.halfOpenMs),
	};
}

function bankTopologyMode(value: string | undefined): BankTopologyMode {
	const mode = value?.trim().toLowerCase();
	return mode === "shadow" || mode === "enforce" ? mode : "off";
}

/** XFD-76 boot gate: `loadConfig` already refuses `enforce` without a recorded row; this re-checks a hand-built config at boot (index.ts) and wraps the refusal as a {@link ConfigError}. */
export function assertGreptimeEnforceBoot(config: Pick<SubstrateConfig, "recallGreptimeMode" | "recallGreptimeEvidence">, env: Record<string, string | undefined> = process.env): void {
	try {
		// Prefer the loadConfig snapshot over the given env: a re-check after load must judge the
		// same evidence loadConfig validated, not a process.env mutated in between.
		assertGreptimeEnforceAllowed(config.recallGreptimeMode, config.recallGreptimeEvidence ?? env.SUBSTRATE_RECALL_GREPTIME_EVIDENCE);
	} catch (error) {
		throw new ConfigError(error instanceof Error ? error.message : String(error));
	}
}

export function loadConfig(env: Record<string, string | undefined> = process.env, probes: ConfigProbes = {}): SubstrateConfig {
	// XFD-76 gate on the normal load path: `enforce` without a recorded soak row refuses boot (ConfigError, exit 78 in index.ts).
	const recallGreptimeMode = parseGreptimeRecallMode(env.SUBSTRATE_RECALL_GREPTIME);
	assertGreptimeEnforceBoot({ recallGreptimeMode }, env);
	const greptimeUrl = env.GREPTIME_URL?.trim();
	const dbEndpoints = loadDbEndpointSettings(env);
	const leaseTtl = env.SUBSTRATE_LEASE_TTL_SECONDS?.trim() ? legacyNumberOrRefuse("SUBSTRATE_LEASE_TTL_SECONDS", env.SUBSTRATE_LEASE_TTL_SECONDS) : null;
	const tokens = tokenConfig(env);
	const docsWeight = loadDocsRetrievalWeight(env);
	const desktopNames = (env.SUBSTRATE_DESKTOP_SURFACES ?? "")
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name.length > 0);
	const desktopDirRaw = env.SUBSTRATE_DESKTOP_DIR?.trim() || "";
	const ingestRoots = (env.SUBSTRATE_DOCS_INGEST_ROOTS ?? "")
		.split(",")
		.map((root) => root.trim())
		.filter((root) => root.length > 0);
	const lightragPlanningRoots = (env.SUBSTRATE_LIGHTRAG_PLANNING_ROOTS ?? "")
		.split(",")
		.map((root) => root.trim())
		.filter((root) => root.length > 0);
	const docsBackendPick = resolveDocsBackend(env);
	const cache = cacheSettings(env, dbEndpoints);
	const cachePreloadRequested = loadCachePreloadSettings(env);
	const sloWebhookUrl = env.SUBSTRATE_SLO_WEBHOOK_URL?.trim() ?? "";
	if (cachePreloadRequested.enabled && !cache.cacheEnabled && (cache.cacheOff || cache.dragonflyRefused === null)) {
		throw new ConfigError("SUBSTRATE_CACHE_PRELOAD=on needs the cache, which is off: set DRAGONFLY_URL to an accepted URL and leave SUBSTRATE_CACHE unset or not 0, or set SUBSTRATE_CACHE_PRELOAD=off");
	}
	// A refused Dragonfly URL is fail-open in warn mode, and enforce already refused boot in loadDbEndpointSettings. The cache is off, so the preload is skipped, not refused.
	if (cachePreloadRequested.enabled && !cache.cacheEnabled) {
		process.stderr.write("[substrate] SUBSTRATE_CACHE_PRELOAD=on skipped: the cache endpoint is refused, so the cache is off\n");
	}
	const cachePreload = cache.cacheEnabled ? cachePreloadRequested : { ...cachePreloadRequested, enabled: false };
	const planning = loadPlanningSettings(env);
	// Unset reads as the default 7410; blank is 0, the ephemeral bind (legacy Number('') === 0, pinned by
	// config-blank-integers.test.ts), not unset. legacyNumberOrRefuse accepts hex/exponent/fractional forms
	// truncated (e.g. 90.7 -> 90); a set-but-invalid port (non-numeric/negative, or >65535 below) refuses boot
	// (ConfigError naming the variable) rather than silently binding a different port than configured.
	const parsedPort = legacyNumberOrRefuse("SUBSTRATE_PORT", env.SUBSTRATE_PORT);
	if (parsedPort !== null && parsedPort > 65535) throw new ConfigError(`SUBSTRATE_PORT=${JSON.stringify(env.SUBSTRATE_PORT?.trim())} is not a port from 0 to 65535; set one in that range, or unset it for 7410`);
	const port = parsedPort ?? 7410;
	return {
		...readHandoffKeys(env),
		leaseTtlSeconds: normalizeTtlSeconds(leaseTtl ?? undefined),
		host: env.SUBSTRATE_HOST?.trim() || "127.0.0.1",
		port,
		publicOrigin: (env.SUBSTRATE_PUBLIC_ORIGIN?.trim() || "https://substrate.swcstudio.space").replace(/\/+$/, ""),
		greptime: greptimeUrl
			? {
					url: greptimeUrl.replace(/\/+$/, ""),
					user: env.GREPTIME_USER,
					password: env.GREPTIME_PASSWORD,
					db: env.GREPTIME_DB?.trim() || "public",
				}
			: null,
		postgresUrl: env.SUBSTRATE_PG_URL?.trim() || undefined,
		dbEndpoints,
		...cache,
		linearApiKey: env.LINEAR_API_KEY?.trim() || undefined,
		freshnessLinearTeam: env.SUBSTRATE_FRESHNESS_LINEAR_TEAM?.trim() || null,
		notionApiKey: env.NOTION_API_KEY?.trim() || undefined,
		notionTaskGraphDataSource: env.NOTION_TASK_GRAPH_DS?.trim() || "be3418f0-d2d8-411b-8677-fa8a95ee63be",
		hermesLinearUrl: (env.HERMES_LINEAR_URL?.trim() || DEFAULT_HERMES_LINEAR_URL).replace(/\/+$/, ""),
		dodGateTimeoutMs: parseDodGateTimeoutMs(env.SUBSTRATE_DOD_GATE_TIMEOUT_MS),
		linearApiUrl: (env.LINEAR_API_URL?.trim() || LINEAR_API_URL).replace(/\/+$/, ""),
		notionApiUrl: (env.NOTION_API_URL?.trim() || NOTION_API_URL).replace(/\/+$/, ""),
		lightrag: lightragFromEnv(env),
		docsBackend: docsBackendPick.backend,
		docsBackendRejected: docsBackendPick.rejected,
		docsBackendDefaulted: !env.SUBSTRATE_DOCS_BACKEND?.trim() || docsBackendPick.rejected !== null,
		lightragQueryModeRejected: resolveLightragQueryMode(env).rejected,
		tei: teiFromEnv(env),
		docsGraph: docsGraphFromEnv(env),
		databend: databendFromEnv(env),
		databendFreshnessS: boundedInt(env.SUBSTRATE_DATABEND_FRESHNESS_S, DEFAULT_DATABEND_FRESHNESS_S, 60, 2_592_000),
		warehouseBrief: warehouseBriefFromEnv(env),
		warehouseMemoryMerge: warehouseMemoryMergeFromEnv(env),
		anda: andaFromEnv(env),
		embedCache: embedCacheFromEnv(env),
		railwayHosting: railwayHostingFromEnv(env),
		lightragPollMs: positiveOr(env.SUBSTRATE_LIGHTRAG_POLL_MS, DEFAULT_LIGHTRAG_POLL_MS),
		lightragPlanningRoots: lightragPlanningRoots.length > 0 ? lightragPlanningRoots : [...DEFAULT_LIGHTRAG_PLANNING_ROOTS],
		railway: railwayFromEnv(env),
		docsIngestRoots: ingestRoots.length > 0 ? ingestRoots : [...DEFAULT_INGEST_ROOTS],
		vmGuest: (env.SUBSTRATE_VM_GUEST?.trim() ?? "") === "1",
		docsStateFile: env.SUBSTRATE_DOCS_STATE_FILE?.trim() || null,
		...agentSkillsRootFromEnv(env.SUBSTRATE_AGENT_SKILLS_ROOT),
		tokens,
		allowAnonymous: allowAnonymousFrom(env, tokens.size),
		operatorTokens: new Set(
			(env.SUBSTRATE_OPERATOR_TOKENS ?? "")
				.split(",")
				.map((token) => token.trim())
				.filter((token) => token.length > 0),
		),
		operatorScopes: readOperatorScopes(env.SUBSTRATE_OPERATOR_SCOPES),
		tokenRevocationsPath: tokenRevocationsPathFromEnv(env),
		allowDeduplicatingLedger: envFlag(env.SUBSTRATE_ALLOW_DEDUPLICATING_LEDGER),
		memoryReviewTokens: readReviewTokens(env.SUBSTRATE_MEMORY_REVIEW_TOKENS),
		memoryGrants: parseGrants(env.SUBSTRATE_MEMORY_GRANTS, (message) =>
			process.stderr.write(`[substrate] ${message}\n`),
		),
		audit: { path: env.SUBSTRATE_AUDIT_PATH?.trim() || null },
		skills: readSkills(env),
		requireRecordedClaims: booleanOrNull(env.SUBSTRATE_CLAIM_REQUIRE_LEDGER),
		desktopSurfaces: new Set(desktopNames.filter(isKnownDesktopSurface)),
		desktopDir: desktopDirRaw.startsWith("/") ? desktopDirRaw : DEFAULT_DESKTOP_DIR,
		desktopIgnored: desktopNames.filter((name) => !isKnownDesktopSurface(name)),
		desktopDirRejected: desktopDirRaw !== "" && !desktopDirRaw.startsWith("/") ? desktopDirRaw : null,
		solana: readSolana(env),
		evmAnchor: bootEvmAnchor(env),
		zkProof: readZkProof(env),
		soonAnchor: readSoonAnchor(env),
		verifyTimeoutMs: Number.isFinite(Number(env.SUBSTRATE_VERIFY_TIMEOUT_MS)) && Number(env.SUBSTRATE_VERIFY_TIMEOUT_MS) > 0
			? Number(env.SUBSTRATE_VERIFY_TIMEOUT_MS)
			: 30_000,
		breaker: loadBreakerSettings(env),
		// uplift-2 R1
		briefBudgetMs: nonNegativeOr(env.SUBSTRATE_BRIEF_BUDGET_MS, 1200),
		briefRecentWindowDays: positiveOr(env.SUBSTRATE_BRIEF_RECENT_WINDOW_DAYS, 30),
		briefSnapshotTtlS: nonNegativeOr(env.SUBSTRATE_BRIEF_SNAPSHOT_TTL_S, 3600),
		cacheCommandTimeoutMs: positiveOr(env.SUBSTRATE_CACHE_COMMAND_TIMEOUT_MS, 250),
		cacheConnectTimeoutMs: positiveOr(env.SUBSTRATE_CACHE_CONNECT_TIMEOUT_MS, 250),
		healthzCacheMs: nonNegativeOr(env.SUBSTRATE_HEALTHZ_CACHE_MS, 5000),
		// uplift-4 S4
		cacheSwr: cacheSwrOr(env.SUBSTRATE_CACHE_SWR),
		cacheSwrWindowS: Math.min(300, positiveOr(env.SUBSTRATE_CACHE_SWR_WINDOW_S, 30)),
		// phase-113a:begin (v117 phase 113, recall intelligence; off by default)
		recallFeedback: envFlag(env.SUBSTRATE_RECALL_FEEDBACK),
		// phase-113g:begin
		recallGreptime: recallGreptimeMode !== "off",
		recallGreptimeMode,
		recallGreptimeEvidence: greptimeEvidenceRow(env.SUBSTRATE_RECALL_GREPTIME_EVIDENCE) ?? undefined,
		// phase-113g:end
		// phase-121e:begin
		recallReplay: envFlag(env.SUBSTRATE_RECALL_REPLAY),
		// phase-121e:end
		recallBandit: recallBanditOr(env.SUBSTRATE_RECALL_BANDIT),
		recallBanditFloor: unitIntervalOr(env.SUBSTRATE_RECALL_BANDIT_FLOOR, 0.05),
		recallBanditMinSamples: nonNegativeOr(env.SUBSTRATE_RECALL_BANDIT_MIN_SAMPLES, 30),
		// phase-113a:end
		// phase-116c:begin (v117 phase 116, recall decay; off by default)
		recallDecay: envFlag(env.SUBSTRATE_RECALL_DECAY),
		bankTopology: bankTopologyMode(env.HINDSIGHT_BANK_TOPOLOGY),
		// phase-F37:begin
		phaseRetrieval: envFlag(env.SUBSTRATE_PHASE_RETRIEVAL),
		// phase-F37:end
		// phase-F5:begin
		memoryCourt: parseCourtMode(env.SUBSTRATE_MEMORY_COURT),
		// identity-fabric W2: the fabric middleware configuration (all modes off unless set).
		fabric: parseFabricConfig(env),
		// phase-F5:end
		// phase-F2:begin
		blackboard: parseBlackboardMode(env.SUBSTRATE_BLACKBOARD),
		deltaRooms: parseDeltaRoomsConfig(env),
		guests: guestTenantsOrRefuse(env),
		huddle: parseHuddleMode(env.SUBSTRATE_HUDDLE),
		huddleRecall: parseHuddleMode(env.SUBSTRATE_HUDDLE_RECALL) === "on",
		// phase-F2:end
		// phase-F6:begin
		capabilityRouting: capabilityRoutingOrRefuse(env),
		// phase-F6:end
		// phase-F18:begin
		planningCoedit: envFlag(env.SUBSTRATE_PLANNING_COEDIT),
		// phase-F18:end
		// phase-F21:begin
		loopCheckpoint: parseCheckpointMode(env.SUBSTRATE_LOOP_CHECKPOINT),
		gpc: loadGpcSettingsForBoot(env),
		// phase-G5:begin
		eventSeq: eventSeqFromEnv(env.SUBSTRATE_EVENT_SEQ),
		// phase-G5:end
		// phase-G4:begin
		eventIdDeterministic: eventIdDeterministicFromEnv(env.SUBSTRATE_EVENT_ID),
		// phase-G4:end
		// phase-G16:begin
		eventBatch: envFlag(env.SUBSTRATE_EVENT_BATCH),
		// phase-G16:end
		// phase-G13:begin
		eventGate: parseEventGateMode(env.SUBSTRATE_EVENT_GATE),
		// phase-G13:end
		// phase-G15:begin
		aggregateLease: parseLeaseMode(env.SUBSTRATE_AGGREGATE_LEASE),
		// phase-G15:end
		// phase-J1:begin
		loopHealth: loopHealthFromEnv(env),
		// phase-J1:end
		// phase-J2:begin
		loopBudget: loopBudgetFromEnv(env.SUBSTRATE_LOOP_BUDGET),
		// phase-J2:end
		// phase-J7:begin
		failureModes: failureModesFromEnv(env.SUBSTRATE_FAILURE_MODES),
		// phase-J7:end
		// phase-J8:begin
		phaseEntry: phaseEntryFromEnv(env.SUBSTRATE_PHASE_ENTRY),
		// phase-J8:end
		// phase-J10:begin
		programmeGraph: programmeFromEnv(env.SUBSTRATE_PROGRAMME_GRAPH),
		// phase-J10:end
		// phase-J9:begin
		loopDependencies: dependencyModeFromEnv(env.SUBSTRATE_LOOP_DEPENDENCIES),
		// phase-J9:end
		// phase-J11:begin
	subgraphLibrary: subgraphFromEnv(env.SUBSTRATE_SUBGRAPH_LIBRARY),
		// phase-J11:end
		// phase-J5:begin
		gatePrecedent: gatePrecedentFromEnv(env.SUBSTRATE_GATE_PRECEDENT),
		// phase-J5:end
		// phase-J6:begin
		diffRisk: diffRiskFromEnv(env.SUBSTRATE_DIFF_RISK),
		insights: insightsFromEnv(env.SUBSTRATE_INSIGHTS),
		// phase-J6:end
		// phase-J3:begin
		loopReplay: loopReplayFromEnv(env.SUBSTRATE_LOOP_REPLAY),
		// phase-J3:end
		// phase-J4:begin
		verdicts: verdictsFromEnv(env.SUBSTRATE_VERDICTS),
		// phase-J4:end
		// phase-G11:begin
		eventSchema: parseEventSchemaMode(env.SUBSTRATE_EVENT_SCHEMA),
		// phase-E1:begin
		eventTypedFields: eventTypedFieldsFromEnv(env.SUBSTRATE_EVENT_TYPED_FIELDS),
		// phase-UI:begin
		uiCards: uiCardsFromEnv(env.SUBSTRATE_UI_CARDS),
		// phase-UI:end
		// phase-E1:end
		// phase-G11:end
		// phase-G19:begin
		drills: drillsFromEnv(env),
		// phase-G19:end
		// phase-G12:begin
		eventSign: eventSignFromEnv(env.SUBSTRATE_EVENT_SIGN),
		// phase-G12:end
		// phase-G1:begin
		eventOutbox: eventOutboxFromEnv(env),
		// phase-G8:begin
		eventStream: eventStreamFromEnv(env),
		// phase-G8:end
		// phase-G18:begin
		retentionPlan: retentionFromEnv(env),
		// phase-G18:end
		// phase-G1:end
		// phase-G14:begin
		eventAck: eventAckFromEnv(env.SUBSTRATE_EVENT_ACK),
		// phase-G14:end
		// phase-G6:begin
		consumers: consumersFromEnv(env.SUBSTRATE_CONSUMERS),
		// phase-G6:end
		// phase-G17:begin
		consumerLagSampleS: boundedInt(env.SUBSTRATE_CONSUMER_LAG_SAMPLE_S, 60, 0, 86_400),
		// phase-G17:end
		// phase-F21:end
		// phase-F22:begin
		fsmContract: parseFsmMode(env.SUBSTRATE_FSM_CONTRACT),
		fsmContractBindings: fsmBindingsOrRefuse(env),
		// phase-F22:end
		// phase-F34:begin
		crewLoops: parseCrewMode(env.SUBSTRATE_CREW_LOOPS),
		crewPhaseRequires: crewPhaseRequiresOrRefuse(env),
		// phase-F34:end
		// phase-F23:begin
		leaseFence: parseFenceMode(env.SUBSTRATE_LEASE_FENCE),
		// phase-F23:end
		// phase-F8:begin
		governedForget: envFlag(env.SUBSTRATE_GOVERNED_FORGET),
		// phase-F8:end
		// phase-F4:begin
		handoffV2: envFlag(env.SUBSTRATE_HANDOFF_V2),
		// phase-F4:end
		// phase-F12:begin
		artefacts: artefactsOrRefuse(env),
		// phase-F12:end
		// phase-F16:begin
		skillLending: skillLendingOrRefuse(env),
		// phase-F16:end
		// phase-F9:begin
		recallTrustWeight: trustWeightFromEnv(env),
		// phase-F9:end
		// phase-116c:end
		// phase-116a:begin (v117 phase 116; off by default)
		cacheAdaptive: envFlag(env.SUBSTRATE_CACHE_ADAPTIVE),
		predictivePrefetch: envFlag(env.SUBSTRATE_RECALL_PREFETCH),
		// phase-116a:end
		// phase-117b:begin (v117 phase 117, MF29 anomaly detection; off by default)
		anomalyDetect: envFlag(env.SUBSTRATE_ANOMALY_DETECT),
		// phase-117b:end
		dragonflyGate: dragonflyGateOr(env.SUBSTRATE_DRAGONFLY_GATE),
		cachePreload,
		// uplift-5 U5-3
		requestPath: loadRequestPathSettings(env),
		// v1.6 phase 57c
		contextualRecall: loadContextualRecallSettings(env),
		// MF7 / MF10: the recall intent router and causal enrichment, both off unless on
		recallRouting: { intent: envFlag(env.SUBSTRATE_RECALL_INTENT), causal: envFlag(env.SUBSTRATE_RECALL_CAUSAL) },
		// uplift-2 R5
		ledger: loadLedgerSettings(env),
		// uplift-4 S2
		indexArchive: loadIndexArchiveSettings(env),
		// uplift-2 R3
		hindsightBudgets: {
			// Phase 105 F6: single tunable — the brief path's 1.5s default, clamped to the shared range at parse as at use.
			recallBudgetMs: clampRecallBudgetMs(positiveIntOr(env.HINDSIGHT_RECALL_BUDGET_MS, DEFAULT_RECALL_BUDGET_MS)),
			searchRecallBudgetMs: positiveIntOr(env.HINDSIGHT_SEARCH_RECALL_BUDGET_MS, DEFAULT_SEARCH_RECALL_BUDGET_MS),
			retainTimeoutMs: positiveIntOr(env.HINDSIGHT_RETAIN_TIMEOUT_MS, DEFAULT_RETAIN_TIMEOUT_MS),
		},
		retainOutbox: {
			path: env.SUBSTRATE_RETAIN_OUTBOX_PATH?.trim() || null,
			max: positiveIntOr(env.SUBSTRATE_RETAIN_OUTBOX_MAX, DEFAULT_RETAIN_OUTBOX_MAX),
			maxAttempts: positiveIntOr(env.SUBSTRATE_RETAIN_MAX_ATTEMPTS, DEFAULT_RETAIN_MAX_ATTEMPTS),
			drainMs: positiveIntOr(env.SUBSTRATE_RETAIN_DRAIN_MS, DEFAULT_RETAIN_DRAIN_MS),
		},
		// phase 76: the ledger event buffer and its dead-letter store.
		eventBuffer: {
			path: env.SUBSTRATE_LEDGER_BUFFER_PATH?.trim() || null,
			max: positiveIntOr(env.SUBSTRATE_LEDGER_BUFFER_MAX, DEFAULT_EVENT_BUFFER_MAX),
			maxAttempts: positiveIntOr(env.SUBSTRATE_LEDGER_BUFFER_MAX_ATTEMPTS, DEFAULT_EVENT_BUFFER_MAX_ATTEMPTS),
			deadLetterPath: env.SUBSTRATE_LEDGER_DEAD_LETTER_PATH?.trim() || null,
			deadLetterMax: positiveIntOr(env.SUBSTRATE_LEDGER_DEAD_LETTER_MAX, DEFAULT_DEAD_LETTER_MAX),
		},
		hindsightEnv: {
			legacyBankSet: (env.HINDSIGHT_BANK?.trim() ?? "") !== "",
			urlSet: (env.HINDSIGHT_URL?.trim() ?? "") !== "",
			banksSet: (env.HINDSIGHT_BANKS?.trim() ?? "") !== "",
		},
		// uplift-2 R6
		// Exact, not envFlag: this switch enables deletion.
		docsPruneSuperseded: (env.SUBSTRATE_DOCS_PRUNE_SUPERSEDED?.trim() ?? "") === "1",
		corpus: loadCorpusSettings(env),
		corpusMirrorDir: corpusMirrorDirOf(env),
		fabricDataplane: loadFabricDataplaneSettings(env),
		extraPlanes: loadExtraPlaneSettingsForBoot(env),
		superset: loadSupersetSettingsForBoot(env),
		spacetime: loadSpacetimeSettingsForBoot(env),
		spacetimeControl: loadSpacetimeControlSettingsForBoot(env),
		cloudPlanes: loadCloudPlaneSettingsForBoot(env, dbEndpoints.cloudSuffixes),
		recallEnhance: loadRecallEnhanceSettingsForBoot(env),
		cognition: loadCognitionSettingsForBoot(env),
		analytics: loadAnalyticsSettings(env),
		andaCognition: andaCognitionFromEnv(env),
		// phase-F3:begin
		memoryPush: memoryPushFromEnv(env),
		// phase-F3:end
		// v1.7 phase 65: on unless the flag names another value. Unset or empty is on, as is any `envFlag` on spelling; every other word is off.
		planningHashStore: !env.SUBSTRATE_PLANNING_HASH_STORE?.trim() || envFlag(env.SUBSTRATE_PLANNING_HASH_STORE),
		docsReflect: loadDocsReflectSettings(env),
		reconcile: loadReconcileSettings(env),
		docsSlo: loadSloThresholds(env),
		docsRetrieval: {
			similarityThreshold: unitIntervalOr(env.SUBSTRATE_DOCS_SIMILARITY_THRESHOLD, DEFAULT_RETRIEVAL_KNOBS.similarityThreshold),
			vectorSimilarityWeight: docsWeight,
			topK: positiveOr(env.SUBSTRATE_DOCS_TOP_K, DEFAULT_RETRIEVAL_KNOBS.topK),
		},
		// uplift-3 N3
		admission: loadAdmissionSettings(env),
		// uplift-3 N5
		docsSearchBudgetMs: nonNegativeOr(env.SUBSTRATE_DOCS_SEARCH_BUDGET_MS, 4000),
		// SPE-19388 — explicit RAG state machine bounds
		ragMachine: loadRagMachineSettings(env),
		// uplift-3 N4
		...memoryExpiryFromEnv(env.SUBSTRATE_MEMORY_EXPIRY),
		realmStateDir: typeof env.SUBSTRATE_REALM_STATE_DIR === "string" && env.SUBSTRATE_REALM_STATE_DIR.trim() !== "" ? env.SUBSTRATE_REALM_STATE_DIR.trim() : null,
		...hashVersionFromEnv(env.SUBSTRATE_HASH_VERSION),
		...memoryLifecycleFromEnv(env.SUBSTRATE_MEMORY_LIFECYCLE),
		memoryReflect: envFlag(env.SUBSTRATE_MEMORY_REFLECT),
		memoryContradictions: parseContradictionMode(env.SUBSTRATE_MEMORY_CONTRADICTIONS),
		memoryAdmission: parseWriteAdmissionMode(env.SUBSTRATE_MEMORY_ADMISSION),
		writeGuard: loadWriteGuardForBoot(env),
		memoryQuota: parseMemoryQuota(env.SUBSTRATE_MEMORY_QUOTA),
		// phase-117c:begin
		lessons: parseLessonsMode(env.SUBSTRATE_LESSONS),
		// phase-117c:end
		claudeMem: claudeMemSettingsFromEnv(env),
		// phase-117a:begin (v117 phase 117A; off by default)
		memoryHealth: envFlag(env.SUBSTRATE_MEMORY_HEALTH),
		canaryGolden: envFlag(env.SUBSTRATE_CANARY_GOLDEN),
		canaryGoldenFile: env.SUBSTRATE_CANARY_GOLDEN_FILE?.trim() || null,
		// phase-117a:end
		// uplift-5 S5a
		...skillsGovernanceFromEnv(env.SUBSTRATE_SKILLS_GOVERNANCE),
		// Phase 72
		repoScope: repoScopeOrRefuse(env),
		// F14 (SPE-51519)
		memoryScope: memoryScopeOrRefuse(env),
		// phase-F1:begin
		presence: presenceFromEnv(env),
		workDrift: workDriftFromEnv(env),
		nudges: nudgeModeOrRefuse(env),
		// phase-F1:end
		// phase-F13:begin
		sessionShadow: sessionShadowOrRefuse(env),
		sessionBlobDir: sessionBlobDirOrRefuse(env),
		// phase-F13:end
		// phase-F11:begin
		steeringMessaging: steeringMessagingFromEnv(env),
		// phase-F11:end
		steeringAnonymous: steeringAnonymousOrRefuse(env),
		// phase-F24:begin
		steeringPhases: steeringPhasesFromEnv(env),
		// phase-F24:end
		// phase-F19:begin
		htil: htilFromEnv(env),
		// phase-F19:end
		// phase-F15:begin
		memoryDigest: memoryDigestOrRefuse(env),
		// phase-F15:end
		// Phase 68
		worktreeRegistry: {
			mode: envFlag(env.SUBSTRATE_WORKTREE_REGISTRY) ? "on" : "off",
			ttlS: boundedInt(env.SUBSTRATE_WORKTREE_REGISTRY_TTL_S, DEFAULT_WORKTREE_REGISTRY_TTL_S, 60, 31_536_000),
			idleDays: positiveNumberOr(env.SUBSTRATE_WORKTREE_IDLE_DAYS, DEFAULT_WORKTREE_IDLE_DAYS),
		},
		// uplift-3 N2
		...sloCheckpointFromEnv(env.SUBSTRATE_SLO_CHECKPOINT, probes),
		sloCheckpointS: boundedInt(env.SUBSTRATE_SLO_CHECKPOINT_S, 60, 0, 86_400),
		sloNotify: {
			enabled: envFlag(env.SUBSTRATE_SLO_NOTIFY),
			intervalS: boundedInt(env.SUBSTRATE_SLO_NOTIFY_S, 60, 5, 86_400),
			sustainS: boundedInt(env.SUBSTRATE_SLO_NOTIFY_SUSTAIN_S, 300, 0, 86_400),
			webhookUrl: /^https?:\/\//i.test(sloWebhookUrl) ? sloWebhookUrl : null,
		},
		// uplift-4 S1
		briefProfile: loadBriefProfileConfig(env),
		docsFreshness: {
			maxAgeHours: boundedInt(env.SUBSTRATE_DOCS_FRESHNESS_MAX_AGE_H, 168, 0, 8760),
			triggerLagMinutes: boundedInt(env.SUBSTRATE_DOCS_TRIGGER_LAG_MIN, 15, 0, 10_080),
			lagCheckS: boundedInt(env.SUBSTRATE_DOCS_LAG_CHECK_S, 60, 15, 3600),
		},
		// uplift-4 S6
		metricsHistory: loadMetricsHistorySettings(env, greptimeUrl !== undefined && greptimeUrl !== ""),
		// uplift-4 S5
		briefRecall: loadRecallConfig(env),
		hindsightInventory: loadInventoryConfig(env),
		// memory governance: the weekly mental-model refresh
		mentalModels: loadMentalModelConfig(env),
		// U5-4a
		...eventIdempotencyFromEnv(env.SUBSTRATE_EVENT_IDEMPOTENCY),
		// Phase 50 (D50-g): the bus rides the cache endpoint, and is off with a reason when that endpoint is missing or refused.
		eventBus: loadEventBusSettings(env, cache),
		// Phase 52 (SOTA-08): the planning plane's roots and limits. Environment only; a bad value is a typed result.
		planning,
		planningCheckouts: planning.ok ? planning.settings.checkouts : [],
		// SUBSTRATE_PLANNING_PASS: a refused value already turns planning off through `planning`, so it reads as on here.
		planningPassOn: planningPassSetting(env) !== "off",
		// Phase 53 (SOTA-09): the durable checkpoint directory. Unset keeps checkpoints in memory; a bad value is a typed result.
		planningCheckpoint: loadCheckpointDirectory(env),
		// Phase 53 (SOTA-09): the steering switch, allowlist and rate. Environment only; a bad value is a typed result.
		steering: loadSteeringSettings(env),
		// Phase 53 (SOTA-09): the audit table opt-in. Off creates nothing at boot; on creates it through the gated migration step.
		steeringAuditTable: steeringAuditTableEnabled(env),
		steeringRegistered: steeringToolsRegistered(env),
		// Historical schema selection, authoritative live lease, long-poll bound and public brief sections.
		steeringSessionsTable: envFlag(env.SUBSTRATE_STEERING_SESSIONS_TABLE),
		// MF21 memory receipts: off unless an `envFlag` on spelling.
		memoryReceipts: envFlag(env.SUBSTRATE_MEMORY_RECEIPTS),
		toolReceipts: envFlag(env.SUBSTRATE_TOOL_RECEIPTS),
		dataplane: { enabled: envFlag(env.SUBSTRATE_DATAPLANE), surfaces: dataplaneSurfacesOrRefuse(env.SUBSTRATE_DATAPLANE_SURFACES), runners: dataplaneRunnersOrRefuse(env.SUBSTRATE_DATAPLANE_RUNNERS), pinnedHindsightVersion: env.SUBSTRATE_HINDSIGHT_PINNED_VERSION?.trim() || null },
		loopRetryHold: recallBanditOr(env.SUBSTRATE_LOOP_RETRY_HOLD),
		loopBudgetHold: recallBanditOr(env.SUBSTRATE_LOOP_BUDGET_HOLD),
		planningWriteGate: recallBanditOr(env.SUBSTRATE_PLANNING_WRITE_GATE),
		planningLandingGate: recallBanditOr(env.SUBSTRATE_PLANNING_LANDING_GATE),
		contextWindow: envFlag(env.SUBSTRATE_CONTEXT_WINDOW),
		bankTree: bankTopologyMode(env.SUBSTRATE_BANK_TREE),
		recallAnchorProof: envFlag(env.SUBSTRATE_RECALL_ANCHOR_PROOF),
		recallAsOf: envFlag(env.SUBSTRATE_RECALL_AS_OF),
		liveSessionLeaseS: clampedIntOr(env.SUBSTRATE_LIVE_SESSION_LEASE_S, { min: 60, max: 86_400, fallback: 3_600 }),
		steeringWaitMaxMs: boundedInt(env.SUBSTRATE_STEERING_WAIT_MAX_MS, 30_000, 1_000, 120_000),
		briefSessions: envFlag(env.SUBSTRATE_BRIEF_SESSIONS),
		andaSleep: envFlag(env.SUBSTRATE_ANDA_SLEEP),
		andaWriteJournal: envFlag(env.SUBSTRATE_ANDA_WRITE_JOURNAL),
		andaBrief: envFlag(env.SUBSTRATE_ANDA_BRIEF),
		sessionSnapshot: envFlag(env.SUBSTRATE_SESSION_SNAPSHOT),
		// Phase 58 (live steering): the acknowledgement deadline and the expiry sweep interval. Environment only; a bad value is a typed result.
		steeringExpiry: loadSteeringExpirySettings(env),
		// Phase 58: the durable observer baseline directory and the liveness interval. Environment only; a bad value is a typed result.
		planningBaseline: loadBaselineDirectory(env),
		planningLiveness: loadLivenessSettings(env),
	};
}

/**
 * uplift-3 N2: the checkpoint path. Unset asks the probe whether the default's
 * directory exists and uses it only then; an explicit `off`/`0`/`none` disables;
 * a relative path disables and is carried back for the boot warning, like
 * `SUBSTRATE_DESKTOP_DIR` — the file must never land in the repo by typo.
 */
function sloCheckpointFromEnv(raw: string | undefined, probes: ConfigProbes): Pick<SubstrateConfig, "sloCheckpointPath" | "sloCheckpointRejected"> {
	const trimmed = raw?.trim() ?? "";
	if (raw === undefined) {
		const directory = DEFAULT_SLO_CHECKPOINT_PATH.slice(0, DEFAULT_SLO_CHECKPOINT_PATH.lastIndexOf("/"));
		return { sloCheckpointPath: probes.directoryExists?.(directory) === true ? DEFAULT_SLO_CHECKPOINT_PATH : null, sloCheckpointRejected: null };
	}
	if (trimmed === "" || /^(off|0|none|false|no)$/i.test(trimmed)) return { sloCheckpointPath: null, sloCheckpointRejected: null };
	if (!trimmed.startsWith("/")) return { sloCheckpointPath: null, sloCheckpointRejected: trimmed };
	return { sloCheckpointPath: trimmed, sloCheckpointRejected: null };
}

/**
 * A relative `SUBSTRATE_SLO_CHECKPOINT`, reported at boot (uplift-3 N2). A
 * sibling of `memoryExpiryConfigWarnings`; the value is a path, never a
 * credential, so the warning may quote it.
 */
export function sloConfigWarnings(config: SubstrateConfig): string[] {
	if (config.sloCheckpointRejected === null) return [];
	return [
		`SUBSTRATE_SLO_CHECKPOINT=${JSON.stringify(config.sloCheckpointRejected)} is not an absolute path; ` +
			"the SLO checkpoint is disabled, so every restart starts the SLO history fresh",
	];
}

/**
 * uplift-3 N4: `report` or `enforce`, case- and space-insensitive; anything else
 * keeps `report` and is carried back for the boot warning. Never `enforce` by
 * accident: a typo must not start hiding memories.
 */
function memoryExpiryFromEnv(raw: string | undefined): Pick<SubstrateConfig, "memoryExpiry" | "memoryExpiryRejected"> {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return { memoryExpiry: "report", memoryExpiryRejected: null };
	const mode = trimmed.toLowerCase();
	if ((MEMORY_EXPIRY_MODES as readonly string[]).includes(mode)) {
		return { memoryExpiry: mode as MemoryExpiryMode, memoryExpiryRejected: null };
	}
	return { memoryExpiry: "report", memoryExpiryRejected: trimmed };
}

/**
 * An unrecognised `SUBSTRATE_MEMORY_EXPIRY`, reported at boot (uplift-3 N4). A
 * sibling of `hindsightConfigWarnings`, not part of `configWarnings` (which
 * returns early without operator tokens). The value is a mode name, never a
 * credential, so the warning may quote it — that is how a typo gets found.
 */
export function memoryExpiryConfigWarnings(config: SubstrateConfig): string[] {
	if (config.memoryExpiryRejected === null) return [];
	return [
		`SUBSTRATE_MEMORY_EXPIRY=${JSON.stringify(config.memoryExpiryRejected)} is neither report nor enforce; ` +
			"running as report, so expired memory entries are still served (tagged `expired`) and nothing is hidden or deleted",
	];
}

export const HASH_VERSIONS = ["v1", "v2"] as const;
export type HashVersion = (typeof HASH_VERSIONS)[number];

/**
 * `v1` or `v2`, case- and space-insensitive. Unset, blank, and anything else
 * are `v1`. Only a non-empty unrecognised value is carried back for the boot
 * warning: a typo must not switch the preimage.
 */
function hashVersionFromEnv(raw: string | undefined): Pick<SubstrateConfig, "hashVersion" | "hashVersionRejected"> {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return { hashVersion: "v1", hashVersionRejected: null };
	const mode = trimmed.toLowerCase();
	if ((HASH_VERSIONS as readonly string[]).includes(mode)) {
		return { hashVersion: mode as HashVersion, hashVersionRejected: null };
	}
	return { hashVersion: "v1", hashVersionRejected: trimmed };
}

/**
 * An unrecognised `SUBSTRATE_HASH_VERSION`, reported at boot. A sibling of
 * `memoryExpiryConfigWarnings`. The value is a mode name, never a credential,
 * so the warning may quote it.
 */
export function hashVersionConfigWarnings(config: SubstrateConfig): string[] {
	if (config.hashVersionRejected === null) return [];
	return [
		`SUBSTRATE_HASH_VERSION=${JSON.stringify(config.hashVersionRejected)} is neither v1 nor v2; ` +
			"running as v1, so memory digests stay today's preimage and nothing already stored changes",
	];
}

export const MEMORY_LIFECYCLE_MODES = ["report", "off"] as const;
export type MemoryLifecycleMode = (typeof MEMORY_LIFECYCLE_MODES)[number];

/**
 * `report` or `off`, case- and space-insensitive. Unset or blank is `report`.
 * Anything else is `report` and is carried back for the boot warning. There is
 * no enforce mode: a typo must not delete.
 */
function memoryLifecycleFromEnv(raw: string | undefined): Pick<SubstrateConfig, "memoryLifecycle" | "memoryLifecycleRejected"> {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return { memoryLifecycle: "report", memoryLifecycleRejected: null };
	const mode = trimmed.toLowerCase();
	if ((MEMORY_LIFECYCLE_MODES as readonly string[]).includes(mode)) {
		return { memoryLifecycle: mode as MemoryLifecycleMode, memoryLifecycleRejected: null };
	}
	return { memoryLifecycle: "report", memoryLifecycleRejected: trimmed };
}

/**
 * An unrecognised `SUBSTRATE_MEMORY_LIFECYCLE`, reported at boot. A sibling of
 * `hashVersionConfigWarnings`. The value is a mode name, never a credential,
 * so the warning may quote it.
 */
export function memoryLifecycleConfigWarnings(config: SubstrateConfig): string[] {
	if (config.memoryLifecycleRejected === null) return [];
	return [
		`SUBSTRATE_MEMORY_LIFECYCLE=${JSON.stringify(config.memoryLifecycleRejected)} is neither report nor off; ` +
			"running as report, so the sweep lists lifecycle candidate ids and document ids and deletes nothing",
	];
}

/**
 * U5-4a: `off`, `accept` or `enforce`, case- and space-insensitive; unset or blank is `off`; anything
 * else is `off` and carried back for the boot warning. Never switched on by a typo: the flag changes
 * what a `POST /events` may be answered with.
 */
function eventIdempotencyFromEnv(raw: string | undefined): Pick<SubstrateConfig, "eventIdempotency" | "eventIdempotencyRejected"> {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return { eventIdempotency: "off", eventIdempotencyRejected: null };
	const mode = trimmed.toLowerCase();
	if ((EVENT_IDEMPOTENCY_MODES as readonly string[]).includes(mode)) {
		return { eventIdempotency: mode as EventIdempotencyMode, eventIdempotencyRejected: null };
	}
	return { eventIdempotency: "off", eventIdempotencyRejected: trimmed };
}

/**
 * An unrecognised `SUBSTRATE_EVENT_IDEMPOTENCY`, reported at boot (U5-4a). A sibling of
 * `memoryExpiryConfigWarnings`; the value is a mode name, never a credential, so the warning may
 * quote it.
 */
export function eventIdempotencyConfigWarnings(config: SubstrateConfig): string[] {
	if (config.eventIdempotencyRejected === null) return [];
	return [
		`SUBSTRATE_EVENT_IDEMPOTENCY=${JSON.stringify(config.eventIdempotencyRejected)} is not off, accept or enforce; ` +
			"running as off, so idempotency_key and the replay marker are ignored and a replayed event is appended again",
	];
}

export const SKILLS_GOVERNANCE_MODES = ["off", "report", "enforce"] as const;
export type SkillsGovernanceMode = (typeof SKILLS_GOVERNANCE_MODES)[number];

/**
 * uplift-5 S5a: `off`, `report` or `enforce`, case- and space-insensitive; anything else keeps
 * `off` and is carried back for the boot warning. Never `enforce` by accident: a typo must not
 * start filtering what the agents receive.
 */
function skillsGovernanceFromEnv(raw: string | undefined): Pick<SubstrateConfig, "skillsGovernance" | "skillsGovernanceRejected"> {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return { skillsGovernance: "off", skillsGovernanceRejected: null };
	const mode = trimmed.toLowerCase();
	if ((SKILLS_GOVERNANCE_MODES as readonly string[]).includes(mode)) {
		return { skillsGovernance: mode as SkillsGovernanceMode, skillsGovernanceRejected: null };
	}
	return { skillsGovernance: "off", skillsGovernanceRejected: trimmed.slice(0, 40) };
}

/**
 * An unrecognised `SUBSTRATE_SKILLS_GOVERNANCE`, reported at boot (uplift-5 S5a). A sibling of
 * `memoryExpiryConfigWarnings`. The value is a mode name, never a credential, so the warning
 * may quote it (bounded to 40 characters).
 */
export function skillsGovernanceConfigWarnings(config: SubstrateConfig): string[] {
	if (config.skillsGovernanceRejected === null) return [];
	return [
		`SUBSTRATE_SKILLS_GOVERNANCE=${JSON.stringify(config.skillsGovernanceRejected)} is not off, report or enforce; ` +
			"running as off, so skills_propose records no registry row and nothing is filtered",
	];
}

/**
 * `SUBSTRATE_AGENT_SKILLS_ROOT` (phase 42, D42-1): an absolute path to a local agent-skills
 * checkout, trimmed; unset or blank is null. A relative value is null and carried back for the
 * boot warning, so a checkout is never read relative to the working directory.
 */
function agentSkillsRootFromEnv(raw: string | undefined): Pick<SubstrateConfig, "agentSkillsRoot" | "agentSkillsRootRejected"> {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return { agentSkillsRoot: null, agentSkillsRootRejected: null };
	if (!trimmed.startsWith("/")) return { agentSkillsRoot: null, agentSkillsRootRejected: trimmed };
	return { agentSkillsRoot: trimmed, agentSkillsRootRejected: null };
}

/** uplift-2 R1: a finite number ≥ 0, floored (0 is "off"); anything else is the default. */
function nonNegativeOr(raw: string | undefined, fallback: number): number {
	const value = Number(raw?.trim());
	return raw !== undefined && raw.trim() !== "" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

// phase-113a:begin
/** An `off|shadow|enforce` switch (MF8's and the gates'): `shadow` or `enforce`, case- and space-insensitive; anything else, blank included, is `off`. */
function recallBanditOr(raw: string | undefined): "off" | "shadow" | "enforce" {
	const value = raw?.trim().toLowerCase();
	return value === "shadow" || value === "enforce" ? value : "off";
}

// phase-113a:end

/** uplift-2 R1: a finite number > 0, floored; anything else (0 included) is the default. */
function positiveOr(raw: string | undefined, fallback: number): number {
	const value = Number(raw?.trim());
	return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

/** A finite number > 0, kept as written (a fraction is fine); anything else is the default. The fleet package reads `SUBSTRATE_WORKTREE_IDLE_DAYS` the same way. */
function positiveNumberOr(raw: string | undefined, fallback: number): number {
	const value = Number(raw?.trim());
	return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** uplift-2 R6: a finite number in [0, 1]; anything else is the default. */
function unitIntervalOr(raw: string | undefined, fallback: number): number {
	const value = Number(raw?.trim());
	return raw !== undefined && raw.trim() !== "" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

/** The corpus atlas's switch and batching knobs (v1.7 phase 63). */
export interface CorpusSettings {
	/** `SUBSTRATE_CORPUS=on`. Off by default: the ingest answers `corpus.disabled` and nothing reaches the docs plane. */
	enabled: boolean;
	/** Batches in flight at once (`SUBSTRATE_CORPUS_CONCURRENCY`). */
	concurrency: number;
	/** Documents per batch (`SUBSTRATE_CORPUS_BATCH_DOCS`). */
	batchDocs: number;
	/** Bytes per batch (`SUBSTRATE_CORPUS_BATCH_BYTES`). */
	batchBytes: number;
	/** Seconds since the last ingest after which `docs.freshness` warns (`SUBSTRATE_CORPUS_FRESH_MAX_AGE_S`); `0` switches the check off. Read only while the corpus is on. */
	freshMaxAgeS: number;
}

export const CORPUS_CONCURRENCY_BOUNDS = { min: 1, max: 16, fallback: 4 } as const;
export const CORPUS_BATCH_DOCS_BOUNDS = { min: 1, max: 200, fallback: 20 } as const;
export const CORPUS_BATCH_BYTES_BOUNDS = { min: 10_000, max: 5_000_000, fallback: 1_000_000 } as const;
/** Seconds a corpus may go without an ingest before the freshness warning (`0` judges nothing); two days by default, at most a year. */
export const CORPUS_FRESH_MAX_AGE_BOUNDS = { min: 0, max: 31_536_000, fallback: 172_800 } as const;

/** A whole number clamped into `[min, max]`; a value that is not a whole number is the fallback, so junk never widens a bound. */
function clampedIntOr(raw: string | undefined, bounds: { min: number; max: number; fallback: number }): number {
	const trimmed = raw?.trim() ?? "";
	if (!/^\d+$/.test(trimmed)) return bounds.fallback;
	return Math.min(bounds.max, Math.max(bounds.min, Number(trimmed)));
}

/** The fabric dataplane switches (v1.17 phase 112). All off by default, and off changes no behavior. */
export interface FabricDataplaneSettings {
	/** `SUBSTRATE_NATS`: off, shadow or enforce. Any other value throws at boot. */
	nats: NatsMode;
	/** `SUBSTRATE_NATS_URL`: the `nats://` or `tls://` server, or null when unset or not one. Required while `nats` is not off. */
	natsUrl: string | null;
	/** `SUBSTRATE_NATS_STREAM_MAX_BYTES`: the FABRIC stream's byte cap, or null for the template's. */
	natsStreamMaxBytes: number | null;
	/** `SUBSTRATE_NATS_STREAM`: an existing stream that already captures `fabric.>`, or null for the FABRIC stream the plane creates. */
	natsStream: string | null;
	/** `SUBSTRATE_FABRIC_OUTBOX=on`: the outbox relay runs (with `SUBSTRATE_NATS` not off). */
	fabricOutbox: boolean;
	/** `SUBSTRATE_FABRIC_CONSUMER=on`: the envelope-check pull consumer runs (with `SUBSTRATE_NATS` not off, XFD-03). */
	fabricConsumer: boolean;
	/** `SUBSTRATE_FABRIC_REGISTRY_FILE`: an operator's subject-registry snapshot (XFD-10), or null for the static registry. */
	subjectRegistryFile: string | null;
	/** `SUBSTRATE_LEDGER_ARCHIVE_GATE=on`: the ledger TTL step is gated on a verified manifest for every period. */
	ledgerArchiveGate: boolean;
	/** `SUBSTRATE_LEDGER_ARCHIVE_BUCKET`: the bucket the archive gate reads its manifests and blobs from. Required with the gate; null when unset. */
	ledgerArchiveBucket: string | null;
	/** `SUBSTRATE_LEDGER_ARCHIVE_PREFIX`: the key prefix the archive uses in that bucket. */
	ledgerArchivePrefix: string;
	/** The `SUBSTRATE_R2_*` settings (XFD-11): the archive bucket is on R2. Null with `SUBSTRATE_R2_ENDPOINT` unset, and Bun's S3 environment applies. */
	r2: R2Settings | null;
	/** `SUBSTRATE_R2_BUDGET_ALERT=on`: `fabric_status` carries the R2 operation counters (XFD-19). Report only. */
	r2BudgetAlert: boolean;
	/** `SUBSTRATE_LEDGER_DIVERGENCE=on`: the anchor divergence detector compares an hour's heads and alerts on a mismatch. */
	ledgerDivergence: boolean;
	/** `SUBSTRATE_CONSUMER_LAG_ALERT=on`: the consumer lag monitor (FR-15b) reads every stream's consumers and alerts on a lagging one. */
	consumerLagAlert: boolean;
	/** `SUBSTRATE_CONSOLIDATION_WATCH=on`: the consolidation watch (FR-27) reads each bank's failed consolidation counts, retries on a bounded policy and alerts on terminal failure. */
	consolidationWatch: boolean;
	/** `SUBSTRATE_CONSUMER_LAG_THRESHOLD`: the backlog at or above which a consumer counts as lagging. */
	consumerLagThreshold: number;
	/** `SUBSTRATE_CONSUMER_LAG_COOLDOWN_S`, in milliseconds: one lag alert per consumer per cooldown. */
	consumerLagCooldownMs: number;
}

const LOOPBACK_IPV4 = /^127(\.\d{1,3}){3}$/;

/** A loopback host, by the same rule `db-endpoints.ts` classifies: `localhost`, `[::1]` or a `127.x.x.x` address. */
function isLoopbackHost(hostname: string): boolean {
	const host = hostname.toLowerCase();
	return host === "localhost" || host === "[::1]" || host === "::1" || LOOPBACK_IPV4.test(host);
}

/**
 * `SUBSTRATE_NATS_URL` as a `nats://` or `tls://` URL with a host; null when unset, blank or not one. Never echoed.
 * Plaintext `nats://` is loopback-only (ADR 0021 Security): a non-loopback host must use `tls://`.
 */
function natsUrlFrom(raw: string | undefined): string | null {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return null;
	try {
		const url = new URL(trimmed);
		if (url.hostname === "" || (url.protocol !== "nats:" && url.protocol !== "tls:")) return null;
		if (url.protocol === "nats:" && !isLoopbackHost(url.hostname)) return null;
		return trimmed;
	} catch {
		return null;
	}
}

/** The v1.18 write guard mode; a bad value refuses boot, naming the variable only. */
function loadWriteGuardForBoot(env: Record<string, string | undefined>): WriteGuardMode {
	try {
		return parseWriteGuardMode(env.SUBSTRATE_WRITE_GUARD);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

/** `SUBSTRATE_NUDGES`; an unknown value refuses boot, naming the variable only. */
function nudgeModeOrRefuse(env: Record<string, string | undefined>): NudgeMode {
	try {
		return parseNudgeMode(env.SUBSTRATE_NUDGES);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

/** The v1.18 cognition settings; a bad mode refuses boot, naming the variable only. */
function loadCognitionSettingsForBoot(env: Record<string, string | undefined>): CognitionSettings {
	try {
		return loadCognitionSettings(env);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

/** The v1.18 recall intelligence settings; a bad `SUBSTRATE_RECALL_HYBRID` refuses boot, naming the variable only. */
function loadRecallEnhanceSettingsForBoot(env: Record<string, string | undefined>): RecallEnhanceSettings {
	try {
		return loadRecallEnhanceSettings(env);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

/** The v1.18 plane settings; a plane that is not off without a valid URL refuses boot, naming the variable only. */
function loadGpcSettingsForBoot(env: Record<string, string | undefined>): GpcSettings {
	try {
		return loadGpcSettings(env);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

function loadExtraPlaneSettingsForBoot(env: Record<string, string | undefined>): ExtraPlaneSettings {
	try {
		return loadExtraPlaneSettings(env);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

function loadSpacetimeSettingsForBoot(env: Record<string, string | undefined>): SpacetimeSettings | null {
	try {
		return loadSpacetimeSettings(env);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

function loadSpacetimeControlSettingsForBoot(env: Record<string, string | undefined>): SpacetimeControlSettings | null {
	try {
		return loadSpacetimeControlSettings(env);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

/** The Superset settings; on without a URL, user or password refuses boot, naming the variable only. */
function loadSupersetSettingsForBoot(env: Record<string, string | undefined>): SupersetSettings | null {
	try {
		return loadSupersetSettings(env);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

/** The R2 settings; a bad endpoint or a missing key refuses boot, naming the variable only. */
function loadR2SettingsForBoot(env: Record<string, string | undefined>): R2Settings | null {
	try {
		return loadR2Settings(env);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

/** `SUBSTRATE_NATS_STREAM_MAX_BYTES` as a positive safe integer of bytes; null when unset or blank. Any other value refuses boot, naming the variable only. */
function natsStreamMaxBytesFrom(raw: string | undefined): number | null {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return null;
	const value = Number(trimmed);
	if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(value) || value <= 0) throw new ConfigError("SUBSTRATE_NATS_STREAM_MAX_BYTES must be a positive integer of bytes");
	return value;
}

/** The fabric dataplane settings. A NATS mode that is not off with no valid `SUBSTRATE_NATS_URL` refuses boot: the message names the variable only. */
export function loadFabricDataplaneSettings(env: Record<string, string | undefined>): FabricDataplaneSettings {
	const nats = parseNatsMode(env.SUBSTRATE_NATS);
	const natsUrl = natsUrlFrom(env.SUBSTRATE_NATS_URL);
	const natsStreamMaxBytes = natsStreamMaxBytesFrom(env.SUBSTRATE_NATS_STREAM_MAX_BYTES);
	if (nats !== "off" && natsUrl === null) {
		throw new ConfigError("SUBSTRATE_NATS_URL is required when SUBSTRATE_NATS is not off, and must be a nats:// or tls:// URL; set it or set SUBSTRATE_NATS=off");
	}
	return {
		nats,
		natsUrl,
		natsStreamMaxBytes,
		natsStream: env.SUBSTRATE_NATS_STREAM?.trim() || null,
		fabricOutbox: envFlag(env.SUBSTRATE_FABRIC_OUTBOX),
		fabricConsumer: envFlag(env.SUBSTRATE_FABRIC_CONSUMER),
		subjectRegistryFile: env.SUBSTRATE_FABRIC_REGISTRY_FILE?.trim() || null,
		ledgerArchiveGate: envFlag(env.SUBSTRATE_LEDGER_ARCHIVE_GATE),
		ledgerArchiveBucket: env.SUBSTRATE_LEDGER_ARCHIVE_BUCKET?.trim() ? env.SUBSTRATE_LEDGER_ARCHIVE_BUCKET.trim() : null,
		ledgerArchivePrefix: env.SUBSTRATE_LEDGER_ARCHIVE_PREFIX?.trim() ? env.SUBSTRATE_LEDGER_ARCHIVE_PREFIX.trim() : "ledger-archive/",
		r2: loadR2SettingsForBoot(env),
		r2BudgetAlert: envFlag(env.SUBSTRATE_R2_BUDGET_ALERT),
		ledgerDivergence: envFlag(env.SUBSTRATE_LEDGER_DIVERGENCE),
		consumerLagAlert: envFlag(env.SUBSTRATE_CONSUMER_LAG_ALERT),
		consolidationWatch: envFlag(env.SUBSTRATE_CONSOLIDATION_WATCH),
		consumerLagThreshold: boundedInt(env.SUBSTRATE_CONSUMER_LAG_THRESHOLD, CONSUMER_LAG_THRESHOLD, 1, 10_000_000),
		consumerLagCooldownMs: boundedInt(env.SUBSTRATE_CONSUMER_LAG_COOLDOWN_S, CONSUMER_LAG_COOLDOWN_MS / 1000, 60, 604_800) * 1000,
	};
}

/**
 * The boot seam for the fabric dataplane: `start` is called with the configured server only when `SUBSTRATE_NATS` is not off.
 * Off never calls `start`, so nothing dials.
 */
export async function bootFabricDataplane(settings: FabricDataplaneSettings, start: (servers: string | null) => Promise<void>): Promise<void> {
	if (settings.nats === "off") return;
	await start(settings.natsUrl);
}

/** The same directory the corpus watcher (`cli/corpus/watch-settings.ts`) writes by default; a relative `XDG_STATE_HOME` is ignored. */
function corpusMirrorDirOf(env: Record<string, string | undefined>): string {
	const set = env.SUBSTRATE_CORPUS_MIRROR_DIR?.trim();
	if (set) return set;
	const xdg = env.XDG_STATE_HOME?.trim();
	const state = xdg?.startsWith("/") ? xdg : join(env.HOME?.trim() || homedir(), ".local", "state");
	return join(state, "substrate", "corpus-mirrors");
}

export function loadCorpusSettings(env: Record<string, string | undefined>): CorpusSettings {
	return {
		enabled: envFlag(env.SUBSTRATE_CORPUS),
		concurrency: clampedIntOr(env.SUBSTRATE_CORPUS_CONCURRENCY, CORPUS_CONCURRENCY_BOUNDS),
		batchDocs: clampedIntOr(env.SUBSTRATE_CORPUS_BATCH_DOCS, CORPUS_BATCH_DOCS_BOUNDS),
		batchBytes: clampedIntOr(env.SUBSTRATE_CORPUS_BATCH_BYTES, CORPUS_BATCH_BYTES_BOUNDS),
		freshMaxAgeS: clampedIntOr(env.SUBSTRATE_CORPUS_FRESH_MAX_AGE_S, CORPUS_FRESH_MAX_AGE_BOUNDS),
	};
}

/** The docs learning loop's switches (v1.7 phase 66): retrieval telemetry, the authority re-rank and the gap threshold. */
export interface DocsReflectSettings {
	/** `SUBSTRATE_DOCS_TELEMETRY=on`. Off by default: a `docs_search` writes no `corpus_retrievals` row and no sweep runs. */
	telemetry: boolean;
	/** `SUBSTRATE_DOCS_TELEMETRY_RETENTION_DAYS`: how long a retrieval row is kept. */
	retentionDays: number;
	/** `SUBSTRATE_DOCS_RERANK`: `shadow` records what the re-rank would change, `on` applies it, `off` (the default) does neither. */
	rerank: DocsRerankMode;
	/** `SUBSTRATE_DOCS_GAP_SCORE`: a query whose best citation scores below this is a gap in `GET /corpus/gaps`. */
	gapScore: number;
}

export const DOCS_RERANK_MODES = ["off", "shadow", "on"] as const;
export type DocsRerankMode = (typeof DOCS_RERANK_MODES)[number];

export const DOCS_TELEMETRY_RETENTION_BOUNDS = { min: 1, max: 365, fallback: 30 } as const;
export const DOCS_GAP_SCORE_DEFAULT = 0.2;

export function loadDocsReflectSettings(env: Record<string, string | undefined>): DocsReflectSettings {
	const rerank = env.SUBSTRATE_DOCS_RERANK?.trim().toLowerCase() ?? "";
	return {
		telemetry: envFlag(env.SUBSTRATE_DOCS_TELEMETRY),
		retentionDays: clampedIntOr(env.SUBSTRATE_DOCS_TELEMETRY_RETENTION_DAYS, DOCS_TELEMETRY_RETENTION_BOUNDS),
		rerank: rerank === "shadow" || rerank === "on" ? rerank : "off",
		gapScore: unitIntervalOr(env.SUBSTRATE_DOCS_GAP_SCORE, DOCS_GAP_SCORE_DEFAULT),
	};
}

function loadDocsRetrievalWeight(env: Record<string, string | undefined>): number {
	const rawWeight = env.SUBSTRATE_DOCS_VECTOR_WEIGHT?.trim() ?? "";
	const weight = rawWeight === "" ? DEFAULT_RETRIEVAL_KNOBS.vectorSimilarityWeight : Number(rawWeight);
	if (!Number.isFinite(weight) || weight < 0 || weight > 1) return DEFAULT_RETRIEVAL_KNOBS.vectorSimilarityWeight;
	return weight;
}

/** The scheduled reconcile's two knobs (Phase 78, D78-7). */
export interface ReconcileSettings {
	/** Seconds between scheduled runs (`SUBSTRATE_RECONCILE_INTERVAL_S`); `0` is off, and a value above 0 is at least 60. */
	intervalS: number;
	/** Hours of ledger and index history each run compares (`SUBSTRATE_RECONCILE_WINDOW_HOURS`), from 1 to 168. */
	windowHours: number;
}

/** The default window in hours (`SUBSTRATE_RECONCILE_WINDOW_HOURS`). */
export const DEFAULT_RECONCILE_WINDOW_HOURS = 24;
/** The longest interval `setInterval` can hold: its delay is a signed 32-bit count of milliseconds, and a longer one fires at once. */
export const RECONCILE_MAX_INTERVAL_S = 2_147_483;

/**
 * `SUBSTRATE_RECONCILE_*` as the server reads them. An unset or blank interval is 0 (off); a value above 0 is clamped into
 * 60 to `RECONCILE_MAX_INTERVAL_S` seconds. The window is clamped into 1 to 168 hours, 24 by default. A value that is not a
 * whole number, a negative one included, refuses boot with a ConfigError that names the variable.
 */
export function loadReconcileSettings(env: Record<string, string | undefined> = process.env): ReconcileSettings {
	const interval = wholeNumberOrRefuse("SUBSTRATE_RECONCILE_INTERVAL_S", env.SUBSTRATE_RECONCILE_INTERVAL_S);
	const hours = wholeNumberOrRefuse("SUBSTRATE_RECONCILE_WINDOW_HOURS", env.SUBSTRATE_RECONCILE_WINDOW_HOURS);
	return {
		intervalS: interval === null || interval === 0 ? 0 : Math.min(RECONCILE_MAX_INTERVAL_S, Math.max(60, interval)),
		windowHours: hours === null ? DEFAULT_RECONCILE_WINDOW_HOURS : Math.min(168, Math.max(1, hours)),
	};
}

/** A whole number, or null when the variable is unset or blank. Anything else, a negative number included, refuses boot. */
function wholeNumberOrRefuse(name: string, raw: string | undefined): number | null {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return null;
	if (!/^\d+$/.test(trimmed)) throw new ConfigError(`${name}=${JSON.stringify(trimmed)} is not a whole number; set one, or unset it for the default`);
	return Number(trimmed);
}

/** Legacy Number() semantics for the port/TTL knobs existing deployments may use: blank is 0 (ephemeral port), hex/exponent/fractional forms are accepted and truncated; non-numeric, negative or infinite values refuse boot. */
function legacyNumberOrRefuse(name: string, raw: string | undefined): number | null {
	if (raw === undefined) return null;
	const trimmed = raw.trim();
	if (trimmed === "") return 0;
	const value = Number(trimmed);
	if (!Number.isFinite(value) || value < 0) throw new ConfigError(`${name}=${JSON.stringify(trimmed)} is not a number; set one, or unset it for the default`);
	return Math.trunc(value);
}


/** uplift-4 S4: `off`, `shadow` or `enforce` (case-insensitive); anything else, unset included, is `shadow`, which only reports. */
function cacheSwrOr(raw: string | undefined): "off" | "shadow" | "enforce" {
	const value = raw?.trim().toLowerCase();
	return value === "off" || value === "enforce" ? value : "shadow";
}

/** DG-1b (phase 81): `off` or `enforce` (case-insensitive); unset or blank is `off`, which only reports. Anything else refuses boot, naming the variable. */
function dragonflyGateOr(raw: string | undefined): "off" | "enforce" {
	const value = raw?.trim().toLowerCase() ?? "";
	if (value === "" || value === "off") return "off";
	if (value === "enforce") return "enforce";
	throw new ConfigError("SUBSTRATE_DRAGONFLY_GATE is not off or enforce; set off or enforce, or unset it for off");
}

/** `SUBSTRATE_CACHE_PRELOAD*` (phase 47, D47-d): the pattern-based cache preload. Off unless `SUBSTRATE_CACHE_PRELOAD=on`. */
export interface CachePreloadSettings {
	enabled: boolean;
	/** Repos composed per tick (`SUBSTRATE_CACHE_PRELOAD_TOP`, default 3). */
	top: number;
	/** Seconds between ticks (`SUBSTRATE_CACHE_PRELOAD_S`, default 300). */
	intervalS: number;
}

export const DEFAULT_CACHE_PRELOAD_TOP = 3;
export const DEFAULT_CACHE_PRELOAD_S = 300;

/** A whole number in `[min, max]`, or `fallback` when unset. Anything else is a ConfigError naming the variable, so boot refuses it. */
function cacheWholeNumberOr(name: string, raw: string | undefined, fallback: number, min: number, max: number): number {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return fallback;
	const value = Number(trimmed);
	if (!/^\d+$/.test(trimmed) || value < min || value > max) {
		throw new ConfigError(`${name}=${JSON.stringify(trimmed)} is not a whole number from ${min} to ${max}; set one in that range or unset it for ${fallback}`);
	}
	return value;
}

/**
 * `SUBSTRATE_CACHE_PRELOAD*` as the preloader reads them. A mode that is not
 * on or off, and a number outside its range, refuse boot with a ConfigError
 * that names the variable: a typo must not leave the preload silently off or
 * on a different cadence.
 */
export function loadCachePreloadSettings(env: Record<string, string | undefined> = process.env): CachePreloadSettings {
	const rawMode = env.SUBSTRATE_CACHE_PRELOAD?.trim().toLowerCase() ?? "";
	if (rawMode !== "" && rawMode !== "on" && rawMode !== "off") {
		throw new ConfigError(`SUBSTRATE_CACHE_PRELOAD=${JSON.stringify(rawMode)} is not on or off; set on or off, or unset it for off`);
	}
	return {
		enabled: rawMode === "on",
		top: cacheWholeNumberOr("SUBSTRATE_CACHE_PRELOAD_TOP", env.SUBSTRATE_CACHE_PRELOAD_TOP, DEFAULT_CACHE_PRELOAD_TOP, 1, 20),
		intervalS: cacheWholeNumberOr("SUBSTRATE_CACHE_PRELOAD_S", env.SUBSTRATE_CACHE_PRELOAD_S, DEFAULT_CACHE_PRELOAD_S, 10, 3600),
	};
}

/**
 * `SUBSTRATE_EVENT_BUS` (phase 50, D50-g): whether the Dragonfly wake-up hints run. `enabled` is what the
 * bus is built from. `offReason` names why an operator's `on` did not turn it on, and is logged once at boot.
 */
export interface EventBusSettings {
	enabled: boolean;
	offReason: string | null;
}

/**
 * `SUBSTRATE_EVENT_BUS=on|off` (case- and space-insensitive; unset is off). Any other value refuses boot,
 * naming the variable. The value is not echoed: it may be a mistyped URL with a credential in it.
 */
export function loadEventBusSettings(
	env: Record<string, string | undefined>,
	cache: { dragonflyUrl: string | undefined; dragonflyRefused: string | null; cacheEnabled: boolean },
): EventBusSettings {
	const rawMode = env.SUBSTRATE_EVENT_BUS?.trim().toLowerCase() ?? "";
	if (rawMode !== "" && rawMode !== "on" && rawMode !== "off") {
		throw new ConfigError("SUBSTRATE_EVENT_BUS is not on or off; set on or off, or unset it for off");
	}
	if (rawMode !== "on") return { enabled: false, offReason: null };
	if (cache.dragonflyRefused !== null) {
		return { enabled: false, offReason: `DRAGONFLY_URL refused by the endpoint policy: ${cache.dragonflyRefused}` };
	}
	if (cache.dragonflyUrl === undefined) return { enabled: false, offReason: "DRAGONFLY_URL is unset" };
	if (!cache.cacheEnabled) return { enabled: false, offReason: "SUBSTRATE_CACHE is 0" };
	return { enabled: true, offReason: null };
}

/** The three uplift-5 U5-3 request-path flags, parsed. */
export interface RequestPathSettings {
	/** `lite` reads the brief's graph with two concurrent statements (nodes only); `full` is `getGraph`. */
	briefGraphRead: "full" | "lite";
	/** `narrow` bumps the recall generation (not memory) after a retain and drops the graph key from briefs. */
	cacheBumpScope: "legacy" | "narrow";
	/** Seconds `/healthz` reuses the index capacity report; 0 = measured on every computed body. */
	healthzIndexCapacityMemoS: number;
	problems: string[];
}

/** The most seconds a capacity report may be reused: a database that grows must show on `/healthz` within five minutes. */
export const MAX_HEALTHZ_INDEX_CAPACITY_MEMO_S = 300;

/**
 * uplift-5 U5-3: an unset or empty flag is the default silently. A value outside the vocabulary
 * keeps the default and is named in `problems`, so a typo never switches a policy on. The memo
 * seconds take a non-negative number; a larger one is capped (named), anything else is 0 (named).
 */
function loadRequestPathSettings(env: Record<string, string | undefined>): RequestPathSettings {
	const problems: string[] = [];
	const choice = <T extends string>(name: string, raw: string | undefined, allowed: readonly [T, T], fallback: T): T => {
		const trimmed = raw?.trim() ?? "";
		if (trimmed === "") return fallback;
		const value = trimmed.toLowerCase();
		if ((allowed as readonly string[]).includes(value)) return value as T;
		problems.push(`${name}=${JSON.stringify(trimmed)} is neither ${allowed[0]} nor ${allowed[1]}; running as ${fallback}`);
		return fallback;
	};
	const briefGraphRead = choice("SUBSTRATE_BRIEF_GRAPH_READ", env.SUBSTRATE_BRIEF_GRAPH_READ, ["full", "lite"], "full");
	const cacheBumpScope = choice("SUBSTRATE_CACHE_BUMP_SCOPE", env.SUBSTRATE_CACHE_BUMP_SCOPE, ["legacy", "narrow"], "legacy");
	let healthzIndexCapacityMemoS = 0;
	const rawMemo = env.SUBSTRATE_HEALTHZ_INDEX_CAPACITY_MEMO_S?.trim() ?? "";
	if (rawMemo !== "") {
		const value = Number(rawMemo);
		if (!Number.isFinite(value) || value < 0) {
			problems.push(`SUBSTRATE_HEALTHZ_INDEX_CAPACITY_MEMO_S=${JSON.stringify(rawMemo)} is not a number of seconds >= 0; the index capacity is measured on every health computation`);
		} else if (value > MAX_HEALTHZ_INDEX_CAPACITY_MEMO_S) {
			healthzIndexCapacityMemoS = MAX_HEALTHZ_INDEX_CAPACITY_MEMO_S;
			problems.push(`SUBSTRATE_HEALTHZ_INDEX_CAPACITY_MEMO_S=${JSON.stringify(rawMemo)} exceeds ${MAX_HEALTHZ_INDEX_CAPACITY_MEMO_S}; capped at ${MAX_HEALTHZ_INDEX_CAPACITY_MEMO_S} s`);
		} else {
			healthzIndexCapacityMemoS = Math.floor(value);
			if (healthzIndexCapacityMemoS !== value) {
				problems.push(`SUBSTRATE_HEALTHZ_INDEX_CAPACITY_MEMO_S=${JSON.stringify(rawMemo)} is not a whole number of seconds; using ${healthzIndexCapacityMemoS} s${healthzIndexCapacityMemoS === 0 ? " (the index capacity is measured on every health computation)" : ""}`);
			}
		}
	}
	return { briefGraphRead, cacheBumpScope, healthzIndexCapacityMemoS, problems };
}

/** The uplift-5 U5-3 flags that were refused or capped, for the boot log. Values are mode names and numbers, never credentials. */
export function requestPathConfigWarnings(config: SubstrateConfig): string[] {
	return [...config.requestPath.problems];
}

/** v1.6 phase 57c: the two off-by-default recall flags, parsed. */
export interface ContextualRecallSettings {
	/** `SUBSTRATE_DOCS_TANDEM` (`off` | `on`), `_LIMIT` (1..10, default 5) and `_BUDGET_MS` (50..10000, default 1500): LightRAG and Hindsight in one docs answer. */
	tandem: TandemOptions;
	/** `SUBSTRATE_BRIEF_RECALL_SCOPE` (`off` | `graph`): the brief's recall also shows the claimed node's graph. */
	recallScope: RecallScope;
	problems: string[];
}

/**
 * v1.6 phase 57c: an unset or empty flag is the default silently. A value outside the vocabulary keeps the
 * default and is named in `problems`, so a typo never switches a policy on. A number that is not a whole
 * number keeps the default; one outside its range is capped to the nearest bound; both are named. A problem
 * names the variable, the kind of problem and the value taken, NEVER the value read: an env value can be a
 * pasted secret, and the boot log is shared.
 */
function loadContextualRecallSettings(env: Record<string, string | undefined>): ContextualRecallSettings {
	const problems: string[] = [];
	const choice = <T extends string>(name: string, raw: string | undefined, allowed: readonly [T, T], fallback: T): T => {
		const trimmed = raw?.trim() ?? "";
		if (trimmed === "") return fallback;
		const value = trimmed.toLowerCase();
		if ((allowed as readonly string[]).includes(value)) return value as T;
		problems.push(`${name} is neither ${allowed[0]} nor ${allowed[1]}; running as ${fallback}`);
		return fallback;
	};
	const whole = (name: string, raw: string | undefined, fallback: number, min: number, max: number): number => {
		const trimmed = raw?.trim() ?? "";
		if (trimmed === "") return fallback;
		if (!/^\d+$/.test(trimmed)) {
			problems.push(`${name} is not a whole number; using ${fallback}`);
			return fallback;
		}
		const value = Number(trimmed);
		if (value >= min && value <= max) return value;
		const capped = Math.min(max, Math.max(min, value));
		problems.push(`${name} is outside ${min}..${max}; using ${capped}`);
		return capped;
	};
	const mode = choice("SUBSTRATE_DOCS_TANDEM", env.SUBSTRATE_DOCS_TANDEM, ["off", "on"], "off");
	const scope = choice("SUBSTRATE_BRIEF_RECALL_SCOPE", env.SUBSTRATE_BRIEF_RECALL_SCOPE, ["off", "graph"], "off");
	return {
		tandem: parseTandemOptions({
			enabled: mode,
			hindsight_limit: whole("SUBSTRATE_DOCS_TANDEM_LIMIT", env.SUBSTRATE_DOCS_TANDEM_LIMIT, DEFAULT_TANDEM_OPTIONS.hindsight_limit, 1, 10),
			budget_ms: whole("SUBSTRATE_DOCS_TANDEM_BUDGET_MS", env.SUBSTRATE_DOCS_TANDEM_BUDGET_MS, DEFAULT_TANDEM_OPTIONS.budget_ms, 50, 10_000),
		}),
		recallScope: parseRecallScope(scope),
		problems,
	};
}

/** The v1.6 recall flags that were refused or capped, for the boot log. Names, problem kinds and the value taken; never the raw value read. */
export function contextualRecallConfigWarnings(config: SubstrateConfig): string[] {
	return [...config.contextualRecall.problems];
}

/** uplift-3 N3: a finite rate > 0, fractions kept (0.5 rps is one call per 2 s); anything else is the default. */
function positiveRateOr(raw: string | undefined, fallback: number): number {
	const value = Number(raw?.trim());
	return raw !== undefined && raw.trim() !== "" && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** uplift-3 N3 defaults, per surface and second: the burst is one second of headroom over the rate. */
export const DEFAULT_BUDGETS: Readonly<Record<AdmissionClass, BucketLimit>> & { readonly anonymous: BucketLimit } = {
	read: { rps: 20, burst: 40 },
	write: { rps: 10, burst: 20 },
	coordination: { rps: 30, burst: 60 },
	anonymous: { rps: 2, burst: 4 },
};

/**
 * uplift-3 N3. The mode defaults to `shadow`: decide and count, never refuse,
 * so the numbers are tuned from the metric before `enforce` makes a wrong one
 * a 429. A per-surface override may set the rate, the burst or both; the half
 * it leaves out is the class default, so `SUBSTRATE_BUDGET_GROK_BOT_READ_RPS=5`
 * alone keeps the read burst of 40.
 */
export function loadAdmissionSettings(env: Record<string, string | undefined>): AdmissionSettings {
	const rawMode = env.SUBSTRATE_BUDGETS?.trim().toLowerCase() ?? "";
	const mode: AdmissionMode = (ADMISSION_MODES as readonly string[]).includes(rawMode) ? (rawMode as AdmissionMode) : "shadow";
	const classes = Object.fromEntries(
		ADMISSION_CLASSES.map((klass) => {
			const name = klass.toUpperCase();
			return [
				klass,
				{
					rps: positiveRateOr(env[`SUBSTRATE_BUDGET_${name}_RPS`], DEFAULT_BUDGETS[klass].rps),
					burst: positiveOr(env[`SUBSTRATE_BUDGET_${name}_BURST`], DEFAULT_BUDGETS[klass].burst),
				},
			];
		}),
	) as Record<AdmissionClass, BucketLimit>;
	const overrides: AdmissionSettings["overrides"] = {};
	for (const surface of SURFACES) {
		// Anonymous callers draw on the one `anonymous` bucket below; a per-class override for them would never be read.
		if (surface === ANONYMOUS_SURFACE) continue;
		// `grok-bot` → `GROK_BOT`, the spelling `SUBSTRATE_TOKEN_*` already uses.
		const spelled = surface.toUpperCase().replace(/-/g, "_");
		for (const klass of ADMISSION_CLASSES) {
			const prefix = `SUBSTRATE_BUDGET_${spelled}_${klass.toUpperCase()}`;
			const rps = env[`${prefix}_RPS`];
			const burst = env[`${prefix}_BURST`];
			if ((rps?.trim() ?? "") === "" && (burst?.trim() ?? "") === "") continue;
			const surfaceOverrides = overrides[surface] ?? {};
			overrides[surface] = surfaceOverrides;
			surfaceOverrides[klass] = {
				rps: positiveRateOr(rps, classes[klass].rps),
				burst: positiveOr(burst, classes[klass].burst),
			};
		}
	}
	const breakerPolicy = Object.fromEntries(
		ADMISSION_CLASSES.map((klass) => {
			const name = `SUBSTRATE_BUDGET_${klass.toUpperCase()}_BREAKER`;
			return [klass, breakerPolicyOf(name, env[name])];
		}),
	) as Record<AdmissionClass, AdmissionBreakerPolicy>;
	return {
		mode,
		classes,
		anonymous: {
			rps: positiveRateOr(env.SUBSTRATE_BUDGET_ANONYMOUS_RPS, DEFAULT_BUDGETS.anonymous.rps),
			burst: positiveOr(env.SUBSTRATE_BUDGET_ANONYMOUS_BURST, DEFAULT_BUDGETS.anonymous.burst),
		},
		overrides,
		breakerPolicy,
	};
}

/**
 * `SUBSTRATE_BUDGET_<CLASS>_BREAKER`, trimmed and lowercased. Unset or blank is `fail-open`, the default. `fail-open` and
 * `fail-closed` are the only other values; anything else refuses boot, so a typo for `fail-closed` cannot silently admit.
 * (`SUBSTRATE_BUDGETS` keeps its older fallback to `shadow`.)
 */
function breakerPolicyOf(name: string, raw: string | undefined): AdmissionBreakerPolicy {
	const value = raw?.trim().toLowerCase() ?? "";
	if (value === "") return "fail-open";
	if ((ADMISSION_BREAKER_POLICIES as readonly string[]).includes(value)) return value as AdmissionBreakerPolicy;
	throw new ConfigError(`${name}=${JSON.stringify(raw)} is not fail-open or fail-closed; set one of those, or unset it for fail-open`);
}

/**
 * `SUBSTRATE_DB_ENDPOINT_POLICY` (phase 48, D48-b): `warn` or `enforce`, case- and space-insensitive.
 * Unset or blank is `warn`. Anything else is a ConfigError at boot: a typo must not change what a
 * deployment accepts.
 */
export type DbEndpointPolicy = "warn" | "enforce";

/**
 * The data-plane endpoint settings (phase 48). `classes` has an entry only for each plane whose URL
 * is configured. A class names the path to the plane, never the URL.
 */
export interface DbEndpointSettings {
	policy: DbEndpointPolicy;
	allow: ProxyAllow;
	/** `SUBSTRATE_DB_CLOUD_SUFFIXES` (XFD-21): empty by default, and then no endpoint is ever `cloud-tls`. */
	cloudSuffixes: CloudSuffixes;
	classes: Partial<Record<DbPlane, EndpointClass>>;
	/** The class of `TEI_URL` (phase 64), present only when it is set. Held apart: TEI is not a database plane. */
	tei?: EndpointClass;
	/** The class of `DATABEND_URL` (ADR 0016), present only when it is set. Held apart: the warehouse is not a database plane. */
	databend?: EndpointClass;
	/** The class of `ANDA_NEXUS_URL`, present only when it is set. Held apart: Anda is not a database plane. */
	anda?: EndpointClass;
	/** The class of `HINDSIGHT_URL`, present only when it is set. Report-only: never refuses boot. */
	hindsight?: EndpointClass;
	/** The class of the effective LightRAG URL (`SUBSTRATE_LIGHTRAG_URL`, else `LIGHTRAG_URL`), present only when one is set. Report-only: never refuses boot. */
	lightrag?: EndpointClass;
}

/** The configured data-plane URLs, in the order the boot names them. */
const DB_PLANE_URL_VARIABLES = [
	["greptime", "GREPTIME_URL"],
	["postgres", "SUBSTRATE_PG_URL"],
	["dragonfly", "DRAGONFLY_URL"],
] as const;

/** The allow list when none is supplied: no proxy entries. */
const NO_PROXY_ALLOW: ProxyAllow = new Set<string>();

function cloudSuffixesFrom(raw: string | undefined): CloudSuffixes {
	try {
		return parseCloudSuffixes(raw);
	} catch (error) {
		throw new ConfigError(error instanceof Error ? error.message : "SUBSTRATE_DB_CLOUD_SUFFIXES is malformed");
	}
}

/**
 * The cloud half of the endpoint policy (XFD-21), under either policy: a URL under a listed suffix must force TLS, and a store
 * that is a system of record may not be there at all (ADR 0027). Names the variable, never the URL.
 */
function refuseCloudUrl(variable: string, url: string, suffixes: CloudSuffixes, authoritative: boolean, env: Record<string, string | undefined> = {}): void {
	// Any Postgres host/hostaddr/port/service redirect (in the URL or via PGSERVICE/PGSERVICEFILE) resolves its peer outside the URL host, so loopback cannot be shown; an authoritative store may not hide behind one in warn mode either, whatever suffix the peer uses.
	// Only once a cloud suffix is listed: with none listed nothing changes, so a stray libpq service env var cannot refuse an existing boot (F-7).
	if (authoritative && suffixes.length > 0) {
		if (pgUrlHasHostRedirect(url) && !pgRedirectTargetsLoopback(url)) throw new ConfigError(`${variable} uses a Postgres host redirect, so its peer cannot be shown to be local; point it at the local store directly`);
		let isPostgres = false;
		try {
			const parsed = new URL(url);
			isPostgres = parsed.protocol === "postgres:" || parsed.protocol === "postgresql:";
		} catch {
			isPostgres = false;
		}
		if (isPostgres && (env.PGSERVICE?.trim() || env.PGSERVICEFILE?.trim())) throw new ConfigError(`${variable} is affected by a Postgres service file in the environment, so its peer cannot be shown to be local; point it at the local store directly`);
	}
	const cloud = cloudEndpoint(url, suffixes);
	if (cloud === "plaintext") {
		throw new ConfigError(`${variable} is a plaintext URL to a cloud endpoint; use https://, rediss://, or a postgres URL with sslmode=require, verify-ca or verify-full`);
	}
	if (cloud === "tls" && authoritative) {
		throw new ConfigError(`${variable} is a cloud endpoint, but it holds authoritative data, which stays local; point it at the local store`);
	}
}

/** The hosted read copies; a bad value refuses boot, naming the variable only. */
function loadCloudPlaneSettingsForBoot(env: Record<string, string | undefined>, suffixes: CloudSuffixes): CloudPlaneSettings {
	try {
		return loadCloudPlaneSettings(env, suffixes);
	} catch (cause) {
		if (cause instanceof PlaneConfigError) throw new ConfigError(cause.message);
		throw cause;
	}
}

function dbEndpointPolicyFrom(raw: string | undefined): DbEndpointPolicy {
	const value = raw?.trim().toLowerCase() ?? "";
	if (value === "") return "warn";
	if (value === "warn" || value === "enforce") return value;
	throw new ConfigError("SUBSTRATE_DB_ENDPOINT_POLICY must be warn or enforce; unset it for warn");
}

function proxyAllowFrom(raw: string | undefined): ProxyAllow {
	try {
		return parseProxyAllow(raw);
	} catch (error) {
		throw new ConfigError(error instanceof Error ? error.message : "SUBSTRATE_DB_PROXY_ALLOW is malformed");
	}
}

/**
 * The endpoint policy, the allow list and each configured plane's class. In `enforce`, a configured
 * `direct` endpoint is a ConfigError naming its variable and the policy, never its URL.
 */
function loadDbEndpointSettings(env: Record<string, string | undefined>): DbEndpointSettings {
	const policy = dbEndpointPolicyFrom(env.SUBSTRATE_DB_ENDPOINT_POLICY);
	const allow = proxyAllowFrom(env.SUBSTRATE_DB_PROXY_ALLOW);
	const cloudSuffixes = cloudSuffixesFrom(env.SUBSTRATE_DB_CLOUD_SUFFIXES);
	const classes: Partial<Record<DbPlane, EndpointClass>> = {};
	for (const [plane, variable] of DB_PLANE_URL_VARIABLES) {
		const url = env[variable]?.trim();
		if (!url) continue;
		refuseCloudUrl(variable, url, cloudSuffixes, plane !== "dragonfly", env);
		const endpointClass = classifyEndpoint(plane, url, allow, cloudSuffixes);
		classes[plane] = endpointClass;
		if (policy === "enforce" && endpointClass === "direct") {
			throw new ConfigError(
				`${variable} is a direct endpoint, which SUBSTRATE_DB_ENDPOINT_POLICY=enforce refuses; ` +
					"point it at a loopback forwarder, or list its host:port in SUBSTRATE_DB_PROXY_ALLOW",
			);
		}
	}
	const result: DbEndpointSettings = { policy, allow, cloudSuffixes, classes };
	const teiUrl = env.TEI_URL?.trim();
	if (teiUrl) {
		// Embedding text is memory content, so it never crosses to a listed cloud host in plaintext (ADR 0027).
		refuseCloudUrl("TEI_URL", teiUrl, cloudSuffixes, false);
		const teiClass = classifyEndpoint("tei", teiUrl, allow, cloudSuffixes);
		result.tei = teiClass;
		if (policy === "enforce" && teiClass === "direct") {
			throw new ConfigError(
				"TEI_URL is a direct endpoint, which SUBSTRATE_DB_ENDPOINT_POLICY=enforce refuses; " +
					"point it at a loopback forwarder, or list its host:port in SUBSTRATE_DB_PROXY_ALLOW",
			);
		}
	}
	// Both Anda endpoints carry memory text, so both pass the same checks; the reported class is the Nexus's.
	for (const [variable, raw] of [
		["ANDA_NEXUS_URL", env.ANDA_NEXUS_URL],
		["ANDA_BRAIN_URL", env.ANDA_BRAIN_URL],
	] as const) {
		const url = andaUrl(raw);
		if (url === null) continue;
		refuseCloudUrl(variable, url, cloudSuffixes, false);
		const andaClass = classifyEndpoint("anda", url, allow, cloudSuffixes);
		if (variable === "ANDA_NEXUS_URL") result.anda = andaClass;
		if (policy === "enforce" && andaClass === "direct") {
			throw new ConfigError(
				`${variable} is a direct endpoint, which SUBSTRATE_DB_ENDPOINT_POLICY=enforce refuses; ` +
					"point it at a loopback forwarder, or list its host:port in SUBSTRATE_DB_PROXY_ALLOW",
			);
		}
	}
	const databendUrl = env.DATABEND_URL?.trim();
	if (databendUrl) {
		refuseCloudUrl("DATABEND_URL", databendUrl, cloudSuffixes, false);
		const databendClass = classifyEndpoint("databend", databendUrl, allow, cloudSuffixes);
		result.databend = databendClass;
		if (policy === "enforce" && databendClass === "direct") {
			throw new ConfigError(
				"DATABEND_URL is a direct endpoint, which SUBSTRATE_DB_ENDPOINT_POLICY=enforce refuses; " +
					"point it at a loopback forwarder, or list its host:port in SUBSTRATE_DB_PROXY_ALLOW",
			);
		}
	}
	// Report-only classes: an unparseable URL has no class to report (`classifyEndpoint` itself
	// refuses a targetless URL for these planes rather than inventing `direct`), so leave it unset;
	// residency then reads `unknown` for a positively configured service.
	// Hindsight/LightRAG are HTTP fetch clients configured with http/https URLs only; both schemes
	// have default ports in endpointTarget (http 80, https 443), so bare-host URLs for them still
	// classify via hasEndpointTarget instead of silently reading unknown (pinned in db-endpoints.test.ts).
	const classifiable = (url: string): boolean => hasEndpointTarget(url);
	const hindsightUrl = env.HINDSIGHT_URL?.trim();
	if (hindsightUrl && classifiable(hindsightUrl)) result.hindsight = classifyEndpoint("hindsight", hindsightUrl, allow);
	const lightragUrl = env.SUBSTRATE_LIGHTRAG_URL?.trim() || env.LIGHTRAG_URL?.trim();
	if (lightragUrl && classifiable(lightragUrl)) result.lightrag = classifyEndpoint("lightrag", lightragUrl, allow);
	return result;
}

/**
 * Whether a Redis URL may enable the cache (DOCS-06, phase 48 D48-c).
 *
 * A `redis://` or `rediss://` URL whose endpoint classifies as `direct` is refused. Loopback (the
 * local end of a forwarder) and a host and port listed in `allow` pass. A refusal is fail-open: the
 * cache stays off. An unparseable URL passes through to the existing fail-open runtime, which
 * reports it at connect time. The reason names the variable and never the host: health serves it (XFD-27).
 */
export function parseRedisUrl(raw: string | undefined, allow: ProxyAllow = NO_PROXY_ALLOW, suffixes: CloudSuffixes = []): { kind: "unset" } | { kind: "ok"; url: string } | { kind: "refused"; reason: string } {
	const trimmed = raw?.trim();
	if (!trimmed) return { kind: "unset" };
	let scheme = "";
	try {
		scheme = new URL(trimmed).protocol.toLowerCase();
	} catch {
		return { kind: "ok", url: trimmed };
	}
	const redis = scheme === "redis:" || scheme === "rediss:";
	if (redis && classifyEndpoint("dragonfly", trimmed, allow, suffixes) === "direct") {
		return { kind: "refused", reason: `refusing the ${scheme}// endpoint in DRAGONFLY_URL, which is neither loopback nor in SUBSTRATE_DB_PROXY_ALLOW` };
	}
	return { kind: "ok", url: trimmed };
}

/**
 * `SUBSTRATE_CACHE=0` (also `false` / `no`) disables the cache. Any other value,
 * including unset, leaves it on when `DRAGONFLY_URL` is set. A typo must not
 * silently disable a cache the operator configured.
 */
function cacheSettings(env: Record<string, string | undefined>, endpoints: DbEndpointSettings): {
	dragonflyUrl: string | undefined;
	cacheEnabled: boolean;
	dragonflyRefused: string | null;
	/** `SUBSTRATE_CACHE=0`, which holds even when the Dragonfly URL is refused. */
	cacheOff: boolean;
} {
	const parsed = parseRedisUrl(env.DRAGONFLY_URL, endpoints.allow, endpoints.cloudSuffixes);
	const off = /^(0|false|no)$/i.test(env.SUBSTRATE_CACHE?.trim() ?? "");
	if (parsed.kind === "refused") return { dragonflyUrl: undefined, cacheEnabled: false, dragonflyRefused: parsed.reason, cacheOff: off };
	const dragonflyUrl = parsed.kind === "ok" ? parsed.url : undefined;
	return { dragonflyUrl, cacheEnabled: dragonflyUrl !== undefined && !off, dragonflyRefused: null, cacheOff: off };
}

/**
 * The shortest bearer a token may be. Reviewer tokens shorter than this are dropped;
 * a surface token shorter than this still authenticates but is reported at boot.
 */
const MIN_TOKEN_LENGTH = 16;

/** Comma- or whitespace-separated, so an operator can wrap the line in the env file. */
function readReviewTokens(raw: string | undefined): Set<string> {
	return new Set(
		(raw ?? "")
			.split(/[\s,]+/)
			.map((token) => token.trim())
			// A short string is a placeholder or a typo, not a token, and accepting one
			// would hand reviewer authority to anybody who guessed it.
			.filter((token) => token.length >= MIN_TOKEN_LENGTH),
	);
}

/** `null` when unset, so the caller can tell "not configured" from "configured false". */
function booleanOrNull(raw: string | undefined): boolean | null {
	const value = raw?.trim();
	if (!value) return null;
	if (/^(1|true|yes)$/i.test(value)) return true;
	if (/^(0|false|no)$/i.test(value)) return false;
	return null;
}

function bearer(authorization: string | null): string | null {
	if (!authorization) return null;
	const token = authorization.replace(/^Bearer\s+/i, "").trim();
	return token.length > 0 ? token : null;
}

/**
 * The configured token equal to `presented`, or `undefined`.
 *
 * Every configured token is digested and compared before the answer is known: there is
 * no early exit on the first match, so how long a lookup takes says nothing about which
 * configured token, or how much of one, matched. Digests are fixed width, so
 * `timingSafeEqual` never sees a length mismatch. Bearer tokens are compared only here.
 */
function configuredMatch(configured: Iterable<string>, presented: string): string | undefined {
	const digest = createHash("sha256").update(presented).digest();
	let match: string | undefined;
	for (const candidate of configured) {
		if (timingSafeEqual(digest, createHash("sha256").update(candidate).digest())) match = candidate;
	}
	return match;
}

/** The revocations store path, validated at boot: an existing corrupt file refuses the boot (FR-20.2). */
function tokenRevocationsPathFromEnv(env: NodeJS.ProcessEnv): string {
	const path = env.SUBSTRATE_TOKEN_REVOCATIONS_PATH?.trim() || DEFAULT_TOKEN_REVOCATIONS_PATH;
	TokenRevocationStore.bootCheck(path);
	return path;
}

/** Resolve a request's bearer token to the surface it belongs to. */
export function surfaceForToken(config: SubstrateConfig, authorization: string | null): Surface | null {
	const token = bearer(authorization);
	if (token === null) return null;
	const match = configuredMatch(config.tokens.keys(), token);
	if (match === undefined) return null;
	// FR-20.2: a revoked (or expired) token resolves to no surface, on the next
	// request after the revocation lands — the store is mtime-checked, no restart.
	if (tokenRevocationStoreFor(config.tokenRevocationsPath).isRefusedToken(match)) return null;
	return config.tokens.get(match) ?? null;
}

/** Parse `SUBSTRATE_OPERATOR_SCOPES`: `surface=op1,op2;surface2=op3`. Malformed entries are dropped, never fatal. */
export function readOperatorScopes(raw: string | undefined): Map<string, Set<string>> {
	const scopes = new Map<string, Set<string>>();
	for (const entry of (raw ?? "").split(";")) {
		const eq = entry.indexOf("=");
		if (eq <= 0) continue;
		const surface = entry.slice(0, eq).trim();
		const operations = new Set(entry.slice(eq + 1).split(",").map((op) => op.trim()).filter((op) => op.length > 0));
		if (surface.length > 0 && operations.size > 0) scopes.set(surface, operations);
	}
	return scopes;
}

/** The operator scope configured for a surface, or undefined when the surface's operator authority is unscoped. */
export function operatorScopeFor(config: SubstrateConfig, surface: string | null): Set<string> | undefined {
	return surface === null ? undefined : config.operatorScopes.get(surface);
}

/**
 * Operator authority for one operation (FR-19). An unscoped operator surface
 * keeps authority for every operation, exactly as {@link isOperator} has always
 * answered; a scoped surface holds it only for its named operations, and for
 * nothing else — a scoped credential presented for an unmapped route (operation
 * undefined) is not an operator there either.
 */
export function isOperatorFor(config: SubstrateConfig, authorization: string | null, operation: string | undefined): boolean {
	if (!isOperator(config, authorization)) return false;
	const scope = operatorScopeFor(config, surfaceForToken(config, authorization));
	if (scope === undefined) return true;
	return operation !== undefined && scope.has(operation);
}

/**
 * Whether this request may take a node off its holder.
 *
 * On a bare local run — no surface tokens at all — the caller is the machine's
 * owner and the answer is yes; there is nobody else to protect the lease from.
 * Once tokens exist, including while the anonymous bridge is on, an ordinary
 * surface token is not enough: the token must also be listed as an operator's,
 * because a forced release is exactly the thing one agent must not be able to
 * do to another. An untokened caller on the bridge is not an operator either.
 *
 * A swarm surface's token is never an operator, listed or not. The swarm runs
 * agents unattended against each other's nodes, so a listed swarm token would be
 * one agent able to evict any other, which is the advisory lease again. The
 * `substrate` host-job surface is held by unattended host jobs (anchor,
 * skills-sync, dispatcher) under the same threat model, so its token is never
 * an operator either. Refusing both here, rather than trusting the list, fails
 * closed on a misconfiguration that `configWarnings` reports at boot.
 */
export function isOperator(config: SubstrateConfig, authorization: string | null): boolean {
	// A bare local run — no surface tokens at all — is its own operator. The bridge
	// is not that run: tokens exist, so an untokened caller must not become one
	// merely because untokened callers are still accepted.
	if (config.tokens.size === 0 && config.allowAnonymous && config.operatorTokens.size === 0) return true;
	const token = bearer(authorization);
	const match = token === null ? undefined : configuredMatch(config.operatorTokens, token);
	if (match === undefined) return false;
	// FR-20.2: a revoked operator token loses operator authority with its surface.
	if (tokenRevocationStoreFor(config.tokenRevocationsPath).isRefusedToken(match)) return false;
	const named = config.tokens.get(match);
	// Once any surface token exists, operator authority is an attribute of one of
	// them. A bearer listed only in SUBSTRATE_OPERATOR_TOKENS used to be 401; the
	// bridge must not turn that 401 into `force` with no named surface.
	// `isSwarmSurface(undefined)` is false, which is how that bearer used to pass.
	if (named === undefined) return config.tokens.size === 0;
	return !isSwarmSurface(named) && !isGuestSurface(named) && named !== "substrate";
}

/**
 * The surfaces an operator token authenticates as, by the same rule as {@link isOperator}: a swarm surface and the
 * `substrate` host-job surface are never operators, listed or not. Empty on a bare local run (no surface tokens), where
 * `isOperator` calls the machine's owner the operator but a ledger event carries no proof of who wrote it: a reader that
 * must trust an operator's event (a signer rotation) fails closed there.
 */
export function operatorSurfaces(config: SubstrateConfig): Set<Surface> {
	const surfaces = new Set<Surface>();
	for (const token of config.operatorTokens) {
		const named = config.tokens.get(token);
		if (named !== undefined && !isSwarmSurface(named) && named !== "substrate") surfaces.add(named);
	}
	return surfaces;
}

/**
 * A presented bearer that names no surface, once any surface token exists.
 *
 * The bridge accepts a *missing* token. It does not accept a token that is not
 * configured: that request used to be 401, and admitting it would make an
 * operator-only bearer look like an anonymous caller.
 */
export function unmappedBearer(config: SubstrateConfig, authorization: string | null): boolean {
	if (config.tokens.size === 0) return false;
	const token = bearer(authorization);
	return token !== null && configuredMatch(config.tokens.keys(), token) === undefined;
}

/**
 * Whether a presented token carries reviewer authority.
 *
 * Fail-closed by construction: a missing token, an empty one and an unknown one
 * are the same answer, and with no reviewer tokens configured the answer is always
 * no. Never logs the token — a rejected credential in a log is still a credential
 * in a log.
 */
export function isReviewToken(config: SubstrateConfig, token: string | undefined): boolean {
	if (typeof token !== "string") return false;
	const trimmed = token.trim();
	return trimmed.length > 0 && configuredMatch(config.memoryReviewTokens, trimmed) !== undefined;
}

/** The boot warning for an operator token that names no surface; exported so tests key on it, not its wording. */
export const STRANDED_OPERATOR_TOKEN_WARNING =
	"an operator token is not also a SUBSTRATE_TOKEN_* surface token, so it cannot authenticate at all; " +
	"operator authority is an attribute of a surface token";

/** The boot warning for operator tokens with no surface tokens at all; exported so tests key on it, not its wording. */
export const ANONYMOUS_OPERATOR_TOKEN_WARNING =
	"operator tokens are set but no SUBSTRATE_TOKEN_* surface token is, so every caller is accepted " +
	"unauthenticated and attributed by its own payload. The operator tokens do work — they gate a forced " +
	"release — but nothing else is gated at all.";

/**
 * The boot warning for an operator entry with whitespace inside it (F-43); exported so tests key on it, not its wording.
 * Such an entry grants `force` to none of its parts, and replacing the whitespace with commas grants each part `force`:
 * a privilege expansion that needs the owner's approval under the FR-23 census in `docs/coordination.md`.
 */
export const WHITESPACE_OPERATOR_ENTRY_WARNING =
	"SUBSTRATE_OPERATOR_TOKENS holds an entry with whitespace inside it; it is one entry and grants `force` to none of " +
	"its parts. Do not replace the whitespace with commas to fix it: that grants `force` to each part, which needs the " +
	"repository owner's approval under the FR-23 census in docs/coordination.md. Until then, remove the entry or leave it.";

/**
 * Configuration that will not do what the operator intended, reported at boot.
 *
 * A warning has to say what is *actually* true of the running deployment, or it
 * costs more than it saves: an operator reading the wrong reason fixes the wrong
 * thing, and here the two reasons lead in opposite directions — one says add a
 * surface token, the other says you have no authentication at all.
 *
 * With surface tokens configured, a token listed only as an operator's can never
 * authenticate: the HTTP surface requires a token that names a surface, so it
 * would look configured and silently do nothing.
 *
 * With no surface tokens at all, the opposite holds. `allowAnonymous` lets every
 * caller in unauthenticated, and `isOperator` still honours the operator token —
 * so it does work, and it is the only thing gating anything.
 */
export function configWarnings(config: SubstrateConfig): string[] {
	const warnings: string[] = [];
	// Before the operator-tokens early return: an invalid library must be heard on every deployment.
	// Named by key, never by value: the warning goes to a log.
	if (config.skills.problem) {
		warnings.push(`skill proposals are refused until the skills library is fixed: ${config.skills.problem}`);
	}
	// Before the early return too: a refused RPC URL stops anchoring and verify on every deployment.
	if (config.solana.problem) {
		warnings.push(`anchoring and the verify read-back are refused until SOLANA_RPC_URL is fixed: ${config.solana.problem}`);
	}
	if (config.evmAnchor !== null && config.evmAnchor.problem !== null) {
		warnings.push(`chain B anchoring is not used until its configuration is fixed: ${config.evmAnchor.problem}`);
	}
	if (config.zkProof !== null && config.zkProof.problem !== null) {
		warnings.push(`zk proofs are not used until their configuration is fixed: ${config.zkProof.problem}`);
	}
	if (config.soonAnchor !== null && config.soonAnchor.problem !== null) {
		warnings.push(`the SOON witness is not used until its configuration is fixed: ${config.soonAnchor.problem}`);
	}
	// Named by variable, rule and field path only: the value never reaches the log.
	if (config.solana.signerSetProblem !== null) {
		warnings.push(`checkpoint_verify and memory_verify answer unverified until SUBSTRATE_ANCHOR_SIGNER_SET is fixed: ${config.solana.signerSetProblem}`);
	}
	if (config.docsBackendRejected !== null) {
		warnings.push(`SUBSTRATE_DOCS_BACKEND "${config.docsBackendRejected}" is not a docs plane; docs serve ${config.docsBackend}`);
	}
	// Named by key only, never by value: the warning goes to a log.
	if (config.lightragQueryModeRejected) {
		warnings.push("SUBSTRATE_LIGHTRAG_QUERY_MODE is not one of naive, local, global, hybrid or mix; LightRAG queries use hybrid");
	}
	// Named by variable and value only, never a credential; before the early return, as the skills warning is.
	if (config.agentSkillsRootRejected !== null) {
		warnings.push(
			`SUBSTRATE_AGENT_SKILLS_ROOT=${JSON.stringify(config.agentSkillsRootRejected)} is not an absolute path; ` +
				"agent-skills is not refreshed from a checkout, and its merge-trigger is a noop",
		);
	}

	// Named by variable, never by token: the warning goes to a log. Such a token still
	// authenticates; enforcing the floor now would refuse tokens already deployed, so it
	// waits for rotation.
	const short = new Set<Surface>();
	for (const [token, surface] of config.tokens) if (token.length < MIN_TOKEN_LENGTH) short.add(surface);
	for (const surface of short) {
		warnings.push(
			`${tokenEnvName(surface)} holds a token shorter than ${MIN_TOKEN_LENGTH} characters; it still authenticates, ` +
				"but rotate it to a longer one",
		);
	}
	for (const surface of config.operatorScopes.keys()) {
		if (!operatorSurfaces(config).has(surface as Surface)) {
			warnings.push(
				`SUBSTRATE_OPERATOR_SCOPES scopes ${surface}, which is not an operator surface; the scope does nothing ` +
					"until that surface's token is also listed in SUBSTRATE_OPERATOR_TOKENS.",
			);
		}
	}

	if (config.operatorTokens.size === 0) return warnings;

	// Before the anonymous early return, so every deployment hears it. Named by variable, never by token.
	if ([...config.operatorTokens].some((token) => /\s/.test(token))) {
		warnings.push(WHITESPACE_OPERATOR_ENTRY_WARNING);
	}

	if (config.allowAnonymous && config.tokens.size === 0) {
		warnings.push(ANONYMOUS_OPERATOR_TOKEN_WARNING);
		return warnings;
	}

	if ([...config.operatorTokens].some((token) => !config.tokens.has(token))) {
		warnings.push(STRANDED_OPERATOR_TOKEN_WARNING);
	}

	// Named by surface, never by token: the warning goes to a log.
	const swarmOperators = [...config.operatorTokens].map((token) => config.tokens.get(token)).filter(isSwarmSurface);
	if (swarmOperators.length > 0) {
		warnings.push(
			`SUBSTRATE_OPERATOR_TOKENS lists the token of ${swarmOperators.join(", ")}; a swarm surface is never an ` +
				"operator, so it is refused `force` like any other agent. Remove it from the list.",
		);
	}
	// Named by surface, never by token: the warning goes to a log.
	if ([...config.operatorTokens].some((token) => config.tokens.get(token) === "substrate")) {
		warnings.push(
			"SUBSTRATE_OPERATOR_TOKENS lists the token of substrate; the host-job surface is never an " +
				"operator, so it is refused `force` like any other agent. Remove it from the list.",
		);
	}
	return warnings;
}

/**
 * Swarm surfaces — and the `substrate` host-job surface — that have no token, reported at boot.
 *
 * Only a deployment that has authentication is told: a bare local run (no
 * `SUBSTRATE_TOKEN_*` at all) accepts every caller anonymously, and a warning there
 * would be noise about a setup that is working as intended. Once any token is set, an
 * agent without its own cannot authenticate — the server answers it 401 rather than
 * accepting it anonymously — so a missing one is a swarm seat that will be locked out
 * and the operator should hear about it at boot, not from the first failed run.
 * The same holds for `substrate`: without `SUBSTRATE_TOKEN_SUBSTRATE` no host job
 * (anchor, skills-sync, dispatcher) can authenticate.
 *
 * Separate from `configWarnings` because it describes an absence the operator may have
 * chosen (a deployment that does not run the swarm), not a configuration that
 * contradicts itself. One message per gap, naming every variable, so the list is one grep.
 */
export function swarmTokenWarnings(config: SubstrateConfig): string[] {
	if (config.allowAnonymous) return [];
	const held = new Set(config.tokens.values());
	const warnings: string[] = [];
	const missing = SWARM_SURFACES.filter((surface) => !held.has(surface));
	if (missing.length > 0) {
		warnings.push(
			`no token for ${missing.length} swarm surface${missing.length === 1 ? "" : "s"} ` +
				`(${missing.map(tokenEnvName).join(", ")}); a swarm agent without its own token is refused with 401, ` +
				"not accepted anonymously",
		);
	}
	if (!held.has("substrate")) {
		warnings.push(
			`no token for the substrate surface (${tokenEnvName("substrate")}); a host job without its own token ` +
				"is refused with 401, not accepted anonymously",
		);
	}
	return warnings;
}

/**
 * Desktop allowlist and directory problems, reported at boot.
 *
 * A sibling of `configWarnings`, not part of it: `configWarnings` returns
 * early without operator tokens, and an empty allowlist is the fail-closed
 * default (nobody may call `desktop_run`), not a misconfiguration — so an
 * empty or fully valid allowlist warns nothing. A dropped allowlist name or a
 * relative directory is an operator typo that silently narrows or misplaces
 * the gate, and the operator should hear about it at boot.
 *
 * Named by surface, never by token: the warning goes to a log.
 */
export function desktopConfigWarnings(config: SubstrateConfig): string[] {
	const warnings: string[] = [];
	if (config.desktopIgnored.length > 0) {
		warnings.push(
			`SUBSTRATE_DESKTOP_SURFACES names unknown surface${config.desktopIgnored.length === 1 ? "" : "s"} ` +
				`(${config.desktopIgnored.join(", ")}); ${config.desktopIgnored.length === 1 ? "it was" : "they were"} dropped, ` +
				"so nobody on those names may call desktop_run",
		);
	}
	if (config.desktopDirRejected !== null) {
		warnings.push(
			`SUBSTRATE_DESKTOP_DIR (${config.desktopDirRejected}) is not absolute; ` +
				`using the default ${DEFAULT_DESKTOP_DIR}`,
		);
	}
	return warnings;
}

// uplift-2 R3
/** `memory_search`'s recall leg: shorter than the tool's own budget, so a slow plane never holds a search past it. */
export const DEFAULT_SEARCH_RECALL_BUDGET_MS = 1500;
/** The retain POST bound, the plane client's own default made a config field. */
export const DEFAULT_RETAIN_TIMEOUT_MS = 8000;

/** A positive decimal integer, or the fallback: a typo must never crash-loop the service or zero a budget. */
function positiveIntOr(raw: string | undefined, fallback: number): number {
	const trimmed = raw?.trim() ?? "";
	if (!/^\d+$/.test(trimmed)) return fallback;
	const value = Number(trimmed);
	return value > 0 ? value : fallback;
}


/**
 * Hindsight routing keys that do not do what their presence suggests,
 * reported at boot (uplift-2 R3). A sibling of `desktopConfigWarnings`, not
 * part of `configWarnings` (which returns early without operator tokens).
 *
 * `HINDSIGHT_BANK` is the single-bank shape of the acc30a8 stub: nothing reads
 * it, so an operator who set it believes recall is configured when it is
 * not. A URL with no `HINDSIGHT_BANKS` is valid — recall reads the caller's
 * own bank only — but it is usually not what was meant for a fan-out.
 * Named by key, never by value: the warnings go to a log.
 */
export function hindsightConfigWarnings(config: SubstrateConfig): string[] {
	const warnings: string[] = [];
	if (config.hindsightEnv.legacyBankSet) {
		// The sentence lives in legacy-env.ts so the runtime doctor prints the same one.
		for (const key of LEGACY_ENV_KEYS) if (key.name === "HINDSIGHT_BANK") warnings.push(key.hint);
	}
	if (config.hindsightEnv.urlSet && !config.hindsightEnv.banksSet) {
		warnings.push("HINDSIGHT_URL is set but HINDSIGHT_BANKS is empty, so recall reads the caller's own bank only; list the sub-* banks to fan out");
	}
	return warnings;
}

/** The most mental models the weekly refresh names, across every bank. */
export const MAX_MENTAL_MODELS = 20;

/** A mental model the weekly refresh names: the bank it lives in, and its id. */
export interface MentalModelRef {
	bank: string;
	id: string;
}

/** `HINDSIGHT_MENTAL_MODELS` as the refresh reads it. Fail-open: a dropped entry is named in `warnings`, and the rest still apply. */
export interface MentalModelSettings {
	models: MentalModelRef[];
	/** What the parse dropped, for the boot warning. Entries are named by position, never by value. */
	warnings: string[];
}

const MENTAL_MODEL_ID = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * Parse `HINDSIGHT_MENTAL_MODELS`: `<bank>=<id>[,<id>...]` entries separated by `;`.
 * A bank must be one of `HINDSIGHT_BANKS`, and every id must match `MENTAL_MODEL_ID`.
 * An entry that breaks either rule is dropped with a warning, and the valid entries
 * still apply. A repeated model, and any model past `MAX_MENTAL_MODELS`, is dropped
 * the same way. Unset names nothing. Never throws.
 */
export function loadMentalModelConfig(env: Record<string, string | undefined>): MentalModelSettings {
	const models: MentalModelRef[] = [];
	const warnings: string[] = [];
	const raw = env.HINDSIGHT_MENTAL_MODELS?.trim() ?? "";
	if (raw === "") return { models, warnings };
	const banks = new Set(hindsightBanksFromEnv(env) ?? []);
	const seen = new Set<string>();
	for (const [index, segment] of raw.split(";").entries()) {
		const entry = segment.trim();
		if (entry === "") continue;
		const at = `entry ${index + 1}`;
		const eq = entry.indexOf("=");
		const bank = eq < 0 ? "" : entry.slice(0, eq).trim();
		const ids = eq < 0 ? [] : entry.slice(eq + 1).split(",").map((id) => id.trim());
		if (bank === "" || ids.some((id) => !MENTAL_MODEL_ID.test(id))) {
			warnings.push(`HINDSIGHT_MENTAL_MODELS ${at} is not <bank>=<id>[,<id>...] with ids of [A-Za-z0-9_-] up to 80 characters, so it is dropped`);
			continue;
		}
		if (!banks.has(bank)) {
			warnings.push(`HINDSIGHT_MENTAL_MODELS ${at} names a bank that is not in HINDSIGHT_BANKS, so it is dropped`);
			continue;
		}
		for (const id of ids) {
			const key = JSON.stringify([bank, id]);
			if (seen.has(key)) {
				warnings.push(`HINDSIGHT_MENTAL_MODELS ${at} repeats a model already named, so the repeat is dropped`);
				continue;
			}
			if (models.length >= MAX_MENTAL_MODELS) {
				warnings.push(`HINDSIGHT_MENTAL_MODELS ${at} names a model past the ${MAX_MENTAL_MODELS} allowed, so it is dropped`);
				continue;
			}
			seen.add(key);
			models.push({ bank, id });
		}
	}
	return { models, warnings };
}
