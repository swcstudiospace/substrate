import { createHash, randomUUID } from "node:crypto";
import type { AuditTransport } from "@substrate/audit";
import { z } from "zod";
import { bucketStep, limitFor, retryAfterSeconds, type AdmissionSettings, type BucketState } from "../admission.ts";
import type { AuditOutcome, McpToolCall } from "../observe.ts";
import type { EventInput } from "../types.ts";
import { SESSION_ID_RE } from "./presence.ts";
import { IDEMPOTENCY_KEY_PATTERN, scopeRepoId } from "../event.ts";
import { redact } from "../redact.ts";
import { acknowledgeFingerprint, keyedDirectiveId, queueFingerprint, type QueueRequestFields, type SteeringIdempotency } from "./steering-idempotency.ts";
import type { LiveSessionAccess, LiveSessionAuthority, LiveSessionCaller, LiveSessionOperation, LiveSessionSnapshot } from "./steering-sessions-store.ts";
import { sessionStateForAcknowledgement, type SessionStatePort, type SteeringAcknowledgeReply } from "./steering-delivery.ts";
import { errnoCode } from "./index.ts";
// phase-114b: the attention id prefix, so an acknowledgement can name an attention item as derived.
import { ATTENTION_DIRECTIVE_PREFIX } from "../anda-attention.ts";
// phase-F3:begin
import { MEMORY_PUSH_PREFIX } from "../memory-push.ts";
// phase-F3:end
import { epochRegression, type SteeringBinding } from "../session-registry.ts";
import type { SteeringDurableReplies, SteeringKeyedQueueSaved } from "./steering-store.ts";
import type { SteeringKeyedRequest } from "./steering.ts";
import { STEERING_ACTIONS, STEERING_BODY_MAX, STEERING_OUTCOMES, STEERING_PRIORITIES, type SteeringAckReason, type SteeringClock, type SteeringConfigError, type SteeringDirective, type SteeringError, type SteeringInbox, type SteeringOutcome } from "./steering.ts";

