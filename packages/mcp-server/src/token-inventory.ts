/**
 * The token inventory (Program II T9, hardening wave T7/T9/T10).
 *
 * The registry of every bearer token and held credential the fabric issues or
 * holds, by class (`surface`, `collector`, `projector`, `gateway`), scope,
 * holder, location and age. It lives beside the flag registry
 * (`flag-registry.ts`) because the two lockstep: the flag family
 * `SUBSTRATE_TOKEN_<SURFACE>` is the env-level view of the surface entries
 * here, and `tokenForSurface` refuses a surface that is not in `SURFACES`, so
 * the closed vocabulary (`check:phase-close`, which names any addition to
 * `SURFACES`) and the auth estate cannot drift apart silently.
 *
 * PD-4 discipline: entries carry names and paths only, never values. Nothing
 * here resolves a name to a secret, and nothing here may print one.
 * `TOKEN_INVENTORY_JSON` is the machine-readable form of this registry: it
 * audits presence (a name exists, a class and holder are recorded), never
 * values, and CI diffs it like any other checked-in JSON.
 *
 * Rotation is as code: `planRotation(tokenClass)` emits the three steps
 * `issue-new` -> `dual-accept` -> `revoke-old`. `isTokenAccepted` models the
 * accept set across the dual-accept window so a drill can prove there is no
 * auth gap: at every instant at least one of the old and new refs is
 * accepted. Rotations are audited as events; this module only *shapes* the
 * audit/`note` records (`rotationAuditInput`, `rotationNotePayload`) — the
 * audit package records them. This module never writes audit code, never
 * calls `buildRecord`, never touches a store.
 *
 * Side-effect-free: imports only constants and types.
 */
import type { AuditRecordInput } from "@substrate/audit";
import { SURFACES } from "./types.ts";

/** The four classes of held token: a surface's own bearer, a collector's, a projector's, a gateway's. */
export const TOKEN_CLASSES = ["surface", "collector", "projector", "gateway"] as const;
export type TokenClass = (typeof TOKEN_CLASSES)[number];

/**
 * One held token, by name only. `location` is the name or path where the
 * value lives (an env var name for env-held entries, a file path for
 * file-held ones); recording it is what lets completeness be audited
 * without ever reading the value. `issuedAtMs` is `null` until the first
 * recorded rotation: age is then unknown, and the nightly canary treats
 * unknown age as failing freshness until a rotation records it.
 */
export interface TokenInventoryEntry {
	/** Registry name: the env var name, or the fixed name of a file-held token. */
	name: string;
	/** Which class holds it. */
	tokenClass: TokenClass;
	/** The scope its use is limited to (the surface name for surface entries). */
	scope: string;
	/** The component that holds it, named by reader path (matches the flag registry's `readBy`). */
	holder: string;
	/** Where the value lives: an env var name or a file path. Never the value. */
	location: string;
	/** Issue time (epoch ms), or `null` when no rotation has recorded it yet. */
	issuedAtMs: number | null;
}

const spelled = (surface: string): string => surface.toUpperCase().replace(/-/g, "_");

/**
 * The surface entries, derived from `SURFACES` exactly the way the flag
 * family's `TOKEN_NAMES` are. Deriving — rather than listing — is the
 * lockstep: a surface admitted to the vocabulary (reviewed, named by
 * `check:phase-close`) gains its token row in the same diff, and a token
 * request for a surface that was never admitted is refused by
 * `tokenForSurface` instead of minting an estate outside the vocabulary.
 */
const SURFACE_ENTRIES: readonly TokenInventoryEntry[] = SURFACES.map((surface) => {
	const name = `SUBSTRATE_TOKEN_${spelled(surface)}`;
	return {
		name,
		tokenClass: "surface" as const,
		scope: surface,
		holder: "mcp-server/config.ts",
		location: name,
		issuedAtMs: null,
	};
});

/**
 * The held credentials that are not surface bearers. Holders and locations
 * are taken from the flag registry's `secret-ref` rows (`flag-registry.ts`):
 * each row's `readBy` is the holder, and each row's default documents the
 * location the code falls back to. Out of scope by design: ledger/host URLs
 * and credentials that are not fabric-issued bearer tokens or held signing
 * material, and every harness/test key (`EVAL_*`, rehearsal tokens), which
 * the production inventory must not bless.
 */
