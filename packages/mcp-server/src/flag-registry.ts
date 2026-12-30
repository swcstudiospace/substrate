/**
 * The typed registry of every environment variable read by TypeScript under
 * `packages/` and `scripts/` (uplift-5 U5-7). SCOPE: the Python dispatcher
 * (`packages/dispatcher`) and the infra shell (`infra/vps/*.sh`) are NOT
 * covered; their variables (for example `SUBSTRATE_DISPATCH_MODEL`,
 * `SUBSTRATE_HOST_URL`, `SUBSTRATE_HEALTH_TIMEOUT`) have no row here. The
 * scanner's other blind spots are listed in `flag-registry-scan.ts`.
 *
 * Why it exists: about twenty policies ship in `shadow`, `report`, `off` or
 * unset, and nothing told an operator WHEN a flip is safe; and the names code
 * reads had drifted from `.env.example` (`SUBSTRATE_APPROVAL_*`,
 * `SUBSTRATE_BURN_COST_USD_PER_HOUR`, `SUBSTRATE_DOCS_TIMEOUT_MS`, … were read
 * and written down nowhere). This table is the one source for the names, their
 * kinds, defaults and ranges, and for the promotion evidence the advisor
 * (`scripts/promote-advisor.ts`) judges. `scripts/config-reference.ts` renders
 * it to `docs/config-reference.md`; `flag-registry.test.ts` fails when code
 * reads a name that has no row here (`flag-registry-scan.ts`) or when a row
 * marked `documented` is missing from `.env.example`.
 *
 * What it is NOT: it does not drive `loadConfig`. `config.ts` is a set of
 * bespoke parsers with distinct fallbacks (admission, ledger, Hindsight,
 * metrics history); rewriting them to read this table would be a behaviour
 * change for a documentation benefit. The rows describe the readers; the lock
 * test is what keeps the two honest. A row therefore never changes behaviour.
 *
 * Where it lives: inside `packages/mcp-server/src` because it names
 * `GREPTIME_*` and `HINDSIGHT_*` variables, which the store lock allows only
 * here (`legacy-env.ts` is the precedent). Scripts import it; they never spell
 * those names.
 *
 * Adding a flag: add ONE object literal to `FLAGS` (or one family to
 * `FLAG_FAMILIES` when the code composes the name at run time). A policy flag
 * also carries `policy`, whose `evidence` thresholds are PROPOSALS: inferences
 * from the uplift-5 recon, not measured SLOs. They are starting points for the
 * operator to accept or change, and the advisor prints them as proposed.
 *
 * Side-effect-free: imports only constants.
 */
import { ADMISSION_CLASSES } from "@substrate/observability";
import type { EnvRead } from "./flag-registry-scan.ts";
import { ANONYMOUS_SURFACE, SURFACES } from "./types.ts";

export type FlagKind = "mode" | "toggle" | "number" | "path" | "list" | "secret-ref" | "string";

/** One data plane or owner; the reference document has one table per entry, in this order. */
export const FLAG_PLANES = [
	"identity",
	"server",
	"ledger",
	"index",
	"cache",
	"brief",
	"recall",
	"memory",
	"docs",
	"warehouse",
	"admission",
	"observability",
	"vps",
	"host",
	"clients",
	"harness",
] as const;
export type FlagPlane = (typeof FLAG_PLANES)[number];

export const FLAG_PLANE_TITLES: Readonly<Record<FlagPlane, string>> = {
	identity: "Identity, tokens and memory governance",
	server: "Server, trackers and desktop",
	ledger: "Event ledger (GreptimeDB) and anchors",
	index: "Index (Postgres) and memory lifetime",
	cache: "Cache (loopback redis)",
	brief: "Brief and recall-in-the-brief",
	recall: "Recall plane (Hindsight)",
	memory: "Memory plane (claude-mem hosted cloud)",
	docs: "Docs plane (LightRAG)",
	warehouse: "Warehouse (Databend derived warehouse)",
	admission: "Admission budgets and circuit breakers",
	observability: "Observability, SLOs and metrics history",
	vps: "VPS runtime, doctor and disk guardrails",
	host: "Substrate host (VM sandboxes)",
	clients: "CLI, collectors and projectors",
	harness: "Smoke, rehearsal and test harness",
};

export type Comparator = "<=" | ">=" | "<" | ">" | "==";

/** A set of points of one history series: those whose closed label value is in `labels` (all of them when omitted). */
export interface SeriesTerm {
	series: string;
	labels?: readonly string[];
}

/** `share`: sum of the numerator's values over sum of the denominator's values (the whole numerator series when there is no denominator). `ratio`: sum of the numerator's values over the sum of the denominator's sample counts. `max`: worst value. `sum`: total value. */
export type EvidenceStat = "share" | "ratio" | "max" | "sum";

/**
 * The extended series that proves EXTENDED sampling covered a window: a gauge the extended sampler writes in
 * every interval (the retain outbox depth is set at boot and never absent), so a row exists whether or not the
 * interval had any traffic. A criterion over an extended series treats a missing counter row as zero only if this
 * series spans the window without a long gap; core series cannot prove it, because extended history starts when
 * `SUBSTRATE_METRICS_HISTORY_SERIES=extended` was enabled and the series before that are absent, not zero.
 */
export const EXTENDED_COVERAGE_SERIES = "hindsight.outbox_size";

/**
 * One promotion criterion, judged from `GET /slo/history`. `proposed` is the
 * literal `true`: every threshold here is a proposal, never a measured SLO.
 */
export interface Evidence {
	/** Short row name in the advisor report. */
	id: string;
	stat: EvidenceStat;
	numerator: SeriesTerm;
	/** For `share`: the points the share is of (the whole numerator series when omitted). For `ratio`: required, a series whose sample counts divide the numerator. */
	denominator?: SeriesTerm;
	comparator: Comparator;
	threshold: number;
	/** How the number prints: `share` as a percentage, the rest as a plain number with the unit. */
	unit: "share" | "ms" | "bytes" | "bytes/brief" | "count";
	/** Denominator sum (share, ratio) or observation count (max, sum) the judgement needs before it is made. */
	minSamples: number;
	/** The `/slo/history` window asked for, `<n><m|h|d>`. */
	window: string;
	/** `extended` series exist only with `SUBSTRATE_METRICS_HISTORY_SERIES=extended`; without it the criterion is series-unavailable. */
	needs: "core" | "extended";
	rationale: string;
	/** One short caveat the advisor prints on the criterion's line and the runbook table carries (for example that the measured number is a bound). */
	note?: string;
	proposed: true;
}

export interface PolicySpec {
	/** The value that preserves today's behaviour or only reports. */
	safe: string;
	/** The value that makes the policy bite. */
	enforcing: string;
	/** The one-line operator step. Code never performs it. */
	step: string;
	rollback: string;
	/** Judged by the advisor; empty for a flag whose evidence is not in the history. */
	evidence: readonly Evidence[];
	/** Where to look when `evidence` is empty. */
	manual?: string;
}

export interface FlagSpec {
	name: string;
	kind: FlagKind;
	plane: FlagPlane;
	/** The value the code uses when the variable is unset or invalid; `none` when there is no default. */
	default: string;
	/** Accepted values or range; empty when free-form. */
	allowed: string;
	/** What an unset variable means, in one sentence. */
	unset: string;
	/** The owning reader, repo-relative without `packages/` and `src/`. Descriptive: the lock test checks the name is read somewhere. */
	readBy: string;
	/** Whether `.env.example` carries a `NAME=` line (live or commented). The lock test enforces it. */
	documented: boolean;
	/** `unread`: written down but no code reads it today. `legacy`: read only to warn. `shell`: read only by the infra shell file `readBy` names, which the TypeScript scan does not cover. */
	status?: "active" | "unread" | "legacy" | "shell";
	/** A doc that describes it, repo-relative. The lock test checks the file exists. */
	doc?: string;
	policy?: PolicySpec;
}

/** A group of names the code composes at run time. The scan finds only the prefix, so the family names it. */
export interface FlagFamily {
	/** Display form, e.g. `SUBSTRATE_TOKEN_<SURFACE>`. */
	pattern: string;
	/** The template prefix the scan reports. */
	prefix: string;
	kind: FlagKind;
	plane: FlagPlane;
	default: string;
	allowed: string;
	unset: string;
	readBy: string;
	/** Every concrete name the family can read. */
	members: readonly string[];
	/** The members `.env.example` must carry. */
	documentedMembers: readonly string[];
	doc?: string;
}

const spelled = (surface: string): string => surface.toUpperCase().replace(/-/g, "_");

// The anonymous surface is the caller with no token (ADR 0036), so it has no token and no fabric mode to name.
const TOKENED_SURFACE_NAMES: readonly string[] = SURFACES.filter((surface) => surface !== ANONYMOUS_SURFACE);
const TOKEN_NAMES: readonly string[] = TOKENED_SURFACE_NAMES.map((surface) => `SUBSTRATE_TOKEN_${spelled(surface)}`);
const FABRIC_MODE_NAMES: readonly string[] = TOKENED_SURFACE_NAMES.map((surface) => `SUBSTRATE_FABRIC_MODE_${spelled(surface)}`);
const CLASS_BUDGET_NAMES: readonly string[] = ADMISSION_CLASSES.flatMap((klass) => [`SUBSTRATE_BUDGET_${klass.toUpperCase()}_RPS`, `SUBSTRATE_BUDGET_${klass.toUpperCase()}_BURST`]);
const SURFACE_BUDGET_NAMES: readonly string[] = TOKENED_SURFACE_NAMES.flatMap((surface) =>
	ADMISSION_CLASSES.flatMap((klass) => [`SUBSTRATE_BUDGET_${spelled(surface)}_${klass.toUpperCase()}_RPS`, `SUBSTRATE_BUDGET_${spelled(surface)}_${klass.toUpperCase()}_BURST`]),
);
const CLASS_BREAKER_NAMES: readonly string[] = ADMISSION_CLASSES.map((klass) => `SUBSTRATE_BUDGET_${klass.toUpperCase()}_BREAKER`);

export const FLAG_FAMILIES: readonly FlagFamily[] = [
	{
		pattern: "SUBSTRATE_TOKEN_<SURFACE>",
		prefix: "SUBSTRATE_TOKEN_",
		kind: "secret-ref",
		plane: "identity",
		default: "none",
		allowed: "comma or space separated bearer tokens, 16 characters or more",
		unset: "that surface has no token; with no surface token at all the server accepts untokened callers",
		readBy: "mcp-server/config.ts",
		members: TOKEN_NAMES,
		documentedMembers: TOKEN_NAMES,
		doc: "docs/swarm-workspace.md",
	},
	{
		pattern: "SUBSTRATE_FABRIC_MODE_<SURFACE>",
		prefix: "SUBSTRATE_FABRIC_MODE_",
		kind: "mode",
		plane: "identity",
		default: "off",
		allowed: "off | shadow | dual | enforce",
		unset: "off: the surface authenticates by its legacy token only and the fabric branch does not engage for it; any engaged mode requires SUBSTRATE_FABRIC_ROOT_FINGERPRINT and refuses the boot without it",
		readBy: "mcp-server/config.ts, mcp-server/fabric-auth.ts",
		members: FABRIC_MODE_NAMES,
		documentedMembers: [],
		doc: "docs/identity-fabric.md",
	},
	{
		pattern: "SUBSTRATE_BUDGET_<CLASS>_RPS | _BURST",
		prefix: "SUBSTRATE_BUDGET_",
		kind: "number",
		plane: "admission",
		default: "read 20/40, write 10/20, coordination 30/60 (rps/burst)",
		allowed: "positive number (rps) or positive integer (burst)",
		unset: "the class default; per-surface SUBSTRATE_BUDGET_<SURFACE>_<CLASS>_RPS | _BURST override a half and the half left out is the class value",
		readBy: "mcp-server/config.ts",
		members: [...CLASS_BUDGET_NAMES, ...SURFACE_BUDGET_NAMES],
		documentedMembers: CLASS_BUDGET_NAMES,
		doc: "docs/observability.md",
	},
	{
		pattern: "SUBSTRATE_BUDGET_<CLASS>_BREAKER",
		prefix: "SUBSTRATE_BUDGET_",
		kind: "mode",
		plane: "admission",
		default: "fail-open",
		allowed: "fail-open | fail-closed",
		unset: "fail-open: unset or blank, an open cache breaker admits the request and counts a bypass, as before; fail-closed refuses it with 503 in enforce and, in shadow, admits it and counts a bypass; any other value refuses to boot (SUBSTRATE_BUDGETS keeps its older fallback to shadow)",
		readBy: "mcp-server/config.ts",
		members: CLASS_BREAKER_NAMES,
		documentedMembers: CLASS_BREAKER_NAMES,
		doc: "docs/observability.md",
	},
	{
		pattern: "SUBSTRATE_REHEARSAL_<NAME>",
		prefix: "SUBSTRATE_REHEARSAL_",
		kind: "string",
		plane: "harness",
		default: "none",
		allowed: "harness-owned",
		unset: "the rehearsal harness refuses to start the dependent smoke",
		readBy: "scripts/rehearsal.ts",
		// The scratch ledger image name is composed in rehearsal.ts so that file never holds the ledger-key substring the store lock scans for.
		members: ["SUBSTRATE_REHEARSAL_GREPTIME_IMAGE"],
		documentedMembers: [],
		doc: "docs/rehearsal.md",
	},
];

/**
 * Names the code touches that are not Agent Substrate configuration, each with
 * the reason. A trailing `_` exempts a template prefix. The lock test accepts a
 * read of any of these without a registry row; nothing else gets that.
 */
export const REGISTRY_EXEMPT: readonly { name: string; reason: string }[] = [
	{ name: "HOME", reason: "platform variable; the code only reads it to build default paths" },
	{ name: "PATH", reason: "platform variable passed through to child processes" },
	{ name: "PYTHONPATH", reason: "platform variable the Lane A harness extends for the dispatcher child" },
	{ name: "PGSERVICE", reason: "libpq's own variable; the endpoint policy only reads it to refuse a service file that hides an authoritative store's peer" },
	{ name: "PGSERVICEFILE", reason: "libpq's own variable; read beside PGSERVICE for the same refusal" },
	{ name: "XDG_RUNTIME_DIR", reason: "platform variable naming the per-user runtime directory" },
	{ name: "CLAUDE_MEM_DATA_DIR", reason: "claude-mem's own variable naming its data folder" },
	{ name: "CLAUDE_MEM_WORKER_PORT", reason: "a key in claude-mem's own settings file, not an environment variable of ours" },
	{ name: "XDG_STATE_HOME", reason: "platform variable naming the per-user state directory; the doc watch only reads it to build its default mirror and spool directories" },
	{ name: "NOTIFY_SOCKET", reason: "set by systemd for a Type=notify unit; read by the watchdog, never configured" },
	{ name: "INVOCATION_ID", reason: "set by systemd for every service invocation; the OpenWiki ingest reads it only to record whether a run was the service or a manual invocation in its publication log, never configured" },
	{ name: "WATCHDOG_USEC", reason: "set by systemd from WatchdogSec; never configured" },
	{ name: "WATCHDOG_PID", reason: "set by systemd; never configured" },
	{ name: "CLAUDE_ENV_FILE", reason: "set by the Claude Code harness for its hooks; the session-start hook appends the trace export to it" },
	{ name: "GROK_HOOK_EVENT", reason: "set by Grok Build for its hooks; read only to label a capture as grok-build's" },
	{ name: "TRACEPARENT", reason: "the W3C trace context a parent process passes down; never configured" },
	{ name: "SERVICE_RESULT", reason: "set by systemd on OnFailure units; read by substrate-alert, never configured" },
	{ name: "MONITOR_SERVICE_RESULT", reason: "set by systemd for the monitor unit; never configured" },
	{ name: "DOCKER_HOST", reason: "the docker client's own variable; the rehearsal harness refuses a remote value rather than configuring it" },
	{ name: "DOCKER_CONTEXT", reason: "the docker client's own variable; refused when it is not the local context" },
	{ name: "DOCKER_CONFIG", reason: "the docker client's own variable, passed through to the scratch stack" },
	{ name: "GIT_OPTIONAL_LOCKS", reason: "written into a child git environment, never read" },
	{ name: "HERDR_", reason: "prefix scrubbed from the child environment by the Lane B proof; the harness deletes these, it reads none" },
	{ name: "SUBSTRATE_DASHBOARD_URL", reason: "Grafana-side variable the dashboards generator names in its provisioning example; Grafana reads it, no substrate process does" },
	{ name: "SUBSTRATE_DASHBOARD_BEARER", reason: "Grafana-side variable the dashboards generator names in its provisioning example; Grafana reads it, no substrate process does" },
];

/**
 * Every environment variable the code reads. Sorted by plane, then name; the
 * order is the document's order.
 */