export type SteeringCaller = LiveSessionCaller;
export const STEERING_REFUSED_ACTION = "steering.refused";
export const SESSION_BINDING_INPUT = z.string().regex(/^[a-f0-9]{64}$/).optional();
/** A client's idempotency key (phase 77): the event rule, so a key means the same thing on both surfaces. Unset means unkeyed. */
export const STEERING_IDEMPOTENCY_KEY_INPUT = z.string().regex(IDEMPOTENCY_KEY_PATTERN).optional();
export const STEERING_QUEUE_INPUT = z.object({
 target_session_id: z.string().regex(SESSION_ID_RE), action: z.enum(STEERING_ACTIONS), priority: z.enum(STEERING_PRIORITIES), body: z.string().min(1).max(STEERING_BODY_MAX),
 plan_ref: z.object({ phase: z.string().min(1).max(64), plan: z.string().min(1).max(64) }).strict().optional(),
 conflicts_with_active_plan: z.boolean(), idempotency_key: STEERING_IDEMPOTENCY_KEY_INPUT, session_binding: SESSION_BINDING_INPUT,
 // Governed agent authorship (F2): `author_kind: "agent"` presents the kind only. The agent principal is
 // never a request field: it is derived server-side from the proposer's own live-session binding
 // (`proposer_session_id` + `proposer_session_binding`), whose recorded owner must be the caller's surface.
 author_kind: z.enum(["human", "agent"]).optional(), proposer_session_id: z.string().regex(SESSION_ID_RE).optional(), proposer_session_binding: SESSION_BINDING_INPUT,
}).strict();
export const STEERING_ACKNOWLEDGE_INPUT = z.object({ directive_id: z.string().min(1).max(128), session_id: z.string().regex(SESSION_ID_RE), outcome: z.enum(STEERING_OUTCOMES), confirm: z.boolean().optional(), idempotency_key: STEERING_IDEMPOTENCY_KEY_INPUT, session_binding: SESSION_BINDING_INPUT }).strict();
export const LIVE_SESSION_UPDATE_INPUT = z.object({
 session_id: z.string().regex(SESSION_ID_RE).optional(), repo_id: z.string().min(1).max(256).refine((repo) => scopeRepoId(repo) !== "", "invalid repository"), state: z.enum(["ACTIVE", "CONTEXT_REFRESH", "PAUSED", "RESUMED"]),
 steering: z.string().max(16000).optional(), planning_hash: z.string().max(256).optional(), previous_state: z.enum(["ACTIVE", "CONTEXT_REFRESH", "PAUSED", "RESUMED"]).optional(), session_binding: SESSION_BINDING_INPUT,
}).strict();
export const LIVE_SESSION_TARGET_INPUT = z.object({ session_id: z.string().regex(SESSION_ID_RE), session_binding: SESSION_BINDING_INPUT }).strict();
export const DOCS_SEARCH_INPUT = z.object({
 question: z.string().max(64000), datasets: z.array(z.string()).max(32).optional(), session_id: z.string().max(128).optional(),
 steering_session_id: z.string().regex(SESSION_ID_RE).optional(), session_binding: SESSION_BINDING_INPUT, repo_id: z.string().max(256).optional(),
 steering: z.string().max(16000).optional(), planning_hash: z.string().max(256).optional(), context: z.boolean().optional(),
 graph: z.boolean().optional().describe("Also return `graph_context`: knowledge-graph entities and relations for the question (needs SUBSTRATE_DOCS_GRAPH=on)."),
}).strict();
export const STEERING_LIST_INPUT = z.object({ session_id: z.string().regex(SESSION_ID_RE), session_binding: SESSION_BINDING_INPUT }).strict();
export type SteeringQueueInput = z.infer<typeof STEERING_QUEUE_INPUT>;
export type SteeringAcknowledgeInput = Omit<z.infer<typeof STEERING_ACKNOWLEDGE_INPUT>, "session_id"> & { session_id?: string | undefined };
export type SteeringListInput = z.infer<typeof STEERING_LIST_INPUT>;
export type LiveSessionRefusal = { status: "refused"; error: { code: "not-found" | "session-unavailable" } } | { status: "refused"; error: { code: "principal-rate-limited"; retry_after_s: number } };
export type LiveSessionAuditFailure = { status: "refused"; error: { code: "audit-unavailable" } };
export interface SteeringForbidden { status: "forbidden"; reason: "operator-required" }
export type LiveCallFailure = LiveSessionRefusal | LiveSessionAuditFailure | SteeringForbidden;
export const liveSessionNotFound = (): LiveSessionRefusal => ({ status: "refused", error: { code: "not-found" } });
export class LiveSessionBoundaryError extends Error {
 constructor(readonly refusal: LiveCallFailure) { super("live session request refused"); this.name = "LiveSessionBoundaryError"; }
}
export interface LiveSessionAuditPort { auditCalls(caller: LiveSessionCaller, calls: McpToolCall[], transport: AuditTransport): Promise<AuditOutcome> }
/** Trusted service invocation, never a client-provided grant. Arguments contain no injected authorization state. */
export interface LiveSessionInvocation {
  caller: LiveSessionCaller; tool: string; args: unknown; operation: LiveSessionOperation; sessionId?: string | undefined; directiveId?: string | undefined; sessionBinding?: string | undefined; kind?: "issue" | "discovery" | undefined; transport?: AuditTransport | undefined;
  /** The repository the call names (already scoped). Admitted before any session-binding read; see `LiveSessionBoundaryDeps.admitRepo`. */
  repoId?: string | undefined;
}
declare const preparedBrand: unique symbol;
export interface PreparedLiveCall { readonly [preparedBrand]: true }
declare const dispatchBrand: unique symbol;
export interface PreparedLiveDispatch { readonly [dispatchBrand]: true }
interface CheckedCall { invocation: LiveSessionInvocation; access: LiveSessionAccess | null; snapshot: LiveSessionSnapshot | null }
export interface LiveSessionBoundaryDeps {
  authority: LiveSessionAuthority | null; settings: AdmissionSettings; recordRefusal: (event: EventInput) => Promise<boolean>; resolveDirective: (id: string) => string | null; resolveDurableDirective?: (id: string) => Promise<string | null>; nowMs?: () => number;
  /**
   * Phase 72: the repository gate for a call that names a repository. Runs before any read of session state, so an ungranted
   * repository is refused without reading the binding or the session. Returns false when refused (the refusal is recorded by the owner).
   */
  admitRepo?: (invocation: LiveSessionInvocation) => Promise<boolean>;
}
/** A SQL-backed boundary. Process-local buckets bound principals, not attacker-selected targets. */
export class LiveSessionBoundary {
 private readonly buckets = new Map<string, BucketState>();
 private readonly prepared = new WeakMap<PreparedLiveCall, CheckedCall>();
 constructor(private readonly deps: LiveSessionBoundaryDeps) {}
 reserve(invocations: readonly LiveSessionInvocation[]): LiveSessionRefusal | null {
  const costs = new Map<string, { caller: LiveSessionCaller; klass: "read" | "write"; count: number }>();
  for (const invocation of invocations) {
   const klass = invocation.kind === "issue" || invocation.operation !== "private-read" ? "write" : "read";
   const key = `${invocation.caller.surface ?? "anonymous"}:${klass}`;
   const cost = costs.get(key); if (cost) cost.count++; else costs.set(key, { caller: invocation.caller, klass, count: 1 });
  }
  for (const [key, cost] of costs) {
   const step = bucketStep(this.buckets.get(key) ?? null, limitFor(this.deps.settings, cost.caller.surface, cost.klass), this.deps.nowMs?.() ?? Date.now(), cost.count);
   this.buckets.set(key, step.state);
   if (!step.allowed) return { status: "refused", error: { code: "principal-rate-limited", retry_after_s: retryAfterSeconds(step.retryAfterMs) } };
  }
  return null;
 }
 async prepare(invocation: LiveSessionInvocation): Promise<PreparedLiveCall | LiveCallFailure> {
  const limited = this.reserve([invocation]); if (limited) return limited;
  return this.prepareReserved(invocation);
 }
 async prepareBatch(invocations: readonly LiveSessionInvocation[]): Promise<PreparedLiveCall[] | LiveCallFailure> {
  const limited = this.reserve(invocations); if (limited) return limited;
  const entries: PreparedLiveCall[] = [];
  for (const invocation of invocations) { const prepared = await this.prepareReserved(invocation); if ("status" in prepared) return prepared; entries.push(prepared); }
  return entries;
 }
 private async prepareReserved(invocation: LiveSessionInvocation): Promise<PreparedLiveCall | LiveCallFailure> {
  // Repository gate first: an ungranted repository is refused before the authority is consulted (no binding or session read).
  if (invocation.repoId !== undefined && this.deps.admitRepo !== undefined && !(await this.deps.admitRepo(invocation))) return liveSessionNotFound();
  if (this.deps.authority === null) return { status: "refused", error: { code: "session-unavailable" } };
  if (invocation.kind !== undefined) {
   if (invocation.caller.surface === null) return this.deny(invocation, "");
   return this.remember({ invocation, access: null, snapshot: null });
  }
  let sessionId = invocation.sessionId;
  if (invocation.directiveId !== undefined) {
  let target: string | null;
  try { target = this.deps.resolveDirective(invocation.directiveId) ?? (await this.deps.resolveDurableDirective?.(invocation.directiveId) ?? null); }
  catch { return { status: "refused", error: { code: "session-unavailable" } }; }
  if (target === null || (sessionId !== undefined && sessionId !== target)) return this.deny(invocation, invocation.directiveId);
  sessionId = target;
  }
  const access: LiveSessionAccess = { caller: { surface: invocation.caller.surface, isOperator: invocation.caller.isOperator }, sessionId: sessionId ?? "", ...(invocation.sessionBinding === undefined ? {} : { sessionBinding: invocation.sessionBinding }) };
  const found = await this.read(access, invocation.operation);
  if (!found.ok) return found.error.code === "not-found" ? this.deny(invocation, sessionId ?? "") : { status: "refused", error: { code: "session-unavailable" } };
  if (invocation.operation === "owner-transition" && invocation.args !== null && typeof invocation.args === "object" && "repo_id" in invocation.args && (typeof invocation.args.repo_id !== "string" || scopeRepoId(invocation.args.repo_id) !== found.snapshot.session.repo_id)) return this.deny(invocation, sessionId ?? "");
  if ((invocation.operation === "operator-queue" || invocation.operation === "operator-ack") && !invocation.caller.isOperator) {
   await this.recordDenial(invocation, sessionId ?? "");
   return { status: "forbidden", reason: "operator-required" };
  }
  return this.remember({ invocation, access, snapshot: found.snapshot });
 }
 /** The principal a proposer binding proves (F2): the owner surface recorded on the caller's own live-session binding, or null when the binding does not resolve or belongs to another surface. A caller can only ever propose as itself: the principal is read from the server-issued binding row, never asserted in the request. */
 async resolveProposer(caller: LiveSessionCaller, sessionId: string, sessionBinding?: string): Promise<string | null> {
  if (this.deps.authority === null || caller.surface === null) return null;
  const access: LiveSessionAccess = { caller: { surface: caller.surface, isOperator: caller.isOperator }, sessionId, ...(sessionBinding === undefined ? {} : { sessionBinding }) };
  const found = await this.read(access, "private-read");
  if (!found.ok) return null;
  return found.snapshot.ownerSurface === caller.surface ? found.snapshot.ownerSurface : null;
 }
 // phase-F11:begin
 /** F11 (SPE-51524): the caller's own live session, proven by its binding: its owner surface (always the caller) and the repository it is live in; null when the binding does not resolve or belongs to another surface. */
 async resolveOwnSession(caller: LiveSessionCaller, sessionId: string, sessionBinding?: string): Promise<{ ownerSurface: string; repoId: string; state: string } | null> {
  if (this.deps.authority === null || caller.surface === null) return null;
  const access: LiveSessionAccess = { caller: { surface: caller.surface, isOperator: caller.isOperator }, sessionId, ...(sessionBinding === undefined ? {} : { sessionBinding }) };
  const found = await this.read(access, "private-read");
  if (!found.ok || found.snapshot.ownerSurface !== caller.surface) return null;
  return { ownerSurface: found.snapshot.ownerSurface, repoId: found.snapshot.session.repo_id, state: found.snapshot.session.state };
 }
 /** F11: the public metadata of a session live in `repoId`, or null when it is not (or the authority cannot say). Proof-free: it names the session's surface and nothing private. */
 async liveSessionIn(repoId: string, sessionId: string): Promise<{ surface: string } | null> {
  if (this.deps.authority === null) return null;
  try {
   const listed = await this.deps.authority.listMetadata({ repoId, limit: 200 });
   if (!listed.ok) return null;
   const found = listed.sessions.find((session) => session.session_id === sessionId);
   return found === undefined ? null : { surface: found.surface };
  } catch { return null; }
 }
 // phase-F11:end
 private remember(value: CheckedCall): PreparedLiveCall { const token = Object.freeze({}) as PreparedLiveCall; this.prepared.set(token, value); return token; }
 checked(prepared: PreparedLiveCall): { access: LiveSessionAccess; snapshot: LiveSessionSnapshot } | null {
  const value = this.prepared.get(prepared); if (!value) throw new LiveSessionBoundaryError(liveSessionNotFound());
  return value.access === null || value.snapshot === null ? null : { access: value.access, snapshot: value.snapshot };
 }
 async recheck(prepared: PreparedLiveCall): Promise<void> {
  const value = this.prepared.get(prepared); if (!value) throw new LiveSessionBoundaryError(liveSessionNotFound());
  if (value.access === null) { if (this.deps.authority === null) throw new LiveSessionBoundaryError({ status: "refused", error: { code: "session-unavailable" } }); return; }
  const found = await this.read(value.access, value.invocation.operation);
  if (!found.ok) {
   if (found.error.code === "not-found") await this.recordDenial(value.invocation, value.access.sessionId);
   throw new LiveSessionBoundaryError(found.error.code === "not-found" ? liveSessionNotFound() : { status: "refused", error: { code: "session-unavailable" } });
  }
  value.snapshot = found.snapshot;
 }
 private async read(access: LiveSessionAccess, operation: LiveSessionOperation) {
  try { return await this.deps.authority?.read(access, operation) ?? { ok: false as const, error: { code: "session-unavailable" as const } }; }
  catch { return { ok: false as const, error: { code: "session-unavailable" as const } }; }
 }
 private async deny(invocation: LiveSessionInvocation, target: string): Promise<LiveSessionRefusal> { await this.recordDenial(invocation, target); return liveSessionNotFound(); }
 private async recordDenial(invocation: LiveSessionInvocation, target: string): Promise<void> {
  const digest = createHash("sha256").update("substrate.live-session-refusal.v1\0").update(target.slice(0, 128)).digest("hex");
  try { await this.deps.recordRefusal({ surface: invocation.caller.surface ?? "substrate", kind: "warning", summary: "live session request refused", payload: { action: STEERING_REFUSED_ACTION, operation: invocation.tool, caller_surface: invocation.caller.surface, operator: invocation.caller.isOperator, target_sha256: digest } }); } catch { /* Refusal remains identical when its audit is unavailable. */ }
 }
}
export interface SteeringWiring {
 readonly enabled: boolean; readonly inbox: SteeringInbox | null; readonly clock: SteeringClock; readonly settingsErrors: readonly SteeringConfigError[]; readonly newDirectiveId?: () => string;
 readonly onQueued?: (directiveId: string) => Promise<void>;
 readonly boundary: LiveSessionBoundary;
 readonly idempotency: SteeringIdempotency<SteeringAcknowledgeReply>;
 readonly executeLiveCall: <T>(invocation: LiveSessionInvocation, effect: (prepared: PreparedLiveCall) => Promise<T>, dispatch?: PreparedLiveDispatch) => Promise<T>;
 readonly durable?: SteeringDurableReplies | null;
 /** CF-RECALL-17: closes a derived attention item for its owner; null when nothing serves it. */
 readonly closeAttention?: (caller: SteeringCaller, input: SteeringAcknowledgeInput) => Promise<SteeringAcknowledgeReply | null>;
 /**
  * ENH-004/ENH-008 (GAP-001): the session-registry join for `steering_list`. When wired, a listed read
  * carries the session's lease epoch and graph binding; a provider that throws or answers null fails
  * the read loudly (`registry-unavailable`) rather than returning partial state. Unset, the read is
  * exactly as it was before the join existed.
  */
 readonly registryBinding?: ((sessionId: string) => Promise<SteeringBinding | null>) | undefined;
 /** CDP-160-04: queued directives `steering_list` handed to `caller` for the session `owner` holds. */
 readonly noteDelivered?: (caller: string | null, owner: string, sessionId: string, directives: readonly ListedSteeringDirective[]) => void;
}
export type SteeringWriteResult = { status: "queued"; directive_id: string; target_session_id: string; queued_at_ms: number; sequence?: number } | { status: "acknowledged"; directive_id: string; outcome: SteeringOutcome; confirmed: boolean; sequence?: number } | LiveCallFailure | { status: "refused"; error: SteeringError } | { status: "misconfigured"; errors: SteeringConfigError[] } | { status: "not-configured" };
export interface ListedSteeringDirective { id: string; author_principal_id: string; priority: string; action: string; body: string; plan_ref: { phase: string; plan: string } | null; conflicts_with_active_plan: boolean; created_at_ms: number; state: "queued" | "acknowledged"; outcome: SteeringOutcome | null; confirmed: boolean; queued_at_ms: number; acknowledged_at_ms: number | null; reason: SteeringAckReason | null }
export type SteeringListResult = { status: "listed"; target_session_id: string; directives: ListedSteeringDirective[]; session_state: { status: "held"; state: string; lease_epoch?: number | null; graph_id?: string | null; node_id?: string | null }; registry_binding?: SteeringBinding; binding_conflict?: { code: "epoch-regression"; previous_epoch: number; current_epoch: number } } | LiveCallFailure | { status: "refused"; error: SteeringError } | { status: "misconfigured"; errors: SteeringConfigError[] } | { status: "not-configured" };
/** ENH-008 (GAP-001): the last lease epoch each wiring's `steering_list` served per session, so the next read can name an epoch regression as a conflict instead of accepting it. */
const lastLeaseEpochs = new WeakMap<SteeringWiring, Map<string, number>>();
export function steeringFailed(result: SteeringWriteResult): boolean { return result.status !== "queued" && result.status !== "acknowledged"; }
function settingsFailure(wiring: SteeringWiring): { status: "misconfigured"; errors: SteeringConfigError[] } | null { return wiring.settingsErrors.length ? { status: "misconfigured", errors: [...wiring.settingsErrors] } : null; }
type QueuedReply = { reply: SteeringWriteResult; freshlyQueued: boolean };
/** The author a queue request carries (F2). Human is the historical default: the caller's transport-authenticated surface, never a request field. Agent authorship additionally requires the proposer's own session binding; the principal is that binding's server-recorded owner surface, admitted only when it is the caller's own surface. A proposer binding that does not resolve to the caller refuses the queue as not-found, like any other unproved live-session claim, before anything is queued or audited. */
async function queueAuthor(wiring: SteeringWiring, caller: SteeringCaller, surface: string, input: SteeringQueueInput): Promise<{ principalId: string; kind: "human" | "agent" }> {
 if (input.author_kind !== "agent") return { principalId: surface, kind: "human" };
 if (input.proposer_session_id === undefined) throw new LiveSessionBoundaryError(liveSessionNotFound());
 const principal = await wiring.boundary.resolveProposer(caller, input.proposer_session_id, input.proposer_session_binding);
 if (principal === null) throw new LiveSessionBoundaryError(liveSessionNotFound());
 return { principalId: principal, kind: "agent" };
}
export async function queueSteering(wiring: SteeringWiring, caller: SteeringCaller, input: SteeringQueueInput, dispatch?: PreparedLiveDispatch, transport: AuditTransport = "mcp"): Promise<SteeringWriteResult> {
 let outcome: QueuedReply;
 try { outcome = await wiring.executeLiveCall<QueuedReply>({ caller, tool: "steering_queue", args: input, operation: "operator-queue", sessionId: input.target_session_id, sessionBinding: input.session_binding, transport }, async () => {
  const failure = settingsFailure(wiring); if (failure) return { reply: failure, freshlyQueued: false }; const inbox = wiring.inbox; if (inbox === null) return { reply: { status: "not-configured" } as SteeringWriteResult, freshlyQueued: false };
  if (caller.surface === null) throw new LiveSessionBoundaryError(liveSessionNotFound());
  const surface = caller.surface; const key = input.idempotency_key;
  const author = await queueAuthor(wiring, caller, surface, input);
  if (key === undefined) return enqueueDirective(wiring, inbox, surface, input, wiring.newDirectiveId?.() ?? randomUUID(), undefined, author);
  return wiring.idempotency.serialize(surface, key, () => keyedQueue(wiring, inbox, surface, key, input, author));
 }, dispatch); } catch (cause) { if (cause instanceof LiveSessionBoundaryError) { outcome = { reply: cause.refusal, freshlyQueued: false }; } else throw cause; }
 // A fresh queue wakes its session: the long-poll waiters are released and one hint is announced. Neither can fail the queue, which is already audited.
 if (outcome.freshlyQueued && outcome.reply.status === "queued") {
  try { await wiring.onQueued?.(outcome.reply.directive_id); } catch { /* The queue stands without its wake-up: the session sees the directive on its next poll. */ }
 }
 return outcome.reply;
}
/** Queues one directive as the inbox answers it. The reply carries no sequence: that is for keyed requests only. */
async function enqueueDirective(wiring: SteeringWiring, inbox: SteeringInbox, surface: string, input: SteeringQueueInput, id: string, keyed?: SteeringKeyedRequest, author: { principalId: string; kind: "human" | "agent" } = { principalId: surface, kind: "human" }): Promise<QueuedReply> {
 const result = await inbox.enqueue({ id, author, createdAtMs: wiring.clock.nowMs(), priority: input.priority, targetSessionId: input.target_session_id, action: input.action, body: input.body, planRef: input.plan_ref, conflictsWithActivePlan: input.conflicts_with_active_plan }, keyed);
 if (!result.ok) return { reply: { status: "refused", error: result.error }, freshlyQueued: false };
 return { reply: { status: "queued", directive_id: result.value.directive.id, target_session_id: result.value.directive.targetSessionId, queued_at_ms: result.value.queuedAtMs }, freshlyQueued: true };
}
// phase-F11:begin
/**
 * F11 (SPE-51524): queues one agent-authored message to a session the caller does not own. The inbox is the authority on everything about the
 * message itself: the agent principal allowlist, annotate and redirect only, the byte cap, the hazard filter and the per-session rate limit. The
 * caller proved its own session (`resolveOwnSession`) and the target is live in the same repository; this function only enqueues, as `principal`.
 */