const NON_SURFACE_ENTRIES: readonly TokenInventoryEntry[] = [
	// Gateway: operator authority the gateway presents on behalf of the operator.
	{ name: "SUBSTRATE_OPERATOR_TOKENS", tokenClass: "gateway", scope: "operator-authority", holder: "mcp-server/config.ts", location: "SUBSTRATE_OPERATOR_TOKENS", issuedAtMs: null },
	// Gateway: memory review authority (global memories, human-confirmed trust, quarantine release).
	{ name: "SUBSTRATE_MEMORY_REVIEW_TOKENS", tokenClass: "gateway", scope: "memory-review", holder: "mcp-server/config.ts", location: "SUBSTRATE_MEMORY_REVIEW_TOKENS", issuedAtMs: null },
	// Gateway: handoff signing material and its previous key (rotation keeps the previous key valid).
	{ name: "SUBSTRATE_HANDOFF_KEY", tokenClass: "gateway", scope: "handoff-signing", holder: "mcp-server/config.ts", location: "SUBSTRATE_HANDOFF_KEY", issuedAtMs: null },
	{ name: "SUBSTRATE_HANDOFF_KEY_PREV", tokenClass: "gateway", scope: "handoff-signing-previous", holder: "mcp-server/config.ts", location: "SUBSTRATE_HANDOFF_KEY_PREV", issuedAtMs: null },
	// Gateway: the client bearer the gateway and CLI present; the value is read from the env, a file, or the tokens dir.
	{ name: "SUBSTRATE_TOKEN", tokenClass: "gateway", scope: "client-bearer", holder: "cli/token.ts, host/substrate.ts", location: "SUBSTRATE_TOKEN", issuedAtMs: null },
	// Gateway (per-invocation): the repository credential admitted to one git invocation only.
	{ name: "SUBSTRATE_REPO_CREDENTIAL", tokenClass: "gateway", scope: "git-invocation", holder: "mcp-server/repo-executor.ts", location: "SUBSTRATE_REPO_CREDENTIAL", issuedAtMs: null },
	// Gateway (third-party keys the fabric holds to reach external surfaces).
	{ name: "LINEAR_API_KEY", tokenClass: "gateway", scope: "third-party:linear", holder: "host/sync.ts", location: "LINEAR_API_KEY", issuedAtMs: null },
	{ name: "NOTION_API_KEY", tokenClass: "gateway", scope: "third-party:notion", holder: "host/sync.ts", location: "NOTION_API_KEY", issuedAtMs: null },
	// Collector: the token file and tokens directory collectors read their surface bearer from.
	{ name: "SUBSTRATE_TOKEN_FILE", tokenClass: "collector", scope: "client-token-file", holder: "cli/token.ts, host/substrate.ts", location: "SUBSTRATE_TOKEN_FILE", issuedAtMs: null },
	{ name: "SUBSTRATE_TOKENS_DIR", tokenClass: "collector", scope: "tokens-directory", holder: "cli/token.ts, host/substrate.ts", location: "/etc/substrate/tokens", issuedAtMs: null },
	// Projector: the token file the muse projector reads.
	{ name: "SUBSTRATE_MUSE_TOKEN_FILE", tokenClass: "projector", scope: "muse-collector-token", holder: "projector/muse.ts", location: "/etc/substrate/substrate-collector-muse.env", issuedAtMs: null },
];

/** Version of this registry. Recorded on rotation plans and completeness verdicts; bump when the schema changes. */
export const TOKEN_INVENTORY_VERSION = "1";

/**
 * Every token the fabric issues or holds, surface entries (derived from
 * `SURFACES`) first, then the non-surface rows above. Order is the flag
 * registry's document order for the rows, and `SURFACES` order for surface
 * entries, so the JSON form diffs readably.
 */
export const TOKEN_INVENTORY: readonly TokenInventoryEntry[] = [...SURFACE_ENTRIES, ...NON_SURFACE_ENTRIES];

/**
 * The machine-readable form of the registry, beside the flag registry's
 * rendered `docs/config-reference.md`. Presence only: names, classes,
 * scopes, holders, locations and issue times. No value is present by
 * construction — entries have no field that could carry one.
 */
export const TOKEN_INVENTORY_JSON: string = JSON.stringify(TOKEN_INVENTORY, null, 2);