export const FLAGS: readonly FlagSpec[] = [
	// ── identity ──────────────────────────────────────────────────────────────
	{ name: "SUBSTRATE_ALLOW_ANONYMOUS", kind: "toggle", plane: "identity", default: "none", allowed: "1 | true | yes | 0 | false | no (case-insensitive; anything else is unset)", unset: "untokened callers are accepted only while no surface token is configured; 1 keeps them alongside tokens, 0 requires a bearer", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_OPERATOR_TOKENS", kind: "secret-ref", plane: "identity", default: "none", allowed: "comma separated tokens", unset: "no operator authority; each must also be a surface token", readBy: "mcp-server/config.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_OPERATOR_SCOPES", kind: "string", plane: "identity", default: "(unset)", allowed: "surface=op1,op2 entries separated by ; — an operator surface named here holds operator authority only for the listed operations", unset: "every operator surface holds authority for all operations", readBy: "packages/mcp-server/src/config.ts (readOperatorScopes)", documented: true, doc: "docs/corpus-surface.md" },
	{ name: "SUBSTRATE_FABRIC_ROOT_FINGERPRINT", kind: "string", plane: "identity", default: "none", allowed: "64 hex characters (the SHA-256 fingerprint of the fabric root public key)", unset: "no fabric mode may engage; engaging one without the pin refuses the boot (fail closed)", readBy: "mcp-server/config.ts", documented: true, doc: "docs/identity-fabric.md" },
	{ name: "SUBSTRATE_FABRIC_URL", kind: "string", plane: "identity", default: "http://127.0.0.1:7460", allowed: "a URL (the fabricd base)", unset: "the loopback default: fabricd on this host", readBy: "mcp-server/config.ts", documented: true, doc: "docs/identity-fabric.md" },
	{ name: "SUBSTRATE_FABRIC_OPERATOR_OPS", kind: "string", plane: "identity", default: "none", allowed: "comma separated operation names", unset: "no fabric caller is an operator, whatever its credential grants", readBy: "mcp-server/config.ts, mcp-server/fabric-auth.ts", documented: true, doc: "docs/identity-fabric.md" },
	{ name: "SUBSTRATE_MEMORY_REVIEW_TOKENS", kind: "secret-ref", plane: "identity", default: "none", allowed: "comma or space separated, 16+ characters", unset: "global memories, human-confirmed trust and quarantine release stay closed", readBy: "mcp-server/config.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_MEMORY_GRANTS", kind: "string", plane: "identity", default: "none", allowed: "JSON array of grants", unset: "only the default-deny RBAC policy; malformed entries are dropped with a warning", readBy: "mcp-server/config.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_MEMORY_SCOPE_REGISTRY", kind: "string", plane: "identity", default: "none", allowed: "JSON object mapping each canonical memory scope to {kind: programme|repo|agent, owner: surface, bank?: sub-* bank}", unset: "no memory scope is registered, so memory tenancy governs nothing and every scope keeps today's behaviour; set, a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/memory-scope.ts", documented: false, doc: "docs/memory-governance.md" },
	// phase-F1:begin
	{ name: "SUBSTRATE_PRESENCE", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: presence_publish and presence_who answer presence.disabled and store nothing", readBy: "mcp-server/config.ts, mcp-server/presence.ts", documented: false, doc: "docs/presence.md" },
	{ name: "PRESENCE_NATS_URL", kind: "string", plane: "identity", default: "none", allowed: "nats:// or tls:// URL with a host", unset: "the presence publisher resolves no endpoint and publishes nothing (there is no shared-env-file fallback: the unit supplies this value through its own env file, /etc/substrate/substrate-presence.env)", readBy: "mcp-server/spacetime-presence-events.ts", documented: false },
	{ name: "MINIO_ENDPOINT", kind: "string", plane: "identity", default: "http://127.0.0.1:19000", allowed: "an http(s) URL (plaintext http only for loopback hosts)", unset: "the loopback default: the estate MinIO server on this host", readBy: "mcp-server/minio-evidence.ts", documented: false },
	{ name: "MINIO_ACCESS_KEY", kind: "string", plane: "identity", default: "none", allowed: "the dedicated bucket-scoped MinIO principal's access key id", unset: "the pair refuses to run: no credential, no operations (there is no fallback to any other credential source; the pair's own env file, /etc/substrate/substrate-minio.env, supplies this value)", readBy: "mcp-server/minio-evidence.ts", documented: false },
	{ name: "MINIO_SECRET_KEY", kind: "secret-ref", plane: "identity", default: "none", allowed: "the dedicated bucket-scoped MinIO principal's secret key", unset: "the pair refuses to run: no credential, no operations (supplied only through the pair's own env file, /etc/substrate/substrate-minio.env)", readBy: "mcp-server/minio-evidence.ts", documented: false },
	{ name: "MINIO_NATS_URL", kind: "string", plane: "identity", default: "none", allowed: "nats:// or tls:// URL with a host", unset: "the pair resolves no endpoint and emits no events: operations still run and their results record the event as unemitted (there is no shared-env-file fallback: the pair's own env file, /etc/substrate/substrate-minio.env, supplies this value)", readBy: "mcp-server/minio-evidence-events.ts", documented: false },
	{ name: "PRESENCE_EVENTS", kind: "toggle", plane: "identity", default: "on", allowed: "0 (anything else, including unset, leaves emission on)", unset: "on: presence transitions publish to the continuum plane with PUBACK required; 0: emission is off and publishes answer a synthetic ack while mirroring continues", readBy: "mcp-server/spacetime-presence-run.ts", documented: false },
	{ name: "PRESENCE_SPACETIME_BIN", kind: "path", plane: "identity", default: "$HOME/.local/bin/spacetime", allowed: "absolute path of a spacetime CLI binary", unset: "the default path under the service user's home", readBy: "mcp-server/spacetime-presence-run.ts", documented: false },
	{ name: "PRESENCE_SPACETIME_DB", kind: "string", plane: "identity", default: "substrate-control-plane", allowed: "a SpacetimeDB database name", unset: "the default: the substrate-control-plane module whose cp_session table the mirror writes", readBy: "mcp-server/spacetime-presence-run.ts", documented: false },
	{ name: "PRESENCE_SPACETIME_SERVER", kind: "string", plane: "identity", default: "none", allowed: "a spacetime CLI server selector, passed as -s", unset: "the CLI's own configured default server", readBy: "mcp-server/spacetime-presence-run.ts", documented: false },
	{ name: "PRESENCE_STATE_DIR", kind: "path", plane: "identity", default: "/var/lib/substrate-presence", allowed: "absolute directory path", unset: "the default; the systemd unit sets it to its StateDirectory", readBy: "mcp-server/spacetime-presence-run.ts", documented: false },
	{ name: "PRESENCE_INTERVAL_MS", kind: "number", plane: "identity", default: "60000", allowed: "integer >= 1000 (anything else falls back to the default)", unset: "60000: one mirror cycle a minute", readBy: "mcp-server/spacetime-presence-run.ts", documented: false },
	{ name: "PRESENCE_SUBSCRIBE_INTERVAL_MS", kind: "number", plane: "identity", default: "5000", allowed: "integer >= 1000 (anything else falls back to the default)", unset: "5000: the subscriber demo polls cp_session every five seconds", readBy: "mcp-server/spacetime-presence-subscribe.ts", documented: false },
	{ name: "SUBSTRATE_PRESENCE_TTL_S", kind: "number", plane: "identity", default: "900", allowed: "30..86400 seconds (clamped; a bad value falls back to the default)", unset: "900 s: a published focus expires 15 minutes after its last publish", readBy: "mcp-server/config.ts, mcp-server/presence.ts", documented: false, doc: "docs/presence.md" },
	{ name: "SUBSTRATE_PRESENCE_WORK_TTL_S", kind: "number", plane: "identity", default: "14400", allowed: "30..86400 seconds (clamped; a bad value falls back to the default)", unset: "14400 s: a focus that carries work items expires 4 hours after its last publish", readBy: "mcp-server/presence.ts", documented: false, doc: "docs/presence.md" },
	{ name: "SUBSTRATE_WORK_STALL_MINUTES", kind: "number", plane: "identity", default: "45", allowed: "1..1440 minutes (clamped; a bad value falls back to the default)", unset: "45: an in_progress work item unchanged that long is drifting; with presence and planning steering on, its session is sent one annotate per item every two hours (the principal substrate must be in SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS)", readBy: "mcp-server/work-drift.ts", documented: false, doc: "docs/presence.md" },
	{ name: "SUBSTRATE_NUDGES", kind: "mode", plane: "identity", default: "off", allowed: "off | shadow | on; any other value refuses boot", unset: "off: next_action and POST /nudges compute nothing; shadow records what would be nudged and returns none; on returns at most three", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_SPACETIME", kind: "mode", plane: "identity", default: "off", allowed: "off | shadow | on", unset: "off: nothing is sent to SpacetimeDB; shadow and on write presence publishes and room and huddle posts to the live board and never read it back", readBy: "mcp-server/planes/spacetime.ts", documented: true, doc: "docs/adr/0030-spacetime-live-board.md" },
	{ name: "SUBSTRATE_SPACETIME_DB", kind: "string", plane: "identity", default: "unset", allowed: "SpacetimeDB database name or identity", unset: "required while SUBSTRATE_SPACETIME is shadow or on, and boot refuses without it; ignored while off", readBy: "mcp-server/planes/spacetime.ts", documented: true, doc: "docs/adr/0030-spacetime-live-board.md" },
	{ name: "SUBSTRATE_SPACETIME_TOKEN", kind: "secret-ref", plane: "identity", default: "unset", allowed: "token of the writer identity the live board publisher named with set_writer", unset: "required while SUBSTRATE_SPACETIME is shadow or on, and boot refuses without it; ignored while off", readBy: "mcp-server/planes/spacetime.ts", documented: true, doc: "docs/adr/0030-spacetime-live-board.md" },
	{ name: "SUBSTRATE_SPACETIME_CONTROL", kind: "mode", plane: "identity", default: "off", allowed: "off | write | readwrite", unset: "off: no live steering row is published and nothing is read; write publishes live directives, liveness and tails; readwrite also reads steering command metadata and session last-seen times", readBy: "mcp-server/planes/spacetime-control.ts", documented: true, doc: "docs/adr/0030-spacetime-live-board.md" },
	{ name: "SUBSTRATE_SPACETIME_CONTROL_DB", kind: "string", plane: "identity", default: "unset", allowed: "SpacetimeDB database name", unset: "required while SUBSTRATE_SPACETIME_CONTROL is not off, and boot refuses without it; the exporter run requires it too", readBy: "mcp-server/planes/spacetime-control.ts, mcp-server/planes/spacetime-exporter-run.ts", documented: true, doc: "docs/adr/0030-spacetime-live-board.md" },
	{ name: "SUBSTRATE_SPACETIME_CONTROL_TOKEN", kind: "secret-ref", plane: "identity", default: "unset", allowed: "token of an identity the module owner named with grant_live_writer", unset: "required while SUBSTRATE_SPACETIME_CONTROL is not off, and boot refuses without it", readBy: "mcp-server/planes/spacetime-control.ts", documented: true, doc: "docs/adr/0030-spacetime-live-board.md" },
	{ name: "SUBSTRATE_SPACETIME_EXPORTER_TOKEN", kind: "secret-ref", plane: "identity", default: "unset", allowed: "token of an operator identity of the control-plane module", unset: "the steering exporter run exits with an error", readBy: "mcp-server/planes/spacetime-exporter-run.ts", documented: false, doc: "docs/adr/0030-spacetime-live-board.md" },
	// phase-F1:end
	// phase-F19:begin
	{ name: "SUBSTRATE_HTIL_ESCALATION", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: htil_escalate and htil_sweep answer htil.escalation-disabled; a breached question is only ever flipped to expired by the operator's CLI sweep", readBy: "mcp-server/config.ts, mcp-server/htil-settings.ts", documented: false, doc: "docs/event-vocabulary.md" },
	{ name: "SUBSTRATE_HTIL_ROUTING", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: htil_ask refuses a route_to, and htil_answer keeps today's rule (any writer may answer, answered_by defaults to the caller)", readBy: "mcp-server/config.ts, mcp-server/htil-settings.ts", documented: false, doc: "docs/event-vocabulary.md" },
	// phase-F19:end
	// phase-F15:begin
	{ name: "SUBSTRATE_MEMORY_DIGEST", kind: "toggle", plane: "brief", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: memory_subscribe answers memory-digest.disabled and the brief carries no digest section, byte-identical to before", readBy: "mcp-server/config.ts, mcp-server/memory-digest.ts", documented: false, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_MEMORY_SUBSCRIPTIONS", kind: "string", plane: "brief", default: "none", allowed: "JSON object {\"<surface>\": [{scope, kinds?, subject_prefix?}]}", unset: "no subscription is seeded: surfaces subscribe with memory_subscribe; set, a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/memory-digest.ts", documented: false, doc: "docs/memory-governance.md" },
	// phase-F15:end
	// phase-F13:begin
	{ name: "SUBSTRATE_SESSION_SHADOW", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: session_shadow_grant and session_shadow_read answer session-shadow.disabled before anything is read", readBy: "mcp-server/config.ts, mcp-server/session-shadow.ts", documented: false, doc: "docs/session-shadow.md" },
	{ name: "SUBSTRATE_SHADOW_GRANTS", kind: "string", plane: "identity", default: "none", allowed: "JSON array of grant records {target_surface, grantee, repo, granted_by, granted_at}", unset: "no shadow grants are seeded: shadowing another surface's session stays closed until an operator issues a grant; set, a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/session-shadow.ts", documented: false, doc: "docs/session-shadow.md" },
	// phase-F13:end
	// phase-F11:begin
	{ name: "SUBSTRATE_STEERING_MESSAGING", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: steering_message, steering_receipts and steering_mark_read are not registered, and the steering queue and directives read are unchanged; it also needs SUBSTRATE_PLANNING_STEERING on", readBy: "mcp-server/config.ts, mcp-server/steering-messaging.ts", documented: false, doc: "docs/live-steering.md" },
	// phase-F11:end
	// phase-F24:begin
	{ name: "SUBSTRATE_STEERING_ANONYMOUS", kind: "mode", plane: "identity", default: "off", allowed: "off | local | tailnet", unset: "off: live steering needs a bearer; local admits an untokened caller on this host as the anonymous surface, tailnet also a direct Tailscale peer; an unknown value refuses boot", readBy: "mcp-server/config.ts, mcp-server/planning/steering-anonymous-mode.ts, mcp-server/planning/steering.ts", documented: true, doc: "docs/live-steering.md" },
	{ name: "SUBSTRATE_STEERING_PHASES", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: steering_phase_queue, steering_phase_seam, steering_phase_list and steering_phase_cancel are not registered, and the steering queue and directives read are unchanged; it also needs SUBSTRATE_PLANNING_STEERING on", readBy: "mcp-server/config.ts, mcp-server/steering-phase.ts", documented: false, doc: "docs/steering-phase.md" },
	{ name: "SUBSTRATE_STEERING_PHASES_TTL_S", kind: "number", plane: "identity", default: "86400", allowed: "60 to 604800 seconds", unset: "86400: a staged directive that no seam reaches expires after a day; a value outside the range is clamped", readBy: "mcp-server/config.ts, mcp-server/steering-phase.ts", documented: false, doc: "docs/steering-phase.md" },
	// phase-F24:end
	// phase-F9:begin
	{ name: "SUBSTRATE_RECALL_TRUST_WEIGHT", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: recall ranks as the plane scores it, no verdict record is read, and replies and cache keys are unchanged", readBy: "mcp-server/config.ts, mcp-server/trust-weight.ts", documented: true, doc: "docs/memory-governance.md" },
	// phase-F9:end
	// phase-F37:begin
	{ name: "SUBSTRATE_PHASE_RETRIEVAL", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: phase_find answers phase-retrieval-disabled and runs no search", readBy: "mcp-server/config.ts, mcp-server/phase-retrieval.ts", documented: false, doc: "docs/phase-retrieval.md" },
	// phase-F37:end
	// phase-F5:begin
	{ name: "SUBSTRATE_MEMORY_COURT", kind: "mode", plane: "identity", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: court_file, court_rule and court_cases answer court-disabled; shadow: cases are filed and ruled and recorded, no precedent decision is written and search marks nothing; enforce: a ruling also writes the precedent decision and search marks the entries an open case names (disputed_by)", readBy: "mcp-server/config.ts, mcp-server/court.ts", documented: false, doc: "docs/contradiction-court.md" },
	// phase-F5:end
	// phase-F2:begin
	{ name: "SUBSTRATE_BLACKBOARD", kind: "mode", plane: "identity", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: blackboard_post, blackboard_read and blackboard_close answer blackboard-disabled; shadow: posts and reads work and close plans the promotion and writes nothing; enforce: close promotes and marks the board closed", readBy: "mcp-server/config.ts, mcp-server/blackboard.ts", documented: false, doc: "docs/blackboards.md" },
	// phase-F2:end
	// delta-rooms:begin
	{ name: "SUBSTRATE_DELTA_ROOMS", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: room_open, room_post and room_read answer delta-rooms-disabled and the Delta CLI is never run", readBy: "mcp-server/delta-rooms.ts", documented: false, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_ORG", kind: "string", plane: "identity", default: "none", allowed: "a Delta organization id (`delta org list`)", unset: "the room tools answer delta-rooms-unconfigured", readBy: "mcp-server/delta-rooms.ts, mcp-server/delta-resident.ts", documented: false, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_SURFACES", kind: "string", plane: "identity", default: "none", allowed: "surface names separated by commas", unset: "the room tools answer delta-rooms-unconfigured", readBy: "mcp-server/delta-rooms.ts", documented: false, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_CLI", kind: "string", plane: "identity", default: "none", allowed: "absolute path to the Delta CLI, changeable only by the service's user or root", unset: "the room tools answer delta-rooms-unconfigured", readBy: "mcp-server/delta-rooms.ts", documented: false, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_INVITEES", kind: "string", plane: "identity", default: "none", allowed: "email addresses separated by commas", unset: "nobody is invited to room threads", readBy: "mcp-server/delta-rooms.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_OPERATORS", kind: "string", plane: "identity", default: "none", allowed: "Delta user ids (`user_…`) separated by commas; emails match nothing", unset: "messages people type in the Delta app are not read", readBy: "mcp-server/delta-rooms.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_TRUST_SERVER_ACCOUNT", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: a listed operator that is the server's own Delta account gives no instruction, and nobody does while that account cannot be read", readBy: "mcp-server/delta-rooms.ts", documented: true, doc: "docs/delta-rooms.md" },
	// delta-rooms:end
	{ name: "SUBSTRATE_DELTA_WATCH", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no thread is watched; only room_post queues a room notice", readBy: "mcp-server/delta-rooms.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_HUDDLE", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the huddle tools answer huddle-disabled", readBy: "mcp-server/huddle.ts", documented: false, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_HUDDLE_RECALL", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: a huddle summary is kept at the task's graph scope only", readBy: "mcp-server/config.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_RUNNER", kind: "toggle", plane: "clients", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the resident exits 0 without opening a session", readBy: "mcp-server/delta-resident.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_RUNNER_HOME", kind: "string", plane: "clients", default: "none", allowed: "absolute path of the runner user's home", unset: "the resident refuses to start", readBy: "mcp-server/delta-resident.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_RUNNER_MODEL", kind: "string", plane: "clients", default: "none", allowed: "anything", unset: "nothing: the setting is ignored", readBy: "mcp-server/delta-resident.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_RUNNER_REPOS", kind: "list", plane: "clients", default: "none", allowed: "`owner/name=/absolute/checkout` entries separated by commas", unset: "the resident refuses to start", readBy: "mcp-server/delta-resident.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_RUNNER_WAKE_FROM", kind: "list", plane: "clients", default: "none", allowed: "surface names separated by commas; `delta`, `substrate` and `guest-*` are ignored", unset: "nobody can start a turn", readBy: "mcp-server/delta-resident.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_RUNNER_TURNS_PER_DAY", kind: "number", plane: "clients", default: "24", allowed: "whole number 1 to 1000", unset: "24", readBy: "mcp-server/delta-resident.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_DELTA_RUNNER_TURN_TIMEOUT_MS", kind: "number", plane: "clients", default: "600000", allowed: "whole milliseconds 10000 to 3600000", unset: "600000", readBy: "mcp-server/delta-resident.ts", documented: true, doc: "docs/delta-rooms.md" },
	{ name: "SUBSTRATE_GUEST_TENANTS", kind: "string", plane: "identity", default: "none", allowed: "tenant:guest-NN,guest-NN entries separated by ; (anything else refuses the boot)", unset: "every guest surface is refused everything", readBy: "mcp-server/guest-tenants.ts", documented: true, doc: "docs/guest-tenants.md" },
	{ name: "SUBSTRATE_GUEST_RETIRED_SEATS", kind: "string", plane: "identity", default: "none", allowed: "guest-NN names separated by commas (anything else refuses the boot)", unset: "no guest seat is retired", readBy: "mcp-server/guest-tenants.ts", documented: true, doc: "docs/guest-tenants.md" },
	{ name: "SUBSTRATE_GUEST_SHARED_GRAPHS", kind: "string", plane: "identity", default: "none", allowed: "tenant:graph-id|graph-id entries separated by ; for tenants SUBSTRATE_GUEST_TENANTS names (anything else refuses the boot)", unset: "a guest may use its own tenant's rooms only", readBy: "mcp-server/guest-tenants.ts", documented: true, doc: "docs/guest-tenants.md" },
	// phase-F6:begin
	{ name: "SUBSTRATE_CAPABILITY_ROUTING", kind: "mode", plane: "identity", default: "off", allowed: "off | advisory | enforce (case- and space-insensitive; anything else is off)", unset: "off: capability_route answers capability-routing-disabled and no work-order claim is checked; advisory: the claim reply names missing capabilities; enforce: a claim by a surface lacking a required capability is refused", readBy: "mcp-server/config.ts, mcp-server/capability-routing.ts", documented: true, doc: "docs/capability-routing.md" },
	{ name: "SUBSTRATE_CAPABILITY_REGISTRY", kind: "string", plane: "identity", default: "none", allowed: "JSON object keyed by surface: {capabilities: [tokens], limits?: {name: number|string}}", unset: "no profile is declared, so every surface is undeclared; set, a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/capability-routing.ts", documented: true, doc: "docs/capability-routing.md" },
	// phase-F6:end
	// phase-F18:begin
	{ name: "SUBSTRATE_PLANNING_COEDIT", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: planning_section_write and planning_section_read answer planning-coedit-disabled and nothing is written or read", readBy: "mcp-server/config.ts, mcp-server/service.ts", documented: true, doc: "docs/planning-coedit.md" },
	// phase-F18:end
	// phase-F21:begin
	{ name: "SUBSTRATE_GPC", kind: "mode", plane: "identity", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else refuses boot)", unset: "off: graph_continuum answers continuum.disabled and loop transitions are not folded, recorded or checked; shadow: each stored transition is folded through the kernel, recorded in Databend and published to JetStream, and nothing is refused; enforce (needs GREPTIME_URL and DATABEND_URL): a transition the machine refuses, or one arriving while the Databend ledger does not answer, is refused before it is stored", readBy: "mcp-server/gpc/settings.ts", documented: false, doc: "docs/graph-phase-continuum.md" },
	{ name: "LANGFUSE_HOST", kind: "string", plane: "identity", default: "unset", allowed: "https:// URL, or http:// on a loopback host", unset: "no spans are sent to Langfuse and langfuse-maintain exits 2; all three LANGFUSE_* settings are needed; spans are sent only while SUBSTRATE_GPC is not off", readBy: "mcp-server/gpc/settings.ts, scripts/langfuse-client.ts", documented: false, doc: "docs/graph-phase-continuum.md" },
	{ name: "LANGFUSE_PUBLIC_KEY", kind: "string", plane: "identity", default: "unset", allowed: "a Langfuse project public key", unset: "no spans are sent to Langfuse and langfuse-maintain exits 2", readBy: "mcp-server/gpc/settings.ts, scripts/langfuse-client.ts", documented: false, doc: "docs/graph-phase-continuum.md" },
	{ name: "LANGFUSE_SECRET_KEY", kind: "secret-ref", plane: "identity", default: "unset", allowed: "a Langfuse project secret key", unset: "no spans are sent to Langfuse and langfuse-maintain exits 2", readBy: "mcp-server/gpc/settings.ts, scripts/langfuse-client.ts", documented: false, doc: "docs/graph-phase-continuum.md" },
	{ name: "LANGFUSE_MAINT_APPLY", kind: "toggle", plane: "observability", default: "off", allowed: "1 (anything else is off)", unset: "off: the scheduled Langfuse maintenance is a dry run that reads Langfuse and writes nothing there", readBy: "scripts/langfuse-maintain.ts", documented: true, doc: "docs/runbooks/langfuse-maintenance.md" },
	{ name: "SUBSTRATE_LOOP_CHECKPOINT", kind: "mode", plane: "identity", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: graph_resume answers loop-checkpoint.disabled and no snapshot is taken; shadow: each accepted loop transition counts the snapshot it would write and writes none, and graph_resume works from the fold; enforce: each accepted transition writes one loop.phase_snapshot note", readBy: "mcp-server/config.ts, mcp-server/loop-phase-checkpoint.ts", documented: false, doc: "docs/loop-phase-checkpoint.md" },
	// phase-F21:end
	// phase-F22:begin
	{ name: "SUBSTRATE_FSM_CONTRACT", kind: "mode", plane: "identity", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: fsm_contract_publish and fsm_contract_status answer fsm-contract.disabled and graph_claim is unchanged; shadow: a claim in a bound repository whose table is not conformant is granted and carries fsm_contract_advisory; enforce: it is refused before the lease is taken", readBy: "mcp-server/config.ts, mcp-server/fsm-contract-gate.ts", documented: false, doc: "docs/fsm-contract-registry.md" },
	{ name: "SUBSTRATE_FSM_CONTRACT_BINDINGS", kind: "string", plane: "identity", default: "none", allowed: "JSON object keyed by repository to {project, table_name, contract_id?}; up to 100", unset: "no repository is bound, so no claim is gated; set, a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/fsm-contract-gate.ts", documented: false, doc: "docs/fsm-contract-registry.md" },
	// phase-F22:end
	// phase-F34:begin
	{ name: "SUBSTRATE_CREW_LOOPS", kind: "mode", plane: "identity", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: graph_claim on a <loop>/<phase> node is unchanged and crew_status and crew_declare answer crew-loops-disabled; shadow: the claim reply carries crew.would_refuse and the reasons; enforce: a claim lacking the phase capability or a satisfying handoff packet is refused before the lease is taken", readBy: "mcp-server/config.ts, mcp-server/crew-loops.ts", documented: false, doc: "docs/crew-loops.md" },
	{ name: "SUBSTRATE_CREW_PHASE_REQUIRES", kind: "string", plane: "identity", default: "none", allowed: "JSON object keyed by loop phase (discuss, plan, execute, verify, ship) to capability tokens, matched against SUBSTRATE_CAPABILITY_REGISTRY", unset: "no phase needs a capability; set, a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/crew-loops.ts", documented: false, doc: "docs/crew-loops.md" },
	// phase-F34:end
	// phase-F23:begin
	{ name: "SUBSTRATE_LEASE_FENCE", kind: "mode", plane: "identity", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: graph_fence answers lease-fence.disabled and an events_emit carrying a fence is refused; shadow: the fence is evaluated and stamped on the event, which is always stored; enforce: an emit whose fence is stale is refused and stores nothing", readBy: "mcp-server/config.ts, mcp-server/lease-fence.ts", documented: false, doc: "docs/lease-fencing.md" },
	// phase-F23:end
	// phase-F8:begin
	{ name: "SUBSTRATE_GOVERNED_FORGET", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: memory_forget_plan and memory_forget_commit answer governed-forget-disabled and nothing is read or forgotten", readBy: "mcp-server/config.ts, mcp-server/governed-forget.ts", documented: false, doc: "docs/governed-forget.md" },
	// phase-F8:end
	// phase-F4:begin
	{ name: "SUBSTRATE_HANDOFF_V2", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: coord_handoff refuses decisions and open_threads (handoff-v2-disabled), writes the v1 packet as before, and coord_handoff_ack answers handoff-v2-disabled", readBy: "mcp-server/config.ts, mcp-server/handoff.ts", documented: true, doc: "docs/handoff-v2.md" },
	// phase-F4:end
	// phase-F12:begin
	{ name: "SUBSTRATE_ARTEFACTS", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: artefact_put, artefact_get and artefact_list answer artefacts-disabled and nothing is stored; on needs SUBSTRATE_ARTEFACT_DIR", readBy: "mcp-server/config.ts, mcp-server/artefact-store.ts", documented: true, doc: "docs/artefacts.md" },
	{ name: "SUBSTRATE_ARTEFACT_DIR", kind: "path", plane: "identity", default: "none", allowed: "an absolute directory the server may write", unset: "no artefact store: with SUBSTRATE_ARTEFACTS=on an unset or relative value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/artefact-store.ts", documented: true, doc: "docs/artefacts.md" },
	{ name: "SUBSTRATE_ARTEFACT_MAX_BYTES", kind: "number", plane: "identity", default: "4194304", allowed: "a positive integer number of bytes", unset: "4 MiB per artefact: a larger one is refused and nothing is stored", readBy: "mcp-server/config.ts, mcp-server/artefact-store.ts", documented: true, doc: "docs/artefacts.md" },
	{ name: "SUBSTRATE_ARTEFACT_QUOTA_BYTES", kind: "number", plane: "identity", default: "unlimited", allowed: "a positive integer number of bytes", unset: "no per-scope quota; set, a scope's distinct artefact bytes may not exceed it", readBy: "mcp-server/config.ts, mcp-server/artefact-store.ts", documented: true, doc: "docs/artefacts.md" },
	{ name: "SUBSTRATE_ARTEFACT_TOTAL_BYTES", kind: "number", plane: "identity", default: "1073741824", allowed: "a positive integer number of bytes", unset: "1 GiB across every scope: a put past it is refused and nothing is stored", readBy: "mcp-server/config.ts, mcp-server/artefact-store.ts", documented: true, doc: "docs/artefacts.md" },
	// phase-F12:end
	// phase-F16:begin
	{ name: "SUBSTRATE_SKILL_LENDING", kind: "toggle", plane: "identity", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: skill_lend_grant, skill_lend_status and skill_borrow answer skill-lending.disabled and no teachable leaves its owner", readBy: "mcp-server/config.ts, mcp-server/skill-lending.ts", documented: true, doc: "docs/skill-lending.md" },
	{ name: "SUBSTRATE_SKILL_LENDING_GRANTS", kind: "string", plane: "identity", default: "none", allowed: "JSON array of grant records {owner, skill, borrower, granted_by, granted_at}; skill is a card name or *; owner, borrower and granted_by each name a surface", unset: "no lending grants are seeded: lending stays closed until an operator issues a grant; set, a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/skill-lending.ts", documented: true, doc: "docs/skill-lending.md" },
	// phase-F16:end
	{ name: "SUBSTRATE_MEMORY_SCOPE_GRANTS", kind: "string", plane: "identity", default: "none", allowed: "JSON array of grant records {scope, grantee, access: read|write|read-write, granted_by, granted_at}", unset: "no sharing grants are seeded: a registered scope is its owner's only, until an operator issues a grant; set, a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/memory-scope.ts", documented: false, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_HANDOFF_KEY", kind: "secret-ref", plane: "identity", default: "none", allowed: "signing key", unset: "signed handoffs are unavailable", readBy: "mcp-server/config.ts", documented: true, doc: "docs/coordination.md" },
	{ name: "SUBSTRATE_HANDOFF_KEY_ID", kind: "string", plane: "identity", default: "k1", allowed: "key id", unset: "k1", readBy: "mcp-server/config.ts", documented: true, doc: "docs/coordination.md" },
	{ name: "SUBSTRATE_HANDOFF_KEY_PREV", kind: "secret-ref", plane: "identity", default: "none", allowed: "previous signing key", unset: "no previous key; packets signed under it stop verifying", readBy: "mcp-server/config.ts", documented: true, doc: "docs/coordination.md" },
	{ name: "SUBSTRATE_HANDOFF_KEY_PREV_ID", kind: "string", plane: "identity", default: "k0", allowed: "key id", unset: "k0", readBy: "mcp-server/config.ts", documented: true, doc: "docs/coordination.md" },
	{ name: "SUBSTRATE_LEASE_TTL_SECONDS", kind: "number", plane: "identity", default: "900", allowed: "30..86400 (clamped)", unset: "900 s", readBy: "mcp-server/config.ts", documented: true, doc: "docs/coordination.md" },
	{ name: "SUBSTRATE_LEASE_REAP_INTERVAL_MS", kind: "number", plane: "identity", default: "30000", allowed: "whole ms: 0 disables, otherwise 1000..3600000 (out of range clamps; unparseable falls back to 30000)", unset: "30000 ms: a lapsed lease is reaped within about one interval, with no coord_reap_leases call; 0 turns the automatic reap off and lapsed leases stay honoured lazily until someone asks", readBy: "mcp-server/lease-sweeper.ts", documented: true, doc: "docs/coordination.md" },
	{ name: "SUBSTRATE_AUDIT_PATH", kind: "path", plane: "identity", default: "none", allowed: "absolute file path", unset: "no durable audit chain: the server boots with a warning and fail-closed tools refuse", readBy: "mcp-server/config.ts", documented: true, doc: "docs/mcp-audit.md" },
	{ name: "SUBSTRATE_AUDIT_ROLLOVER_BYTES", kind: "number", plane: "identity", default: "none", allowed: "positive integer bytes", unset: "the audit chain never rolls", readBy: "audit/log.ts", documented: true, doc: "docs/mcp-audit.md" },
	{ name: "SUBSTRATE_AUDIT_RETENTION_SEGMENTS", kind: "number", plane: "identity", default: "8", allowed: "positive integer (closed segments kept beside the active audit file); anything else makes prune refuse", unset: "8 closed segments kept; the custody script (scripts/audit-custody.ts) prunes older segments only behind their off-plane anchors", readBy: "scripts/audit-custody.ts", documented: true, doc: "docs/mcp-audit.md" },
	{ name: "SUBSTRATE_TOKEN", kind: "secret-ref", plane: "identity", default: "none", allowed: "one bearer token", unset: "the client falls back to SUBSTRATE_TOKEN_FILE, then the tokens directory", readBy: "cli/token.ts, host/substrate.ts, scripts", documented: true, doc: "docs/swarm-workspace.md" },
	{ name: "SUBSTRATE_TOKEN_FILE", kind: "path", plane: "identity", default: "none", allowed: "file holding one token", unset: "the client falls back to the tokens directory", readBy: "cli/token.ts, host/substrate.ts", documented: true, doc: "docs/swarm-workspace.md" },
	{ name: "SUBSTRATE_TOKENS_DIR", kind: "path", plane: "identity", default: "/etc/substrate/tokens", allowed: "directory of per-surface token files", unset: "the default directory; the CLI and omp clients then also try ~/.config/substrate/<surface>.token", readBy: "cli/token.ts, host/substrate.ts", documented: true, doc: "docs/swarm-workspace.md" },

	// ── server ────────────────────────────────────────────────────────────────
	{ name: "SUBSTRATE_HOST", kind: "string", plane: "server", default: "127.0.0.1", allowed: "bind address", unset: "loopback", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_PORT", kind: "number", plane: "server", default: "7410", allowed: "port", unset: "7410", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_URL", kind: "string", plane: "server", default: "http://127.0.0.1:7410", allowed: "base URL", unset: "clients use the loopback default; a swarm workspace with it unset is off", readBy: "cli, projector, scripts/doctor-runtime.ts", documented: true },
	{ name: "SUBSTRATE_CAPTURE_TOOLS", kind: "mode", plane: "server", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the capture hooks report nothing; on: each finished tool call is posted as a tool.receipt event (digests and argument key names only), fail-open", readBy: "projector/tool-capture.ts", documented: false, doc: "docs/tool-capture.md" },
	{ name: "STEERING_SESSION_ID", kind: "string", plane: "server", default: "unset", allowed: "the steering session ID `substrate steer open` made", unset: "unset: the pre-tool hook checks no live session", readBy: "projector/dataplane/pretool.ts, projector/omp/substrate-mesh.ts", documented: false },
	{ name: "BINDING_FILE", kind: "path", plane: "server", default: "unset", allowed: "the binding record `substrate steer open` wrote", unset: "unset: the pre-tool hook checks no live session", readBy: "projector/dataplane/pretool.ts", documented: false },
	{ name: "SUBSTRATE_PUBLIC_ORIGIN", kind: "string", plane: "server", default: "https://substrate.swcstudio.space", allowed: "https origin", unset: "https://substrate.swcstudio.space", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_DESKTOP_SURFACES", kind: "list", plane: "server", default: "none", allowed: "comma separated known surfaces", unset: "nobody may call desktop_run", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/desktop.md" },
	{ name: "SUBSTRATE_DESKTOP_DIR", kind: "path", plane: "server", default: "/var/lib/substrate/desktop", allowed: "absolute path", unset: "the default; a relative value is refused with a boot warning", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/desktop.md" },
	{ name: "SUBSTRATE_SKILLS_REPO", kind: "string", plane: "server", default: "swcstudiospace/agent-skills", allowed: "owner/repo", unset: "the production skills library", readBy: "mcp-server/config.ts", documented: true, doc: "docs/skills-propose.md" },
	{ name: "SUBSTRATE_SKILLS_REMOTE_URL", kind: "string", plane: "server", default: "https://github.com/swcstudiospace/agent-skills.git", allowed: "git remote URL", unset: "the production remote", readBy: "mcp-server/config.ts", documented: true, doc: "docs/skills-propose.md" },
	{ name: "SUBSTRATE_SKILLS_STATE", kind: "path", plane: "server", default: "/var/lib/substrate/skills", allowed: "directory", unset: "the default state directory", readBy: "mcp-server/config.ts", documented: true, doc: "docs/skills-propose.md" },
	{ name: "SUBSTRATE_SKILLS_GH", kind: "string", plane: "server", default: "gh", allowed: "gh binary", unset: "gh from PATH", readBy: "mcp-server/config.ts", documented: true, doc: "docs/skills-propose.md" },
	{
		name: "SUBSTRATE_SKILLS_GOVERNANCE",
		kind: "mode",
		plane: "server",
		default: "off",
		allowed: "off | report | enforce (case- and space-insensitive; anything else is off with a boot warning)",
		unset: "off: skills_propose records no registry row, nothing is filtered, and the skills projector makes no fetch (skills_approve and skills_list still exist)",
		readBy: "mcp-server/config.ts, projector/skills-governance.ts",
		documented: true,
		doc: "docs/runbooks/skills-governance.md",
		policy: {
			safe: "off",
			enforcing: "enforce",
			step: "set report in BOTH the server env and the skills-sync unit env, soak, approve every skill already on the library's main with skills_approve, wait for the skills.sync unapproved warning to stop, then set enforce on the skills-sync unit only",
			rollback: "set off in both places; the registry table is additive and nothing is unlinked or deleted by code",
			evidence: [],
			manual: "the periodic skills.sync warning (reason unapproved) names no skill, and skills_list (operator, state=all) shows every skill on main as approved",
		},
	},
	{ name: "SUBSTRATE_WORKTREE_REGISTRY", kind: "toggle", plane: "server", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: POST /worktrees/report, GET /worktrees and worktree_list answer 503 worktrees.disabled, nothing is stored and memory_brief carries no worktrees section; on: the same routes serve and a brief that names repo and session_id also lists other sessions' worktrees that touch files its own worktree touches (docs/live-steering.md)", readBy: "mcp-server/config.ts", documented: true, doc: "docs/worktree-fleet-api.md" },
	{ name: "SUBSTRATE_WORKTREE_REGISTRY_TTL_S", kind: "number", plane: "server", default: "1209600", allowed: "60..31536000 whole seconds", unset: "1209600 s (14 days): an accepted report deletes its own host's rows last seen longer ago than this", readBy: "mcp-server/config.ts", documented: true, doc: "docs/worktree-fleet-api.md" },
	{ name: "SUBSTRATE_WORKTREE_ROOTS", kind: "list", plane: "clients", default: "none", allowed: "colon-separated absolute directories (relative entries are dropped)", unset: "the worktree commands say no root is configured and exit 2, and the doctor adds no worktree row; the collector's graph attribution still falls back to /var/lib/substrate/worktrees (also when no entry is an absolute path); the dispatcher creates worktrees under the first absolute entry, else /var/lib/substrate/worktrees, and checks the free-disk floor on that root's filesystem", readBy: "fleet/config.ts, cli/worktree, collectors/worktree-graph.ts, scripts/doctor-runtime.ts, dispatcher/worktree.py", documented: true, doc: "docs/worktree-fleet-api.md" },
	{ name: "SUBSTRATE_WORKTREE_GUARD_ALLOW", kind: "list", plane: "clients", default: "none", allowed: "colon-separated absolute worktree paths (relative entries are dropped)", unset: "every workspace-guard refusal stands: substrate worktree prune --execute removes no worktree the guard refuses", readBy: "cli/worktree/command.ts", documented: true, doc: "docs/worktree-fleet.md" },
	{ name: "SUBSTRATE_REPO_SCOPES", kind: "string", plane: "identity", default: "none", allowed: "JSON object mapping each surface name to a list of owner/name repositories; a surface missing from it is granted none", unset: "scoping is off: every caller may address every repository, as before; set, every surface and every anonymous caller is refused any repository it is not granted, and a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/repo-scope.ts, cli/worktree", documented: true, doc: "docs/worktree-fleet-api.md" },
	{ name: "SUBSTRATE_TOKEN_REVOCATIONS_PATH", kind: "string", plane: "identity", default: "/var/lib/substrate/token-revocations.json", allowed: "absolute path to a JSON file of token digests", unset: "the default path is used; a missing file is an empty store, a corrupt file refuses the boot, and the auth path re-reads the file on mtime change so a revocation lands without a restart", readBy: "mcp-server/config.ts, mcp-server/token-revocations.ts", documented: true, doc: "docs/mcp-audit.md" },
	{ name: "SUBSTRATE_REPO_ALLOWLIST", kind: "string", plane: "identity", default: "none", allowed: "JSON object mapping each session id to an object of owner/name repositories, each mapped to the environment variable name of its credential", unset: "empty: every session-scoped git operation is refused before git runs; a malformed value grants nothing and fails closed per operation", readBy: "mcp-server/repo-allowlist.ts, mcp-server/cross-repo-ops.ts", documented: false, doc: "docs/config-reference.md" },
	{ name: "SUBSTRATE_REPO_CREDENTIAL", kind: "secret-ref", plane: "identity", default: "none", allowed: "credential value, set only in the environment of one admitted git invocation", unset: "not set: the admitted git invocation runs without a repository credential", readBy: "mcp-server/repo-executor.ts", documented: false, doc: "docs/config-reference.md" },
	{ name: "SUBSTRATE_RECONCILE_GRAPHS", kind: "list", plane: "ledger", default: "none", allowed: "comma separated graph ids, at most 50; an empty entry is refused at boot", unset: "no graph pair is compared; the scheduled run reports the pairs as not run, and its exit is the forget pair's alone", readBy: "mcp-server/cross-layer-reconcile-run.ts", documented: true, doc: "docs/config-reference.md" },
	{ name: "SUBSTRATE_CONSISTENCY_EVENTS", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the cross-layer reconcile and the cross-resource checks print their consistency.finding events and write nothing; on: each event is also appended to the ledger as a warning", readBy: "mcp-server/fabric/consistency-events.ts", documented: false, doc: "docs/runbooks/cross-resource-consistency.md" },
	{ name: "SUBSTRATE_SNARK", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: CF-LEDGER-11 has no prover or verifier and proves nothing", readBy: "mcp-server/dataplane/features/ledger/snark.ts", documented: false },
	{ name: "SUBSTRATE_SNARK_DIR", kind: "path", plane: "ledger", default: "unset", allowed: "a directory holding one folder of circuit artefacts per circuit version", unset: "required while SUBSTRATE_SNARK is on", readBy: "mcp-server/dataplane/features/ledger/snark.ts", documented: false },
	{ name: "SUBSTRATE_SNARK_SNARKJS", kind: "string", plane: "ledger", default: "snarkjs", allowed: "a command name or path", unset: "the snarkjs on PATH", readBy: "mcp-server/dataplane/features/ledger/snark.ts", documented: false },
	{ name: "SUBSTRATE_REPO_REGISTRY", kind: "string", plane: "clients", default: "none", allowed: "JSON object mapping each owner/name repository to its absolute checkouts and worktrees directories; two repositories may not share or nest a directory", unset: "no repository has a registered directory: a scoped git step or a scoped path is refused before git runs; a malformed value refuses the boot", readBy: "mcp-server/config.ts, mcp-server/repo-scope.ts, cli/worktree", documented: true, doc: "docs/worktree-fleet-api.md" },
	{ name: "SUBSTRATE_WORKTREE_MIN_FREE_GB", kind: "number", plane: "clients", default: "5", allowed: "positive number of gigabytes (anything else is the default)", unset: "5 GB: worktree creation refuses below it (substrate worktree provision, and the dispatcher's ensure_worktree, which reads it in Python and is not covered by the scan)", readBy: "fleet/config.ts, cli/worktree, dispatcher/worktree.py", documented: true, doc: "docs/worktree-fleet-api.md" },
	{ name: "SUBSTRATE_WORKTREE_IDLE_DAYS", kind: "number", plane: "clients", default: "14", allowed: "positive number of days (anything else is the default)", unset: "14 days: a worktree must be untouched this long before prune may call it safe, and the registry listing calls a worktree stale after it", readBy: "fleet/config.ts, cli/worktree, mcp-server/config.ts", documented: true, doc: "docs/worktree-fleet-api.md" },
	{ name: "SUBSTRATE_SESSION_ID", kind: "string", plane: "clients", default: "none", allowed: "a non-empty label of at most 255 characters with no control character (anything else is a usage error, exit 2)", unset: "no attribution from the session: `substrate worktree scan --report` attributes no worktree to a session unless `--session ID` is given or the dispatcher's live claim on the worktree's graph names exactly one session; a blank value is the same as unset; the flag wins over the variable", readBy: "fleet/config.ts, cli/worktree", documented: true, doc: "docs/worktree-fleet-api.md" },
	{ name: "LINEAR_API_KEY", kind: "secret-ref", plane: "server", default: "none", allowed: "Linear API key", unset: "Linear sync is off", readBy: "mcp-server/config.ts, host/sync.ts", documented: true },
	{ name: "LINEAR_API_URL", kind: "string", plane: "server", default: "https://api.linear.app/graphql", allowed: "URL", unset: "the real API; the rehearsal points it at a loopback fake", readBy: "mcp-server/config.ts", documented: true, doc: "docs/rehearsal.md" },
	{ name: "LINEAR_TEAM_ID", kind: "string", plane: "server", default: "none", allowed: "Linear team id", unset: "the drill files no issue and records the would-be text in the receipt", readBy: "scripts/monthly-backup-drill.ts", documented: false },
	{ name: "NOTION_API_KEY", kind: "secret-ref", plane: "server", default: "none", allowed: "Notion integration key", unset: "Notion sync is off", readBy: "mcp-server/config.ts, host/sync.ts", documented: true },
	{ name: "NOTION_API_URL", kind: "string", plane: "server", default: "https://api.notion.com", allowed: "URL", unset: "the real API; the rehearsal points it at a loopback fake", readBy: "mcp-server/config.ts", documented: true, doc: "docs/rehearsal.md" },
	{ name: "NOTION_TASK_GRAPH_DS", kind: "string", plane: "server", default: "the repo's task-graph data source id", allowed: "data source id", unset: "the built-in id", readBy: "mcp-server/config.ts, host/sync.ts", documented: true },
	{ name: "HERMES_LINEAR_URL", kind: "string", plane: "server", default: "http://127.0.0.1:8792", allowed: "URL", unset: "the connector's loopback address", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_DOD_GATE_TIMEOUT_MS", kind: "number", plane: "server", default: "35000", allowed: "positive integer ms", unset: "35000 ms", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_LIVE_SESSION_LEASE_S", kind: "number", plane: "server", default: "3600", allowed: "whole seconds 60..86400 (out of range clamps; non-integer or unparseable falls back)", unset: "3600 s authoritative live-session lease; heartbeat every 300 s by default, and before expiry when configured below 600 s; independent of restart-cache TTL", readBy: "mcp-server/config.ts", documented: true, doc: "docs/live-steering.md" },
	{ name: "SUBSTRATE_LOOP_EVENTORDER", kind: "toggle", plane: "server", default: "on", allowed: "1 | true | yes | on (case- and space-insensitive; anything else is off)", unset: "off: the replay/accept path is byte-identical to before, no seq ordering; on: events are fed through the gap-aware orderer and returned in seq order, dead-lettered seqs listed, fail-open on orderer throw", readBy: "mcp-server/loop-event-order-wire.ts", documented: false },
	{ name: "SUBSTRATE_LOOP_FANOUT", kind: "toggle", plane: "server", default: "on", allowed: "1 | true | yes | on (case- and space-insensitive; anything else is off)", unset: "off: the emit path is byte-identical to before, no loop fanout; on: an accepted loop.transition event is fanned out to the clock/firehose/graph/hotstate/notary writers after the primary emit, fail-open", readBy: "mcp-server/loop-fanout-wire.ts", documented: false },
	{ name: "SUBSTRATE_LOOP_GRAPHSEARCH", kind: "toggle", plane: "server", default: "on", allowed: "1 | true | yes | on (case- and space-insensitive; anything else is off)", unset: "off: searchGraphGated answers searched false without running the search; on: blastRadius/shortestPath run for the requested query, fail-open with the error name on any throw", readBy: "mcp-server/loop-graph-search-wire.ts", documented: false },
	{ name: "SUBSTRATE_PLANNING_STEERING", kind: "toggle", plane: "server", default: "off", allowed: "on | off (1/0, true/false, yes/no; case- and space-insensitive; anything else refuses the steering settings with a typed error naming the variable)", unset: "off: steering is not enabled and no steering tool is registered; on: steering_queue and steering_acknowledge act only for an operator caller, steering_list is a read, and each write answers not-configured until an audit sink is injected", readBy: "mcp-server/planning/steering.ts", documented: true },
	{ name: "SUBSTRATE_RECALL_INTENT", kind: "toggle", plane: "server", default: "off", allowed: "1 | true | yes | on (case- and space-insensitive; anything else is off)", unset: "off: the recall fan-out is unchanged; on: the query's intent sets each recall source's share of the result budget, and a source whose share is zero is not called", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_CAUSAL", kind: "toggle", plane: "server", default: "off", allowed: "1 | true | yes | on (case- and space-insensitive; anything else is off)", unset: "off: no because lines; on: memory_search entries with a source event gain because lines that are verified by hash, at most two hops, within a byte budget, and a broken link renders chain: broken", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_PLANNING_STEERING_PRINCIPALS", kind: "list", plane: "server", default: "none", allowed: "comma separated principal ids (letters, digits and . _ @ : -; 1 to 128 characters each; an empty entry is refused)", unset: "empty: every principal is refused, so no steering directive can be queued", readBy: "mcp-server/planning/steering.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS", kind: "list", plane: "server", default: "none", allowed: "comma separated principal ids (letters, digits and . _ @ : -; 1 to 128 characters each; an empty entry is refused)", unset: "empty: every agent author is refused (fail-closed), so no agent-to-agent steering proposal can be queued; a listed principal may propose annotate or redirect only, never pause, and can never acknowledge", readBy: "mcp-server/planning/steering.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_STEERING_RATE_PER_MIN", kind: "number", plane: "server", default: "10", allowed: "whole number 1..1000 (not an integer or out of range: refused with a typed error naming the variable)", unset: "10 directives per minute per target session", readBy: "mcp-server/planning/steering.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_STEERING_ACK_TTL_S", kind: "number", plane: "server", default: "86400", allowed: "whole seconds 60..2592000 (not an integer or out of range: refused with a typed error naming the variable, and the steering tools answer misconfigured)", unset: "86400 s (one day): a directive nobody acknowledged by then is closed as declined with reason timeout, audited, and no longer offered to its session", readBy: "mcp-server/planning/steering.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_STEERING_EXPIRY_SWEEP_S", kind: "number", plane: "server", default: "60", allowed: "whole seconds 1..3600 (not an integer or out of range: refused with a typed error naming the variable, and the steering tools answer misconfigured)", unset: "60 s between expiry passes; the pass runs only while steering is on with the audit table enabled", readBy: "mcp-server/planning/steering.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_STEERING_IDEMPOTENCY_TTL_S", kind: "number", plane: "server", default: "86400", allowed: "whole seconds 60..2592000 (not an integer or out of range: refused with a typed error naming the variable, and the steering tools answer misconfigured)", unset: "86400 s (one day): a keyed steering queue replays its original reply within that window; past it the same key is a new command", readBy: "mcp-server/planning/steering.ts", documented: true, status: "unread" },
	{ name: "SUBSTRATE_PLANNING_STEERING_IDEMPOTENCY_CAP", kind: "number", plane: "server", default: "10000", allowed: "whole number 1..1000000 (not an integer or out of range: refused with a typed error naming the variable, and the steering tools answer misconfigured)", unset: "10000 keyed queues kept; at the cap the oldest is forgotten first", readBy: "mcp-server/planning/steering.ts", documented: true, status: "unread" },
	{ name: "SUBSTRATE_LOOP_WAVES", kind: "toggle", plane: "server", default: "on", allowed: "1 | true | yes | on (case- and space-insensitive; anything else is off)", unset: "off: planWavesGated plans nothing and never calls execute, answering planned false with no waves; on: the graph is layered into waves by planWaves and each wave runs in order through the injected execute, fail-open on a cycle", readBy: "mcp-server/loop-wave-wire.ts", documented: false },

	// ── ledger ────────────────────────────────────────────────────────────────
	{ name: "GREPTIME_URL", kind: "secret-ref", plane: "ledger", default: "none", allowed: "HTTP SQL base URL", unset: "no ledger: events are not recorded and claims are not withdrawn for it", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "GREPTIME_USER", kind: "secret-ref", plane: "ledger", default: "none", allowed: "user", unset: "unauthenticated ledger calls", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "GREPTIME_PASSWORD", kind: "secret-ref", plane: "ledger", default: "none", allowed: "password", unset: "unauthenticated ledger calls", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "GREPTIME_DB", kind: "string", plane: "ledger", default: "public", allowed: "database name", unset: "public", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_ALLOW_DEDUPLICATING_LEDGER", kind: "toggle", plane: "ledger", default: "false", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "appends are refused unless agent_events is provably in append_mode", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_CLAIM_REQUIRE_LEDGER", kind: "toggle", plane: "ledger", default: "on when a ledger is configured", allowed: "1 | true | yes | 0 | false | no (case-insensitive; anything else is unset)", unset: "a claim whose event did not reach the ledger is withdrawn when a ledger is configured", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_CHAIN_CACHE", kind: "toggle", plane: "ledger", default: "on", allowed: "0 | false | no turns it off", unset: "chain-tip cache on", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_CHAIN_CACHE_MAX", kind: "number", plane: "ledger", default: "10000", allowed: "1..1000000", unset: "10000 sessions", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_CHAIN_LOOKBACK_DAYS", kind: "number", plane: "ledger", default: "30", allowed: "1..3650", unset: "30 days", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_WRITE_PROBE_S", kind: "number", plane: "ledger", default: "60", allowed: "0..86400 (0 never probes)", unset: "60 s", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_BUFFER_PATH", kind: "path", plane: "ledger", default: "none", allowed: "file path", unset: "memory-only event buffer: a restart loses what is parked (shutdown dead-letters it)", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_BUFFER_MAX", kind: "number", plane: "ledger", default: "1000", allowed: "positive integer", unset: "1000 parked events; over it a new event goes straight to the dead-letter store", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_BUFFER_MAX_ATTEMPTS", kind: "number", plane: "ledger", default: "10", allowed: "positive integer", unset: "10 write attempts per event, the live one included, before it is dead-lettered", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_DEAD_LETTER_PATH", kind: "path", plane: "ledger", default: "none", allowed: "file path", unset: "memory-only dead-letter store: its records are lost at exit (their count is named on stderr at shutdown)", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_DEAD_LETTER_MAX", kind: "number", plane: "ledger", default: "10000", allowed: "positive integer", unset: "10000 records; over it the oldest is evicted and named on stderr", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVENT_BUFFER_MAX", kind: "number", plane: "ledger", default: "256", allowed: "positive integer", unset: "256 entries (read only while the buffer is on)", readBy: "mcp-server/config.ts", documented: true, status: "unread", doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVENT_BUFFER_PATH", kind: "path", plane: "ledger", default: "none", allowed: "file path", unset: "buffer off: a failed write answers stored: false, as before", readBy: "mcp-server/config.ts", documented: true, status: "unread", doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVENT_BUFFER_MAX_ATTEMPTS", kind: "number", plane: "ledger", default: "10", allowed: "positive integer", unset: "10 attempts (read only while the buffer is on)", readBy: "mcp-server/config.ts", documented: true, status: "unread", doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVENT_BUFFER_BACKOFF_MS", kind: "number", plane: "ledger", default: "1000", allowed: "positive integer ms", unset: "1000 ms (read only while the buffer is on)", readBy: "mcp-server/config.ts", documented: true, status: "unread", doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVENT_BUFFER_BACKOFF_CAP_MS", kind: "number", plane: "ledger", default: "60000", allowed: "positive integer ms", unset: "60000 ms (read only while the buffer is on)", readBy: "mcp-server/config.ts", documented: true, status: "unread", doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVENT_DEAD_LETTER_PATH", kind: "path", plane: "ledger", default: "none", allowed: "file path, required while SUBSTRATE_EVENT_BUFFER_PATH is set", unset: "no dead-letter file: boot refuses while the buffer is on", readBy: "mcp-server/config.ts", documented: true, status: "unread", doc: "docs/greptime-ledger.md" },
	{
		name: "SUBSTRATE_LEDGER_TTL",
		kind: "string",
		plane: "ledger",
		default: "none",
		allowed: "Greptime duration (180d, 4320h, 1h30m)",
		unset: "no ALTER: retention is left as the table has it; a malformed value refuses to boot",
		readBy: "mcp-server/ledger-settings.ts",
		documented: true,
		doc: "docs/greptime-ledger.md",
		policy: {
			safe: "unset",
			enforcing: "180d",
			step: "export the window first (substrate ledger archive), then set SUBSTRATE_LEDGER_TTL=180d in the unit env and restart",
			rollback: "unset it and restart; an ALTER already applied stays until an operator changes the table",
			evidence: [],
			manual: "substrate ledger coverage exits 0 and /healthz.jobs.ledger reports no uncovered hours (SUBSTRATE_LEDGER_MAX_UNCOVERED_HOURS); every expiring day has a verified archive manifest",
		},
	},
	{ name: "SUBSTRATE_LEDGER_MAX_UNCOVERED_HOURS", kind: "number", plane: "ledger", default: "2", allowed: "0..100000", unset: "2 hours", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_ARCHIVE_DIR", kind: "path", plane: "ledger", default: "none", allowed: "off-box mount", unset: "substrate ledger archive refuses by name unless --out is given", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_LEDGER_ARCHIVE_ALLOW_ROOTFS", kind: "toggle", plane: "ledger", default: "false", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "an archive on the root filesystem is refused", readBy: "mcp-server/ledger-run.ts, index-archive.ts", documented: true, doc: "docs/greptime-ledger.md" },
	// v1.17 phase 112 (dataplane foundations): all three are off by default, and off is byte-identical to today.
	{ name: "SUBSTRATE_NATS", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce", unset: "off: no NATS connection opens, no relay runs, and the nats status row reads unknown", readBy: "mcp-server/planes/nats.ts", documented: false },
	{ name: "SUBSTRATE_FABRIC_REGISTRY_FILE", kind: "string", plane: "index", default: "unset", allowed: "a path to a JSON subject-registry snapshot {version, entries}: a regular file, at most 1 MiB, not world-writable; blank is unset", unset: "unset: the static subject registry applies and the nats status row names no registry", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_GOLDEN_RECALL_TWIN", kind: "toggle", plane: "index", default: "off", allowed: "on | off", unset: "off: scripts/golden-recall-eval.ts refuses to run; set it only in a twin env file", readBy: "scripts/golden-recall-eval.ts", documented: false },
	{ name: "SUBSTRATE_FABRIC_CONSUMER", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no pull consumer checks fabric messages; with SUBSTRATE_NATS off it never runs", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_FABRIC_OUTBOX", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the lease writer enqueues nothing, and no outbox relay runs", readBy: "mcp-server/service.ts", documented: false },
	{ name: "SUBSTRATE_LEDGER_DIVERGENCE", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no anchored hour's heads are read and no fabric.alert.ledger alert is enqueued; on: each checked hour's Greptime, Timescale and devnet heads are compared, and a divergence enqueues one alert through the outbox when the outbox is wired", readBy: "mcp-server/config.ts", documented: false },
	// observability is a FLAG_PLANES member: the lag alert lists with the SLO and metric flags, not its index and ledger neighbours.
	{ name: "SUBSTRATE_CONSUMER_LAG_ALERT", kind: "toggle", plane: "observability", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no stream consumer is read and no alert is enqueued; on: every five minutes every stream's consumers are read, and a consumer whose backlog (pending + delivered-unacked) reaches SUBSTRATE_CONSUMER_LAG_THRESHOLD enqueues one fabric.alert.consumer.lag alert per SUBSTRATE_CONSUMER_LAG_COOLDOWN_S window through the outbox", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_CONSUMER_LAG_THRESHOLD", kind: "number", plane: "observability", default: "500", allowed: "1..10000000 messages (clamped; a bad value falls back to the default)", unset: "500: a consumer with a backlog of 500 or more counts as lagging; read only while SUBSTRATE_CONSUMER_LAG_ALERT is on", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_CONSUMER_LAG_COOLDOWN_S", kind: "number", plane: "observability", default: "21600", allowed: "60..604800 seconds (clamped; a bad value falls back to the default)", unset: "21600 s: one lag alert per consumer every six hours; read only while SUBSTRATE_CONSUMER_LAG_ALERT is on", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_CONSOLIDATION_WATCH", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no bank consolidation state is read and nothing is enqueued; on: every fifteen minutes each configured bank's failed and pending consolidation counts are read, failed operations are re-queued and failed units recovered and re-run for at most three rounds with a doubling backoff, and a bank still failing after the last round enqueues one fabric.alert.consolidation.failed alert per episode through the outbox", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_NATS_URL", kind: "string", plane: "index", default: "unset", allowed: "nats:// (loopback hosts only) or tls:// URL with a host", unset: "required while SUBSTRATE_NATS is shadow or enforce, and boot refuses without it or with a non-loopback nats:// URL; ignored while SUBSTRATE_NATS is off", readBy: "mcp-server/config.ts", documented: false },
	{ name: "CHAIN_BRIDGE_NATS_URL", kind: "string", plane: "index", default: "none", allowed: "nats://, nats+tls:// or tls:// URL with a host", unset: "the chain bridge publisher falls back to SUBSTRATE_NATS_URL in its process environment (delivered by the unit's EnvironmentFile); with neither set it resolves no endpoint and publishes nothing", readBy: "mcp-server/chain-bridge-publisher.ts", documented: false },
	{ name: "CHAIN_BRIDGE_SOON_RPC_URL", kind: "string", plane: "ledger", default: "http://127.0.0.1:8899", allowed: "HTTP(S) base URL of a SOON RPC endpoint", unset: "the default: the loopback nginx-fronted SOON RPC on port 8899", readBy: "mcp-server/chain-bridge-run.ts", documented: false },
	{ name: "CHAIN_BRIDGE_STATE_PATH", kind: "path", plane: "ledger", default: "/var/lib/chain-bridge/state.json", allowed: "absolute file path", unset: "the default state file path", readBy: "mcp-server/chain-bridge-run.ts", documented: false },
	{ name: "CHAIN_BRIDGE_SKIP_FAILED_ANCHOR", kind: "toggle", plane: "ledger", default: "off", allowed: "1 (anything else is ignored)", unset: "off: a failed anchor blocks later anchors until it succeeds; set to 1 for one start to skip the persisted failed anchor, which stays visible in the log and the state file", readBy: "mcp-server/chain-bridge-run.ts", documented: false },
	{ name: "CHAIN_BRIDGE_DISABLE_ANCHORS", kind: "toggle", plane: "ledger", default: "off", allowed: "1 (anything else is ignored)", unset: "off: the devnet anchor journal scan and follow run; 1: anchors are disabled for this process (test instances) while the SOON slot poll and heartbeat still run", readBy: "mcp-server/chain-bridge-run.ts", documented: false },
	{ name: "SUBSTRATE_NATS_STREAM_MAX_BYTES", kind: "number", plane: "index", default: "unset", allowed: "positive integer (bytes)", unset: "the FABRIC stream is created with the template's 1 GiB cap; lower it when the fabric is a tenant on a shared broker whose store cannot reserve that", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_NATS_STREAM", kind: "string", plane: "index", default: "unset", allowed: "a JetStream stream name", unset: "the plane creates and reads its own FABRIC stream; set it to an existing stream that already captures fabric.> (never created or altered by the plane)", readBy: "mcp-server/config.ts", documented: false },
	// phase-119a:begin: v1.18 phase 119 (Qdrant vector, Redpanda stream and ClickHouse OLAP planes, NF1-NF9). Every row is off or unset by default, and off is byte-identical to today.
	{ name: "SUBSTRATE_QDRANT", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce", unset: "off: no Qdrant connection opens, nothing is sent, and the qdrant status row reads unknown", readBy: "mcp-server/planes/qdrant.ts", documented: false },
	{ name: "SUBSTRATE_QDRANT_URL", kind: "string", plane: "index", default: "unset", allowed: "https:// URL with a host, or http:// with a loopback host only", unset: "required while SUBSTRATE_QDRANT is shadow or enforce, and boot refuses without it or with a plaintext non-loopback URL; ignored while off", readBy: "mcp-server/planes/qdrant.ts", documented: false },
	{ name: "SUBSTRATE_QDRANT_API_KEY", kind: "secret-ref", plane: "index", default: "unset", allowed: "API key, sent as the api-key header to Qdrant", unset: "no api-key header is sent; ignored while SUBSTRATE_QDRANT is off", readBy: "mcp-server/planes/qdrant.ts", documented: false },
	{ name: "SUBSTRATE_REDPANDA", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce", unset: "off: no Redpanda HTTP Proxy connection opens, nothing is sent, and the redpanda status row reads unknown", readBy: "mcp-server/planes/redpanda.ts", documented: false },
	{ name: "SUBSTRATE_REDPANDA_PROXY_URL", kind: "string", plane: "index", default: "unset", allowed: "https:// URL with a host, or http:// with a loopback host only (the Redpanda HTTP Proxy)", unset: "required while SUBSTRATE_REDPANDA is shadow or enforce, and boot refuses without it or with a plaintext non-loopback URL; ignored while off", readBy: "mcp-server/planes/redpanda.ts", documented: false },
	{ name: "SUBSTRATE_CLICKHOUSE", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce", unset: "off: no ClickHouse connection opens, nothing is sent, and the clickhouse status row reads unknown", readBy: "mcp-server/planes/clickhouse.ts", documented: false },
	{ name: "SUBSTRATE_CLICKHOUSE_URL", kind: "string", plane: "index", default: "unset", allowed: "https:// URL with a host, or http:// with a loopback host only (the ClickHouse HTTP interface)", unset: "required while SUBSTRATE_CLICKHOUSE is shadow or enforce, and boot refuses without it or with a plaintext non-loopback URL; ignored while off", readBy: "mcp-server/planes/clickhouse.ts", documented: false },
	{ name: "SUBSTRATE_CLICKHOUSE_USER", kind: "string", plane: "index", default: "unset", allowed: "ClickHouse user name", unset: "no authorization header is sent; ignored while SUBSTRATE_CLICKHOUSE is off", readBy: "mcp-server/planes/clickhouse.ts", documented: false },
	{ name: "SUBSTRATE_CLICKHOUSE_PASSWORD", kind: "secret-ref", plane: "index", default: "unset", allowed: "ClickHouse password, sent in a basic-auth header", unset: "an empty password is sent with the user; ignored while SUBSTRATE_CLICKHOUSE is off", readBy: "mcp-server/planes/clickhouse.ts", documented: false },
	{ name: "SUBSTRATE_SUPERSET", kind: "toggle", plane: "observability", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: nothing is sent to Superset, and POST /superset/alert and GET /superset/view answer 404", readBy: "mcp-server/planes/superset.ts", documented: true, doc: "docs/runbooks/superset-twin.md" },
	{ name: "SUBSTRATE_SUPERSET_URL", kind: "string", plane: "observability", default: "unset", allowed: "https:// URL with a host, or http:// with a loopback host only", unset: "required while SUBSTRATE_SUPERSET is on, and boot refuses without it; ignored while off", readBy: "mcp-server/planes/superset.ts", documented: true, doc: "docs/runbooks/superset-twin.md" },
	{ name: "SUBSTRATE_SUPERSET_USER", kind: "string", plane: "observability", default: "unset", allowed: "Superset user holding the substrate_service role and no other", unset: "required while SUBSTRATE_SUPERSET is on, and boot refuses without it; ignored while off", readBy: "mcp-server/planes/superset.ts", documented: true, doc: "docs/runbooks/superset-twin.md" },
	{ name: "SUBSTRATE_SUPERSET_PASSWORD", kind: "secret-ref", plane: "observability", default: "unset", allowed: "that user's password", unset: "required while SUBSTRATE_SUPERSET is on, and boot refuses without it; ignored while off", readBy: "mcp-server/planes/superset.ts", documented: true, doc: "docs/runbooks/superset-twin.md" },
	{ name: "SUBSTRATE_SUPERSET_WEBHOOK_SECRET", kind: "secret-ref", plane: "observability", default: "unset", allowed: "32 to 128 letters, digits, - or _", unset: "POST /superset/alert takes a bearer only; set, it also takes HTTP Basic with user superset and this password; ignored while SUBSTRATE_SUPERSET is off", readBy: "mcp-server/planes/superset.ts", documented: true, doc: "docs/runbooks/cloud-accounts.md" },
	{ name: "SUBSTRATE_SUPERSET_BROWSER_SIGNIN", kind: "toggle", plane: "observability", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: GET /superset/view takes a bearer only; on: it also takes HTTP Basic with a surface token as the password, and a refused call asks the browser for one", readBy: "mcp-server/planes/superset.ts", documented: true, doc: "docs/runbooks/cloud-accounts.md" },
	{ name: "SUBSTRATE_ICEBERG", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce", unset: "off: scripts/iceberg-lakehouse.ts opens nothing and exits 0, and check:resources leaves its Iceberg leg off; shadow reads and plans, enforce commits snapshots. The server never opens the catalog", readBy: "mcp-server/planes/iceberg.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_ICEBERG_CATALOG_URL", kind: "string", plane: "index", default: "unset", allowed: "https:// URL with its path, or http:// with a loopback host only; no credentials or query (the Iceberg REST catalog)", unset: "required while SUBSTRATE_ICEBERG is shadow or enforce, and boot refuses without it; ignored while off", readBy: "mcp-server/planes/iceberg.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_ICEBERG_WAREHOUSE", kind: "string", plane: "index", default: "unset", allowed: "the warehouse name the catalog knows", unset: "the catalog's configuration is asked for without a warehouse; ignored while SUBSTRATE_ICEBERG is off", readBy: "mcp-server/planes/iceberg.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_ICEBERG_CLIENT_ID", kind: "string", plane: "index", default: "unset", allowed: "the lakehouse's Polaris principal client id", unset: "the lakehouse opener keeps its R2 wiring; set with its companions, the opener opens the estate's Polaris catalog and warehouse bucket instead", readBy: "mcp-server/iceberg-lakehouse-polaris.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_ICEBERG_CLIENT_SECRET", kind: "secret-ref", plane: "index", default: "unset", allowed: "that principal's client secret; catalog bearer tokens are minted from it and no bearer is ever configured", unset: "required while SUBSTRATE_ICEBERG_CLIENT_ID is set, and the opener refuses without it", readBy: "mcp-server/iceberg-lakehouse-polaris.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_ICEBERG_OAUTH_SCOPE", kind: "string", plane: "index", default: "unset", allowed: "an OAuth2 scope, for instance PRINCIPAL_ROLE:<role>", unset: "the token is asked for with no scope, which the catalog reads as every role the principal holds", readBy: "mcp-server/iceberg-lakehouse-polaris.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_ICEBERG_S3_ENDPOINT", kind: "string", plane: "index", default: "unset", allowed: "https:// URL with a host, or http:// with a loopback host only (the warehouse bucket's S3 endpoint)", unset: "required while SUBSTRATE_ICEBERG_CLIENT_ID is set, and the opener refuses without it", readBy: "mcp-server/iceberg-lakehouse-polaris.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_ICEBERG_S3_ACCESS_KEY_ID", kind: "string", plane: "index", default: "unset", allowed: "the lakehouse's own S3 key id for the warehouse bucket", unset: "required while SUBSTRATE_ICEBERG_CLIENT_ID is set, and the opener refuses without it", readBy: "mcp-server/iceberg-lakehouse-polaris.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_ICEBERG_S3_SECRET_ACCESS_KEY", kind: "secret-ref", plane: "index", default: "unset", allowed: "that key's secret", unset: "required while SUBSTRATE_ICEBERG_CLIENT_ID is set, and the opener refuses without it", readBy: "mcp-server/iceberg-lakehouse-polaris.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_ICEBERG_S3_REGION", kind: "string", plane: "index", default: "us-east-1", allowed: "an S3 region name", unset: "us-east-1", readBy: "mcp-server/iceberg-lakehouse-polaris.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_VECTOR_SYNC", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no memory entry is embedded or upserted into Qdrant and the sync cursor never moves", readBy: "mcp-server/embedding-sync.ts", documented: false },
	{ name: "SUBSTRATE_CDC_RELAY", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the outbox relay does not publish to Redpanda", readBy: "mcp-server/cdc-relay.ts", documented: false },
	{ name: "SUBSTRATE_DATAPLANE_ROUTER", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: every data class keeps its fixed route and no plane state is consulted", readBy: "mcp-server/dataplane-router.ts", documented: false },
	// phase-119a:end
	// phase-120a:begin: v1.18 phase 120 (recall intelligence on the vector plane, NF10-NF15). Every row is off by default, and off is byte-identical to today.
	{ name: "SUBSTRATE_RECALL_HYBRID", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce (a bad value refuses boot)", unset: "off: no vector search runs; shadow computes the fused order and counts what it would add, serving the caller's own answer; enforce appends up to five vector-only entries the caller may see", readBy: "mcp-server/recall-enhance.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_RERANK", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: entries keep the index order; on: they are reordered by fused rank and per-kind feedback utility (MF26 decay state; no feedback means no change)", readBy: "mcp-server/recall-enhance.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_EXPAND", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the vector leg embeds the query as typed; on: up to three Nexus concept names are appended first (Nexus down means none)", readBy: "mcp-server/recall-enhance.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_SEMANTIC_CACHE", kind: "toggle", plane: "cache", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no query is embedded for caching; on: a near-identical query (same surface, scope, limit and write epoch, cosine at or above 0.985) is answered from a 60 s in-process cache", readBy: "mcp-server/recall-enhance.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_NEGATIVE", kind: "toggle", plane: "cache", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: every search runs its fan-out; on: a repeat of a query that found nothing (same surface, scope and write epoch, within 60 s) skips it", readBy: "mcp-server/recall-enhance.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_EXPLAIN", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the reply carries no trace; on: it carries a trace of each entry's per-source rank contributions and rerank move", readBy: "mcp-server/recall-enhance.ts", documented: false },
	// phase-120a:end
	// phase-121a:begin: v1.18 phase 121 (cognition and self-learning, NF16-NF20). Every row is off by default, and off is byte-identical to today.
	{ name: "SUBSTRATE_RETAIN_CLASS", kind: "mode", plane: "recall", default: "off", allowed: "off | shadow | enforce (a bad value refuses boot)", unset: "off: a retained item carries only its writer and kind tags; shadow classifies each entry (decision, gotcha, preference, fact) and counts disagreements between kind and text; enforce also adds a class:<name> tag. The Hindsight bank stays the writer's", readBy: "mcp-server/memory-retain.ts", documented: false },
	{ name: "SUBSTRATE_CONSOLIDATE", kind: "mode", plane: "recall", default: "off", allowed: "off | shadow | enforce (a bad value refuses boot)", unset: "off: no consolidation runs; shadow plans one provenance-named summary per group of 3 or more alike recent entries per writer and writes nothing; enforce observes each summary into that writer's own Nexus space (the only v1.18 Nexus write)", readBy: "mcp-server/cognition-runtime.ts", documented: false },
	{ name: "SUBSTRATE_PLAN_HINT", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: a claim reply has no plan_hint; on: a granted claim carries up to three Nexus assertions that mention its Linear identifier or node id (one read-only recall under 800 ms)", readBy: "mcp-server/plan-hint.ts", documented: false },
	{ name: "SUBSTRATE_CALIBRATION", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no calibration is kept; on: each stored feedback verdict is scored against the source bandit's belief before it moves it (needs SUBSTRATE_RECALL_FEEDBACK on and SUBSTRATE_RECALL_BANDIT not off); in-process, reset on restart", readBy: "mcp-server/confidence-calibration.ts", documented: false },
	{ name: "SUBSTRATE_REINFORCE", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no due list is computed; on: an hourly read-only pass lists high-utility memories that have started to decay (needs the MF26 decay state)", readBy: "mcp-server/reinforcement.ts", documented: false },
	// phase-121a:end
	// phase-122a:begin: v1.18 phase 122 (analytics on the OLAP and stream planes, NF22, NF24). Every row is off by default, and off is byte-identical to today.
	{ name: "SUBSTRATE_RECALL_TELEMETRY", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: a memory search publishes nothing; on (with Redpanda not off): each search publishes one event to fabric-telemetry.recall (a hash of the query and counts, never text), fire-and-forget", readBy: "mcp-server/extra-planes-analytics.ts", documented: false },
	{ name: "SUBSTRATE_TOOL_TELEMETRY", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: a tool call publishes nothing and the sink does not read the tool topic; on (with Redpanda not off): each MCP tool call publishes one event to fabric-telemetry.tool (surface, tool name, outcome, latency; never arguments), fire-and-forget. Create the topic and the substrate_tool_events table first", readBy: "mcp-server/extra-planes-analytics.ts", documented: false },
	{ name: "SUBSTRATE_TELEMETRY_SINK", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no loop drains the telemetry topic; on (needs Redpanda and ClickHouse not off): a loop inserts each recall event into substrate_recall_events (and, with SUBSTRATE_TOOL_TELEMETRY on, each tool event into substrate_tool_events) and commits an offset only after the rows are flushed. The tables are created by the operator (docs/runbooks/clickhouse-telemetry.md)", readBy: "mcp-server/extra-planes-analytics.ts", documented: false },
	{ name: "SUBSTRATE_EMBEDDING_DRIFT", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no drift is computed; on (needs the Qdrant embedding sync running): each bank's embedded vectors feed a centroid drift detector that logs one line per drifting run", readBy: "mcp-server/embedding-drift.ts", documented: false },
	// phase-122a:end
	// phase-123a:begin: v1.18 phase 123 (trust and operations, NF28 and NF29). Both are off by default, and off is byte-identical to today.
	{ name: "SUBSTRATE_WRITE_GUARD", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce (a bad value refuses boot)", unset: "off: no text is judged; shadow counts texts that read as an instruction to whoever recalls them and writes as before; enforce refuses them as guard.injection and stores nothing", readBy: "mcp-server/write-guard.ts", documented: false },
	{ name: "SUBSTRATE_MEMORY_QUOTA", kind: "number", plane: "index", default: "unset", allowed: "an integer of 1 or more: the most live entries one writer may hold", unset: "no quota; a write at the cap is refused quota.exceeded, and a supersession never counts against it. A bad value is no quota", readBy: "mcp-server/memory-quota.ts", documented: false },
	// phase-123a:end
	// phase-113a: v117 phase 113 (recall intelligence). All four are off or at their defaults, and off is byte-identical to today.
	{ name: "SUBSTRATE_RECALL_FEEDBACK", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: memory_feedback is refused feedback-disabled and recall ids are not recorded", readBy: "mcp-server/config.ts", documented: false },
	// phase-113g:begin
	{ name: "SUBSTRATE_RECALL_GREPTIME", kind: "mode", plane: "recall", default: "off", allowed: "off | on | enforce (case- and space-insensitive; anything else is off)", unset: "off: no greptime leg; on: a memory search also offers up to five of the caller's own surface's recent events from the graphs its served entries belong to, whose reduced summary names a query term (MF7); reads 100 newest per graph, fail-open; enforce: as on, but boot refuses without a recorded SUBSTRATE_RECALL_GREPTIME_EVIDENCE row; the env var alone never suffices — the row id must also be recorded in RECORDED_GREPTIME_SOAK_ROWS in greptime-mode.ts (a reviewed code change), and until one is recorded enforce always refuses (XFD-76)", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_GREPTIME_EVIDENCE", kind: "string", plane: "recall", default: "unset", allowed: "MF7-SOAK-<YYYY-MM-DD>-<sha256hex>: the recorded shadow-soak evidence row id", unset: "no evidence row: SUBSTRATE_RECALL_GREPTIME=enforce refuses boot naming SUBSTRATE_RECALL_GREPTIME; a well-formed value alone never satisfies the gate — it must name a row recorded in RECORDED_GREPTIME_SOAK_ROWS (greptime-mode.ts), empty until the soak window runs, so enforce cannot boot yet; off/on are unaffected (XFD-76)", readBy: "mcp-server/config.ts", documented: false },
	// phase-113g:end
	// phase-121e:begin
	{ name: "SUBSTRATE_RECALL_REPLAY", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no recall is recorded for counterfactual replay; on (with Redpanda not off): each recall the substrate computes publishes one record to fabric-cdc.recall, holding its recall id and each served entry's key and per-source ranks, never query or entry text (NF21)", readBy: "mcp-server/config.ts", documented: false },
	// phase-121e:end
	{ name: "SUBSTRATE_RECALL_BANDIT", kind: "mode", plane: "cache", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: the static source mix is served and no outcome moves the bandit state", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_BANDIT_FLOOR", kind: "number", plane: "cache", default: "0.05", allowed: "a number in 0..1", unset: "0.05; under enforce each source keeps at least this share, capped at one fifth for the five sources", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_BANDIT_MIN_SAMPLES", kind: "number", plane: "cache", default: "30", allowed: "a non-negative integer", unset: "30 outcomes per intent before the bandit may move its mix; no outcome at all always serves the static mix", readBy: "mcp-server/config.ts", documented: false },
	// phase-116a: v117 phase 116 (learning loops and cache intelligence). Both are off by default, and off is byte-identical to today.
	{ name: "SUBSTRATE_CACHE_ADAPTIVE", kind: "toggle", plane: "cache", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: every entry keeps its class TTL, no telemetry is read or written, and no entry carries an expiry", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_PREFETCH", kind: "toggle", plane: "cache", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no follow-up transition is learned and nothing is published on fabric.learn.prefetch", readBy: "mcp-server/config.ts", documented: false },
	// phase-116c: v117 phase 116 (MF26 utility-driven recall decay). Off by default; off reads no decay state and ranks as today.
	{ name: "SUBSTRATE_RECALL_DECAY", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: memory search ranks by plane score with no utility-driven decay and reads no recall_decay_state", readBy: "mcp-server/config.ts", documented: false },
	// phase-116c:end
	// phase-117a:begin: v117 phase 117A (MF27 memory health scorecard, MF28 canary golden set). Both are off by default; off reads nothing, publishes nothing and arms no timer.
	{ name: "SUBSTRATE_MEMORY_HEALTH", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the memory health scorecard reads no bank counts and reports disabled", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_CANARY_GOLDEN", kind: "mode", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no canary plane is called, no fabric.alert.recall is published and no timer is armed", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_CANARY_GOLDEN_FILE", kind: "string", plane: "recall", default: "unset", allowed: "a path to a JSON golden set (canary-golden-set.ts); blank is unset", unset: "off: no golden set is read, no canary run happens and no timer is armed", readBy: "mcp-server/config.ts", documented: false },
	// phase-117a:end
	// phase-117b: v117 phase 117 (MF29 anomaly detection). Off by default; off reads no source series and publishes no fabric.alert.anomaly.
	{ name: "SUBSTRATE_ANOMALY_DETECT", kind: "toggle", plane: "observability", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no source's latency or error-rate series is read and no fabric.alert.anomaly alert is published", readBy: "mcp-server/config.ts", documented: false },
	// phase-117b:end
	{ name: "SUBSTRATE_LEDGER_ARCHIVE_GATE", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the ledger TTL step runs without a verified-manifest gate", readBy: "mcp-server/greptime.ts", documented: false },
	{ name: "SUBSTRATE_LEDGER_ARCHIVE_BUCKET", kind: "string", plane: "ledger", default: "none", allowed: "S3 bucket name", unset: "the archive gate refuses the ledger TTL step while SUBSTRATE_LEDGER_ARCHIVE_GATE=on", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_LEDGER_ARCHIVE_PREFIX", kind: "string", plane: "ledger", default: "ledger-archive/", allowed: "relative S3 key prefix", unset: "ledger-archive/ is the archive key prefix", readBy: "mcp-server/config.ts", documented: false },
	// v1.19 phase 130 (XFD-11, XFD-18, XFD-19): the archive bucket on Cloudflare R2. Unset is byte-identical to before.
	{ name: "SUBSTRATE_R2_ENDPOINT", kind: "string", plane: "ledger", default: "unset", allowed: "https://<account>.r2.cloudflarestorage.com, or http:// with a loopback host only", unset: "the archive bucket is reached through Bun's standard S3 environment; set, it is on R2 and the archive gate also needs a bucket lock", readBy: "mcp-server/r2.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_R2_ACCESS_KEY_ID", kind: "secret-ref", plane: "ledger", default: "unset", allowed: "R2 S3 access key id", unset: "required while SUBSTRATE_R2_ENDPOINT is set, and boot refuses without it; ignored otherwise", readBy: "mcp-server/r2.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_R2_SECRET_ACCESS_KEY", kind: "secret-ref", plane: "ledger", default: "unset", allowed: "R2 S3 secret access key", unset: "required while SUBSTRATE_R2_ENDPOINT is set, and boot refuses without it; ignored otherwise", readBy: "mcp-server/r2.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_R2_ARCHIVE_ACCESS_KEY_ID", kind: "secret-ref", plane: "ledger", default: "unset", allowed: "R2 S3 access key id for the ledger archive only", unset: "the ledger archive uses SUBSTRATE_R2_ACCESS_KEY_ID; set without SUBSTRATE_R2_ARCHIVE_SECRET_ACCESS_KEY, boot refuses; ignored while SUBSTRATE_R2_ENDPOINT is unset", readBy: "mcp-server/r2.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_R2_ARCHIVE_SECRET_ACCESS_KEY", kind: "secret-ref", plane: "ledger", default: "unset", allowed: "R2 S3 secret access key for the ledger archive only", unset: "the ledger archive uses SUBSTRATE_R2_SECRET_ACCESS_KEY; set without SUBSTRATE_R2_ARCHIVE_ACCESS_KEY_ID, boot refuses; ignored while SUBSTRATE_R2_ENDPOINT is unset", readBy: "mcp-server/r2.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_R2_ICEBERG_ACCESS_KEY_ID", kind: "secret-ref", plane: "ledger", default: "unset", allowed: "R2 S3 access key id for the Iceberg lakehouse writer only", unset: "the Iceberg lakehouse writer uses SUBSTRATE_R2_ACCESS_KEY_ID; set without SUBSTRATE_R2_ICEBERG_SECRET_ACCESS_KEY, boot refuses; ignored while SUBSTRATE_R2_ENDPOINT is unset", readBy: "mcp-server/r2.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_R2_ICEBERG_SECRET_ACCESS_KEY", kind: "secret-ref", plane: "ledger", default: "unset", allowed: "R2 S3 secret access key for the Iceberg lakehouse writer only", unset: "the Iceberg lakehouse writer uses SUBSTRATE_R2_SECRET_ACCESS_KEY; set without SUBSTRATE_R2_ICEBERG_ACCESS_KEY_ID, boot refuses; ignored while SUBSTRATE_R2_ENDPOINT is unset", readBy: "mcp-server/r2.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_R2_API_TOKEN", kind: "secret-ref", plane: "ledger", default: "unset", allowed: "Cloudflare API token that reads bucket locks and uses R2 Data Catalog", unset: "with SUBSTRATE_R2_ENDPOINT set the archive gate refuses every TTL (retention_unreadable), and the Iceberg catalog is called without a token", readBy: "mcp-server/r2.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SUBSTRATE_R2_BUDGET_ALERT", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: fabric_status has no r2 row; on: it carries this process's class A and B call counts and turns degraded at 80 percent of the free monthly allowance. Report only", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/iceberg-lakehouse.md" },
	{ name: "SOLANA_RPC_URL", kind: "string", plane: "ledger", default: "https://api.devnet.solana.com", allowed: "URL", unset: "public devnet", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_EVM_ANCHOR", kind: "mode", plane: "ledger", default: "off", allowed: "on | 1 | true | yes; auto (the anchor job turns chain B on once the network answers); off | 0 | false | no (case-insensitive; anything else is off, and the anchor job warns)", unset: "off: no EVM I/O, no anchors_evm table, and anchoring, verification and the divergence sweep are unchanged", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVM_ANCHOR_NETWORK", kind: "mode", plane: "ledger", default: "amoy", allowed: "amoy | sepolia | expchain", unset: "Polygon Amoy (chain id 80002)", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVM_RPC_URL", kind: "string", plane: "ledger", default: "the network's public testnet endpoint", allowed: "https testnet URL (http to loopback only) without userinfo, query or fragment", unset: "the network's public testnet endpoint", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVM_WITNESS_RPC_URL", kind: "string", plane: "ledger", default: "none", allowed: "as SUBSTRATE_EVM_RPC_URL, on another host", unset: "chain B alone never makes a result anchored at quorum 1", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVM_GENESIS", kind: "string", plane: "ledger", default: "pinned for amoy and sepolia", allowed: "0x and 64 hex", unset: "the pinned genesis hash; expchain has none, so chain B is refused there until it is set, except with SUBSTRATE_EVM_ANCHOR=auto", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVM_GENESIS_FILE", kind: "path", plane: "ledger", default: "/var/lib/substrate/evm-genesis.json", allowed: "path of the genesis pin the anchor job writes in auto", unset: "the default path; read only with SUBSTRATE_EVM_ANCHOR=auto and no genesis hash configured", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVM_ANCHOR_ADDRESS", kind: "string", plane: "ledger", default: "none", allowed: "comma-separated 0x addresses; the first signs", unset: "with SUBSTRATE_EVM_ANCHOR on, chain B is refused", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVM_KEYSTORE", kind: "path", plane: "ledger", default: "none", allowed: "absolute path of a Foundry keystore file", unset: "nothing is sent on chain B", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVM_PASSWORD_FILE", kind: "path", plane: "ledger", default: "none", allowed: "absolute path of the keystore's password file", unset: "nothing is sent on chain B", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_EVM_CAST", kind: "path", plane: "ledger", default: "/root/.foundry/bin/cast", allowed: "absolute path of Foundry cast", unset: "the default path", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SUBSTRATE_ANCHOR_QUORUM", kind: "mode", plane: "ledger", default: "1", allowed: "1 | 2", unset: "1: chain A confirming is anchored, chain B alone only with an agreeing witness endpoint; ignored while SUBSTRATE_EVM_ANCHOR is off", readBy: "mcp-server/config.ts", documented: true, doc: "docs/greptime-ledger.md" },
	{ name: "SOLANA_ANCHOR_KEYPAIR", kind: "path", plane: "ledger", default: "none", allowed: "keypair file path", unset: "the hourly anchor job is not configured", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_REALM_STATE_DIR", kind: "path", plane: "brief", default: "none", allowed: "Realm state directory path", unset: "no realm line in the brief", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SOLANA_ANCHOR_PUBKEY", kind: "string", plane: "ledger", default: "none", allowed: "public key", unset: "anchors are not verified against a key", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_ANCHOR_SIGNER_SET", kind: "string", plane: "ledger", default: "none", allowed: "JSON array of up to 16 signer entries {pubkey, valid_from_ms, valid_until_ms or null, label}", unset: "the verifier's signer set starts from SOLANA_ANCHOR_PUBKEY alone (valid from the epoch, no end); a malformed value makes checkpoint_verify and memory_verify answer unverified, never an empty set", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/anchor-signer-rotation.md" },
	{ name: "SUBSTRATE_ZK_PROOF", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no anchored hour is proved, there is no anchors_zk table, and verification reports no zk section", readBy: "mcp-server/config.ts", documented: true, doc: "docs/dataplane/ledger-proofs.md" },
	{ name: "SUBSTRATE_ZK_PROGRAM_ID", kind: "string", plane: "ledger", default: "none", allowed: "base58 program id on Solana devnet", unset: "with SUBSTRATE_ZK_PROOF on, the proof job refuses and verification answers zk unverified", readBy: "mcp-server/config.ts", documented: true, doc: "docs/dataplane/ledger-proofs.md" },
	{ name: "SUBSTRATE_ZK_PROVER", kind: "path", plane: "ledger", default: "none", allowed: "absolute path of the ledger-root-zk binary", unset: "with SUBSTRATE_ZK_PROOF on, the proof job refuses; verification does not use it", readBy: "mcp-server/config.ts", documented: true, doc: "docs/dataplane/ledger-proofs.md" },
	{ name: "SUBSTRATE_SOON_ANCHOR", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: nothing is sent to or read from the SOON chain, there is no anchors_soon table, and verification reports no soon section", readBy: "mcp-server/config.ts", documented: true, doc: "infra/soon-testnet/README.md" },
	{ name: "SUBSTRATE_SOON_RPC_URL", kind: "string", plane: "ledger", default: "http://127.0.0.1:8899", allowed: "http(s) URL without userinfo or fragment, not naming mainnet or testnet", unset: "the loopback SOON RPC", readBy: "mcp-server/config.ts", documented: true, doc: "infra/soon-testnet/README.md" },
	{ name: "SUBSTRATE_SOON_GENESIS", kind: "string", plane: "ledger", default: "none", allowed: "base58 genesis hash of the SOON chain", unset: "with SUBSTRATE_SOON_ANCHOR on, the witness is refused", readBy: "mcp-server/config.ts", documented: true, doc: "infra/soon-testnet/README.md" },
	// phase-G5:begin
	{ name: "SUBSTRATE_EVENT_SEQ", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: events carry no _seq and events_verify reports no sequence section; a caller-supplied _seq is left as it was", readBy: "mcp-server/config.ts, mcp-server/event-seq.ts", documented: false, doc: "docs/event-sequence.md" },
	// phase-G5:end
	// phase-G4:begin
	{ name: "SUBSTRATE_EVENT_ID", kind: "mode", plane: "ledger", default: "random", allowed: "random | deterministic (case- and space-insensitive; anything else is random)", unset: "random: every event id is a fresh random evt_ value, as before", readBy: "mcp-server/config.ts, mcp-server/event-id.ts", documented: false, doc: "docs/event-id.md" },
	// phase-G4:end
	// phase-G16:begin
	{ name: "SUBSTRATE_EVENT_BATCH", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: events_emit_batch is not registered and the emit path is unchanged", readBy: "mcp-server/config.ts, mcp-server/service.ts", documented: false, doc: "docs/event-batch.md" },
	// phase-G16:end
	// phase-G13:begin
	{ name: "SUBSTRATE_EVENT_GATE", kind: "mode", plane: "ledger", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: external emits are redacted at ingest exactly as before and no defect notes are written", readBy: "mcp-server/config.ts, mcp-server/event-gate.ts", documented: false, doc: "docs/event-gate.md" },
	// phase-G13:end
	// phase-J4:begin
	{ name: "SUBSTRATE_VERDICTS", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: verdict_record and verdict_trace are not registered", readBy: "mcp-server/config.ts, mcp-server/verdict-graph.ts", documented: false, doc: "docs/verdict-graph.md" },
	// phase-J4:end
	// phase-J5:begin
	{ name: "SUBSTRATE_GATE_PRECEDENT", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: gate_precedent and gate_precedent_record are not registered", readBy: "mcp-server/config.ts, mcp-server/gate-precedent.ts", documented: false, doc: "docs/gate-precedent.md" },
	// phase-J5:end
	// insights:begin
	{ name: "SUBSTRATE_INSIGHTS", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: insight_list and insight_run are not registered and GET /insights does not exist", readBy: "mcp-server/config.ts, mcp-server/insights/flag.ts", documented: true, doc: "docs/insights.md" },
	// insights:end
	// phase-J6:begin
	{ name: "SUBSTRATE_DIFF_RISK", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: diff_risk_record and diff_risk are not registered", readBy: "mcp-server/config.ts, mcp-server/diff-risk.ts", documented: false, doc: "docs/diff-risk.md" },
	// phase-J6:end
	// phase-J7:begin
	{ name: "SUBSTRATE_FAILURE_MODES", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: failure_record, failure_preflight and failure_library are not registered", readBy: "mcp-server/config.ts, mcp-server/failure-modes.ts", documented: false, doc: "docs/failure-modes.md" },
	// phase-J7:end
	// phase-J8:begin
	{ name: "SUBSTRATE_PHASE_ENTRY", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: phase_entry is not registered", readBy: "mcp-server/config.ts, mcp-server/phase-entry.ts, mcp-server/service.ts", documented: false, doc: "docs/phase-entry.md" },
	// phase-J8:end
	// phase-J10:begin
	{ name: "SUBSTRATE_PROGRAMME_GRAPH", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: programme_member and programme_frontier are not registered", readBy: "mcp-server/config.ts, mcp-server/programme-graph.ts, mcp-server/service.ts", documented: false, doc: "docs/programme-graph.md" },
	// phase-J10:end
	// phase-J9:begin
	{ name: "SUBSTRATE_LOOP_DEPENDENCIES", kind: "mode", plane: "ledger", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: loop_dependency_declare and loop_dependencies are not registered and graph_claim is unchanged; shadow: a claim of a held node carries loop_dependencies.would_refuse; enforce: a held node's claim is refused before the lease is taken", readBy: "mcp-server/config.ts, mcp-server/loop-dependencies.ts, mcp-server/service.ts", documented: false, doc: "docs/loop-dependencies.md" },
	// phase-J9:end
	// phase-J11:begin
	{ name: "SUBSTRATE_SUBGRAPH_LIBRARY", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: subgraph_publish, subgraph_list, subgraph_get and subgraph_instantiate are not registered", readBy: "mcp-server/config.ts, mcp-server/subgraph-library.ts, mcp-server/service.ts", documented: false, doc: "docs/subgraph-library.md" },
	// phase-J11:end
	// phase-J2:begin
	{ name: "SUBSTRATE_LOOP_BUDGET", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: loop_budget_set and loop_budget are not registered and no budget is enforced or advised", readBy: "mcp-server/config.ts, mcp-server/loop-budget.ts", documented: false, doc: "docs/loop-budget.md" },
	// phase-J2:end
	// phase-J3:begin
	{ name: "SUBSTRATE_LOOP_REPLAY", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: loop_replay is not registered", readBy: "mcp-server/config.ts, mcp-server/loop-replay-trace.ts", documented: false, doc: "docs/loop-replay.md" },
	// phase-J3:end
	// phase-J1:begin
	{ name: "SUBSTRATE_LOOP_HEALTH", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: loop_health and loop_observatory are not registered and no halt advice is written", readBy: "mcp-server/config.ts, mcp-server/loop-health.ts", documented: false, doc: "docs/loop-health.md" },
	{ name: "SUBSTRATE_LOOP_HEALTH_MAX_ITERATIONS", kind: "number", plane: "ledger", default: "5", allowed: "1 to 100", unset: "5: a node executed more than five times without landing is exhausted", readBy: "mcp-server/config.ts, mcp-server/loop-health.ts", documented: false, doc: "docs/loop-health.md" },
	{ name: "SUBSTRATE_LOOP_HEALTH_CHURN_LIMIT", kind: "number", plane: "ledger", default: "3", allowed: "1 to 100", unset: "3: a node sent back from review three times without landing is churning", readBy: "mcp-server/config.ts, mcp-server/loop-health.ts", documented: false, doc: "docs/loop-health.md" },
	{ name: "SUBSTRATE_LOOP_HEALTH_STALL_S", kind: "number", plane: "ledger", default: "3600", allowed: "60 to 2592000 seconds", unset: "3600: a loop with unfinished work and no transition for an hour is stalled", readBy: "mcp-server/config.ts, mcp-server/loop-health.ts", documented: false, doc: "docs/loop-health.md" },
	// phase-J1:end
	// phase-G15:begin
	{ name: "SUBSTRATE_AGGREGATE_LEASE", kind: "mode", plane: "ledger", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: the aggregate_lease tool is not registered and external emits to a session are never checked against a writer lease", readBy: "mcp-server/config.ts, mcp-server/aggregate-lease.ts", documented: false, doc: "docs/aggregate-lease.md" },
	// phase-G15:end
	// phase-G11:begin
	{ name: "SUBSTRATE_EVENT_SCHEMA", kind: "mode", plane: "ledger", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: external emits of registered (kind, action) pairs are not checked against their payload schema and no mismatch notes are written; events_schemas still lists the registry", readBy: "mcp-server/config.ts, mcp-server/event-schema.ts", documented: false, doc: "docs/event-schema.md" },
	{ name: "SUBSTRATE_EVENT_TYPED_FIELDS", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: events carry no typed v2 fields and no _typed_v2 marker", readBy: "mcp-server/config.ts, mcp-server/event.ts, mcp-server/service.ts", documented: false, doc: "docs/event-contract-v2.md" },
	{ name: "SUBSTRATE_UI_CARDS", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: replies carry no markdown card field", readBy: "mcp-server/config.ts, mcp-server/ui-cards.ts, mcp-server/service.ts", documented: false, doc: "docs/omp-ui-cards.md" },
	// phase-G11:end
	// phase-G14:begin
	{ name: "SUBSTRATE_EVENT_ACK", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: events_ack and events_acks are not registered and event.ack notes are never written", readBy: "mcp-server/config.ts, mcp-server/event-ack.ts", documented: false, doc: "docs/event-ack.md" },
	// phase-G14:end
	// phase-G6:begin
	{ name: "SUBSTRATE_CONSUMERS", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: consumer_register, consumer_retire and consumer_list are not registered and no consumer.* notes are written", readBy: "mcp-server/config.ts, mcp-server/consumer-registry.ts", documented: false, doc: "docs/consumer-registry.md" },
	// phase-G6:end
	// phase-G17:begin
	{ name: "SUBSTRATE_CONSUMER_LAG_SAMPLE_S", kind: "number", plane: "ledger", default: "60", allowed: "0 (off) to 86400 seconds", unset: "60: with SUBSTRATE_CONSUMERS on and the metric history on (SUBSTRATE_METRICS_HISTORY), the worst consumer lag is written to the history every minute; otherwise nothing is sampled", readBy: "mcp-server/config.ts", documented: false, doc: "docs/consumer-lag.md" },
	// phase-G17:end
	// phase-G19:begin
	{ name: "SUBSTRATE_DRILLS", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no reconciliation drill runs on a schedule and drill_status reports it off; drill_run is still an operator's on-demand call when the tools are registered", readBy: "mcp-server/config.ts, mcp-server/drills.ts", documented: false, doc: "docs/drills.md" },
	{ name: "SUBSTRATE_DRILLS_INTERVAL_S", kind: "number", plane: "ledger", default: "900", allowed: "60 to 86400 seconds", unset: "900: the drills run every fifteen minutes, the warehouse sync's cadence", readBy: "mcp-server/config.ts, mcp-server/drills.ts", documented: false, doc: "docs/drills.md" },
	// phase-G19:end
	// phase-G12:begin
	{ name: "SUBSTRATE_EVENT_SIGN", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: events_attest is not registered; it also needs SUBSTRATE_HANDOFF_KEY (without a key it answers event-attest.no-key)", readBy: "mcp-server/config.ts, mcp-server/event-attest.ts", documented: false, doc: "docs/event-attest.md" },
	// phase-G12:end
	// phase-G1:begin
	// phase-G18:begin
	{ name: "SUBSTRATE_RETENTION_PLAN", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the retention_plan tool is not registered; the ledger is never tiered or expired by the substrate either way (the report is plan-only)", readBy: "mcp-server/config.ts, mcp-server/retention-plan.ts", documented: false, doc: "docs/retention-plan.md" },
	{ name: "SUBSTRATE_RETENTION_PLAN_DAYS", kind: "number", plane: "ledger", default: "90", allowed: "1 to 3650 days", unset: "90: events older than 90 days are the plan's tier-out candidates", readBy: "mcp-server/config.ts, mcp-server/retention-plan.ts", documented: false, doc: "docs/retention-plan.md" },
	{ name: "SUBSTRATE_RETENTION_PLAN_KINDS", kind: "string", plane: "ledger", default: "none", allowed: "a JSON object of event kind to days, for example {\"tool.call\": 14}", unset: "none: every kind uses SUBSTRATE_RETENTION_PLAN_DAYS", readBy: "mcp-server/config.ts, mcp-server/retention-plan.ts", documented: false, doc: "docs/retention-plan.md" },
	// phase-G18:end
	// phase-G8:begin
	{ name: "SUBSTRATE_EVENT_STREAM", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: stored events are not appended to a Dragonfly Stream and events_stream_read is not registered; needs DRAGONFLY_URL on the cache endpoint", readBy: "mcp-server/config.ts, mcp-server/event-stream.ts", documented: false, doc: "docs/event-stream.md" },
	{ name: "SUBSTRATE_EVENT_STREAM_MAXLEN", kind: "number", plane: "ledger", default: "10000", allowed: "100 to 1000000", unset: "10000: the ring keeps about the last ten thousand stored events", readBy: "mcp-server/config.ts, mcp-server/event-stream.ts", documented: false, doc: "docs/event-stream.md" },
	// phase-G8:end
	{ name: "SUBSTRATE_EVENT_OUTBOX", kind: "toggle", plane: "ledger", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: stored events are not announced through the dataplane outbox and the sweep does not run; it also needs SUBSTRATE_FABRIC_OUTBOX on, SUBSTRATE_NATS not off and a Postgres URL (otherwise it is on but unwired, and events_outbox_status says so)", readBy: "mcp-server/config.ts, mcp-server/event-outbox.ts", documented: false, doc: "docs/event-outbox.md" },
	{ name: "SUBSTRATE_EVENT_OUTBOX_SWEEP_S", kind: "number", plane: "ledger", default: "300", allowed: "0 (off) or 30 to 86400 seconds", unset: "300: the sweep announces stored events the outbox does not hold every five minutes; a value below 30 is raised to 30", readBy: "mcp-server/config.ts, mcp-server/event-outbox.ts", documented: false, doc: "docs/event-outbox.md" },
	// phase-G1:end
	{ name: "SOLANA_CLI", kind: "path", plane: "ledger", default: "the solana CLI install path", allowed: "binary", unset: "the built-in path", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_LOOP_ANCHOR", kind: "toggle", plane: "ledger", default: "on", allowed: "1 | true | yes | on (case-insensitive; anything else is off)", unset: "off: submitAnchorBatch never calls the submitter and answers dryRun: true; on: one gate batch anchors per call through the memo path", readBy: "mcp-server/loop-anchor-submit.ts", documented: false, doc: "docs/config-reference.md" },
	{ name: "SUBSTRATE_VERIFY_TIMEOUT_MS", kind: "number", plane: "ledger", default: "30000", allowed: "positive ms", unset: "30000 ms", readBy: "mcp-server/config.ts", documented: true },
	{
		name: "SUBSTRATE_EVENT_IDEMPOTENCY",
		kind: "mode",
		plane: "ledger",
		default: "off",
		allowed: "off | accept | enforce (case- and space-insensitive; anything else is off with a boot warning)",
		unset: "off: POST /events ignores idempotency_key and the x-substrate-replay header; nothing is stored and responses are unchanged",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/greptime-ledger.md",
		policy: {
			safe: "off",
			enforcing: "accept",
			step: "set SUBSTRATE_EVENT_IDEMPOTENCY=accept in the unit env and restart; confirm /healthz reports idempotency accept, and only then enable a client spool; enforce only after an EXPLAIN of the lookup against the production ledger",
			rollback: "set off and restart; stored _ik payload keys are ordinary payload data",
			evidence: [],
			manual: "/healthz reports idempotency accept; substrate.events.replay{result=deduplicated} counts replays that found their row and {result=lookup_failed} stays at 0",
		},
	},
	{ name: "SUBSTRATE_LEDGER_SOURCE", kind: "mode", plane: "ledger", default: "dual", allowed: "dual | timescale (case-insensitive, trimmed; anything else is dual)", unset: "dual: ledger reads go to GreptimeDB and the TimescaleDB index serves only its own queries", readBy: "mcp-server/ledger-source.ts", documented: false },

	// ── index ─────────────────────────────────────────────────────────────────
	{ name: "SUBSTRATE_PG_URL", kind: "secret-ref", plane: "index", default: "none", allowed: "postgres URL", unset: "no index: graph, memory and brief sources are unavailable", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_INDEX_CLOUD_URL", kind: "secret-ref", plane: "index", default: "none", allowed: "postgres URL with sslmode=verify-full under a suffix in SUBSTRATE_DB_CLOUD_SUFFIXES, or a loopback URL (a local twin); anything else refuses boot naming the variable", unset: "no hosted read copy: every index read is local and no second connection exists; set, only the list of recently touched graphs is read from the copy, read-only, with the local index as the fallback", readBy: "mcp-server/planes/cloud-settings.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_PG_POOL_MAX", kind: "number", plane: "index", default: "8", allowed: "1..50 (clamped)", unset: "8", readBy: "mcp-server/index-store.ts", documented: true },
	{ name: "SUBSTRATE_PG_CONNECT_TIMEOUT_MS", kind: "number", plane: "index", default: "2000", allowed: "200..60000 (clamped)", unset: "2000 ms", readBy: "mcp-server/index-store.ts", documented: true },
	{ name: "SUBSTRATE_PG_STATEMENT_TIMEOUT_MS", kind: "number", plane: "index", default: "5000", allowed: "0..600000 (0 = server default)", unset: "5000 ms", readBy: "mcp-server/index-store.ts", documented: true },
	{ name: "SUBSTRATE_PG_IDLE_TIMEOUT_S", kind: "number", plane: "index", default: "300", allowed: "0..86400 (0 = never)", unset: "300 s", readBy: "mcp-server/index-store.ts", documented: true },
	{
		name: "SUBSTRATE_MEMORY_EXPIRY",
		kind: "mode",
		plane: "index",
		default: "report",
		allowed: "report | enforce",
		unset: "report: expired entries are served tagged and counted; anything else is report with a boot warning",
		readBy: "mcp-server/memory-policy.ts, index-sweep.ts",
		documented: true,
		doc: "docs/memory-governance.md",
		policy: {
			safe: "report",
			enforcing: "enforce",
			step: "set SUBSTRATE_MEMORY_EXPIRY=enforce in BOTH the server env and the sweep job env, restart substrate-mcp; the sweep still deletes nothing without SUBSTRATE_INDEX_SWEEP=apply and --apply",
			rollback: "set SUBSTRATE_MEMORY_EXPIRY=report and restart; hidden entries come back (nothing is deleted by this flag)",
			evidence: [
				{
					id: "expired entries still served",
					stat: "sum",
					numerator: { series: "memory.expired", labels: ["served"] },
					comparator: "==",
					threshold: 0,
					unit: "count",
					minSamples: 0,
					window: "7d",
					needs: "extended",
					rationale:
						"PROPOSED. Under report an expired entry is still served (mode=served), so a non-zero count is exactly what enforce would start hiding. The series is not split by memory kind, so any served expired entry holds the flip until the operator has read the sweep dry-run for kind=decision entries; a count of zero cannot be told from 'not observed', because a counter has no row for an interval with nothing to count, so the advisor reports hold when something was served and insufficient-data otherwise: the decision rests on the manual check. Extended history starts when SUBSTRATE_METRICS_HISTORY_SERIES=extended was enabled, never earlier.",
					proposed: true,
				},
			],
			manual: "substrate index sweep (dry-run) lists no kind=decision entries in entries-ttl-* classes",
		},
	},
	{
		name: "SUBSTRATE_MEMORY_LIFECYCLE",
		kind: "mode",
		plane: "index",
		default: "report",
		allowed: "report | off",
		unset: "report: the sweep prints lifecycle candidate ids and document ids and deletes nothing; off skips that read; anything else is report with a boot warning",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/memory-governance.md",
	},
	{
		name: "SUBSTRATE_HASH_VERSION",
		kind: "mode",
		plane: "index",
		default: "v1",
		allowed: "v1 | v2",
		unset: "v1: today's hash preimage; anything else that is not v2 is v1, and an unrecognised non-empty value warns at boot",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/memory-governance.md",
		policy: {
			safe: "v1",
			enforcing: "v2",
			step: "set SUBSTRATE_HASH_VERSION=v2 and restart; new memory writes store the v2 digest and still match a row written under v1",
			rollback: "set v1 and restart; stored v2 digests stay valid and are still matched",
			evidence: [],
			manual: "a new write under v2 stores a digest that differs from the v1 preimage, and a quarantine or review parked under v1 is reused rather than inserted again",
		},
	},
	{
		name: "SUBSTRATE_INDEX_SWEEP",
		kind: "mode",
		plane: "index",
		default: "dry-run",
		allowed: "dry-run | apply | off",
		unset: "dry-run: report what the documented retention would remove, delete nothing; anything unrecognised is dry-run",
		readBy: "mcp-server/index-sweep.ts",
		documented: true,
		doc: "docs/memory-governance.md",
		policy: {
			safe: "dry-run",
			enforcing: "apply",
			step: "after reading the dry-run report, set SUBSTRATE_INDEX_SWEEP=apply on the sweep unit's drop-in (not the server env); deletion also needs substrate index sweep --apply",
			rollback: "set dry-run; rows already deleted are not restored (export first with substrate index archive)",
			evidence: [],
			manual: "substrate index sweep prints candidate counts per class; deletion is irreversible, so there is no history evidence for it",
		},
	},
	{ name: "SUBSTRATE_SWEEP_GRAPHS_DAYS", kind: "number", plane: "index", default: "90", allowed: "1..3650", unset: "90 days", readBy: "mcp-server/index-sweep.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_SWEEP_SUPERSEDED_DAYS", kind: "number", plane: "index", default: "90", allowed: "1..3650", unset: "90 days", readBy: "mcp-server/index-sweep.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_SWEEP_DERIVED_WRITES_DAYS", kind: "number", plane: "index", default: "7", allowed: "1..3650", unset: "7 days", readBy: "mcp-server/index-sweep.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_SWEEP_EXPLICIT_WRITES_DAYS", kind: "number", plane: "index", default: "30", allowed: "1..3650", unset: "30 days", readBy: "mcp-server/index-sweep.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_SWEEP_REVIEWS_DAYS", kind: "number", plane: "index", default: "30", allowed: "1..3650", unset: "30 days", readBy: "mcp-server/index-sweep.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_SWEEP_QUARANTINE_DAYS", kind: "number", plane: "index", default: "30", allowed: "1..3650", unset: "30 days", readBy: "mcp-server/index-sweep.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_SWEEP_BATCH", kind: "number", plane: "index", default: "500", allowed: "1..5000", unset: "500 rows per DELETE", readBy: "mcp-server/index-sweep.ts", documented: true, doc: "docs/memory-governance.md" },
	{ name: "SUBSTRATE_INDEX_ARCHIVE_DIR", kind: "path", plane: "index", default: "none", allowed: "dedicated mount", unset: "substrate index archive refuses by name and writes nothing; the index.archive.age row is absent", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/runbooks/index-archive.md" },
	{ name: "SUBSTRATE_INDEX_ARCHIVE_MAX_AGE_H", kind: "number", plane: "index", default: "none", allowed: "hours", unset: "the index.archive.age row is report-only", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/runbooks/index-archive.md" },
	{ name: "SUBSTRATE_INDEX_ARCHIVE_MAX_SECONDS", kind: "number", plane: "index", default: "900", allowed: "10..86400", unset: "900 s", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/runbooks/index-archive.md" },
	{ name: "SUBSTRATE_INDEX_ARCHIVE_MAX_BYTES", kind: "number", plane: "index", default: "1073741824", allowed: "1 MiB..1 TiB", unset: "1 GiB", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/runbooks/index-archive.md" },
	{ name: "SUBSTRATE_INDEX_ARCHIVE_ALLOW_ROOTFS", kind: "toggle", plane: "index", default: "false", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "an archive on the root filesystem is refused", readBy: "mcp-server/index-archive.ts", documented: true, doc: "docs/runbooks/index-archive.md" },
	{ name: "SUBSTRATE_INDEX_SCRATCH_URL", kind: "secret-ref", plane: "index", default: "none", allowed: "scratch postgres URL", unset: "substrate index restore needs --scratch", readBy: "mcp-server/index-run.ts", documented: true, doc: "docs/runbooks/index-archive.md" },
	{
		name: "SUBSTRATE_INDEX_TUNE",
		kind: "mode",
		plane: "index",
		default: "off",
		allowed: "off | apply (anything but apply is off)",
		unset: "off: no storage tune; anything but apply is off",
		readBy: "mcp-server/ledger-settings.ts",
		documented: true,
		doc: "docs/runbooks/index-archive.md",
		policy: {
			safe: "off",
			enforcing: "apply",
			step: "set SUBSTRATE_INDEX_TUNE=apply in the unit env and restart; migrate applies the graph_nodes tune once and idempotently",
			rollback: "unset it; the applied storage parameters stay until an operator resets them",
			evidence: [],
			manual: "/healthz.capacity.index.graphNodes shows the HOT-update and dead-row ratios the tune is meant to move",
		},
	},
	{ name: "SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE", kind: "toggle", plane: "index", default: "off", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: migrate() creates no planning_steering_audit table, so steering audit writes fail closed until an operator turns it on", readBy: "mcp-server/planning/steering-store.ts", documented: true },
	{ name: "SUBSTRATE_STEERING_SESSIONS_TABLE", kind: "toggle", plane: "index", default: "off", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: migration 37 remains unselected; on: preserve its historical optional steering_sessions schema selection only. Runtime cache removed; never grants live authority", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_MEMORY_RECEIPTS", kind: "mode", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: migration 66 is not applied, no receipt store is built and a memory write makes no receipt call; on: migration 66 creates memory_receipts at boot and each accepted, verified memory write records one receipt, fail-closed (a store failure is answered denied with receipt.failed, never silently accepted); the status surface reports receipts unavailable while the table is missing", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_TOOL_RECEIPTS", kind: "mode", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: migration 74 is not applied and no tool receipt row is written; on: migration 74 creates tool_call_receipts at boot and each ledgered tool.receipt event writes one row in the background, fail-open", readBy: "mcp-server/config.ts", documented: false, doc: "docs/memory-banks.md" },
	{ name: "SUBSTRATE_DATAPLANE", kind: "toggle", plane: "index", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no dataplane_* tool is registered, no feature observer or sweep runs and migrations 75, 77, 79, 80 and 81 are not applied; on: migration 75 creates dataplane_records and dataplane_transitions and migration 77 creates swarm_task_transitions at boot and the data plane features (ADR 0033) are served, which need SUBSTRATE_PG_URL to store anything", readBy: "mcp-server/config.ts, projector/dataplane/client.ts", documented: false },
	{ name: "SUBSTRATE_DATAPLANE_SURFACES", kind: "list", plane: "index", default: "none", allowed: "comma separated catalogue surfaces (ultrathink, swarm, substrate, realm, core, memory, threads, steering, ledger, events, observability, lakehouse, loops, planning, corpus, recall, sessions, skills, collectors, planes, insights, identity, governance, operations); an unknown name refuses boot", unset: "every surface is on; with a list, the features of other surfaces answer dataplane.disabled and run no observer or sweep", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_DATAPLANE_RUNNERS", kind: "list", plane: "index", default: "none", allowed: "comma separated surface names other than substrate and guests; any other name refuses boot", unset: "no surface besides operators: data plane features act on CI and runner results only from an operator surface or the server itself", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_LOOP_RETRY_HOLD", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: a node out of retries is never held; shadow: a claim of one reports would_refuse; enforce: it is refused before the lease is taken. Needs SUBSTRATE_DATAPLANE", readBy: "mcp-server/config.ts, mcp-server/service.ts", documented: false },
	{ name: "SUBSTRATE_LOOP_BUDGET_HOLD", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: a node over its budget is never held; shadow: a claim of one reports would_refuse; enforce: it is refused before the lease is taken. Needs SUBSTRATE_DATAPLANE", readBy: "mcp-server/config.ts, mcp-server/service.ts", documented: false },
	{ name: "SUBSTRATE_PLANNING_WRITE_GATE", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: planning section writes are unchanged; shadow: a write naming a contended or unverifiable phase is reported and applied; enforce: it is refused. Needs SUBSTRATE_DATAPLANE", readBy: "mcp-server/config.ts, mcp-server/service.ts", documented: false },
	{ name: "SUBSTRATE_PLANNING_LANDING_GATE", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: landings are unchanged; shadow: a landing with an outstanding blocker or missing receipt is reported and stored; enforce: it is refused, as is one that cannot be judged. Needs SUBSTRATE_DATAPLANE", readBy: "mcp-server/config.ts, mcp-server/service.ts", documented: false },
	{ name: "SUBSTRATE_SESSION_BLOB_DIR", kind: "path", plane: "index", default: "sessions/ under SUBSTRATE_ARTEFACT_DIR", allowed: "an absolute directory the server may write", unset: "the sessions/ folder of the artefact directory when artefacts are on, else no capsule bytes are kept: capsule archiving records a failure and imports are refused", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_HINDSIGHT_PINNED_VERSION", kind: "string", plane: "index", default: "none", allowed: "a Hindsight version string", unset: "no version is pinned, so the data plane records no Hindsight version drift", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_LEGAL_HOLDS", kind: "list", plane: "index", default: "none", allowed: "comma separated dataset names", unset: "no dataset is held: hot receipt expiry is not refused for a legal hold", readBy: "mcp-server/dataplane/features/lakehouse/expiry.ts", documented: false },
	{ name: "SUBSTRATE_STEERING_WAIT_MAX_MS", kind: "number", plane: "server", default: "30000", allowed: "1000..120000 (out of range clamps; unparseable falls back)", unset: "30000 ms: the longest GET /steering/wait holds one request before it answers 204; a longer timeout_ms is clamped to it and the answer reports the wait it got", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_BRIEF_SESSIONS", kind: "toggle", plane: "brief", default: "off", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: the brief carries no sessions, steering or handoffs section and is byte-identical to before, and the session_context tool and GET /session/context refuse with session-context.disabled; on: those sections are appended live to every full brief (under the brief's own deadline) and the digest is served", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_SESSION_SNAPSHOT", kind: "toggle", plane: "brief", default: "off", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: the session_snapshot tool refuses with session-snapshot.disabled and reads nothing; on: the read-only multi-worktree snapshot digest is served, gated by the repo allowlist and labeled with freshness and degradation", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_INDEX_VOLUME_BYTES", kind: "number", plane: "index", default: "none", allowed: "bytes", unset: "no capacity runway row (the ceiling is unknown)", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_PLANNING_ROOTS", kind: "list", plane: "index", default: "none", allowed: "comma separated absolute checkout paths (entries are trimmed and blank ones dropped; a relative or duplicate entry refuses the whole list)", unset: "planning plane disabled: nothing under .planning/ is read and no default path exists", readBy: "mcp-server/planning/config.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_PRESENCE_TTL_S", kind: "number", plane: "index", default: "90", allowed: "1..86400", unset: "90 s: a session with no heartbeat for longer is stale", readBy: "mcp-server/planning/config.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_MAX_FILES", kind: "number", plane: "index", default: "500", allowed: "1..10000", unset: "500 documents per planning index; the rest are counted as truncated", readBy: "mcp-server/planning/config.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_MAX_BYTES", kind: "number", plane: "index", default: "262144", allowed: "1024..4194304", unset: "256 KiB per document; a larger document is an error record", readBy: "mcp-server/planning/config.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_CHECKPOINT_DIR", kind: "path", plane: "index", default: "none", allowed: "absolute directory path", unset: "checkpoints stay in memory, and planning_status reports them as not durable", readBy: "mcp-server/planning/config.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_SCAN_INTERVAL_MS", kind: "number", plane: "index", default: "15000", allowed: "1000..3600000", unset: "15000 ms between planning observer scans; a change is seen within one interval", readBy: "mcp-server/planning/config.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_BASELINE_DIR", kind: "path", plane: "index", default: "none", allowed: "absolute directory path", unset: "the observer baseline stays in memory: the first scan after a restart is a baseline, so a change made while the process was down is not published", readBy: "mcp-server/planning/baseline-store.ts", documented: true },
	{ name: "SUBSTRATE_PLANNING_LIVENESS_INTERVAL_MS", kind: "number", plane: "index", default: "0", allowed: "whole milliseconds 0..3600000 (0 refreshes on every scan; the interval never exceeds a third of the presence window; not an integer or out of range: refused with a typed error naming the variable)", unset: "0: a quiet checkout refreshes its presence record on every scan, so a long-idle session stays active while its process runs", readBy: "mcp-server/planning/observer.ts", documented: true },
	{ name: "SUBSTRATE_CONTEXT_MATRIX_WRITE", kind: "toggle", plane: "index", default: "off", allowed: "on", unset: "off: gates Context Matrix candidate writes (insertContextCandidate and acceptContextCandidate); off by default, so insertContextCandidate returns disabled and acceptContextCandidate returns false with no query", readBy: "mcp-server/index-store.ts", documented: false, status: "unread" },

	// ── cache ─────────────────────────────────────────────────────────────────
	{ name: "DRAGONFLY_URL", kind: "string", plane: "cache", default: "none", allowed: "loopback redis URL", unset: "no cache; a non-loopback URL is refused with a boot warning", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_CACHE", kind: "toggle", plane: "cache", default: "on when DRAGONFLY_URL is set", allowed: "0 | false | no turns it off", unset: "on when the URL is set; anything else is unset", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_CACHE_COMMAND_TIMEOUT_MS", kind: "number", plane: "cache", default: "250", allowed: "positive ms", unset: "250 ms", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_CACHE_CONNECT_TIMEOUT_MS", kind: "number", plane: "cache", default: "250", allowed: "positive ms", unset: "250 ms", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_DB_ENDPOINT_POLICY", kind: "mode", plane: "cache", default: "warn", allowed: "warn | enforce (case- and space-insensitive; unset or blank is warn; anything else refuses boot)", unset: "warn: a direct GREPTIME_URL, SUBSTRATE_PG_URL or DRAGONFLY_URL is reported at boot and the service runs as before", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_DB_PROXY_ALLOW", kind: "list", plane: "cache", default: "none", allowed: "comma-separated host:port entries (host lowercased, port 1 to 65535)", unset: "no proxy entries: only loopback endpoints are non-direct", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_DB_CLOUD_SUFFIXES", kind: "list", plane: "cache", default: "none", allowed: "comma-separated domain suffixes of at least two labels, matched at a label boundary", unset: "no endpoint is ever cloud-tls and the endpoint policy is what it was; set, a TLS cache or warehouse URL under a suffix is cloud-tls, a plaintext one refuses boot, and a GREPTIME_URL or SUBSTRATE_PG_URL under one refuses boot because authoritative data stays local", readBy: "mcp-server/db-endpoints.ts, mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{
		name: "SUBSTRATE_CACHE_SWR",
		kind: "mode",
		plane: "cache",
		default: "shadow",
		allowed: "off | shadow | enforce",
		unset: "shadow: count would_serve_stale, serve the live brief exactly as before",
		readBy: "mcp-server/config.ts, cache.ts",
		documented: true,
		doc: "docs/data-planes.md",
		policy: {
			safe: "shadow",
			enforcing: "enforce",
			step: "set SUBSTRATE_CACHE_SWR=enforce in the unit env and restart substrate-mcp",
			rollback: "set SUBSTRATE_CACHE_SWR=off and restart",
			evidence: [
				{
					id: "would-serve-stale share of misses (lower bound)",
					stat: "share",
					numerator: { series: "cache.operations", labels: ["would_serve_stale"] },
					denominator: { series: "cache.operations", labels: ["miss"] },
					comparator: ">=",
					threshold: 0.1,
					unit: "share",
					minSamples: 100,
					window: "24h",
					needs: "extended",
					rationale:
						"PROPOSED. would_serve_stale is counted IN ADDITION to the miss of the same request (cache.ts counts the miss, then the shadow probe counts would_serve_stale), so it is a subset of miss and the share is would_serve_stale / miss. Below this share stale-serving answers too few misses to be worth a second code path (under 1 % it buys nothing). The history sums every cache class while would_serve_stale is counted only for the brief class, so other classes' misses inflate the denominator: the measured share is a LOWER BOUND of the brief share. A ready verdict therefore stands; a hold may understate the brief share and is worth a look at /metrics (class=brief) before it is believed.",
					note: "lower bound: cache.operations sums every cache class, would_serve_stale is brief-only",
					proposed: true,
				},
				{
					id: "brief p95 (grok-bot, worst interval)",
					stat: "max",
					numerator: { series: "brief.p95", labels: ["grok-bot"] },
					comparator: "<=",
					threshold: 800,
					unit: "ms",
					minSamples: 100,
					window: "24h",
					needs: "core",
					rationale: "PROPOSED. The brief objective already in the SLO catalogue (DEFAULT_THRESHOLDS.briefP95Ms = 800). The history keeps the worst interval p95 per bucket, so one slow interval holds the flip: stricter than the rolling-hour objective.",
					proposed: true,
				},
			],
		},
	},
	{ name: "SUBSTRATE_CACHE_SWR_WINDOW_S", kind: "number", plane: "cache", default: "30", allowed: "1..300", unset: "30 s", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_CONTEXT_WINDOW", kind: "toggle", plane: "cache", default: "off", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: context_append, context_window and POST /context/append refuse with context-window.disabled and Dragonfly is not written", readBy: "mcp-server/config.ts", documented: false, doc: "docs/context-window.md" },
	{ name: "SUBSTRATE_CACHE_PRELOAD", kind: "toggle", plane: "cache", default: "off", allowed: "on | off", unset: "off: no preload timer, no compose, no request counting", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_CACHE_PRELOAD_TOP", kind: "number", plane: "cache", default: "3", allowed: "1..20", unset: "3 repos per tick", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_CACHE_PRELOAD_S", kind: "number", plane: "cache", default: "300", allowed: "10..3600", unset: "300 s", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_EVENT_BUS", kind: "toggle", plane: "cache", default: "off", allowed: "on | off (case- and space-insensitive; anything else refuses boot naming the variable)", unset: "off: no pub/sub connection and /events/stream reads the ledger on its poll only; on without DRAGONFLY_URL, or with a refused URL, is off with a boot log line", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_EMBED_CACHE", kind: "toggle", plane: "cache", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: every embed goes to TEI and nothing is read from or written to the emb cache class", readBy: "mcp-server/config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_EMBED_CACHE_TTL_S", kind: "number", plane: "cache", default: "604800", allowed: "60..2592000 seconds (clamped)", unset: "604800 s (one week); every written entry carries it", readBy: "mcp-server/config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_LOOP_CACHE", kind: "toggle", plane: "cache", default: "on", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: graph_frontier answers from the projected truth exactly as before, and never reads or writes the frontier hint cache; on: a fresh hint is served and a stale or missing hint is replaced from truth (cache errors fall back to truth)", readBy: "mcp-server/loop-graph-query.ts", documented: false },
	{ name: "SUBSTRATE_DRAGONFLY_GATE", kind: "mode", plane: "cache", default: "off", allowed: "off | enforce (case- and space-insensitive; unset or blank is off; anything else refuses boot naming the variable)", unset: "off: the DG-1a verdict is advisory only; the read-through cache serves exactly as before. enforce also refuses boot unless the cache reports the noeviction maxmemory_policy, which keeps its counters, or SUBSTRATE_CACHE=0", readBy: "mcp-server/config.ts, cache.ts", documented: true, doc: "docs/data-planes.md" },
	{
		name: "SUBSTRATE_CACHE_BUMP_SCOPE",
		kind: "mode",
		plane: "cache",
		default: "legacy",
		allowed: "legacy | narrow (case- and space-insensitive; anything else is legacy, named at boot)",
		unset: "legacy: a Hindsight retain or outbox replay bumps the memory generation (flushes every brief and search, twice per forwarded write) and a heartbeat flushes graph-scoped briefs",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/data-planes.md",
		policy: {
			safe: "legacy",
			enforcing: "narrow",
			step: "set SUBSTRATE_CACHE_BUMP_SCOPE=narrow in the unit env and restart; watch substrate.cache.operations{class=brief,result=miss} per accepted write",
			rollback: "set legacy and restart; cached entries need no flush",
			evidence: [],
			manual: "brief misses per accepted write fall (one flush instead of two) and a graph-scoped brief still changes on claim, release and complete; staleness bounds are in docs/data-planes.md",
		},
	},

	// ── brief ─────────────────────────────────────────────────────────────────
	{ name: "SUBSTRATE_BRIEF_BUDGET_MS", kind: "number", plane: "brief", default: "1200", allowed: "0 = no deadline", unset: "1200 ms", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_BRIEF_RECENT_WINDOW_DAYS", kind: "number", plane: "brief", default: "30", allowed: "positive integer", unset: "30 days", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_BRIEF_SNAPSHOT_TTL_S", kind: "number", plane: "brief", default: "3600", allowed: "0 = no snapshots", unset: "3600 s", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_HEALTHZ_CACHE_MS", kind: "number", plane: "brief", default: "5000", allowed: "0 = recompute per call", unset: "5000 ms", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_HEALTHZ_INDEX_CAPACITY_MEMO_S", kind: "number", plane: "brief", default: "0", allowed: "0..300 whole seconds (a fraction is floored with a boot warning; above 300 is capped at 300 with a boot warning; negative or not a number is 0 with a boot warning)", unset: "0: the index size report (capacity.index) is measured on every computed /healthz body", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{
		name: "SUBSTRATE_BRIEF_GRAPH_READ",
		kind: "mode",
		plane: "brief",
		default: "full",
		allowed: "full | lite (case- and space-insensitive; anything else is full, named at boot)",
		unset: "full: a graph-scoped brief reads its graph with four serial statements",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/data-planes.md",
		policy: {
			safe: "full",
			enforcing: "lite",
			step: "set SUBSTRATE_BRIEF_GRAPH_READ=lite in the unit env and restart; compare the graph.brief and graph.get plane durations and graph-scoped brief p95",
			rollback: "set full and restart",
			evidence: [],
			manual: "substrate.plane.duration{plane=index,op=graph.brief} stays below the full read's graph.get; the brief text is test-pinned identical",
		},
	},
	{
		name: "SUBSTRATE_BRIEF_PROFILE",
		kind: "mode",
		plane: "brief",
		default: "shadow",
		allowed: "off | shadow | enforce",
		unset: "shadow: build the compact text, record bytes saved, serve the full text; anything else is shadow with a boot warning",
		readBy: "mcp-server/brief-profile.ts",
		documented: true,
		doc: "docs/grok-bot.md",
		policy: {
			safe: "shadow",
			enforcing: "enforce",
			step: "set SUBSTRATE_BRIEF_PROFILE=enforce in the unit env and restart substrate-mcp; callers may still pass profile=full",
			rollback: "set SUBSTRATE_BRIEF_PROFILE=shadow (or off) and restart; cached entries need no flush",
			evidence: [
				{
					id: "bytes saved per brief",
					stat: "ratio",
					numerator: { series: "brief.profile_bytes_saved" },
					denominator: { series: "brief.p95" },
					comparator: ">=",
					threshold: 700,
					unit: "bytes/brief",
					minSamples: 30,
					window: "3d",
					needs: "extended",
					rationale:
						"PROPOSED. 700 bytes is 20 % of the 3500-byte compact cap (DEFAULT_COMPACT_BYTES): below it the compact rendering saves too little to change what a surface is served. The history carries no full-size series, so the recon's 20 % share cannot be computed; bytes per brief replaces it. The denominator counts every brief of every surface, and bytes saved accrue only on fresh answers, so the figure is diluted and a ready verdict is conservative.",
					proposed: true,
				},
			],
		},
	},
	{ name: "SUBSTRATE_BRIEF_PROFILE_SURFACES", kind: "list", plane: "brief", default: "grok-bot,grok-build", allowed: "comma or space separated known surfaces", unset: "grok-bot and grok-build; unknown names are ignored with a boot warning", readBy: "mcp-server/brief-profile.ts", documented: true, doc: "docs/grok-bot.md" },
	{ name: "SUBSTRATE_BRIEF_COMPACT_NODES", kind: "number", plane: "brief", default: "12", allowed: "1..200 (clamped)", unset: "12", readBy: "mcp-server/brief-profile.ts", documented: true, doc: "docs/grok-bot.md" },
	{ name: "SUBSTRATE_BRIEF_COMPACT_MEMORY_CHARS", kind: "number", plane: "brief", default: "240", allowed: "40..4000 (clamped)", unset: "240", readBy: "mcp-server/brief-profile.ts", documented: true, doc: "docs/grok-bot.md" },
	{ name: "SUBSTRATE_BRIEF_COMPACT_BYTES", kind: "number", plane: "brief", default: "3500", allowed: "512..65536 (clamped)", unset: "3500 bytes", readBy: "mcp-server/brief-profile.ts", documented: true, doc: "docs/grok-bot.md" },
	{ name: "SUBSTRATE_SERVED_TOKENS_PER_HOUR", kind: "number", plane: "brief", default: "none", allowed: "tokens per rolling hour", unset: "the served.tokens_est rows of /slo report unconfigured and are never judged", readBy: "observability/slo.ts", documented: true, doc: "docs/observability.md" },
	{
		name: "SUBSTRATE_BRIEF_RECALL",
		kind: "mode",
		plane: "brief",
		default: "off",
		allowed: "off | shadow | enforce",
		unset: "off: no prefetcher, no Hindsight traffic, every brief and ETag as before; an unknown value is off with a boot warning",
		readBy: "mcp-server/recall-snapshot.ts",
		documented: true,
		doc: "docs/data-planes.md",
		policy: {
			safe: "off",
			enforcing: "enforce",
			step: "off to shadow: set SUBSTRATE_BRIEF_RECALL=shadow and restart, soak at least three days; then, if the advisor says ready, set SUBSTRATE_BRIEF_RECALL=enforce and restart (needs the cache)",
			rollback: "set SUBSTRATE_BRIEF_RECALL=off and restart",
			evidence: [
				{
					id: "would-include share of briefs",
					stat: "share",
					numerator: { series: "brief.recall", labels: ["would_include", "included"] },
					comparator: ">=",
					threshold: 0.5,
					unit: "share",
					minSamples: 100,
					window: "3d",
					needs: "extended",
					rationale: "PROPOSED. Fewer than half of briefs finding a fresh recall snapshot means enforce would mostly add nothing. Denominator is every brief counted in brief.recall, including disabled and dropped_by_cap.",
					proposed: true,
				},
				{
					id: "cold plus stale share of briefs",
					stat: "share",
					numerator: { series: "brief.recall", labels: ["cold", "stale"] },
					comparator: "<",
					threshold: 0.3,
					unit: "share",
					minSamples: 100,
					window: "3d",
					needs: "extended",
					rationale: "PROPOSED. A cold or stale snapshot is counted and omitted; 30 % or more of briefs missing means the prefetch interval or budget is wrong for the traffic.",
					proposed: true,
				},
				{
					id: "prefetch error share",
					stat: "share",
					numerator: { series: "recall.prefetch", labels: ["error"] },
					comparator: "<",
					threshold: 0.05,
					unit: "share",
					minSamples: 100,
					window: "3d",
					needs: "extended",
					rationale: "PROPOSED. Prefetch errors at 5 % or more mean the Hindsight plane is not steady enough to enforce a section built from it.",
					proposed: true,
				},
			],
			manual: "brief.p95 must not move while the mode is shadow (compare against the pre-flag week)",
		},
	},
	{ name: "SUBSTRATE_BRIEF_RECALL_INTERVAL_S", kind: "number", plane: "brief", default: "120", allowed: "30..3600", unset: "120 s", readBy: "mcp-server/recall-snapshot.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_BRIEF_RECALL_TTL_S", kind: "number", plane: "brief", default: "900", allowed: "60..86400", unset: "900 s", readBy: "mcp-server/recall-snapshot.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_BRIEF_RECALL_BUDGET_MS", kind: "number", plane: "brief", default: "1500", allowed: "100..10000", unset: "1500 ms", readBy: "mcp-server/recall-snapshot.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_BRIEF_RECALL_SCOPE", kind: "mode", plane: "brief", default: "off", allowed: "off | graph (case- and space-insensitive; anything else is off, named at boot)", unset: "off: the brief's recall lines are the surface's own banks only; graph adds up to three lines about the claimed node's graph and gives such a brief its own cache key", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_LOOP_RECALL", kind: "toggle", plane: "brief", default: "on", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: no loop recall section is rendered and the brief is byte-identical to before; on: discuss and plan briefs carry the loop recall section built from the injected recall pack", readBy: "mcp-server/brief-loop-recall.ts", documented: false, status: "unread" },

	// ── recall (Hindsight) ────────────────────────────────────────────────────
	// ── memory (claude-mem hosted cloud) ─────────────────────────────────────
	{ name: "SUBSTRATE_CLAUDE_MEM", kind: "mode", plane: "memory", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: the claude-mem plane is NOT_CONFIGURED and nothing is read from or written to cmem.ai", readBy: "mcp-server/config.ts", documented: false },
	{ name: "CLAUDE_MEM_URL", kind: "string", plane: "memory", default: "https://cmem.ai/api/mcp", allowed: "hosted MCP endpoint URL", unset: "the hosted endpoint https://cmem.ai/api/mcp", readBy: "mcp-server/config.ts", documented: false },
	{ name: "CLAUDE_MEM_ACCESS_TOKEN", kind: "secret-ref", plane: "memory", default: "none", allowed: "OAuth access token", unset: "no credential: the claude-mem plane is NOT_CONFIGURED even when SUBSTRATE_CLAUDE_MEM is engaged", readBy: "mcp-server/config.ts", documented: false },
	{ name: "CLAUDE_MEM_REFRESH_TOKEN", kind: "secret-ref", plane: "memory", default: "none", allowed: "OAuth refresh token", unset: "no refresh token is held; access-token lifetime and refresh rotation are unprobed provider behaviour", readBy: "mcp-server/config.ts", documented: false },
	{ name: "CLAUDE_MEM_CLIENT_ID", kind: "string", plane: "memory", default: "none", allowed: "OAuth public client id", unset: "no client id is held", readBy: "mcp-server/config.ts", documented: false },
	{ name: "CLAUDE_MEM_WITHHELD_IDS", kind: "list", plane: "memory", default: "none", allowed: "JSON array of cmem.ai provider item ids withheld from serving (the W4.4 withholding mapping)", unset: "no provider items are withheld by id; scope grants over projects and the per-surface project rule still apply", readBy: "mcp-server/config.ts", documented: false },
	{ name: "HINDSIGHT_URL", kind: "secret-ref", plane: "recall", default: "none", allowed: "Hindsight base URL", unset: "no recall plane: memory_search skips Hindsight, retain is not forwarded", readBy: "mcp-server/planes/hindsight.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "HINDSIGHT_API_KEY", kind: "secret-ref", plane: "recall", default: "none", allowed: "API key", unset: "no recall plane", readBy: "mcp-server/planes/hindsight.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "HINDSIGHT_BANK_PREFIX", kind: "string", plane: "recall", default: "sub-", allowed: "bank name prefix", unset: "sub-", readBy: "mcp-server/planes/hindsight.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "HINDSIGHT_BANKS", kind: "list", plane: "recall", default: "none", allowed: "comma separated bank names", unset: "recall reads the caller's own bank only", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "HINDSIGHT_BANK_TOPOLOGY", kind: "mode", plane: "recall", default: "off", allowed: "off | shadow | enforce (anything else is off)", unset: "off: recall reads only the caller's bank and HINDSIGHT_BANKS, and memory_bank_link and memory_bank_list answer bank-topology-disabled", readBy: "mcp-server/config.ts", documented: true, doc: "docs/memory-banks.md" },
	{ name: "SUBSTRATE_BANK_TREE", kind: "mode", plane: "recall", default: "off", allowed: "off | shadow | enforce (anything else is off)", unset: "off: nothing is retained into the ct2 bank tree; shadow counts what would be retained; enforce retains tool receipts and ledger events into their leaf banks, and governed memory entries into their leaf, area and top banks, in the background", readBy: "mcp-server/config.ts", documented: false, doc: "docs/memory-banks.md" },
	{ name: "HINDSIGHT_BANK", kind: "string", plane: "recall", default: "none", allowed: "legacy", unset: "nothing: set or not, it is unread and only triggers a boot warning", readBy: "mcp-server/config.ts, legacy-env.ts", documented: false, status: "legacy", doc: "docs/data-planes.md" },
	{ name: "HINDSIGHT_RECALL_BUDGET_MS", kind: "number", plane: "recall", default: "1500", allowed: "positive integer ms, clamped to 100..10000", unset: "1500 ms", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "HINDSIGHT_SEARCH_RECALL_BUDGET_MS", kind: "number", plane: "recall", default: "1500", allowed: "positive integer ms", unset: "1500 ms", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "HINDSIGHT_RETAIN_TIMEOUT_MS", kind: "number", plane: "recall", default: "8000", allowed: "positive integer ms", unset: "8000 ms", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RETAIN_OUTBOX_PATH", kind: "path", plane: "recall", default: "none", allowed: "file path", unset: "memory-only retain queue", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RETAIN_OUTBOX_MAX", kind: "number", plane: "recall", default: "10000", allowed: "positive integer", unset: "10000 entries", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RETAIN_MAX_ATTEMPTS", kind: "number", plane: "recall", default: "10", allowed: "positive integer", unset: "10 attempts", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RETAIN_DRAIN_MS", kind: "number", plane: "recall", default: "30000", allowed: "positive integer ms", unset: "30000 ms", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RECALL_AS_OF", kind: "mode", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: memory_recall refuses an as_of argument with the as-of-disabled reason and answers live as before; on: memory_recall accepts as_of and answers from the ledger chain as of that instant, and graph_state_as_of answers a graph's node states as of a time or transition", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_RECALL_ANCHOR_PROOF", kind: "mode", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: memory_recall hits carry no anchor provenance and the reply is byte-identical to before; on: each hit whose entry's ledger event sits in an hour with an anchors row carries provenance.anchor, a verified inclusion proof, or pending or failed", readBy: "mcp-server/config.ts", documented: false },
	{
		name: "SUBSTRATE_HINDSIGHT_INVENTORY",
		kind: "toggle",
		plane: "recall",
		default: "off",
		allowed: "on | off",
		unset: "off: no probes, no gauges, no /healthz hindsight block; anything else is off with a boot warning",
		readBy: "mcp-server/hindsight-inventory.ts",
		documented: true,
		doc: "docs/data-planes.md",
		policy: {
			safe: "off",
			enforcing: "on",
			step: "set SUBSTRATE_HINDSIGHT_INVENTORY=on in the unit env and restart; the inventory is read-only against Hindsight",
			rollback: "set SUBSTRATE_HINDSIGHT_INVENTORY=off and restart",
			evidence: [],
			manual: "substrate.hindsight.bank.* gauges (facts, pending_operations, failed_operations, last_write_age_seconds) appear in /metrics under gauges only, never in the history, and /healthz.hindsight carries the drift report",
		},
	},
	{ name: "SUBSTRATE_HINDSIGHT_INVENTORY_INTERVAL_S", kind: "number", plane: "recall", default: "60", allowed: "30..3600", unset: "60 s", readBy: "mcp-server/hindsight-inventory.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "HINDSIGHT_MENTAL_MODELS", kind: "list", plane: "recall", default: "none", allowed: "bank=id[,id...] entries separated by semicolon; bank must be in HINDSIGHT_BANKS; id matches A-Za-z0-9_- up to 80 characters; at most 20 models", unset: "no weekly refresh; no timer starts", readBy: "mcp-server/config.ts", documented: false, doc: "docs/memory-governance.md" },

	{ name: "LIGHTRAG_URL", kind: "string", plane: "docs", default: "none", allowed: "LightRAG base URL", unset: "the LightRAG path is unconfigured", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "LIGHTRAG_API_KEY", kind: "secret-ref", plane: "docs", default: "none", allowed: "API key, sent as a bearer on the LightRAG health probe", unset: "LightRAG is reached unauthenticated", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_LIGHTRAG_URL", kind: "string", plane: "docs", default: "none", allowed: "LightRAG base URL override for the Railway hosting layer", unset: "LIGHTRAG_URL applies", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_LIGHTRAG_API_KEY", kind: "secret-ref", plane: "docs", default: "none", allowed: "API key override for the Railway hosting layer", unset: "LIGHTRAG_API_KEY applies", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_LIGHTRAG_PROJECT", kind: "string", plane: "docs", default: "none", allowed: "Railway project label, report-only: it names the project in Railway plans and status and never scopes ingest or search", unset: "no project label", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_LIGHTRAG_POLL_MS", kind: "number", plane: "docs", default: "5000", allowed: "positive integer ms", unset: "5000 ms", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_LIGHTRAG_QUERY_MODE", kind: "string", plane: "docs", default: "hybrid", allowed: "naive | local | global | hybrid | mix", unset: "hybrid (graph) unless a question starts with /mix or /hybrid or a caller names a mode; an unrecognised value is named in the boot warnings and also means hybrid. A LightRAG with no real LLM (the Railway bypass LLM) builds no graph and needs naive", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/lightrag-storage-topology.md" },
	{ name: "SUBSTRATE_LIGHTRAG_QUERY_TIMEOUT_MS", kind: "number", plane: "docs", default: "180000", allowed: "1000..240000 ms (clamped)", unset: "180000 ms for one docs_lightrag_query call. A graph-mode query pays an LLM keyword extraction through the Muse-CLI bridge before retrieval (measured ~34 s cold against an idle bridge; the bridge's worst case is 30 s queue + 120 s request), so the 4 s search budget aborted every cold graph query before retrieval ran", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_BACKEND", kind: "string", plane: "docs", default: "index", allowed: "lightrag | index", unset: "lightrag where LIGHTRAG_URL is set, else index. `index` serves docs from the substrate Postgres (pgvector) and TEI, and needs SUBSTRATE_PG_URL and TEI_URL; chosen by default it creates no tables and stays unconfigured until set to index", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "TEI_URL", kind: "string", plane: "docs", default: "none", allowed: "TEI base URL, loopback or a host:port in SUBSTRATE_DB_PROXY_ALLOW", unset: "the embedding service is unconfigured: every embed answers not-configured, nothing is sent and the tei fabric row is unconfigured; a direct URL refuses boot under SUBSTRATE_DB_ENDPOINT_POLICY=enforce", readBy: "mcp-server/config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "TEI_API_KEY", kind: "secret-ref", plane: "docs", default: "none", allowed: "API key, sent as a bearer token to TEI and never logged or reported", unset: "TEI is reached unauthenticated", readBy: "mcp-server/config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_TEI_MODEL", kind: "string", plane: "docs", default: "learned", allowed: "the model_id TEI's /info reports", unset: "the first model_id /info reports is learned and held; a TEI that later reports another is refused (model-mismatch)", readBy: "mcp-server/config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_TEI_DIM", kind: "number", plane: "docs", default: "learned", allowed: "1..8192", unset: "the length of the first good vector is learned and held; a vector of another length is refused (dim-mismatch)", readBy: "mcp-server/config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_TEI_TIMEOUT_MS", kind: "number", plane: "docs", default: "10000", allowed: "100..120000 ms (clamped)", unset: "10000 ms per request", readBy: "mcp-server/config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_TEI_BATCH", kind: "number", plane: "docs", default: "32", allowed: "1..512 (clamped)", unset: "32 texts per /embed request, lowered to the server's max_client_batch_size when that is smaller", readBy: "mcp-server/config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_TEI_REMOTE", kind: "toggle", plane: "docs", default: "off", allowed: "on | off", unset: "off: the default embedding path is used; on routes to the remote plane only when the remote config parses, otherwise the default path is kept", readBy: "mcp-server/remote-tei-route.ts", documented: true, doc: "packages/mcp-server/test/embedding-remote-verify.md" },
	{ name: "SUBSTRATE_TEI_REMOTE_URL", kind: "string", plane: "docs", default: "none", allowed: "https URL of the remote embedding endpoint, trailing slashes trimmed", unset: "disabled: the remote plane is not configured and nothing is sent; a present but unparsable or non-https URL refuses boot (refused), as does a loopback https URL on port 8080 (refused-overlap)", readBy: "mcp-server/remote-tei-config.ts", documented: true, doc: "packages/mcp-server/test/embedding-remote-verify.md" },
	{ name: "SUBSTRATE_TEI_REMOTE_API_KEY", kind: "secret-ref", plane: "docs", default: "none", allowed: "API key, sent as a bearer token to the remote TEI and never logged or reported", unset: "a set URL without a token refuses boot (refused); an unset URL stays disabled", readBy: "mcp-server/remote-tei-config.ts", documented: true, doc: "packages/mcp-server/test/embedding-remote-verify.md" },
	{ name: "SUBSTRATE_TEI_REMOTE_MODEL", kind: "string", plane: "docs", default: "learned", allowed: "the model_id the remote /info reports", unset: "the first model_id the remote reports is learned and held; an unset pin stays absent until learned", readBy: "mcp-server/remote-tei-config.ts", documented: true, doc: "packages/mcp-server/test/embedding-remote-verify.md" },
	{ name: "SUBSTRATE_TEI_REMOTE_DIM", kind: "number", plane: "docs", default: "learned", allowed: "1..8192", unset: "the length of the first good remote vector is learned and held; a vector of another length is refused (dim-mismatch); an unset or out-of-range pin is learned, never a refusal", readBy: "mcp-server/remote-tei-config.ts", documented: true, doc: "packages/mcp-server/test/embedding-remote-verify.md" },
	{ name: "SUBSTRATE_TEI_TAILNET_URL", kind: "string", plane: "docs", default: "none", allowed: "URL of the tailnet embedding endpoint: http only to an IPv4 literal in 100.64.0.0/10, or https on any host; trailing slashes trimmed", unset: "disabled (with the key also unset): the tailnet plane is not enrolled and the local plane serves alone, marked; exactly one of URL and key set refuses (refused), as do an unparsable URL, a non-http(s) scheme and an http URL outside the tailnet range; a loopback URL on port 8080 refuses-overlap", readBy: "mcp-server/tailnet-tei-config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_TEI_TAILNET_API_KEY", kind: "secret-ref", plane: "docs", default: "none", allowed: "API key, sent as a bearer token to the tailnet embedding endpoint and never logged or reported", unset: "with the URL also unset the plane stays disabled; a set URL without a token refuses (refused)", readBy: "mcp-server/tailnet-tei-config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_TEI_TAILNET_MODEL", kind: "string", plane: "docs", default: "verdict chain", allowed: "the model_id the tailnet /info reports", unset: "the local plane pin (SUBSTRATE_TEI_MODEL) applies, else the discovery pin BAAI/bge-small-en-v1.5: the single-store dimension verdict (SB-2) resolves the tailnet pin through that chain, never learned independently", readBy: "mcp-server/tailnet-tei-config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "SUBSTRATE_TEI_TAILNET_DIM", kind: "number", plane: "docs", default: "verdict chain", allowed: "1..8192", unset: "the local plane pin (SUBSTRATE_TEI_DIM) applies, else the discovery pin 384; an out-of-range pin falls through the same chain, never a refusal", readBy: "mcp-server/tailnet-tei-config.ts", documented: true, doc: "docs/embedding-fabric.md" },
	{ name: "ANDA_NEXUS_URL", kind: "string", plane: "recall", default: "none", allowed: "Anda Nexus base URL, loopback or a host:port in SUBSTRATE_DB_PROXY_ALLOW; trailing slashes trimmed", unset: "the Anda brain is unconfigured: nothing is sent and SUBSTRATE_ANDA has no reach; a direct URL refuses boot under SUBSTRATE_DB_ENDPOINT_POLICY=enforce", readBy: "mcp-server/config.ts", documented: true, doc: "docs/anda-brain.md" },
	{ name: "ANDA_BRAIN_URL", kind: "string", plane: "recall", default: "none", allowed: "Anda Brain sidecar base URL (its own store, beside the Nexus), loopback or a host:port in SUBSTRATE_DB_PROXY_ALLOW; trailing slashes trimmed", unset: "no Brain: SUBSTRATE_ANDA_BRAIN has no reach and no sleep job is registered; a direct URL refuses boot under SUBSTRATE_DB_ENDPOINT_POLICY=enforce", readBy: "mcp-server/config.ts", documented: true, doc: "docs/anda-brain.md" },
	{ name: "SUBSTRATE_ANDA_BRAIN", kind: "mode", plane: "recall", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: the Brain is never called; shadow mirrors each Nexus observation to it and lets the sleep job run its maintenance; enforce also serves its probe hits after the Nexus's in recall. It does not follow SUBSTRATE_ANDA (the Brain spends model calls) and SUBSTRATE_ANDA=off turns it off", readBy: "mcp-server/config.ts", documented: true, doc: "docs/anda-brain.md" },
	{ name: "SUBSTRATE_ANDA_BRAIN_TIMEOUT_MS", kind: "number", plane: "recall", default: "10000", allowed: "100..120000 ms (clamped)", unset: "10000 ms per Brain request; the probe inside a recall is bounded at 2000 ms", readBy: "mcp-server/config.ts", documented: true, doc: "docs/anda-brain.md" },
	{ name: "ANDA_API_KEY", kind: "secret-ref", plane: "recall", default: "none", allowed: "API key, sent as a bearer token to the Anda brain and never logged or reported", unset: "the Anda brain is reached unauthenticated", readBy: "mcp-server/config.ts", documented: true, doc: "docs/anda-brain.md" },
	{ name: "ANDA_BRAIN_TOKEN", kind: "secret-ref", plane: "recall", default: "none", allowed: "CWT signed by a key in the Brain sidecar's ED25519_PUBKEYS, sent as a bearer and never logged", unset: "the Brain is called without credentials, which a sidecar with ED25519_PUBKEYS refuses", readBy: "mcp-server/config.ts", documented: true, doc: "docs/anda-brain.md" },
	{ name: "DATABEND_URL", kind: "string", plane: "warehouse", default: "none", allowed: "Databend HTTP query base URL, loopback or a host:port in SUBSTRATE_DB_PROXY_ALLOW; trailing slashes trimmed", unset: "the warehouse is unconfigured: every warehouse call answers not-configured, nothing is sent and the databend fabric row is unconfigured; a direct URL refuses boot under SUBSTRATE_DB_ENDPOINT_POLICY=enforce", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "DATABEND_USER", kind: "string", plane: "warehouse", default: "root", allowed: "Databend HTTP basic-auth user", unset: "root", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "DATABEND_PASSWORD", kind: "secret-ref", plane: "warehouse", default: "none", allowed: "Databend HTTP basic-auth password, sent as Basic auth and never logged or reported", unset: "an empty password (the loopback root default); queries authenticate as root with an empty password", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_DATABEND", kind: "mode", plane: "warehouse", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else refuses boot naming the variable)", unset: "off: the hosted warehouse twin is never contacted and databend:sync --target=cloud runs only with --dry-run; shadow: the sync may write the twin; enforce: warehouse reads also try the twin first and fall back to DATABEND_URL. The local warehouse does not depend on this flag", readBy: "mcp-server/planes/cloud-settings.ts, scripts/databend-sync.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "DATABEND_CLOUD_URL", kind: "secret-ref", plane: "warehouse", default: "none", allowed: "https:// URL under a suffix in SUBSTRATE_DB_CLOUD_SUFFIXES, or a loopback URL (a local twin); trailing slashes trimmed", unset: "no hosted twin; required while SUBSTRATE_DATABEND is not off", readBy: "mcp-server/planes/cloud-settings.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "DATABEND_CLOUD_USER", kind: "string", plane: "warehouse", default: "root", allowed: "HTTP basic-auth user of the hosted twin", unset: "root", readBy: "mcp-server/planes/cloud-settings.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "DATABEND_CLOUD_PASSWORD", kind: "secret-ref", plane: "warehouse", default: "none", allowed: "HTTP basic-auth password of the hosted twin, sent as Basic auth and never logged or reported", unset: "an empty password", readBy: "mcp-server/planes/cloud-settings.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_DATABEND_DB", kind: "string", plane: "warehouse", default: "substrate_warehouse", allowed: "warehouse database identifier (a plain name of letters, digits and underscores)", unset: "substrate_warehouse", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_DATABEND_TIMEOUT_MS", kind: "number", plane: "warehouse", default: "4000", allowed: "100..120000 ms (clamped)", unset: "4000 ms per request", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_DATABEND_SYNC_MAX_FILES", kind: "number", plane: "warehouse", default: "500", allowed: "1..200000 (integer; a non-integer or out-of-range value falls back)", unset: "500 doc files per sync run; the run's --limit can only lower the count further", readBy: "scripts/databend-sync.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_DATABEND_DLQ_PATH", kind: "string", plane: "warehouse", default: "/tmp/substrate-databend-dlq.jsonl", allowed: "path of the sync dead-letter JSONL file", unset: "/tmp/substrate-databend-dlq.jsonl", readBy: "scripts/databend-sync.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_DATABEND_FRESHNESS_S", kind: "number", plane: "warehouse", default: "86400", allowed: "whole seconds 60..2592000 (clamped; an unparseable value falls back to 86400)", unset: "86400 s (one day): warehouse ingests older than this read stale in the fabric (warehouse-stale suggestion, warehouse-freshness check)", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_WAREHOUSE_BRIEF", kind: "mode", plane: "warehouse", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: a brief never calls the warehouse and its text is byte-identical; shadow calls, composes and counts the warehouse line without serving it; enforce serves the derived warehouse line fail-open", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_WAREHOUSE_MEMORY_MERGE", kind: "mode", plane: "warehouse", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: memory_search never calls the warehouse and its reply is unchanged; shadow runs the warehouse search and counts deduped would-add hits without serving them; enforce merges up to 5 deduped warehouse hits fail-open", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "QUERY_DEFAULT_USER", kind: "string", plane: "warehouse", default: "none", allowed: "the Databend container bootstrap admin user name (passed through by the unit's docker --env)", unset: "the container bootstrap creates the built-in no-password root user; set together with QUERY_DEFAULT_PASSWORD to require a password", readBy: "infra/vps/substrate-prod-databend.service", documented: true, status: "shell", doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "QUERY_DEFAULT_PASSWORD", kind: "secret-ref", plane: "warehouse", default: "none", allowed: "the Databend container bootstrap admin password: the image bootstrap derives a double-SHA1 auth_string from it at container start; the value itself is never stored in the warehouse data volume", unset: "no-password root (loopback-only deployments); set it and DATABEND_PASSWORD to the same value to require authentication", readBy: "infra/vps/substrate-prod-databend.service", documented: true, status: "shell", doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_DATABEND_BACKUP_DIR", kind: "string", plane: "warehouse", default: "/var/lib/substrate/databend-backup", allowed: "directory holding Databend backup snapshots for the restore drill", unset: "/var/lib/substrate/databend-backup", readBy: "scripts/databend-restore-drill.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_ANDA_FORMATION_DEAD_PATH", kind: "string", plane: "warehouse", default: "/var/lib/substrate/anda-formation-dead.jsonl", allowed: "path of the append-only JSONL sink for Anda formation dead letters; a blank value falls back to the default", unset: "/var/lib/substrate/anda-formation-dead.jsonl (the StateDirectory fallback): newly dead-lettered formations append there, one JSON object per line, for the warehouse sync's wh_anda_formation source", readBy: "mcp-server/anda/wiring.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_ANDA_SALIENCE_PATH", kind: "string", plane: "warehouse", default: "/var/lib/substrate/anda-salience.jsonl", allowed: "path of the append-only JSONL sink for Anda salience journal lines; a blank value falls back to the default", unset: "/var/lib/substrate/anda-salience.jsonl (the StateDirectory fallback): one JSON object per line ({id, surface, salience, space, at}) per formed write decided, for the warehouse sync", readBy: "mcp-server/anda/wiring.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_ANDA_FORMATION_QUEUE_PATH", kind: "string", plane: "warehouse", default: "/var/lib/substrate/anda-formation-queue.jsonl", allowed: "path of the append-only JSONL sink for Anda formation queue journal lines; a blank value falls back to the default", unset: "/var/lib/substrate/anda-formation-queue.jsonl (the StateDirectory fallback): one JSON object per line ({id, surface, action, at}) per enqueue settlement and drain outcome, for the warehouse sync", readBy: "mcp-server/anda/wiring.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{ name: "SUBSTRATE_ANDA_FSM_TRANSITION_PATH", kind: "string", plane: "warehouse", default: "/var/lib/substrate/anda-fsm-transitions.jsonl", allowed: "path of the append-only JSONL sink for Anda FSM transition journal lines; a blank value falls back to the default", unset: "/var/lib/substrate/anda-fsm-transitions.jsonl (the StateDirectory fallback): one JSON object per line ({from, to, reason, at}) per nexus lifecycle state change, for the warehouse sync", readBy: "mcp-server/anda/fsm.ts", documented: true, doc: "docs/runbooks/databend-warehouse.md" },
	{
		name: "SUBSTRATE_ANDA",
		kind: "mode",
		plane: "recall",
		default: "off",
		allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)",
		unset: "off: the Anda brain is never called, even when a URL is configured; shadow calls it and only reports, enforce lets its answers count",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/anda-brain.md",
		policy: {
			safe: "off",
			enforcing: "enforce",
			step: "off to shadow: set SUBSTRATE_ANDA=shadow and restart, soak; then set SUBSTRATE_ANDA=enforce and restart (needs ANDA_NEXUS_URL configured, loopback or proxied)",
			rollback: "set SUBSTRATE_ANDA=off and restart",
			evidence: [],
			manual: "the anda breaker state read through the fabric stays closed through the shadow soak and the shadow answers look sane against the live recall they shadow (docs/anda-brain.md)",
		},
	},
	{
		name: "SUBSTRATE_ANDA_RECALL",
		kind: "mode",
		plane: "recall",
		default: "off",
		allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)",
		unset: "the recall-composition feature (F2) follows the global SUBSTRATE_ANDA mode; shadow composes and records the comparison without serving nexus hits, enforce serves them as derived hits",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/anda-brain.md",
		policy: {
			safe: "off",
			enforcing: "enforce",
			step: "kill the feature alone: set SUBSTRATE_ANDA_RECALL=off and restart; promote it alone: set SUBSTRATE_ANDA_RECALL=enforce after the shadow parity rows in anda_recall_runs look sane",
			rollback: "set SUBSTRATE_ANDA_RECALL=off and restart (the global SUBSTRATE_ANDA mode is untouched)",
			evidence: [],
			manual: "the shadow rows in the Greptime anda_recall_runs table show the composed answers tracking the served recall before enforce is proposed (docs/anda-roadmap.md, Wave B)",
		},
	},
	{
		name: "SUBSTRATE_ANDA_LEDGER",
		kind: "mode",
		plane: "recall",
		default: "off",
		allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)",
		unset: "the decision-ledgering feature (Feature B) follows the global SUBSTRATE_ANDA mode; shadow records decisions and their memos with no devnet send, enforce records and sends once a submitter is wired (the send itself stays operator-gated)",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/anda-brain.md",
		policy: {
			safe: "off",
			enforcing: "enforce",
			step: "kill the feature alone: set SUBSTRATE_ANDA_LEDGER=off and restart; the formation outbox (F3) keeps mirroring writes to the nexus",
			rollback: "set SUBSTRATE_ANDA_LEDGER=off and restart (recorded link rows in anda_decision_links stay; nothing is sent on devnet by a rollback)",
			evidence: [],
			manual: "the anda_decision_links rows show decisions recording with their salience outcomes before enforce is proposed (docs/anda-roadmap.md, Wave B)",
		},
	},
	{
		name: "SUBSTRATE_MEMORY_REFLECT",
		kind: "toggle",
		plane: "index",
		default: "off",
		allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)",
		unset: "off: no consolidation pass runs and no timer starts; on: one daily pass writes an observation per scope for the previous UTC day's decision and fact memories, through the governed write path (MF9)",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/memory-governance.md",
	},
	{
		name: "SUBSTRATE_MEMORY_ADMISSION",
		kind: "mode",
		plane: "index",
		default: "off",
		allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)",
		unset: "off: no decision is made and the write path is unchanged; shadow scores each new memory write (novelty x salience x source trust) and records the decision on the reply and in its audit event, changing no write; enforce also refuses a write that scores below the reject threshold as denied (admission.rejected), and writes admit and defer as off does (MF24)",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/config-reference.md",
	},
	{
		name: "SUBSTRATE_MEMORY_CONTRADICTIONS",
		kind: "mode",
		plane: "index",
		default: "off",
		allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)",
		unset: "off: nothing is read or written; shadow logs the conflicting pairs it finds and writes nothing; enforce revises each older conflicting assertion in Anda with a supersession marker and marks it superseded_by in the brief, and never deletes (MF11)",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/memory-governance.md",
	},
	{
		name: "SUBSTRATE_ANDA_LEDGER_SUBMIT",
		kind: "mode",
		plane: "recall",
		default: "off",
		allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)",
		unset: "off: no devnet submitter runs and nothing is sent; shadow records each decision and its memo with no send; enforce sends one memo transaction per above-threshold decision through the devnet RPC (the first real send is operator-gated)",
		readBy: "mcp-server/anda/ledger-submit.ts",
		documented: false,
	},
	{ name: "SUBSTRATE_ANDA_LEDGER_THRESHOLD", kind: "number", plane: "recall", default: "0.5", allowed: "0..1 (a finite number in range, else the default)", unset: "0.5: a write is ledgered when its Nexus salience (formed/(formed+1) over the formation receipt) scores at or above it", readBy: "mcp-server/config.ts", documented: true, doc: "docs/anda-brain.md" },
	{ name: "SUBSTRATE_ANDA_TIMEOUT_MS", kind: "number", plane: "recall", default: "4000", allowed: "100..120000 ms (clamped)", unset: "4000 ms per request", readBy: "mcp-server/config.ts", documented: true, doc: "docs/anda-brain.md" },
	{ name: "SUBSTRATE_ANDA_DOCS", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no doc-formation consumer is registered, and no doc reference reaches the Nexus; the doc-refresh producer rides this flag, registering only when it is on", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_ANDA_ATTENTION", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: attention items are not ranked into steering directives, and no attention read reaches the Nexus", readBy: "mcp-server/config.ts", documented: false },
	// phase-F3:begin
	{ name: "SUBSTRATE_MEMORY_PUSH", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no memory is pushed into a live session's directives, and directive reads are unchanged", readBy: "mcp-server/config.ts, mcp-server/memory-push.ts", documented: false, doc: "docs/live-steering.md" },
	// phase-F3:end
	{ name: "SUBSTRATE_ANDA_PLAYBOOK", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: no lane playbook is tallied and no playbook hint line is briefed", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_ANDA_EXACT_READ", kind: "toggle", plane: "recall", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: the Nexus port's exactRead (MF16 verification) answers not-configured and no point read reaches the Nexus; on needs the Nexus configured with SUBSTRATE_ANDA or a per-feature mode not off", readBy: "mcp-server/config.ts", documented: true, doc: "docs/anda-brain.md" },
	// phase-117c:begin
	{ name: "SUBSTRATE_LESSONS", kind: "mode", plane: "index", default: "off", allowed: "off | shadow | enforce (case- and space-insensitive; anything else is off)", unset: "off: nothing is read or written; shadow distills and scores each lesson and records what would be written, writing nothing; enforce writes each lesson through the governed gate, superseding a standing lesson under the same subject instead of duplicating it (MF30)", readBy: "mcp-server/lessons.ts, mcp-server/config.ts", documented: false },
	// phase-117c:end
	{ name: "SUBSTRATE_ANDA_WRITE_JOURNAL", kind: "toggle", plane: "recall", default: "off", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: no Nexus write is attributed; on: every settled Nexus write through the host Anda client is recorded to the Greptime anda_write_journal table (writer, surface, session, timestamp) for the FR-31b attribution census", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_ANDA_SLEEP", kind: "toggle", plane: "recall", default: "off", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: no Anda sleep job is registered and no sleep settlement is requested; on: with a Brain configured (SUBSTRATE_ANDA_BRAIN) the host registers the F4 sleep job, which ticks every ten minutes, runs the due Brain maintenance and records each decision to the Greptime anda_sleep_runs table; without a Brain it registers none and says so at boot", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_ANDA_BRIEF", kind: "toggle", plane: "brief", default: "off", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: the brief is byte-identical to before and carries no Anda cognitive section; on: the brief composer renders the Anda cognitive section from the recall reader the host injects, within its token budget", readBy: "mcp-server/config.ts", documented: false },
	{ name: "RAILWAY_TOKEN", kind: "secret-ref", plane: "docs", default: "none", allowed: "Railway API token managing the project", unset: "Railway mutations stay stubbed; reads still report the plan", readBy: "mcp-server/config.ts", documented: true },
	{ name: "RAILWAY_PROJECT_ID", kind: "string", plane: "docs", default: "none", allowed: "Railway project id hosting LightRAG", unset: "unpinned: the plan carries a null project", readBy: "mcp-server/config.ts", documented: true },
	{ name: "RAILWAY_ENVIRONMENT_ID", kind: "string", plane: "docs", default: "none", allowed: "Railway environment id", unset: "unpinned: the plan carries a null environment", readBy: "mcp-server/config.ts", documented: true },
	{ name: "RAILWAY_SERVICE_ID", kind: "string", plane: "docs", default: "none", allowed: "LightRAG service id, when pinned", unset: "unpinned: status reports the plan without an id", readBy: "mcp-server/config.ts", documented: true },
	{ name: "RAILWAY_SERVICE_NAME", kind: "string", plane: "docs", default: "lightrag", allowed: "LightRAG service name for private DNS", unset: "lightrag", readBy: "mcp-server/config.ts", documented: false },
	{ name: "RAILWAY_PRIVATE_DOMAIN", kind: "string", plane: "docs", default: "none", allowed: "Railway-injected private domain", unset: "<service>.railway.internal applies", readBy: "mcp-server/config.ts", documented: false },
	{ name: "SUBSTRATE_DOCS_INGEST_ROOTS", kind: "list", plane: "docs", default: "docs/, README.md, .planning/", allowed: "comma separated path prefixes", unset: "the default roots", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_LIGHTRAG_PLANNING_ROOTS", kind: "list", plane: "docs", default: ".planning/", allowed: "comma separated path prefixes", unset: "the .planning/ root; a planning poll never reads docs/ or README.md", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_AGENT_SKILLS_ROOT", kind: "path", plane: "docs", default: "none", allowed: "absolute path to an agent-skills checkout", unset: "the merge-trigger for agent-skills is a noop: no checkout, no version recorded", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_VM_GUEST", kind: "toggle", plane: "docs", default: "off", allowed: "1", unset: "docs_ingest is allowed; 1 refuses it before any network call", readBy: "mcp-server/config.ts, cli/index.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_STATE_FILE", kind: "path", plane: "docs", default: "none", allowed: "file path", unset: "ingest records and version pins stay process-local", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_LIGHTRAG_ARCHIVE_DIR", kind: "path", plane: "docs", default: "none", allowed: "archive directory", unset: "docs-migrate refuses without --archive", readBy: "mcp-server/docs-archive.ts", documented: false },
	{ name: "SUBSTRATE_LIGHTRAG_ARCHIVE_ALLOW_ROOTFS", kind: "toggle", plane: "docs", default: "false", allowed: "1 | true | yes (case-insensitive; anything else is off)", unset: "an archive on the root filesystem is refused", readBy: "mcp-server/docs-archive.ts", documented: false },
	{ name: "SUBSTRATE_DOCS_MIGRATE_APPROVED", kind: "toggle", plane: "docs", default: "unset", allowed: "1", unset: "docs-migrate --apply refuses without explicit operator approval", readBy: "mcp-server/docs-migrate.ts", documented: true, doc: "docs/rehearsal.md" },
	{ name: "RAILWAY_API_TOKEN", kind: "secret-ref", plane: "server", default: "none", allowed: "Railway API token, sent as a bearer token to the public API", unset: "every railway_* tool reports unconfigured and the writes refuse before any request", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_WRITES", kind: "toggle", plane: "server", default: "off", allowed: "on", unset: "off: railway_scale and railway_deploy refuse with writes-disabled before any request; on still needs an operator and an approval reference", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_BUDGET_USD", kind: "number", plane: "observability", default: "50", allowed: "positive USD per month", unset: "50: the owner's ceiling; a projected monthly total above it reads over-budget", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_PROJECT_IDS", kind: "list", plane: "observability", default: "none", allowed: "comma separated Railway project ids", unset: "no project is summed; the cost report has no usage to price", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_PRICE_CPU_USD", kind: "number", plane: "observability", default: "none", allowed: "positive USD per vCPU unit, cents kept", unset: "unpriced: a CPU line with usage and no price makes the cost status unpriced; no price is assumed", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_PRICE_MEMORY_GB_USD", kind: "number", plane: "observability", default: "none", allowed: "positive USD per GB of memory, cents kept", unset: "unpriced: a memory line with usage and no price makes the cost status unpriced; no price is assumed", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_PRICE_DISK_GB_USD", kind: "number", plane: "observability", default: "none", allowed: "positive USD per GB of disk, cents kept", unset: "unpriced: a disk line with usage and no price makes the cost status unpriced; no price is assumed", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_PRICE_NETWORK_TX_GB_USD", kind: "number", plane: "observability", default: "none", allowed: "positive USD per GB sent, cents kept", unset: "unpriced: a network line with usage and no price makes the cost status unpriced; no price is assumed", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_SCALE_MIN_VCPUS", kind: "number", plane: "observability", default: "0.25", allowed: "positive number of vCPUs", unset: "0.25: the lower bound for a suggestion and for a gated write", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_SCALE_MAX_VCPUS", kind: "number", plane: "observability", default: "4", allowed: "positive number of vCPUs, at least the minimum", unset: "4: the upper bound for a suggestion and for a gated write", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_SCALE_MIN_MEMORY_GB", kind: "number", plane: "observability", default: "0.25", allowed: "positive number of GB", unset: "0.25: the lower bound for a suggestion and for a gated write", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_SCALE_MAX_MEMORY_GB", kind: "number", plane: "observability", default: "8", allowed: "positive number of GB, at least the minimum", unset: "8: the upper bound for a suggestion and for a gated write", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_SCALE_HEADROOM", kind: "number", plane: "observability", default: "0.3", allowed: "number from 0 to 1", unset: "0.3: the fraction added above the p95 usage in a scale suggestion", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_RAILWAY_SCALE_WINDOW_SECONDS", kind: "number", plane: "observability", default: "86400", allowed: "positive number of seconds", unset: "86400: the window the scale suggestion reads usage over", readBy: "mcp-server/railway.ts", documented: true, doc: "docs/data-planes.md" },
	{
		name: "SUBSTRATE_DOCS_PRUNE_SUPERSEDED",
		kind: "toggle",
		plane: "docs",
		default: "off",
		allowed: "1",
		unset: "off: every superseded document stays on the plane",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/docs-search-ingest.md",
		policy: {
			safe: "unset",
			enforcing: "1",
			step: "set SUBSTRATE_DOCS_PRUNE_SUPERSEDED=1 in the unit env and restart; a failed delete is logged and recorded, never a refusal",
			rollback: "unset SUBSTRATE_DOCS_PRUNE_SUPERSEDED and restart; superseded documents stay on the plane",
			evidence: [],
			manual: "the docs_ingest result records pruned and failed per call, and /slo.docs freshness stays within SUBSTRATE_DOCS_FRESHNESS_MAX_AGE_H",
		},
	},
	{ name: "SUBSTRATE_DOCS_SIMILARITY_THRESHOLD", kind: "number", plane: "docs", default: "0.2", allowed: "[0, 1]", unset: "0.2", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_VECTOR_WEIGHT", kind: "number", plane: "docs", default: "0.3", allowed: "[0, 1]", unset: "0.3", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_TOP_K", kind: "number", plane: "docs", default: "1024", allowed: "positive integer", unset: "1024", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_SEARCH_BUDGET_MS", kind: "number", plane: "docs", default: "4000", allowed: "0 = no shared deadline", unset: "4000 ms", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_GRAPH", kind: "toggle", plane: "docs", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything else is off)", unset: "off: docs_search ignores graph: true and memory search carries no related lines", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_GRAPH_FEED", kind: "toggle", plane: "docs", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything else is off)", unset: "off: packages/mcp-server/src/docs-graph-feed-run.ts feeds nothing (--seed still runs)", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_GRAPH_FEED_MAX_DOCS", kind: "number", plane: "docs", default: "20", allowed: "1..500 pages per run (clamped)", unset: "20", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_GRAPH_FEED_PATHS", kind: "list", plane: "docs", default: ".planning/,docs/adr/,docs/", allowed: "comma separated path prefixes", unset: "the .planning/, docs/adr/ and docs/ pages", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "LIGHTRAG_EXTRACT_PROBE_URL", kind: "string", plane: "docs", default: "none", allowed: "OpenAI-compatible base URL, ending in /v1", unset: "the graph feed writes nothing", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "LIGHTRAG_EXTRACT_PROBE_MODEL", kind: "string", plane: "docs", default: "none", allowed: "model id the extraction LLM serves", unset: "the graph feed writes nothing", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "LIGHTRAG_EXTRACT_PROBE_API_KEY", kind: "secret-ref", plane: "docs", default: "none", allowed: "API key, sent as a bearer on the probe", unset: "the probe is sent unauthenticated", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_TANDEM", kind: "toggle", plane: "docs", default: "off", allowed: "off | on (case- and space-insensitive; anything else is off, named at boot)", unset: "off: a docs search answers from its own plane only, as before; on adds the caller's Hindsight memory to a LightRAG answer as derived, never-cached items", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_TANDEM_LIMIT", kind: "number", plane: "docs", default: "5", allowed: "1..10 whole number (outside it is capped, not a number is 5, both named at boot)", unset: "5 Hindsight hits asked for and merged", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_TANDEM_BUDGET_MS", kind: "number", plane: "docs", default: "1500", allowed: "50..10000 whole milliseconds (outside it is capped, not a number is 1500, both named at boot)", unset: "1500 ms for the Hindsight leg; it never extends the search past it", readBy: "mcp-server/config.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_RAG_MAX_RETRIES", kind: "number", plane: "docs", default: "2", allowed: "non-negative integer", unset: "2", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_RAG_RETRY_BASE_MS", kind: "number", plane: "docs", default: "200", allowed: "positive integer ms", unset: "200 ms", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_RAG_BREAKER_THRESHOLD", kind: "number", plane: "docs", default: "3", allowed: "positive integer", unset: "3 consecutive failures", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_RAG_HALF_OPEN_MS", kind: "number", plane: "docs", default: "30000", allowed: "non-negative integer ms", unset: "30000 ms", readBy: "mcp-server/config.ts", documented: true },
	{ name: "SUBSTRATE_DOCS_FRESHNESS_MAX_AGE_H", kind: "number", plane: "docs", default: "168", allowed: "0..8760 (0 reports without judging)", unset: "168 hours", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_DOCS_TRIGGER_LAG_MIN", kind: "number", plane: "docs", default: "15", allowed: "0..10080 (0 stops recording)", unset: "15 minutes", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_DOCS_LAG_CHECK_S", kind: "number", plane: "docs", default: "60", allowed: "15..3600", unset: "60 s", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_DOCS_CANARY", kind: "toggle", plane: "docs", default: "off", allowed: "1", unset: "the live golden canary refuses to run", readBy: "scripts/docs-eval.ts --live --emit", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_CANARY_MANIFEST", kind: "path", plane: "docs", default: "none", allowed: "JSON file with sha256 and dataset_commit", unset: "the live canary refuses to run", readBy: "scripts/docs-eval.ts --live --emit", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_CANARY_STATE", kind: "path", plane: "docs", default: "/var/lib/substrate/docs-canary-last.json", allowed: "file path", unset: "the default state file", readBy: "scripts/docs-eval.ts --live --emit", documented: true, doc: "docs/docs-search-ingest.md" },
	{ name: "SUBSTRATE_DOCS_TIMEOUT_MS", kind: "number", plane: "docs", default: "180000", allowed: "positive ms", unset: "180000 ms (the CLI's docs ingest and merge-trigger calls)", readBy: "cli/docs.ts", documented: true, doc: "docs/docs-search-ingest.md" },
	// Corpus atlas (v1.7 phase 63): the bulk ingest of every repository's documentation. The routes, the tools and the manifest stay closed while SUBSTRATE_CORPUS is off.
	{ name: "SUBSTRATE_CORPUS", kind: "toggle", plane: "docs", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: every /corpus route (ingest, plan, status, root, proof, anchor) answers 503 corpus.disabled, nothing reaches the docs plane, docs_search replies carry no corpus_root, and the docs canary skips its golden-set check", readBy: "mcp-server/config.ts, scripts/docs-golden.ts", documented: true, doc: "docs/runbooks/corpus-ingest.md" },
	{ name: "SUBSTRATE_CORPUS_ROOTS", kind: "list", plane: "clients", default: "~/src/repos", allowed: "colon separated directories", unset: "the CLI scans ~/src/repos (the running user home) when no --root is given", readBy: "cli/corpus/index.ts", documented: true, doc: "docs/runbooks/corpus-ingest.md" },
	{ name: "SUBSTRATE_CORPUS_SOURCE", kind: "list", plane: "clients", default: "fs", allowed: "comma separated subset of fs, greptile, github", unset: "fs only; set to fs,greptile to also ingest Greptile knowledge-base exports on sync and watch sweeps", readBy: "cli/corpus/index.ts", documented: true, doc: "docs/runbooks/corpus-sync.md" },
	{ name: "SUBSTRATE_CORPUS_GREPTILE_DIR", kind: "string", plane: "clients", default: "", allowed: "directory path", unset: "no Greptile export directory; the greptile source errors when no --greptile-dir is given", readBy: "cli/corpus/index.ts", documented: true, doc: "docs/runbooks/corpus-sync.md" },
	{ name: "SUBSTRATE_CORPUS_GREPTILE_REPOS", kind: "list", plane: "clients", default: "", allowed: "comma separated owner/repo names", unset: "every repository in the export is scanned; set to narrow the ingest to an allowlist", readBy: "cli/corpus/index.ts", documented: true, doc: "docs/runbooks/corpus-sync.md" },
	{ name: "SUBSTRATE_CORPUS_CONCURRENCY", kind: "number", plane: "docs", default: "4", allowed: "1..16", unset: "4 batches in flight at once", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/corpus-ingest.md" },
	{ name: "SUBSTRATE_CORPUS_BATCH_DOCS", kind: "number", plane: "docs", default: "20", allowed: "1..200", unset: "20 documents per batch", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/corpus-ingest.md" },
	{ name: "SUBSTRATE_CORPUS_BATCH_BYTES", kind: "number", plane: "docs", default: "1000000", allowed: "10000..5000000", unset: "1000000 bytes per batch", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/corpus-ingest.md" },
	// Doc watch (v1.7 phase 65).
	{ name: "SUBSTRATE_CORPUS_FRESH_MAX_AGE_S", kind: "number", plane: "docs", default: "172800", allowed: "whole seconds 0..31536000; 0 judges nothing (not a whole number: the default; above the range: clamped)", unset: "172800 s (two days): while SUBSTRATE_CORPUS=on a corpus whose last ingest is older raises the docs.freshness warning; with the corpus off nothing is judged", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/corpus-sync.md" },
	{ name: "SUBSTRATE_OPENWIKI", kind: "toggle", plane: "docs", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: scripts/openwiki-ingest.ts says so and exits 0 without fetching or contacting OpenWiki", readBy: "scripts/openwiki-ingest.ts", documented: true, doc: "docs/openwiki.md" },
	{ name: "SUBSTRATE_OPENWIKI_URL", kind: "string", plane: "docs", default: "none", allowed: "OpenWiki (OpenDeepWiki) API base URL: https, or http on loopback, without credentials", unset: "an enabled ingest refuses to run (a dry run needs none)", readBy: "scripts/openwiki-ingest.ts", documented: true, doc: "docs/openwiki.md" },
	{ name: "SUBSTRATE_OPENWIKI_EMAIL", kind: "string", plane: "docs", default: "none", allowed: "OpenWiki account email", unset: "an enabled ingest refuses to run (a dry run needs none)", readBy: "scripts/openwiki-ingest.ts", documented: true, doc: "docs/openwiki.md" },
	{ name: "SUBSTRATE_OPENWIKI_PASSWORD", kind: "secret-ref", plane: "docs", default: "none", allowed: "password of that account", unset: "an enabled ingest refuses to run (a dry run needs none)", readBy: "scripts/openwiki-ingest.ts", documented: true, doc: "docs/openwiki.md" },
	{ name: "SUBSTRATE_OPENWIKI_REPO", kind: "string", plane: "docs", default: "swcstudiospace/agent-substrate", allowed: "owner/name", unset: "the repository is registered in OpenWiki as swcstudiospace/agent-substrate", readBy: "scripts/openwiki-ingest.ts", documented: true, doc: "docs/openwiki.md" },
	{ name: "SUBSTRATE_OPENWIKI_REPO_URL", kind: "string", plane: "docs", default: "https://github.com/<repo>.git", allowed: "HTTPS or SSH git remote, or a path; no embedded credentials", unset: "main is fetched from the repository's GitHub HTTPS URL", readBy: "scripts/openwiki-ingest.ts", documented: true, doc: "docs/openwiki.md" },
	{ name: "SUBSTRATE_OPENWIKI_STATE_DIR", kind: "path", plane: "docs", default: "/var/lib/substrate/openwiki", allowed: "directory", unset: "the mirror, staged tree and watermark live under /var/lib/substrate/openwiki", readBy: "scripts/openwiki-ingest.ts", documented: true, doc: "docs/openwiki.md" },
	{ name: "SUBSTRATE_OPENWIKI_SERVER_PATH", kind: "path", plane: "docs", default: "<state dir>/source", allowed: "path as the OpenWiki server sees it", unset: "OpenWiki is assumed to read the staged tree at the same path as this host", readBy: "scripts/openwiki-ingest.ts", documented: true, doc: "docs/openwiki.md" },
	{ name: "SUBSTRATE_OPENWIKI_WAIT_S", kind: "number", plane: "docs", default: "3600", allowed: "positive seconds (a bad value falls back to the default)", unset: "one run waits up to an hour for a generation, then reports pending", readBy: "scripts/openwiki-ingest.ts", documented: true, doc: "docs/openwiki.md" },
	{ name: "SUBSTRATE_PLANNING_HASH_STORE", kind: "toggle", plane: "docs", default: "on", allowed: "1 | true | yes | on (case- and space-insensitive); unset or empty is on; anything else is off", unset: "on: the planning refresh keeps its page hashes in the index table planning_page_hashes (memory when there is no index); off keeps them in memory only, and every restart re-ingests every planning page", readBy: "mcp-server/config.ts", documented: true, doc: "docs/runbooks/corpus-sync.md" },
	{ name: "SUBSTRATE_PLANNING_PASS", kind: "toggle", plane: "docs", default: "on", allowed: "on | off (case- and space-insensitive; anything else, blank included, refuses the planning settings with a typed error naming the variable)", unset: "on: the planning pass scans the planning checkouts at boot, on the poll and on planning events, and sends changed .planning/ pages to LightRAG; off: no planning pass runs, so nothing under .planning/ is read or written for LightRAG, while the checkouts and the dataset registry are still derived from SUBSTRATE_PLANNING_ROOTS", readBy: "mcp-server/planning/config.ts", documented: true },
	{ name: "SUBSTRATE_CORPUS_MIRROR_DIR", kind: "string", plane: "clients", default: "$XDG_STATE_HOME/substrate/corpus-mirrors", allowed: "directory path", unset: "<state dir>/corpus-mirrors, where <state dir> is $XDG_STATE_HOME/substrate (an absolute XDG_STATE_HOME), else ~/.local/state/substrate", readBy: "mcp-server/config.ts, cli/corpus/watch-settings.ts", documented: true, doc: "docs/corpus-watch.md" },
	{ name: "SUBSTRATE_CORPUS_SPOOL", kind: "string", plane: "clients", default: "$XDG_STATE_HOME/substrate/corpus-hints", allowed: "directory path", unset: "<state dir>/corpus-hints, with the same state dir as the mirrors", readBy: "cli/corpus/watch-settings.ts", documented: true, doc: "docs/corpus-watch.md" },
	{ name: "SUBSTRATE_CORPUS_DEBOUNCE_MS", kind: "number", plane: "clients", default: "2000", allowed: "100..60000 (not a whole number: the default; out of range: clamped)", unset: "2000 ms of quiet ends a burst of edits", readBy: "cli/corpus/watch-settings.ts", documented: true, doc: "docs/corpus-watch.md" },
	{ name: "SUBSTRATE_CORPUS_MAX_WAIT_MS", kind: "number", plane: "clients", default: "30000", allowed: "1000..600000, never below the debounce (not a whole number: the default; out of range: clamped)", unset: "30000 ms: a burst that never goes quiet is synced after this long", readBy: "cli/corpus/watch-settings.ts", documented: true, doc: "docs/corpus-watch.md" },
	{ name: "SUBSTRATE_CORPUS_WATCH_MAX", kind: "number", plane: "clients", default: "2000", allowed: "10..20000 (not a whole number: the default; out of range: clamped)", unset: "2000 directories watched; past it the watcher drops to sweep-only", readBy: "cli/corpus/watch-settings.ts", documented: true, doc: "docs/corpus-watch.md" },
	{ name: "SUBSTRATE_CORPUS_SWEEP_S", kind: "number", plane: "clients", default: "900", allowed: "30..86400 (not a whole number: the default; out of range: clamped)", unset: "900 s between full sweeps", readBy: "cli/corpus/watch-settings.ts", documented: true, doc: "docs/corpus-watch.md" },
	// Docs reflect (v1.7 phase 66): the learning loop around retrieval. Telemetry and the re-rank are off by default; feedback, the digests and the gap report share the SUBSTRATE_CORPUS gate.
	{ name: "SUBSTRATE_DOCS_TELEMETRY", kind: "toggle", plane: "docs", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "off: a docs search writes no corpus_retrievals row and no retention sweep runs; on appends one bounded, redacted row per search after the answer is built (fail-open) and sweeps rows past the retention at boot and hourly", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_DOCS_TELEMETRY_RETENTION_DAYS", kind: "number", plane: "docs", default: "30", allowed: "1..365 whole days (outside it is capped; not a whole number is 30)", unset: "30 days; only read while SUBSTRATE_DOCS_TELEMETRY is on", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_DOCS_RERANK", kind: "mode", plane: "docs", default: "off", allowed: "off | shadow | on (case- and space-insensitive; anything else is off)", unset: "off: a docs answer is exactly what the plane returned; shadow records what the authority re-rank would change in the telemetry row and leaves the answer alone; on annotates corpus citations with stale and superseded_by and re-orders them by authority", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	{ name: "SUBSTRATE_DOCS_GAP_SCORE", kind: "number", plane: "docs", default: "0.2", allowed: "a number in [0, 1] (anything else is 0.2)", unset: "0.2: a query whose best citation scored below it, or that returned none, is a gap in GET /corpus/gaps", readBy: "mcp-server/config.ts", documented: true, doc: "docs/data-planes.md" },
	// Docs plane objectives and the golden-set evaluation (v1.7 phase 70). The three thresholds are read by `@substrate/corpus` (`slo.ts`) for the server's fabric row and the CLI's `corpus eval` alike.
	{ name: "SUBSTRATE_DOCS_SLO_FRESHNESS_S", kind: "number", plane: "docs", default: "86400", allowed: "1 or more (seconds)", unset: "86400 seconds: the corpus row of fabric_status degrades when the newest manifest change is older than a day; an empty, zero, negative or non-numeric value is the default too", readBy: "corpus/src/slo.ts", documented: true, doc: "docs/corpus-eval.md" },
	{ name: "SUBSTRATE_DOCS_SLO_RECALL5", kind: "number", plane: "docs", default: "0.6", allowed: "above 0 up to 1", unset: "0.6: a golden-set recall at 5 below it degrades the corpus row and fails the canary and `substrate corpus eval`; a value outside the range is the default too", readBy: "corpus/src/slo.ts", documented: true, doc: "docs/corpus-eval.md" },
	{ name: "SUBSTRATE_DOCS_SLO_INGEST_DOCS_PER_S", kind: "number", plane: "docs", default: "0.2", allowed: "above 0 (documents per second)", unset: "0.2: an ingest request that sent documents and averaged below it degrades the corpus row; a request that sent none is not judged; an invalid value is the default too", readBy: "corpus/src/slo.ts", documented: true, doc: "docs/corpus-eval.md" },
	{ name: "SUBSTRATE_DOCS_EVAL_REPO", kind: "string", plane: "docs", default: "swcstudiospace/agent-substrate", allowed: "owner/name", unset: "swcstudiospace/agent-substrate: the repository name `scripts/docs-eval.ts --live` and the canary expect this checkout's docs to be ingested under", readBy: "scripts/docs-eval.ts", documented: true, doc: "docs/corpus-eval.md" },

	// ── admission ─────────────────────────────────────────────────────────────
	{
		name: "SUBSTRATE_BUDGETS",
		kind: "mode",
		plane: "admission",
		default: "shadow",
		allowed: "off | shadow | enforce",
		unset: "shadow: decide and count, never refuse; anything else is shadow",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/observability.md",
		policy: {
			safe: "shadow",
			enforcing: "enforce",
			step: "set SUBSTRATE_BUDGETS=enforce in the unit env and restart substrate-mcp",
			rollback: "set SUBSTRATE_BUDGETS=shadow and restart",
			evidence: [
				{
					id: "shadow-limited share of decisions",
					stat: "share",
					numerator: { series: "admission.decisions", labels: ["shadow_limited", "limited"] },
					denominator: { series: "admission.decisions", labels: ["allowed", "shadow_limited", "limited"] },
					comparator: "<=",
					threshold: 0.01,
					unit: "share",
					minSamples: 100,
					window: "24h",
					needs: "core",
					rationale:
						"PROPOSED. The 1 % ceiling and the 100-decision floor are the ones ADMISSION_SLO already uses for admission.limited_rate; the proposal is to apply them to the SHADOW count, because that row reads 0 in shadow by design. A bypass is not a decision and is left out. The history is aggregated over surfaces and classes: the per-surface-and-class check and the zero tolerance for the coordination class need /metrics substrate.admission.decisions.",
					proposed: true,
				},
			],
			manual: "per surface and class shadow-limited counts from /metrics (substrate.admission.decisions); none for coordination",
		},
	},
	{ name: "SUBSTRATE_BUDGET_ANONYMOUS_RPS", kind: "number", plane: "admission", default: "2", allowed: "positive number", unset: "2", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_BUDGET_ANONYMOUS_BURST", kind: "number", plane: "admission", default: "4", allowed: "positive integer", unset: "4", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_BREAKER", kind: "toggle", plane: "admission", default: "on", allowed: "0 | false | no turns every breaker off", unset: "breakers on", readBy: "observability/breaker.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_BREAKER_FAILURES", kind: "number", plane: "admission", default: "5", allowed: "1..100", unset: "5", readBy: "observability/breaker.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_BREAKER_OPEN_MS", kind: "number", plane: "admission", default: "30000", allowed: "1000..600000", unset: "30000 ms", readBy: "observability/breaker.ts", documented: true, doc: "docs/observability.md" },

	// ── observability ─────────────────────────────────────────────────────────
	{ name: "OTEL_EXPORTER_OTLP_ENDPOINT", kind: "string", plane: "observability", default: "none", allowed: "OTLP/HTTP base URL", unset: "export is off", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT", kind: "string", plane: "observability", default: "the generic endpoint", allowed: "URL", unset: "the generic endpoint", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", kind: "string", plane: "observability", default: "the generic endpoint", allowed: "URL", unset: "the generic endpoint", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "OTEL_EXPORTER_OTLP_HEADERS", kind: "secret-ref", plane: "observability", default: "none", allowed: "key=value list", unset: "no export headers; the value may carry a token and is never printed", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "OTEL_EXPORTER_OTLP_TIMEOUT", kind: "number", plane: "observability", default: "5000", allowed: ">= 100 ms", unset: "5000 ms", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "OTEL_SERVICE_NAME", kind: "string", plane: "observability", default: "substrate-mcp", allowed: "service name", unset: "substrate-mcp", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "OTEL_RESOURCE_ATTRIBUTES", kind: "string", plane: "observability", default: "none", allowed: "key=value list", unset: "no extra resource attributes", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_OTLP_INTERVAL_MS", kind: "number", plane: "observability", default: "30000", allowed: ">= 1000 ms", unset: "30000 ms", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_TRACE_SAMPLE_RATIO", kind: "number", plane: "observability", default: "1", allowed: "0..1", unset: "1 (every trace)", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_TRACE_BUFFER", kind: "number", plane: "observability", default: "2048", allowed: ">= 16 spans", unset: "2048", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_INSTANCE_ID", kind: "string", plane: "observability", default: "the hostname", allowed: "instance id", unset: "the hostname", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_ENV", kind: "string", plane: "observability", default: "none", allowed: "deployment environment name", unset: "no deployment.environment attribute", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_BRIEF_P95_MS", kind: "number", plane: "observability", default: "800", allowed: "a brief histogram bucket bound", unset: "800 ms", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_EMIT_SUCCESS", kind: "number", plane: "observability", default: "0.995", allowed: "ratio", unset: "0.995", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_LEASE_STEAL", kind: "number", plane: "observability", default: "0.005", allowed: "ratio", unset: "0.005 (provisional)", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_QUARANTINE", kind: "number", plane: "observability", default: "0.01", allowed: "ratio", unset: "0.01 (provisional)", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_MIN_SAMPLES", kind: "number", plane: "observability", default: "20", allowed: "count", unset: "20", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_WINDOW_S", kind: "number", plane: "observability", default: "86400", allowed: "seconds, 0 or more (0 judges the cumulative totals)", unset: "the ratio objectives are judged over a rolling 24 hours", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_PLANE_AVAILABILITY", kind: "number", plane: "observability", default: "0.99", allowed: "ratio", unset: "0.99", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	// phase-G20:begin
	{ name: "SUBSTRATE_SLO_PUBLISH_MS", kind: "number", plane: "observability", default: "5000", allowed: "a publish histogram bucket bound: 50, 100, 250, 500, 1000, 2500, 5000 or 10000", unset: "5000 ms: the publishing objective counts an event as published when it is stored within five seconds", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_PUBLISH_RATIO", kind: "number", plane: "observability", default: "0.995", allowed: "a ratio between 0 and 1", unset: "0.995: at least 99.5 % of events must be stored within the bound", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	// phase-G20:end
	{ name: "SUBSTRATE_SLO_DOCS_SEARCH_P95_MS", kind: "number", plane: "observability", default: "2000", allowed: "a docs histogram bucket bound", unset: "2000 ms", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_RUNWAY_DAYS", kind: "number", plane: "observability", default: "14", allowed: "days", unset: "14 days", readBy: "observability/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_CHECKPOINT", kind: "path", plane: "observability", default: "/var/lib/substrate/slo-checkpoint.json when /var/lib/substrate exists", allowed: "absolute path | off", unset: "the default path when its directory exists, else no checkpoint; a relative value is rejected with a boot warning", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_CHECKPOINT_S", kind: "number", plane: "observability", default: "60", allowed: "0..86400 (0 writes only at shutdown)", unset: "60 s", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{
		name: "SUBSTRATE_SLO_NOTIFY",
		kind: "toggle",
		plane: "observability",
		default: "off",
		allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)",
		unset: "off: no transition notifier",
		readBy: "mcp-server/config.ts",
		documented: true,
		doc: "docs/observability.md",
		policy: {
			safe: "unset",
			enforcing: "1",
			step: "set SUBSTRATE_SLO_NOTIFY=1 in the unit env and restart; it emits one warning or note per sustained SLO transition",
			rollback: "unset it and restart",
			evidence: [],
			manual: "transition events on the ledger (surface substrate, payload.runtime=slo) are the output; read /slo for the verdicts they announce",
		},
	},
	{ name: "SUBSTRATE_SLO_NOTIFY_S", kind: "number", plane: "observability", default: "60", allowed: "5..86400", unset: "60 s", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_SLO_NOTIFY_SUSTAIN_S", kind: "number", plane: "observability", default: "300", allowed: "0..86400 (0 announces at once)", unset: "300 s", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_RECONCILE_INTERVAL_S", kind: "number", plane: "observability", default: "0", allowed: "0 (off) or whole seconds, at least 60 above 0; not a whole number refuses boot", unset: "off: no scheduled reconcile. Above 0 the cross-layer report runs on that interval and writes one JSON log line per run; the reconcile writes nothing to the ledger, the index or the cache", readBy: "mcp-server/config.ts", documented: true, doc: "docs/reconcile.md" },
	{ name: "SUBSTRATE_RECONCILE_WINDOW_HOURS", kind: "number", plane: "observability", default: "24", allowed: "1..168 whole hours (outside it is clamped; not a whole number refuses boot)", unset: "24 hours of ledger and index history per scheduled run; the reconcile only reads, and writes nothing", readBy: "mcp-server/config.ts", documented: true, doc: "docs/reconcile.md" },
	{ name: "SUBSTRATE_SLO_WEBHOOK_URL", kind: "secret-ref", plane: "observability", default: "none", allowed: "http(s) URL", unset: "no webhook; the URL may carry a token and is never printed", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_BURN_TOKENS_PER_HOUR", kind: "number", plane: "observability", default: "none", allowed: "tokens per rolling hour", unset: "the burn.tokens row is unconfigured and never judged", readBy: "observability/burn.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_BURN_COST_USD_PER_HOUR", kind: "number", plane: "observability", default: "none", allowed: "USD per rolling hour", unset: "the burn.cost_usd row is unconfigured and never judged", readBy: "observability/burn.ts", documented: true, doc: "docs/observability.md" },
	{
		name: "SUBSTRATE_METRICS_HISTORY",
		kind: "toggle",
		plane: "observability",
		default: "off",
		allowed: "on | off",
		unset: "off: no sampler, no table, GET /slo/history answers 404; it also needs a ledger",
		readBy: "mcp-server/ledger-settings.ts",
		documented: true,
		doc: "docs/observability.md",
		policy: {
			safe: "off",
			enforcing: "on",
			step: "decide the Greptime volume first (500 MB is recorded in one place and 5 GB in the plan), then set SUBSTRATE_METRICS_HISTORY=on in the unit env and restart; it is the enabler for every history-based criterion",
			rollback: "set SUBSTRATE_METRICS_HISTORY=off and restart; the table stays and its rows expire on the TTL",
			evidence: [],
			manual: "none: this flag is what makes the advisor's evidence exist; before it is on every criterion reads series-unavailable",
		},
	},
	{ name: "SUBSTRATE_METRICS_HISTORY_INTERVAL_S", kind: "number", plane: "observability", default: "60", allowed: "15..3600", unset: "60 s", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_METRICS_HISTORY_TTL", kind: "string", plane: "observability", default: "14d", allowed: "1d..90d whole days", unset: "14d; applied when the table is created", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_METRICS_HISTORY_SERIES", kind: "mode", plane: "observability", default: "core", allowed: "core | extended (any case, trimmed; anything else is core and is named at boot)", unset: "core: the 11 core series, sampler and readback unchanged", readBy: "mcp-server/ledger-settings.ts", documented: true, doc: "docs/dashboards.md" },
	{ name: "SUBSTRATE_LOOP_FIREHOSE", kind: "toggle", plane: "observability", default: "off", allowed: "1 | true | yes | on (case- and space-insensitive); anything else is off", unset: "off. No runtime effect today either way: ingestSpanLog has no production caller, so no span or log record is ingested", readBy: "mcp-server/loop-firehose-ingest.ts", documented: false, doc: "docs/observability.md" },
	{ name: "SUBSTRATE_FRESHNESS_LINEAR_TEAM", kind: "string", plane: "observability", default: "none", allowed: "Linear team id", unset: "no freshness alerts; the alerter stays inert and production briefs carry no staleness signal", readBy: "mcp-server/config.ts", documented: true, doc: "docs/observability.md" },

	// ── vps ───────────────────────────────────────────────────────────────────
	{ name: "SUBSTRATE_DOCTOR_EMIT", kind: "toggle", plane: "vps", default: "off", allowed: "1", unset: "doctor --emit only prints a hint", readBy: "scripts/doctor-runtime.ts", documented: true, doc: "docs/runbooks/production-parity.md" },
	{ name: "SUBSTRATE_DOCTOR_STATE", kind: "path", plane: "vps", default: "/var/lib/substrate/doctor-last.json", allowed: "file path", unset: "the default dedupe record", readBy: "scripts/doctor-runtime.ts", documented: true, doc: "docs/runbooks/production-parity.md" },
	{ name: "SUBSTRATE_DOCTOR_SWAP_PAGES_PER_S", kind: "number", plane: "vps", default: "0", allowed: "non-negative", unset: "0: any page moving in the one-second sample is drift", readBy: "scripts/doctor-runtime.ts", documented: true, doc: "docs/runbooks/production-parity.md" },
	{ name: "SUBSTRATE_EXPOSURE_MAX", kind: "number", plane: "vps", default: "none", allowed: "0..10 (a number; anything else is one warn row and the rows stay report-only)", unset: "report only: the doctor prints each unit's systemd-analyze exposure and never changes its exit code", readBy: "scripts/doctor-sandbox.ts", documented: true, doc: "docs/runbooks/vps-hardening.md" },
	{ name: "SUBSTRATE_DEPLOY_PREFLIGHT", kind: "mode", plane: "vps", default: "report", allowed: "off | report | enforce", unset: "report: deploy-release.sh prints the preflight table on stderr and always continues", readBy: "infra/vps/deploy-release.sh", documented: false, status: "shell", doc: "infra/vps/README.md" },
	{ name: "SUBSTRATE_DEPLOY_GATE", kind: "mode", plane: "vps", default: "off", allowed: "off | report | enforce", unset: "off: deploy-release.sh does not run the boot-and-prove gate", readBy: "infra/vps/deploy-release.sh", documented: false, status: "shell", doc: "docs/runbooks/release-gate.md" },
	{ name: "SUBSTRATE_DEPLOY_FREEZE", kind: "mode", plane: "vps", default: "off", allowed: "off | report | enforce", unset: "off: deploy-release.sh does not ask whether a deploy freeze is active; it asks only while SUBSTRATE_DATAPLANE is on", readBy: "infra/vps/deploy-release.sh", documented: true, status: "shell", doc: "docs/runbooks/release-gate.md" },
	{ name: "SUBSTRATE_RELEASE_UNITS", kind: "string", plane: "vps", default: "the MCP server and the grok, herdr and muse collector units", allowed: "space-separated unit names", unset: "the built-in list: the units a deploy restarts and the bake watch counts restarts of", readBy: "infra/vps/deploy-release.sh, mcp-server/dataplane/features/operations/bake.ts", documented: true, doc: "infra/vps/README.md" },
	{
		name: "SUBSTRATE_WATCHDOG",
		kind: "toggle",
		plane: "vps",
		default: "off",
		allowed: "1 (only the literal 1)",
		unset: "off: no READY or WATCHDOG notifications",
		readBy: "mcp-server/watchdog.ts",
		documented: true,
		doc: "docs/runbooks/disk-pressure.md",
		policy: {
			safe: "unset",
			enforcing: "1",
			step: "install infra/vps/substrate-mcp.service.d/20-watchdog.conf.example as the drop-in (it sets Type=notify and SUBSTRATE_WATCHDOG=1 together), then restart; Type=notify with the flag off blocks startup",
			rollback: "remove the drop-in and restart",
			evidence: [],
			manual: "bun run doctor:runtime rows for the unit and GET /livez answering",
		},
	},
	{ name: "SUBSTRATE_WATCHDOG_LAG_MS", kind: "number", plane: "vps", default: "5000", allowed: "100..60000", unset: "5000 ms", readBy: "mcp-server/watchdog.ts", documented: true },
	{ name: "SUBSTRATE_WATCHDOG_PROBE_MS", kind: "number", plane: "vps", default: "2000", allowed: "100..60000", unset: "2000 ms", readBy: "mcp-server/watchdog.ts", documented: true },
	{ name: "SUBSTRATE_WATCHDOG_NOTIFY_MS", kind: "number", plane: "vps", default: "3000", allowed: "100..60000", unset: "3000 ms", readBy: "mcp-server/watchdog.ts", documented: true },
	{ name: "SUBSTRATE_ALERT_WAIT_S", kind: "number", plane: "vps", default: "60", allowed: "0..60 (0 posts at once)", unset: "60 s", readBy: "scripts/substrate-alert.ts", documented: true },
	{ name: "SUBSTRATE_RETAIN_RELEASE_MAX_GB", kind: "number", plane: "vps", default: "6", allowed: "non-negative (0 disables the compare)", unset: "6 GB", readBy: "scripts/doctor-vps.ts", documented: true },
	{ name: "SUBSTRATE_STATE_MAX_GB", kind: "number", plane: "vps", default: "1", allowed: "non-negative (0 disables the compare)", unset: "1 GB", readBy: "scripts/doctor-vps.ts", documented: true },
	{ name: "SUBSTRATE_JOURNAL_MAX_MB", kind: "number", plane: "vps", default: "400", allowed: "non-negative (0 disables the compare)", unset: "400 MB", readBy: "scripts/doctor-vps.ts", documented: true },
	{ name: "SUBSTRATE_DEPLOY_MIN_FREE_GB", kind: "number", plane: "vps", default: "5", allowed: "0..9999 whole gigabytes (0 disables the gate)", unset: "5 GB", readBy: "mcp-server/index-run.ts, ledger-run.ts, scripts/doctor-runtime.ts, scripts/deploy-preflight.ts, infra/vps/deploy-release.sh (set in the shell that runs the script; the preflight and the gate inherit it)", documented: true, doc: "docs/runbooks/disk-pressure.md" },
	{ name: "SUBSTRATE_REPO", kind: "path", plane: "vps", default: "the checkout of this script", allowed: "absolute path", unset: "the repo the script lives in", readBy: "scripts/parity-check.ts", documented: true, doc: "docs/runbooks/production-parity.md" },
	{ name: "SUBSTRATE_SKILLS_LIBRARY", kind: "path", plane: "vps", default: "/root/agent-skills", allowed: "absolute path to the library checkout", unset: "/root/agent-skills", readBy: "scripts/skills-doctor.ts", documented: false, doc: "docs/skills-plane.md" },
	{ name: "SUBSTRATE_SKILLS_BRIDGE_ENV", kind: "path", plane: "vps", default: "/etc/substrate/substrate-bridge.env", allowed: "absolute path to the bridge env file", unset: "/etc/substrate/substrate-bridge.env", readBy: "scripts/skills-doctor.ts", documented: false, doc: "docs/skills-plane.md" },

	// ── host ──────────────────────────────────────────────────────────────────
	{ name: "SUBSTRATE_HOST_ROUTE", kind: "string", plane: "host", default: "none", allowed: "route from the 03-01 spike", unset: "the host refuses to start", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_TESTS_ROUTE", kind: "string", plane: "host", default: "none", allowed: "route from the 03-01 spike", unset: "the host refuses to start", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_HOST_MODEL", kind: "string", plane: "host", default: "grok-4.6", allowed: "model id", unset: "grok-4.6", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_HOST_PORT", kind: "number", plane: "host", default: "7411", allowed: "port", unset: "7411", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_HOST_API_TOKEN", kind: "secret-ref", plane: "host", default: "none", allowed: "bearer token for the host task API (value never logged)", unset: "the host refuses to start", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_SANDBOX_NET", kind: "mode", plane: "host", default: "published_loopback", allowed: "published_loopback | internal", unset: "published_loopback; any other value refuses to start", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_SANDBOX_HOSTFN", kind: "string", plane: "host", default: "sandbox", allowed: "collection name", unset: "sandbox", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_SANDBOX_EGRESS", kind: "list", plane: "host", default: "none (deny-all)", allowed: "comma separated host:port", unset: "deny-all; a malformed entry refuses naming it", readBy: "host/sandbox-options.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_SANDBOX_STATE", kind: "path", plane: "host", default: "<storage root>/sandboxes.json", allowed: "file path", unset: "under RIVETKIT_STORAGE_PATH", readBy: "host/sandbox-provider.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_MCP_URL", kind: "string", plane: "host", default: "http://127.0.0.1:7410/mcp", allowed: "URL", unset: "the loopback MCP endpoint", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_ENGINE_ENDPOINT", kind: "string", plane: "host", default: "http://127.0.0.1:6420", allowed: "URL", unset: "the loopback engine endpoint", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "RIVET_RUN_ENGINE", kind: "toggle", plane: "host", default: "off (share mode)", allowed: "1 is REFUSED until the G2 verdict; leave unset", unset: "the host runs in shared-engine mode (UNVERIFIED); the literal 1 makes it refuse to boot until 31-SPIKE.md records the G2 verdict", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "RIVET_RUN_ENGINE_HOST", kind: "string", plane: "host", default: "127.0.0.1", allowed: "host", unset: "127.0.0.1", readBy: "host/main.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_APPROVAL_TIMEOUT_S", kind: "number", plane: "host", default: "900", allowed: "positive seconds", unset: "900 s; a malformed value logs and uses the default", readBy: "host/tasks.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_APPROVAL_BOT_TOKEN", kind: "secret-ref", plane: "host", default: "none", allowed: "Telegram bot token", unset: "no Telegram approvals", readBy: "host/telegram.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_APPROVAL_CHAT_ID", kind: "string", plane: "host", default: "none", allowed: "chat id", unset: "no Telegram approvals", readBy: "host/telegram.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_APPROVAL_USER_IDS", kind: "list", plane: "host", default: "none", allowed: "comma separated user ids", unset: "no user may approve", readBy: "host/telegram.ts", documented: true, doc: "docs/runbooks/lane-a-host.md" },
	{ name: "SUBSTRATE_CHECKOUT", kind: "path", plane: "host", default: "the repo the host runs from", allowed: "absolute path", unset: "the repo checkout", readBy: "host/main.ts", documented: true },
	{ name: "SUBSTRATE_SKILLS_DIR", kind: "path", plane: "host", default: "the ultrathink plugin skills directory", allowed: "directory", unset: "the built-in directory", readBy: "host/main.ts", documented: true },
	{ name: "SUBSTRATE_LIBRARY_DIR", kind: "path", plane: "host", default: "/root/agent-skills", allowed: "git checkout", unset: "/root/agent-skills", readBy: "host/main.ts", documented: true },
	{ name: "SUBSTRATE_SKILL_MOUNTS", kind: "mode", plane: "host", default: "nested", allowed: "mount route from the 04-01 spike", unset: "nested", readBy: "host/main.ts", documented: true },
	{ name: "SUBSTRATE_ULTRATHINK_CONFIG", kind: "path", plane: "host", default: "/root/.config/ultrathink/config.json", allowed: "file path", unset: "the default config", readBy: "host/main.ts", documented: true },
	{ name: "SUBSTRATE_ULTRATHINK_MCP", kind: "path", plane: "host", default: "the ultrathink plugin binary", allowed: "binary", unset: "the built-in path", readBy: "host/mcp-proxy.ts", documented: true },
	{ name: "RIVETKIT_STORAGE_PATH", kind: "path", plane: "host", default: "/var/lib/substrate/agentos", allowed: "directory", unset: "/var/lib/substrate/agentos", readBy: "host/main.ts, audit.ts", documented: true },

	// ── clients ───────────────────────────────────────────────────────────────
	{ name: "SUBSTRATE_TIMEOUT_MS", kind: "number", plane: "clients", default: "1500", allowed: "positive ms", unset: "1500 ms (the CLI's lessons calls)", readBy: "cli/index.ts", documented: true },
	{ name: "SUBSTRATE_SKILLS_TIMEOUT_MS", kind: "number", plane: "clients", default: "180000", allowed: "positive ms", unset: "180000 ms (the CLI's skills calls)", readBy: "cli/skills.ts", documented: true },
	{ name: "SUBSTRATE_CLI", kind: "path", plane: "clients", default: "the CLI entry in the checkout", allowed: "path", unset: "the built-in path", readBy: "projector/cursor.ts", documented: true },
	{ name: "SUBSTRATE_CURSOR_ROOT", kind: "path", plane: "clients", default: "/root/.cursor", allowed: "directory", unset: "/root/.cursor", readBy: "collectors/cursor-stop.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_CURSOR_STOP", kind: "path", plane: "clients", default: "the stop hook in the checkout", allowed: "path", unset: "the built-in path", readBy: "projector/cursor.ts", documented: true },
	{ name: "SUBSTRATE_TRANSCRIPTS_DIR", kind: "path", plane: "clients", default: "/var/lib/substrate/transcripts/cursor", allowed: "directory", unset: "the default directory", readBy: "collectors/cursor-stop.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_COLLECTOR_STATE", kind: "path", plane: "clients", default: "/var/lib/substrate/herdr-offsets.json (herdr) or the muse state file", allowed: "file path", unset: "each collector's own default", readBy: "collectors/herdr-state.ts, muse.ts, claude-mem.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_HERDR_SURFACE", kind: "string", plane: "clients", default: "omp", allowed: "a surface name", unset: "the herdr collector reports to the data plane as omp", readBy: "collectors/herdr.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_HOST_ID", kind: "string", plane: "clients", default: "the hostname", allowed: "a host name (other characters become -, cut at 128)", unset: "the collectors name this host by its hostname", readBy: "collectors/plane.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_STATE_DIR", kind: "path", plane: "clients", default: "/var/lib/substrate", allowed: "directory", unset: "/var/lib/substrate", readBy: "collectors/emit.ts, muse.ts, claude-mem.ts, projector/muse.ts", documented: true, doc: "docs/collectors.md" },
	{
		name: "SUBSTRATE_EVENT_SPOOL",
		kind: "toggle",
		plane: "clients",
		default: "off",
		allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)",
		unset: "off: a failed event is dropped and counted as before and no spool file is touched",
		readBy: "collectors/spool.ts, collectors/emit.ts",
		documented: true,
		doc: "docs/collectors.md",
		policy: {
			safe: "off",
			enforcing: "on",
			step: "first confirm the server reports idempotency accept (or enforce) on /healthz, then set SUBSTRATE_EVENT_SPOOL=on in one collector's env file and restart it; the client refuses to replay against a server that does not",
			rollback: "set off; the spool file is inert and is never read while off",
			evidence: [],
			manual: "substrate spool status shows depth returning to 0 after an outage, and dropped lines in refused-emits.jsonl stay at 0",
		},
	},
	{ name: "SUBSTRATE_EVENT_SPOOL_MAX", kind: "number", plane: "clients", default: "5000", allowed: "1..100000 (not a positive integer: the default; above the ceiling: clamped to it; each with one stderr warning)", unset: "5000 parked lines; over it the oldest is dropped with a visible line", readBy: "collectors/spool.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_EVENT_SPOOL_MAX_BYTES", kind: "number", plane: "clients", default: "8388608", allowed: "1024..64 MiB (not a positive integer: the default; below 1024: raised to 1024; above the ceiling: clamped; each with one stderr warning)", unset: "8 MiB spool file", readBy: "collectors/spool.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_EVENT_SPOOL_TTL_H", kind: "number", plane: "clients", default: "48", allowed: "1..720 whole hours (not a positive integer: the default; above the ceiling: clamped; each with one stderr warning)", unset: "48 h before an unsent event is dropped with a visible line", readBy: "collectors/spool.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_EVENT_SPOOL_MAX_ATTEMPTS", kind: "number", plane: "clients", default: "12", allowed: "1..100 (not a positive integer: the default; above the ceiling: clamped; each with one stderr warning)", unset: "12 delivery attempts per event, the live one included", readBy: "collectors/spool.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_REFUSED_EMITS_MAX_BYTES", kind: "number", plane: "clients", default: "1048576", allowed: "4096..64 MiB (not a positive integer: the default; below 4096: raised to 4096; above the ceiling: clamped; each with one stderr warning)", unset: "refused-emits.jsonl rotates to a single .1 file at 1 MiB", readBy: "collectors/emit.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_MUSE_REPOS", kind: "list", plane: "clients", default: "none", allowed: "colon separated absolute roots", unset: "the muse collector refuses: there is no inferred default", readBy: "collectors/muse.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_MUSE_TOKEN_FILE", kind: "path", plane: "clients", default: "/etc/substrate/substrate-collector-muse.env", allowed: "file path", unset: "the default token file", readBy: "projector/muse.ts", documented: true },
	{ name: "MUSE_BIN", kind: "path", plane: "clients", default: "/root/.local/bin/muse", allowed: "binary", unset: "the default install path", readBy: "projector/muse.ts", documented: true },
	{ name: "MUSE_PLUGIN_DIR", kind: "path", plane: "clients", default: "/var/lib/substrate/muse-plugin", allowed: "directory", unset: "the default bundle directory", readBy: "projector/muse.ts", documented: true },
	{ name: "SUBSTRATE_BUN_BIN", kind: "path", plane: "clients", default: "the reflex bun install", allowed: "binary", unset: "the built-in path", readBy: "projector/muse.ts", documented: true },
	{ name: "SUBSTRATE_OMP_PENDING_DIR", kind: "path", plane: "clients", default: "/root/.omp/agent/substrate-pending", allowed: "directory", unset: "the default directory", readBy: "projector/omp/substrate-skills.ts", documented: true },
	{ name: "SUBSTRATE_OMP_CONTEXT_WINDOW", kind: "toggle", plane: "clients", default: "off", allowed: "on | off (1/0, true/false, yes/no; anything else is off)", unset: "off: the Omp extension appends no assistant message to the context window", readBy: "projector/omp/substrate-context.ts", documented: false, doc: "docs/context-window.md" },
	{ name: "GROK_SESSIONS_DIR", kind: "path", plane: "clients", default: "$HOME/.grok/sessions", allowed: "directory", unset: "the default under HOME", readBy: "collectors/grok.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "HERDR_SOCKET_PATH", kind: "path", plane: "clients", default: "none", allowed: "socket path", unset: "falls through to HERDR_SESSION, then the default socket", readBy: "collectors/herdr.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "HERDR_SESSION", kind: "string", plane: "clients", default: "none", allowed: "session name", unset: "the default socket under HOME", readBy: "collectors/herdr.ts", documented: true, doc: "docs/collectors.md" },
	{ name: "SUBSTRATE_CLAUDE_MEM_PROJECTS", kind: "list", plane: "clients", default: "none", allowed: "comma separated project=owner/repo or project=-", unset: "the claude-mem collector refuses: no project is forwarded unless named", readBy: "collectors/claude-mem.ts", documented: true, doc: "docs/claude-mem.md" },
	{ name: "SUBSTRATE_CLAUDE_MEM_DB", kind: "path", plane: "clients", default: "~/.claude-mem/claude-mem.db", allowed: "file path", unset: "the database in the running user's claude-mem folder", readBy: "collectors/claude-mem.ts", documented: true, doc: "docs/claude-mem.md" },
	{ name: "SUBSTRATE_CLAUDE_MEM_LLM_URL", kind: "string", plane: "clients", default: "none", allowed: "OpenAI-compatible base URL ending in /v1", unset: "the claude-mem profile command refuses: no model server is assumed", readBy: "collectors/claude-mem-profile.ts", documented: true, doc: "docs/claude-mem.md" },
	{ name: "SUBSTRATE_CLAUDE_MEM_LLM_MODEL", kind: "string", plane: "clients", default: "none", allowed: "a model name the server lists", unset: "the claude-mem profile command refuses", readBy: "collectors/claude-mem-profile.ts", documented: true, doc: "docs/claude-mem.md" },

	// ── harness ───────────────────────────────────────────────────────────────
	{ name: "SUBSTRATE_TEST_PG_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "scratch postgres URL", unset: "the live index tests are skipped", readBy: "scripts/verify.ts, mirror-smoke.ts, dataplane/callability-run.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_TEST_GREPTIME_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "scratch GreptimeDB HTTP URL", unset: "the data plane callability harness runs without a ledger", readBy: "dataplane/callability-run.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_TEST_NATS_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "test NATS broker URL", unset: "the live NATS JetStream test is skipped", readBy: "scripts/verify.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_TEST_SUPERSET", kind: "toggle", plane: "harness", default: "none", allowed: "on, beside the SUBSTRATE_SUPERSET_* variables of a scratch twin", unset: "the live Superset query smoke is skipped", readBy: "scripts/verify.ts, superset-smoke.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_TEST_QDRANT_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "scratch Qdrant REST URL", unset: "the live Qdrant twin test is skipped", readBy: "scripts/verify.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_TEST_CLICKHOUSE_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "scratch ClickHouse HTTP URL whose default user may create databases", unset: "the live ClickHouse telemetry and migration twin tests are skipped", readBy: "scripts/verify.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_TEST_REDPANDA_PROXY_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "scratch Redpanda HTTP Proxy URL, with the topic fabric-telemetry.recall created", unset: "the live Redpanda twin test is skipped", readBy: "scripts/verify.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_TEST_ICEBERG_CATALOG_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "scratch Iceberg REST catalog URL (infra/iceberg-twin)", unset: "the live Iceberg twin tests are skipped", readBy: "scripts/verify.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_TEST_ICEBERG_S3_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "scratch S3 URL of the same twin", unset: "the live Iceberg twin tests are skipped", readBy: "scripts/verify.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_TEST_DATABEND_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "scratch Databend HTTP URL of the same twin", unset: "the live Databend read over Iceberg is skipped", readBy: "scripts/verify.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_CONFORMANCE_REDIS_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "loopback redis URL", unset: "the live cache-conformance cases are skipped", readBy: "scripts/verify.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_CONFORMANCE_DRAGONFLY_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "loopback dragonfly URL", unset: "the live cache-conformance dragonfly cases are skipped", readBy: "scripts/verify.ts", documented: true, doc: "docs/ci.md" },
	{ name: "SUBSTRATE_SMOKE_REPO", kind: "string", plane: "harness", default: "swcstudiospace/agent-substrate", allowed: "owner/repo", unset: "the default repo", readBy: "scripts/grok-connector-smoke.ts", documented: true, doc: "docs/grok-bot.md" },
	{ name: "SUBSTRATE_REHEARSAL_OPERATOR_TOKEN", kind: "secret-ref", plane: "harness", default: "none", allowed: "harness-minted token", unset: "the dependent smoke falls back to SUBSTRATE_TOKEN", readBy: "scripts/rehearsal.ts, skills-propose-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_REHEARSAL_PG_IMAGE", kind: "string", plane: "harness", default: "postgres:16", allowed: "image reference", unset: "postgres:16", readBy: "scripts/rehearsal.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_REHEARSAL_SKILLS_GH_STATE", kind: "path", plane: "harness", default: "none", allowed: "harness-owned", unset: "the skills smokes refuse to run", readBy: "scripts/skills-sync-smoke.ts, skills-propose-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_REHEARSAL_SKILLS_ORIGIN", kind: "path", plane: "harness", default: "none", allowed: "harness-owned", unset: "the skills smokes refuse to run", readBy: "scripts/skills-sync-smoke.ts, skills-propose-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_REHEARSAL_SKILLS_REPO", kind: "path", plane: "harness", default: "none", allowed: "harness-owned", unset: "the skills smokes refuse to run", readBy: "scripts/skills-sync-smoke.ts, skills-propose-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_REHEARSAL_SKILLS_STATE", kind: "path", plane: "harness", default: "none", allowed: "harness-owned", unset: "the skills smokes refuse to run", readBy: "scripts/skills-sync-smoke.ts, skills-propose-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_REHEARSAL_TOKENS_DIR", kind: "path", plane: "harness", default: "none", allowed: "harness-owned", unset: "the smokes refuse to run", readBy: "scripts/desktop-smoke.ts, skills-sync-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_REHEARSAL_NAME", kind: "string", plane: "harness", default: "none", allowed: "run name the rehearsal wrote to consumer.env", unset: "empty: the run-name comparison is skipped and the verify skip note names it as an unset gate", readBy: "scripts/docs-smoke.ts, scripts/verify.ts", documented: true, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_REHEARSAL_DOCS_STATE_FILE", kind: "path", plane: "harness", default: "none", allowed: "file inside the rehearsal run directory", unset: "empty: the docs state is read as absent", readBy: "scripts/docs-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_STANDIN_FIXTURE_URL", kind: "string", plane: "harness", default: "none", allowed: "recording stand-in endpoint recorded in the run state", unset: "empty: the docs smoke names no verifiable stand-in", readBy: "scripts/docs-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_STANDIN_FIXTURE_READY", kind: "toggle", plane: "harness", default: "none", allowed: "1", unset: "empty: the recorded stand-in is not marked ready", readBy: "scripts/docs-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_STANDIN_FIXTURE_PID", kind: "number", plane: "harness", default: "none", allowed: "stand-in process id recorded in the run state", unset: "empty: the stand-in pid is unverifiable", readBy: "scripts/docs-smoke.ts", documented: false, doc: "docs/rehearsal.md" },
	{ name: "SUBSTRATE_GATE_INDEX_DRILL", kind: "toggle", plane: "harness", default: "off", allowed: "1", unset: "off: gate:boot does not archive or restore the scratch index", readBy: "scripts/rehearsal.ts", documented: false, doc: "docs/runbooks/release-gate.md" },
	{ name: "SUBSTRATE_GATE_CHAOS_PLANES", kind: "toggle", plane: "harness", default: "off", allowed: "1", unset: "off: the rehearsal does not pause the scratch index or probe the other planes", readBy: "scripts/chaos-planes.ts", documented: false, doc: "docs/runbooks/release-gate.md" },
	{ name: "CHAOS_REHEARSAL", kind: "toggle", plane: "harness", default: "off", allowed: "1 | true | yes | on | off (case- and space-insensitive; anything but 1, true, yes or on is off)", unset: "the chaos smoke asserts a degraded deployment", readBy: "scripts/chaos-smoke.ts", documented: true, doc: "docs/observability.md" },
	{ name: "CHAOS_TICK_MS", kind: "number", plane: "harness", default: "2000", allowed: "ms", unset: "2000 ms", readBy: "scripts/chaos-smoke.ts", documented: true, doc: "docs/observability.md" },
	{ name: "CHAOS_TIMEOUT_MS", kind: "number", plane: "harness", default: "10000", allowed: "ms", unset: "10000 ms", readBy: "scripts/chaos-smoke.ts", documented: true, doc: "docs/observability.md" },
	{ name: "CHAOS_WINDOW_MS", kind: "number", plane: "harness", default: "60000", allowed: "ms", unset: "60000 ms", readBy: "scripts/chaos-smoke.ts", documented: true, doc: "docs/observability.md" },
	{ name: "CLAUDE_CONFIG_PATH", kind: "path", plane: "harness", default: "$HOME/.claude.json", allowed: "file path", unset: "the default under HOME", readBy: "scripts/uat-phase0.ts", documented: true, doc: "docs/uat.md" },
	{ name: "LLM_PROXY_SHUNT_URL", kind: "string", plane: "harness", default: "http://127.0.0.1:3001", allowed: "http(s) URL; cleartext http only to a loopback host", unset: "the loopback default", readBy: "scripts/llm-proxy-smoke.ts", documented: false, doc: "docs/runbooks/lightrag-storage-topology.md" },
	{ name: "LLM_PROXY_AIO_GROK_URL", kind: "string", plane: "harness", default: "http://127.0.0.1:41417", allowed: "http(s) URL; cleartext http only to a loopback host", unset: "the loopback default", readBy: "scripts/llm-proxy-smoke.ts", documented: false, doc: "docs/runbooks/lightrag-storage-topology.md" },
	{ name: "LLM_PROXY_HERMES_URL", kind: "string", plane: "harness", default: "http://127.0.0.1:8645", allowed: "http(s) URL; cleartext http only to a loopback host", unset: "the loopback default", readBy: "scripts/llm-proxy-smoke.ts", documented: false, doc: "docs/runbooks/lightrag-storage-topology.md" },
	{ name: "LLM_PROXY_DUMMY_KEY", kind: "string", plane: "harness", default: "dummy-not-a-real-key", allowed: "any placeholder; never a real key", unset: "the literal dummy key", readBy: "scripts/llm-proxy-smoke.ts", documented: false, doc: "docs/runbooks/lightrag-storage-topology.md" },
	{ name: "LLM_PROXY_TIMEOUT_MS", kind: "number", plane: "harness", default: "20000", allowed: "1..600000 ms", unset: "20000 ms per provider probe", readBy: "scripts/llm-proxy-smoke.ts", documented: false, doc: "docs/runbooks/lightrag-storage-topology.md" },
	{ name: "EVAL_GT_PASS", kind: "secret-ref", plane: "harness", default: "none", allowed: "password", unset: "the dual-source branch of the storage eval refuses without EVAL_GT_URL, EVAL_GT_USER and EVAL_GT_PASS", readBy: "scripts/ledger-read-eval/run.ts", documented: false },
	{ name: "EVAL_GT_URL", kind: "string", plane: "harness", default: "none", allowed: "HTTP SQL base URL", unset: "the dual-source branch of the storage eval refuses without EVAL_GT_URL, EVAL_GT_USER and EVAL_GT_PASS", readBy: "scripts/ledger-read-eval/run.ts", documented: false },
	{ name: "EVAL_GT_USER", kind: "string", plane: "harness", default: "none", allowed: "user", unset: "the dual-source branch of the storage eval refuses without EVAL_GT_URL, EVAL_GT_USER and EVAL_GT_PASS", readBy: "scripts/ledger-read-eval/run.ts", documented: false },
	{ name: "EVAL_PG_ADMIN_URL", kind: "secret-ref", plane: "harness", default: "none", allowed: "postgres URL", unset: "the timescale branch of the storage eval refuses without it", readBy: "scripts/ledger-read-eval/run.ts", documented: false },
	{ name: "SUBSTRATE_BACKUP_KEY_FILE", kind: "path", plane: "harness", default: "none", allowed: "file path to the 32-byte owner key", unset: "the off-box backup refuses without the owner-held key file", readBy: "scripts/offbox-backup.ts", documented: false },
	{ name: "SUBSTRATE_DRILL_OUT_DIR", kind: "path", plane: "harness", default: "the system temp directory", allowed: "directory", unset: "the receipt and drill work dirs fall back to the system temp directory", readBy: "scripts/monthly-backup-drill.ts", documented: false },
	{ name: "SUBSTRATE_DEVNET", kind: "toggle", plane: "harness", default: "off", allowed: "1", unset: "off: the gspl canary proves batches in locally (Merkle root + anchor record) and skips the live devnet anchor", readBy: "scripts/gspl-canary.ts", documented: false },
];

/** Every name in the registry, rows and family members. */
export function registeredNames(): ReadonlySet<string> {
	const names = new Set<string>();
	for (const flag of FLAGS) names.add(flag.name);
	for (const family of FLAG_FAMILIES) for (const member of family.members) names.add(member);
	return names;
}

/** `SUBSTRATE_` variables set in `env` with neither a row nor an exemption: configuration drift. Names only, never values. */
export function unregisteredSettings(env: Readonly<Record<string, string | undefined>>): string[] {
	const known = registeredNames();
	return Object.keys(env).filter((name) => name.startsWith("SUBSTRATE_") && !known.has(name) && !REGISTRY_EXEMPT.some((entry) => entry.name === name));
}

/** A registry row by exact name; `Object.hasOwn`-style lookup through a Map, never `in`. */
export function flagByName(name: string): FlagSpec | undefined {
	return FLAG_INDEX.get(name);
}

const FLAG_INDEX: ReadonlyMap<string, FlagSpec> = new Map(FLAGS.map((flag) => [flag.name, flag]));

/** The flags that carry a promotion policy, in registry order. */
export function policyFlags(): FlagSpec[] {
	return FLAGS.filter((flag) => flag.policy !== undefined);
}

/**
 * The reads that have no registry row: a name that is neither a row, a family
 * member nor exempt, and a run-time-composed prefix that is neither a family
 * prefix nor exempt. This is the whole lock; the test feeds it the real tree
 * and a planted fixture.
 */
export function findUnregistered(reads: readonly EnvRead[]): EnvRead[] {
	const names = registeredNames();
	const exempt = new Set(REGISTRY_EXEMPT.map((entry) => entry.name));
	const prefixes = new Set(FLAG_FAMILIES.map((family) => family.prefix));
	return reads.filter((read) => {
		if (exempt.has(read.name)) return false;
		return read.form === "template" ? !prefixes.has(read.name) : !names.has(read.name);
	});
}