export async function enqueueAgentMessage(wiring: SteeringWiring, principal: string, input: { target_session_id: string; action: "annotate" | "redirect"; body: string }): Promise<SteeringWriteResult> {
 const failure = settingsFailure(wiring); if (failure) return failure;
 const inbox = wiring.inbox; if (inbox === null) return { status: "not-configured" } as SteeringWriteResult;
 const queued = await enqueueDirective(wiring, inbox, principal, { target_session_id: input.target_session_id, action: input.action, priority: "normal", body: input.body, conflicts_with_active_plan: false }, wiring.newDirectiveId?.() ?? randomUUID(), undefined, { principalId: principal, kind: "agent" });
 if (queued.freshlyQueued && queued.reply.status === "queued") {
  try { await wiring.onQueued?.(queued.reply.directive_id); } catch { /* The message stands without its wake-up: the session sees it on its next poll. */ }
 }
 return queued.reply;
}
// phase-F11:end
// phase-F24:begin
/**
 * F24 (SPE-51542): hands a staged phase directive to the inbox at the seam, under the id it was staged with, so a second hand-over is the
 * inbox's own `duplicate-directive`. The inbox stays the authority on the directive: allowlists, agent kinds, byte cap, hazard filter and rate
 * limit are applied now, to the author as it is now.
 */