const INVENTORY_INDEX: ReadonlyMap<string, TokenInventoryEntry> = new Map(TOKEN_INVENTORY.map((entry) => [entry.name, entry]));

/** A registry row by exact name; `undefined` when the name is not in the inventory. */
export function tokenByName(name: string): TokenInventoryEntry | undefined {
	return INVENTORY_INDEX.get(name);
}

/** Every name and location the inventory knows: the reference set completeness is judged against. */
export function registeredTokenRefs(): ReadonlySet<string> {
	const refs = new Set<string>();
	for (const entry of TOKEN_INVENTORY) {
		refs.add(entry.name);
		refs.add(entry.location);
	}
	return refs;
}

/** What a running configuration presents as "in force": names or locations, never values. */
export type RunningConfigs = readonly string[] | Readonly<Record<string, string | undefined>>;

function runningNames(running: RunningConfigs): string[] {
	if (Array.isArray(running)) {
		return running.map((name) => name.trim()).filter((name) => name.length > 0);
	}
	return Object.entries(running)
		.filter(([, value]) => typeof value === "string" && value.trim().length > 0)
		.map(([name]) => name);
}

/** The completeness verdict: `ok` when every name in force is registered, plus the sorted unregistered names when not. */
export interface InventoryCompletenessResult {
	/** Registry version the verdict was judged under. */
	version: string;
	ok: boolean;
	unregistered: string[];
}

/**
 * The completeness check (CI, nightly canary): fails when a token in force
 * is unregistered. `running` is the running configuration's token names
 * (an env-like record's keys with non-empty values, or a list of names) —
 * names only, because a running config's *values* must never be passed to
 * this check. Names are matched against every entry's name and location,
 * so a file-held token's path counts as registered when its row names it.
 */
export function inventoryCompleteness(
	registered: readonly TokenInventoryEntry[],
	running: RunningConfigs,
): InventoryCompletenessResult {
	const known = new Set<string>();
	for (const entry of registered) {
		known.add(entry.name);
		known.add(entry.location);
	}
	const unregistered = runningNames(running).filter((name) => !known.has(name)).sort();
	return { version: TOKEN_INVENTORY_VERSION, ok: unregistered.length === 0, unregistered };
}

/**
 * Thrown by `assertInventoryComplete` when a token in force is unregistered.
 * Carries the unregistered names only — never a value.
 */
export class UnregisteredTokensError extends Error {
	readonly unregistered: string[];

	constructor(unregistered: string[]) {
		super(`unregistered token(s) in force: ${unregistered.join(", ")}`);
		this.name = "UnregisteredTokensError";
		this.unregistered = [...unregistered];
	}
}

/** Assert completeness; throws `UnregisteredTokensError` carrying the unregistered names when any token in force is unknown. */
export function assertInventoryComplete(registered: readonly TokenInventoryEntry[], running: RunningConfigs): void {
	const result = inventoryCompleteness(registered, running);
	if (!result.ok) throw new UnregisteredTokensError(result.unregistered);
}

/**
 * Thrown by `tokenForSurface` when the requested surface is not in
 * `SURFACES`. Typed (not a bare `Error`) so callers can distinguish an
 * issuance refusal from any other failure. The message names the surface
 * and the vocabulary check that must admit it first: `check:phase-close`
 * names additions to `SURFACES` in `scripts/phase-close-check.ts`, and the
 * closed-vocabulary lock `vocabulary-lock.test.ts` pins the literal list.
 */
export class UnadmittedSurfaceError extends Error {
	readonly surface: string;

	constructor(surface: string) {
		super(
			`unadmitted surface ${JSON.stringify(surface)}: not in SURFACES; admit it to the closed vocabulary first (check:phase-close names the addition)`,
		);
		this.name = "UnadmittedSurfaceError";
		this.surface = surface;
	}
}

/** Whether `surface` is in the closed vocabulary. */
export function isAdmittedSurface(surface: string): boolean {
	return (SURFACES as readonly string[]).includes(surface);
}

/**
 * The issuance gate: the inventory row for a surface's token, or a typed
 * refusal when the surface is not in `SURFACES`. The auth estate cannot
 * gain a surface the vocabulary has not admitted — closed vocabulary and
 * issuance in lockstep. Returns the registry row only; the value is
 * resolved from the env by `tokenConfig` in `config.ts`, never here.
 */