export async function enqueueStagedDirective(wiring: SteeringWiring, input: { id: string; author: { principalId: string; kind: "human" | "agent" }; target_session_id: string; action: "annotate" | "redirect" | "pause"; priority: "low" | "normal" | "high"; body: string }): Promise<SteeringWriteResult> {
 const failure = settingsFailure(wiring); if (failure) return failure;
 const inbox = wiring.inbox; if (inbox === null) return { status: "not-configured" } as SteeringWriteResult;
 const queued = await enqueueDirective(wiring, inbox, input.author.principalId, { target_session_id: input.target_session_id, action: input.action, priority: input.priority, body: input.body, conflicts_with_active_plan: false }, input.id, undefined, input.author);
 if (queued.freshlyQueued && queued.reply.status === "queued") {
  try { await wiring.onQueued?.(queued.reply.directive_id); } catch { /* The directive stands without its wake-up: the session sees it on its next poll. */ }
 }
 return queued.reply;
}
// phase-F24:end
/**
 * A keyed queue (D77-04, L77-03): the directive the key names is replayed when its request fingerprint matches, and the first
 * application carries its sequence. The inbox holds it while it is open; the durable log answers for it after a restart, open or
 * not. Another request under the key is refused and writes nothing.
 */
async function keyedQueue(wiring: SteeringWiring, inbox: SteeringInbox, surface: string, key: string, input: SteeringQueueInput, author: { principalId: string; kind: "human" | "agent" } = { principalId: surface, kind: "human" }): Promise<QueuedReply> {
 const id = keyedDirectiveId(surface, key);
 const fingerprint = queueFingerprint(queueRequestFields(input));
 const held = inbox.get(id);
 if (held !== null) {
  if (fingerprint !== queueFingerprint(queueRecordFields(held.directive))) return { reply: { status: "refused", error: { code: "idempotency-conflict" } }, freshlyQueued: false };
  return { reply: { status: "queued", directive_id: id, target_session_id: held.directive.targetSessionId, queued_at_ms: held.queuedAtMs, sequence: deliverySequence(inbox, id) }, freshlyQueued: false };
 }
 let saved: SteeringKeyedQueueSaved | null;
 try { saved = (await wiring.durable?.savedKeyedQueue(surface, key)) ?? null; }
 catch (cause) { return { reply: auditUnavailable(cause), freshlyQueued: false }; }
 if (saved !== null) {
  if (fingerprint !== saved.fingerprint) return { reply: { status: "refused", error: { code: "idempotency-conflict" } }, freshlyQueued: false };
  if (saved.deliverySequence === null) throw new Error("keyed queue saved without a delivery sequence");
  return { reply: { status: "queued", directive_id: saved.directiveId, target_session_id: saved.targetSessionId, queued_at_ms: saved.queuedAtMs, sequence: saved.deliverySequence }, freshlyQueued: false };
 }
 const queued = await enqueueDirective(wiring, inbox, surface, input, id, { surface, key, fingerprint }, author);
 if (queued.reply.status !== "queued") return queued;
 return { reply: { ...queued.reply, sequence: deliverySequence(inbox, id) }, freshlyQueued: true };
}
function queueRequestFields(input: SteeringQueueInput): QueueRequestFields {
 return { action: input.action, priority: input.priority, targetSessionId: input.target_session_id, body: redact(input.body), planRef: input.plan_ref ?? null, conflictsWithActivePlan: input.conflicts_with_active_plan };
}
/** The same fields as {@link queueRequestFields}, read from a stored directive. Its body is already redacted once, as the request's is. */
function queueRecordFields(directive: SteeringDirective): QueueRequestFields {
 return { action: directive.action, priority: directive.priority, targetSessionId: directive.targetSessionId, body: directive.body, planRef: directive.planRef ?? null, conflictsWithActivePlan: directive.conflictsWithActivePlan };
}
/** The delivery sequence the inbox gave a directive it holds. A missing inbox or sequence is an internal fault, never a guessed number. */
function deliverySequence(inbox: SteeringInbox | null, directiveId: string): number {
 const sequence = inbox?.sequenceOf(directiveId) ?? null;
 if (sequence === null) throw new Error("steering directive held without a delivery sequence");
 return sequence;
}
/**
 * Runs an acknowledgement effect once per key when the request carries one (D77-05, L77-02, L77-04). The first applied acknowledgement
 * is kept with its sequence and fingerprint, in the process index and in the durable log, so a replay after a restart, or after the
 * index forgot it, returns that reply and runs nothing. Another request under the key is refused. A refused effect is not kept, so a
 * retry runs it again. An unkeyed request runs the effect as before. Either way the session step is recorded once (phase 67).
 */
async function applyAcknowledgement(wiring: SteeringWiring, input: SteeringAcknowledgeInput, prepared: PreparedLiveCall, run: () => Promise<SteeringAcknowledgeReply>): Promise<SteeringAcknowledgeReply> {
 const checked = wiring.boundary.checked(prepared); if (checked === null) throw new LiveSessionBoundaryError(liveSessionNotFound());
 const keyed = keyedAcknowledgementOf(input, checked.access.caller.surface, checked.access.sessionId);
 if (keyed === undefined) return recordSession(wiring, await run());
 return wiring.idempotency.serialize(keyed.surface, keyed.key, async (): Promise<SteeringAcknowledgeReply> => {
  let stored = wiring.idempotency.recall(keyed.surface, keyed.key);
  if (stored === null) {
   try { stored = await durableAcknowledgementOf(wiring, keyed); }
   catch (cause) { return auditUnavailable(cause); }
   if (stored !== null) wiring.idempotency.remember(keyed.surface, keyed.key, stored.fingerprint, stored.reply);
  }
  if (stored !== null) return stored.fingerprint === keyed.fingerprint ? stored.reply : { status: "refused", error: { code: "idempotency-conflict" } };
  const reply = await recordSession(wiring, await run());
  if (reply.status !== "acknowledged") return reply;
  const kept: SteeringAcknowledgeReply = { ...reply, sequence: deliverySequence(wiring.inbox, reply.directive_id) };
  wiring.idempotency.remember(keyed.surface, keyed.key, keyed.fingerprint, kept);
  return kept;
 });
}