export function tokenForSurface(surface: string): TokenInventoryEntry {
	if (!isAdmittedSurface(surface)) throw new UnadmittedSurfaceError(surface);
	const entry = tokenByName(`SUBSTRATE_TOKEN_${spelled(surface)}`);
	// Derived from SURFACES above, so an admitted surface always has a row; the
	// guard keeps a future refactor from turning the refusal into a crash.
	if (entry === undefined) throw new UnadmittedSurfaceError(surface);
	return entry;
}

/**
 * Age of an entry in whole days at `nowMs` (epoch ms), or `null` when no
 * rotation has recorded the issue time yet. Integer days, floored, never
 * negative: an issue time in the future reads as 0, not a negative age.
 */
export function tokenAgeDays(entry: TokenInventoryEntry, nowMs: number): number | null {
	if (entry.issuedAtMs === null) return null;
	return Math.max(0, Math.floor((nowMs - entry.issuedAtMs) / 86_400_000));
}

/**
 * Entries that fail freshness at `nowMs`: unknown age, or older than
 * `maxAgeDays`. Unknown age fails until a rotation records the issue time —
 * the nightly canary audits this list.
 */
export function staleTokens(entries: readonly TokenInventoryEntry[], nowMs: number, maxAgeDays: number): TokenInventoryEntry[] {
	return entries.filter((entry) => {
		const age = tokenAgeDays(entry, nowMs);
		return age === null || age > maxAgeDays;
	});
}

/** The three rotation steps, in order. */
export const ROTATION_STEPS = ["issue-new", "dual-accept", "revoke-old"] as const;
export type RotationStepKind = (typeof ROTATION_STEPS)[number];

/** Thrown by `planRotation` when the requested class is not a `TokenClass` (reachable only from untyped callers). */
export class UnknownTokenClassError extends Error {
	readonly tokenClass: string;

	constructor(tokenClass: string) {
		super(`unknown token class ${JSON.stringify(tokenClass)}; expected one of: ${TOKEN_CLASSES.join(", ")}`);
		this.name = "UnknownTokenClassError";
		this.tokenClass = tokenClass;
	}
}

/** One rotation step: its kind, its class, the audit record input that records it, and the window it belongs to. */
export interface RotationStep {
	step: RotationStepKind;
	tokenClass: TokenClass;
	/** Registry version the plan was emitted under. */
	version: string;
	/** The audit record input that records this step (shaped here, recorded by the audit package; keys only in `args`). */
	audit: AuditRecordInput;
	/** Dual-accept window bounds (epoch ms): start inclusive, end exclusive. */
	windowStartMs: number;
	windowEndMs: number;
}

/** Options for `planRotation`. Times are epoch ms; refs are opaque names, never values. */
export interface RotationPlanOptions {
	/** When the plan is emitted; the window starts here. */
	nowMs?: number;
	/** How long both the old and new refs are accepted. */
	dualAcceptWindowMs?: number;
	/** Why the rotation is happening; recorded on every step's audit record. */
	reason?: string;
}

/** The default dual-accept window: 24 hours. Inside the window both refs are accepted, so there is no auth gap. */
export const DEFAULT_DUAL_ACCEPT_WINDOW_MS = 86_400_000;

/**
 * The audit record input for one rotation step. `surface` is `substrate`,
 * the reviewed system surface for host jobs; the tool is the rotation
 * tool; `mode` is `fail-closed` because an unrecorded rotation is an
 * unrecorded change of who is authenticated (the same reason `graph_claim`
 * is fail-closed in `audit/policy.ts`); `transport` is `internal` because
 * the rotation runs inside the fabric, not through a tool call. `args`
 * carries names only — the audit package digests them and stores the keys,
 * never the values. Shaping only: this module never builds a record and
 * never writes one.
 */
export function rotationAuditInput(
	step: RotationStepKind,
	tokenClass: TokenClass,
	windowStartMs: number,
	windowEndMs: number,
	reason: string,
): AuditRecordInput {
	return {
		surface: "substrate",
		tool: "token_rotate",
		decision: "allowed",
		mode: "fail-closed",
		transport: "internal",
		reason: "token rotation: " + step + ", " + tokenClass + ": " + reason,
		args: { token_class: tokenClass, step, window_start_ms: windowStartMs, window_end_ms: windowEndMs, registry_version: TOKEN_INVENTORY_VERSION, reason },
	};
}