/** The keyed request an acknowledgement makes (phase 77): its caller surface, its key and the fingerprint of its request. Undefined when unkeyed. */
function keyedAcknowledgementOf(input: SteeringAcknowledgeInput, surface: string | null, sessionId: string): SteeringKeyedRequest | undefined {
 const key = input.idempotency_key;
 if (key === undefined) return undefined;
 if (surface === null) throw new LiveSessionBoundaryError(liveSessionNotFound());
 const fingerprint = acknowledgeFingerprint({ directiveId: input.directive_id, sessionId, outcome: input.outcome, confirmed: input.confirm === true });
 return { surface, key, fingerprint };
}

/** The keyed acknowledgement the durable log holds under this key, rebuilt as the reply it gave, or null. A read failure rejects with its code. */
async function durableAcknowledgementOf(wiring: SteeringWiring, keyed: SteeringKeyedRequest): Promise<{ fingerprint: string; reply: SteeringAcknowledgeReply } | null> {
 const saved = (await wiring.durable?.savedKeyedAcknowledgement(keyed.surface, keyed.key)) ?? null;
 if (saved === null) return null;
 const reply: SteeringAcknowledgeReply = {
  status: "acknowledged", directive_id: saved.directiveId, outcome: saved.outcome, confirmed: saved.confirmed,
  ...(saved.deliverySequence === null ? {} : { sequence: saved.deliverySequence }),
  ...(saved.session === null ? {} : { session_state: saved.session }),
  ...(saved.checkpointHint ? { checkpoint_hint: { trigger: "steering" as const, directive_id: saved.directiveId } } : {}),
 };
 return { fingerprint: saved.fingerprint, reply };
}

/**
 * Records the session-state result of an acknowledgement once, after the session port answered: the committed movement and the
 * hint a restart needs (phase 67). The acknowledgement stands whatever this write does. A missing record only loses a restart hint
 * and a replayed session state, which fails safe.
 */
async function recordSession(wiring: SteeringWiring, reply: SteeringAcknowledgeReply): Promise<SteeringAcknowledgeReply> {
 const durable = wiring.durable ?? null;
 if (durable === null || reply.status !== "acknowledged" || reply.session_state === undefined) return reply;
 try { await durable.recordSessionOutcome(reply.directive_id, reply.session_state, reply.checkpoint_hint !== undefined, wiring.clock.nowMs()); }
 catch { /* The acknowledgement stands without this record; see above. */ }
 return reply;
}

/** A durable read or write that failed, as the refusal the inbox gives for a failed audit write. */
function auditUnavailable(cause: unknown): { status: "refused"; error: SteeringError } {
 return { status: "refused", error: { code: "audit-unavailable", attempts: 1, lastErrorCode: errnoCode(cause) } };
}
/** Internal inbox effect; only the enclosing executeLiveCall wrapper supplies this opaque checked token. */
async function acknowledgeSteeringEffect(wiring: SteeringWiring, input: SteeringAcknowledgeInput, prepared: PreparedLiveCall): Promise<SteeringWriteResult> {
 const checked = wiring.boundary.checked(prepared); if (checked === null) throw new LiveSessionBoundaryError(liveSessionNotFound());
 const failure = settingsFailure(wiring); if (failure) return failure; if (wiring.inbox === null) return { status: "not-configured" };
 const ackSurface = checked.access.caller.surface;
 if (ackSurface !== null && wiring.inbox.isAgentPrincipal(ackSurface)) return { status: "refused", error: { code: "agent-acknowledge-refused" } };
 const result = await wiring.inbox.acknowledge({ directiveId: input.directive_id, sessionId: checked.access.sessionId, outcome: input.outcome, confirm: input.confirm }, keyedAcknowledgementOf(input, checked.access.caller.surface, checked.access.sessionId));
 if (!result.ok) return { status: "refused", error: result.error };
 return { status: "acknowledged", directive_id: result.value.directive.id, outcome: input.outcome, confirmed: input.confirm === true };
}
export async function acknowledgeSteering(wiring: SteeringWiring, caller: SteeringCaller, input: SteeringAcknowledgeInput, dispatch?: PreparedLiveDispatch): Promise<SteeringWriteResult> {
 try { return await wiring.executeLiveCall<SteeringWriteResult>({ caller, tool: "steering_acknowledge", args: input, operation: "operator-ack", sessionId: input.session_id, directiveId: input.directive_id, sessionBinding: input.session_binding }, prepared => applyAcknowledgement(wiring, input, prepared, () => acknowledgeSteeringEffect(wiring, input, prepared)), dispatch); }
 catch (cause) { if (cause instanceof LiveSessionBoundaryError) return cause.refusal; throw cause; }
}
export async function listSteering(wiring: SteeringWiring, caller: SteeringCaller, input: SteeringListInput, dispatch?: PreparedLiveDispatch): Promise<SteeringListResult> {
 try { return await wiring.executeLiveCall<SteeringListResult>({ caller, tool: "steering_list", args: input, operation: "private-read", sessionId: input.session_id, sessionBinding: input.session_binding }, async prepared => {
  const failure = settingsFailure(wiring); if (failure) return failure; if (wiring.inbox === null) return { status: "not-configured" };
  const checked = wiring.boundary.checked(prepared); if (checked === null) throw new LiveSessionBoundaryError(liveSessionNotFound());
  const directives = wiring.inbox.recordsFor(checked.access.sessionId).map((record): ListedSteeringDirective => {
   const { directive } = record; return { id: directive.id, author_principal_id: directive.author.principalId, priority: directive.priority, action: directive.action, body: directive.body, plan_ref: directive.planRef ?? null, conflicts_with_active_plan: directive.conflictsWithActivePlan, created_at_ms: directive.createdAtMs, queued_at_ms: record.queuedAtMs, state: record.state, outcome: record.state === "acknowledged" ? record.outcome : null, confirmed: record.state === "acknowledged" && record.confirmed, acknowledged_at_ms: record.state === "acknowledged" ? record.acknowledgedAtMs : null, reason: record.state === "acknowledged" ? record.reason ?? null : null };
  });
  await wiring.boundary.recheck(prepared);
  // ENH-004/ENH-008 (GAP-001): join the registry binding in beside session_state, after the boundary
  // recheck so a failed recheck never has registry state read under it. A wired join that fails
  // refuses the read loudly — partial state is never returned as if it were the whole read.
  let binding: SteeringBinding | null = null;
  if (wiring.registryBinding !== undefined) {
   try { binding = await wiring.registryBinding(checked.access.sessionId); }
   catch (cause) { return { status: "refused", error: { code: "registry-unavailable", attempts: 1, lastErrorCode: errnoCode(cause) } }; }
   if (binding === null) return { status: "refused", error: { code: "registry-unavailable", attempts: 1, lastErrorCode: "registry-binding-missing" } };
  }
  wiring.noteDelivered?.(checked.access.caller.surface, checked.snapshot.ownerSurface, checked.access.sessionId, directives.filter(directive => directive.state === "queued"));
  if (binding === null) return { status: "listed", target_session_id: checked.access.sessionId, directives, session_state: { status: "held", state: checked.snapshot.session.state } };
  // ENH-008: an epoch that moved backwards since this wiring last listed the session is a conflict.
  const epochs = lastLeaseEpochs.get(wiring) ?? new Map<string, number>();
  const previousEpoch = binding.lease_epoch === null ? undefined : epochs.get(checked.access.sessionId);
  const conflict = previousEpoch !== undefined && epochRegression(previousEpoch, binding.lease_epoch) ? { code: "epoch-regression" as const, previous_epoch: previousEpoch, current_epoch: binding.lease_epoch as number } : undefined;
  if (binding.lease_epoch !== null) { if (epochs.size >= 1024) epochs.clear(); epochs.set(checked.access.sessionId, binding.lease_epoch); lastLeaseEpochs.set(wiring, epochs); }
  return { status: "listed", target_session_id: checked.access.sessionId, directives, session_state: { status: "held", state: checked.snapshot.session.state, lease_epoch: binding.lease_epoch, graph_id: binding.graph_id, node_id: binding.node_id }, registry_binding: binding, ...(conflict === undefined ? {} : { binding_conflict: conflict }) };
 }, dispatch); } catch (cause) { if (cause instanceof LiveSessionBoundaryError) return cause.refusal; throw cause; }
}
/**
 * Acknowledge a directive, then drive the session state from the outcome. The acknowledgement is audited first and stands
 * whatever the port says: a refused transition is reported in `session_state`, not rolled back. An applied pause or redirect
 * that moved the session (its state actually changed) also carries `checkpoint_hint` (the session may checkpoint); one that left it where it was reports `session_state` unchanged and no hint. With no port the reply is exactly the acknowledgement's.
 */