/**
 * Rotation as code: the three steps `issue-new` -> `dual-accept` ->
 * `revoke-old` for a token class. The new token is issued first, then both
 * the old and new refs are accepted across the window, then the old is
 * revoked. `windowStartMs` is `nowMs` and `windowEndMs` is
 * `nowMs + dualAcceptWindowMs`, carried on every step; `isTokenAccepted`
 * enforces the accept set the steps declare.
 */
export function planRotation(tokenClass: TokenClass, options: RotationPlanOptions = {}): readonly RotationStep[] {
	if (!(TOKEN_CLASSES as readonly string[]).includes(tokenClass)) {
		throw new UnknownTokenClassError(String(tokenClass));
	}
	const nowMs = options.nowMs ?? Date.now();
	const windowMs = options.dualAcceptWindowMs ?? DEFAULT_DUAL_ACCEPT_WINDOW_MS;
	const windowStartMs = nowMs;
	const windowEndMs = nowMs + windowMs;
	const reason = options.reason ?? "scheduled rotation";
	return ROTATION_STEPS.map((step) => ({
		step,
		tokenClass,
		version: TOKEN_INVENTORY_VERSION,
		audit: rotationAuditInput(step, tokenClass, windowStartMs, windowEndMs, reason),
		windowStartMs,
		windowEndMs,
	}));
}

/**
 * The ledger `note` payload for one rotation step, mirroring the anchor
 * signer rotation's payload shape (`anchor.signer.rotate` in
 * `event-sources.ts`: public names and a time only, never key material).
 * `action` is `token.rotate`; the surface is the caller's own, `kind` is
 * `note`. Shaped here, emitted by the caller.
 */
export function rotationNotePayload(step: RotationStep): Record<string, unknown> {
	return {
		action: "token.rotate",
		token_class: step.tokenClass,
		step: step.step,
		window_start_ms: step.windowStartMs,
		window_end_ms: step.windowEndMs,
		registry_version: step.version,
	};
}

/**
 * A dual-accept window: the old and new refs (opaque names, never values)
 * and the window bounds. The rotation drill fixture builds one of these
 * and proves the accept set has no gap.
 */
export interface RotationWindow {
	tokenClass: TokenClass;
	oldRef: string;
	newRef: string;
	/** Window start (epoch ms), inclusive. */
	windowStartMs: number;
	/** Window end (epoch ms), exclusive: the old ref stops being accepted here. */
	windowEndMs: number;
}

/** The window a plan opens: the plan's bounds, with the caller's opaque old/new refs. */
export function windowForPlan(plan: readonly RotationStep[], oldRef: string, newRef: string): RotationWindow {
	const first = plan[0];
	const windowStartMs = first?.windowStartMs ?? 0;
	const windowEndMs = first?.windowEndMs ?? 0;
	return { tokenClass: first?.tokenClass ?? "surface", oldRef, newRef, windowStartMs, windowEndMs };
}

/**
 * The refs accepted at `nowMs`: before the window only the old ref, inside
 * the window both (so callers mid-rotation are never refused), at or after
 * the window end only the new ref. Start inclusive, end exclusive.
 */
export function acceptedRefs(window: RotationWindow, nowMs: number): string[] {
	if (nowMs < window.windowStartMs) return [window.oldRef];
	if (nowMs < window.windowEndMs) {
		return window.oldRef === window.newRef ? [window.oldRef] : [window.oldRef, window.newRef];
	}
	return [window.newRef];
}

/** Whether one ref is accepted at `nowMs` under `window`. Pure: the same window, ref and instant always give the same answer. */
export function isTokenAccepted(window: RotationWindow, ref: string, nowMs: number): boolean {
	return acceptedRefs(window, nowMs).includes(ref);
}

/**
 * Whether the window has an auth gap at `nowMs`: no ref is accepted. For a
 * well-formed window (`oldRef` and `newRef` non-empty) this is never true
 * at any instant — before the window the old ref stands, inside it both
 * stand, after it the new ref stands. The drill test samples instants
 * across the window and asserts exactly that.
 */
export function hasAuthGap(window: RotationWindow, nowMs: number): boolean {
	return acceptedRefs(window, nowMs).length === 0;
}