export async function acknowledgeSteeringWithState(
	wiring: SteeringWiring,
	caller: SteeringCaller,
	input: SteeringAcknowledgeInput,
	port: SessionStatePort | null,
	dispatch?: PreparedLiveDispatch,
	transport: AuditTransport = "mcp",
): Promise<SteeringAcknowledgeReply> {
	// phase-114b: an attention item is derived from the Nexus and has no inbox record, so the boundary cannot resolve it. Refused here with the reason, before any session read.
	if (typeof input.directive_id !== "string" || input.directive_id.length === 0) return { status: "refused", error: { code: "invalid-acknowledgement", issues: ["directive_id must be a non-empty string"] } };
	// phase-F3:begin
	if (input.directive_id.startsWith(MEMORY_PUSH_PREFIX)) return { status: "refused", error: { code: "invalid-acknowledgement", issues: ["pushed memory is derived context and clears when the session's focus moves on"] } };
	// phase-F3:end
	if (input.directive_id.startsWith(ATTENTION_DIRECTIVE_PREFIX)) {
		const closed = (await wiring.closeAttention?.(caller, input)) ?? null;
		if (closed !== null) return closed;
		return { status: "refused", error: { code: "invalid-acknowledgement", issues: ["attention items are derived and clear when their condition clears"] } };
	}
	try {
		return await wiring.executeLiveCall<SteeringAcknowledgeReply>({
			caller,
			tool: "steering_acknowledge",
			args: input,
			operation: "operator-ack",
			sessionId: input.session_id,
			directiveId: input.directive_id,
			sessionBinding: input.session_binding,
			transport,
		}, (prepared): Promise<SteeringAcknowledgeReply> => applyAcknowledgement(wiring, input, prepared, async (): Promise<SteeringAcknowledgeReply> => {
			const checked = wiring.boundary.checked(prepared);
			if (checked === null) return { status: "refused", error: { code: "not-found" } };
			const result = await acknowledgeSteeringEffect(wiring, input, prepared);
			if (result.status !== "acknowledged" || port === null || wiring.inbox === null) return result;
			const record = wiring.inbox.get(result.directive_id);
			if (record === null || record.state !== "acknowledged") return result;
			const target = sessionStateForAcknowledgement({ action: record.directive.action, outcome: record.outcome, reason: record.reason ?? null });
			if (target === null) return { ...result, session_state: { status: "unchanged" } };
			try { await wiring.boundary.recheck(prepared); }
			catch { return { ...result, session_state: { status: "refused", state: target, reason: "session-unavailable" } }; }
			try {
				const moved = await port.applyTransition(record.directive.targetSessionId, target, {
					...checked.access,
					directiveId: result.directive_id,
					operation: "operator-ack",
				});
				if (!moved.ok) {
					const reason = moved.reason === "not-found" || moved.reason === "invalid-transition" ? moved.reason : "session-unavailable";
					return { ...result, session_state: { status: "refused", state: target, reason } };
				}
				if (!moved.changed) return { ...result, session_state: { status: "unchanged" } };
				// Preserve the committed movement receipt; later revocation withholds only the private checkpoint hint.
				wiring.inbox.noteSessionMoved(result.directive_id);
				try { await wiring.boundary.recheck(prepared); }
				catch { return { ...result, session_state: { status: "applied", state: target } }; }
				return { ...result, session_state: { status: "applied", state: target }, checkpoint_hint: { trigger: "steering", directive_id: result.directive_id } };
			} catch {
				// An effective acknowledgement stands; private port/driver diagnostics never enter its reply.
				return { ...result, session_state: { status: "refused", state: target, reason: "session-unavailable" } };
			}
		}), dispatch);
	} catch (cause) {
		if (cause instanceof LiveSessionBoundaryError) return cause.refusal;
		throw cause;
	}
}
