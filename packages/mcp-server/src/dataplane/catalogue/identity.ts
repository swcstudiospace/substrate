/** Identity surface of the Continuum data plane catalogue: principals, credentials, guest tenants, admission, redaction and audit. */
import type { FeatureSpec } from "./spec.ts";

export interface IdentityPrincipalAttribution {
	readonly eventId: string;
	readonly surface: string;
	readonly principalId: string;
	readonly credentialId: string;
	readonly authPath: "legacy" | "fabric" | "anonymous";
	readonly tool: string;
	readonly at: string;
}
export interface IdentityPrincipalActivity {
	readonly principalId: string;
	readonly surfaces: readonly string[];
	readonly calls: number;
	readonly firstSeenAt: string;
	readonly lastSeenAt: string;
}
export interface IdentityCredentialRevocation {
	readonly credentialDigest: string;
	readonly surface: string;
	readonly reason: string;
	readonly requestedBy: string;
	readonly requestedAt: string;
	readonly approvedBy?: string;
}
export interface IdentityCredentialRefusal {
	readonly credentialDigest: string;
	readonly surface: string;
	readonly route: string;
	readonly refusedAt: string;
}
export interface IdentityTokenRotation {
	readonly surface: string;
	readonly oldDigest: string;
	readonly newDigest: string;
	readonly windowEndsAt: string;
	readonly startedBy: string;
}
export interface IdentityTokenCutoverEvidence {
	readonly rotationId: string;
	readonly newLastAcceptedAt?: string;
	readonly oldLastAcceptedAt?: string;
	readonly oldStillConfigured: boolean;
}
export interface IdentityCredentialHolder {
	readonly surface: string;
	readonly credentialDigest: string;
	readonly holder: string;
	readonly host: string;
	readonly registeredBy: string;
}
export interface IdentityCredentialUse {
	readonly credentialDigest: string;
	readonly lastAcceptedAt: string;
	readonly routes: readonly string[];
	readonly calls: number;
}
export interface IdentityAnonymousCallerRoute {
	readonly route: string;
	readonly claimedSurface: string;
	readonly calls: number;
	readonly firstSeenAt: string;
	readonly lastSeenAt: string;
}
export interface IdentityAnonymousRetirement {
	readonly quietSince: string;
	readonly quietWindowDays: number;
	readonly blockers: readonly string[];
	readonly approvedBy?: string;
}
export interface IdentityAuthFailureWindow {
	readonly sourceDigest: string;
	readonly reason: "unknown-bearer" | "missing-bearer" | "guest-refused" | "fabric-refused";
	readonly count: number;
	readonly windowStart: string;
	readonly surface?: string | undefined;
}
export interface IdentityAuthLockout {
	readonly sourceDigest: string;
	readonly until: string;
	readonly liftedBy?: string;
}
export interface IdentityOperatorElevation {
	readonly surface: string;
	readonly operations: readonly string[];
	readonly reason: string;
	readonly minutes: number;
	readonly requestedAt: string;
}
export interface IdentityElevationUse {
	readonly elevationId: string;
	readonly operation: string;
	readonly at: string;
}
export interface IdentityWriteGrantLease {
	readonly surfaces: readonly string[];
	readonly scopes: readonly string[];
	readonly kinds: readonly string[];
	readonly expiresAt: string;
	readonly reason: string;
}
export interface IdentityWriteGrantUse {
	readonly leaseId: string;
	readonly surface: string;
	readonly entryId: string;
	readonly at: string;
}
export interface IdentityGuestGraphShare {
	readonly tenant: string;
	readonly graphId: string;
	readonly historyFrom: string;
	readonly expiresAt: string;
	readonly sharedBy: string;
}
export interface IdentityGuestShareRead {
	readonly shareId: string;
	readonly surface: string;
	readonly messages: number;
	readonly withheld: number;
}
export interface IdentityGuestSeat {
	readonly seat: string;
	readonly tenant: string;
	readonly generation: number;
	readonly expiresAt: string;
}
export interface IdentityGuestSeatResidue {
	readonly seat: string;
	readonly generation: number;
	readonly memoryEntries: number;
	readonly bankDocuments: number;
	readonly checkedAt: string;
}
export interface IdentityGuestMessageHold {
	readonly messageRef: string;
	readonly tenant: string;
	readonly graphId: string;
	readonly rules: readonly string[];
	readonly heldAt: string;
}
export interface IdentityGuestMessageRuling {
	readonly holdId: string;
	readonly decision: "release" | "reject";
	readonly ruledBy: string;
	readonly note: string;
}
export interface IdentityTenantAllowance {
	readonly tenant: string;
	readonly perDay: Readonly<Record<"read" | "write" | "coordination", number>>;
	readonly maxStoredItems: number;
}
export interface IdentityTenantUsage {
	readonly tenant: string;
	readonly day: string;
	readonly calls: Readonly<Record<string,  number>>;
	readonly storedItems: number;
}
export interface IdentityBudgetOverride {
	readonly surface: string;
	readonly klass: "read" | "write" | "coordination";
	readonly rps: number;
	readonly burst: number;
	readonly minutes: number;
	readonly reason: string;
}
export interface IdentityBudgetOverrideEffect {
	readonly overrideId: string;
	readonly admitted: number;
	readonly limited: number;
}
export interface IdentityCredentialExposure {
	readonly exposureId: string;
	readonly rules: readonly string[];
	readonly writer: string;
	readonly sourceEventId: string;
	readonly detectedBy: "event-gate" | "memory-quarantine" | "known-token";
}
export interface IdentityExposureResolution {
	readonly exposureId: string;
	readonly action: "rotated" | "revoked" | "not-a-secret";
	readonly evidence: string;
	readonly resolvedBy: string;
}
export interface IdentityRedactionRuleProposal {
	readonly ruleName: string;
	readonly pattern: string;
	readonly replacement: string;
	readonly fixtures: readonly { text: string; matches: boolean }[];
}
export interface IdentityRedactionRuleShadow {
	readonly ruleName: string;
	readonly scanned: number;
	readonly matched: number;
	readonly worstScanMs: number;
}
export interface IdentityUnauditedCall {
	readonly callDigest: string;
	readonly surface: string;
	readonly tool: string;
	readonly argDigest: string;
	readonly at: string;
}
export interface IdentityAuditGapClosure {
	readonly gapId: string;
	readonly recoveredRecords: number;
	readonly acceptedBy?: string;
	readonly note: string;
}

export interface IdentityTypes {
	IdentityPrincipalAttribution: IdentityPrincipalAttribution;
	IdentityPrincipalActivity: IdentityPrincipalActivity;
	IdentityCredentialRevocation: IdentityCredentialRevocation;
	IdentityCredentialRefusal: IdentityCredentialRefusal;
	IdentityTokenRotation: IdentityTokenRotation;
	IdentityTokenCutoverEvidence: IdentityTokenCutoverEvidence;
	IdentityCredentialHolder: IdentityCredentialHolder;
	IdentityCredentialUse: IdentityCredentialUse;
	IdentityAnonymousCallerRoute: IdentityAnonymousCallerRoute;
	IdentityAnonymousRetirement: IdentityAnonymousRetirement;
	IdentityAuthFailureWindow: IdentityAuthFailureWindow;
	IdentityAuthLockout: IdentityAuthLockout;
	IdentityOperatorElevation: IdentityOperatorElevation;
	IdentityElevationUse: IdentityElevationUse;
	IdentityWriteGrantLease: IdentityWriteGrantLease;
	IdentityWriteGrantUse: IdentityWriteGrantUse;
	IdentityGuestGraphShare: IdentityGuestGraphShare;
	IdentityGuestShareRead: IdentityGuestShareRead;
	IdentityGuestSeat: IdentityGuestSeat;
	IdentityGuestSeatResidue: IdentityGuestSeatResidue;
	IdentityGuestMessageHold: IdentityGuestMessageHold;
	IdentityGuestMessageRuling: IdentityGuestMessageRuling;
	IdentityTenantAllowance: IdentityTenantAllowance;
	IdentityTenantUsage: IdentityTenantUsage;
	IdentityBudgetOverride: IdentityBudgetOverride;
	IdentityBudgetOverrideEffect: IdentityBudgetOverrideEffect;
	IdentityCredentialExposure: IdentityCredentialExposure;
	IdentityExposureResolution: IdentityExposureResolution;
	IdentityRedactionRuleProposal: IdentityRedactionRuleProposal;
	IdentityRedactionRuleShadow: IdentityRedactionRuleShadow;
	IdentityUnauditedCall: IdentityUnauditedCall;
	IdentityAuditGapClosure: IdentityAuditGapClosure;
}

export const IDENTITY_FEATURES = [
	{
		id: "CF-IDENTITY-01",
		surface: "identity",
		name: "Principal attribution on every call",
		problem: "A verified fabric principal and credential reach the caller object but the audit record and ledger event of each tool call carry only the surface, so two principals on one surface cannot be told apart.",
		types: ["IdentityPrincipalAttribution", "IdentityPrincipalActivity"],
		states: ["observed", "attributed", "unattributed", "disputed"],
		transitions: ["observed->attributed when a fabric_present accept for the same request names a principal and credential", "observed->unattributed when the request was admitted by a legacy token or anonymously", "attributed->disputed when an operator finds the principal inactive or revoked at the call time", "disputed->attributed when the registry view shows the principal was active at the call time"],
		store: "postgres:identity_attributions",
		derived: ["databend:identity_activity"],
		idempotencyKey: "ledger event id or request id + tool",
		events: ["identity.attribution.recorded", "identity.attribution.disputed"],
		authz: "The server records attributions from its own authentication result; a surface may read its own, an operator all and may dispute.",
		degradation: "If the index is down the call proceeds, the attribution is counted as lost and never filled in from a caller's claim.",
		acceptance: [
			"Given two fabric principals on one surface, when each calls a tool, then each call is attributed to its own principal and credential.",
			"Given a request body naming another principal, when the call is recorded, then the authenticated principal is stored and the claim ignored.",
			"Given a legacy bearer, when it calls, then the record is unattributed rather than assigned the surface's last principal.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-02",
		surface: "identity",
		name: "Live credential revocation",
		problem: "Bearer tokens are read from the environment once at boot, so a leaked token stays valid until an operator edits the env file and restarts the server.",
		types: ["IdentityCredentialRevocation", "IdentityCredentialRefusal"],
		states: ["requested", "active", "lifted", "rejected"],
		transitions: ["requested->active when an operator other than a lost-credential reporter approves the digest of a configured token", "requested->rejected when the digest matches no configured token", "active->lifted when an operator lifts it and no open exposure names the digest"],
		store: "postgres:identity_revocations",
		derived: ["dragonfly:identity:revoked:{digest}"],
		idempotencyKey: "credential digest + revocation generation",
		events: ["identity.revocation.requested", "identity.revocation.activated", "identity.revocation.lifted", "identity.revocation.refused"],
		authz: "A surface may request revocation of its own token; an operator approves, revokes any token and lifts; only digests are accepted or stored.",
		degradation: "Each instance keeps the last loaded revocation set and keeps refusing from it when the database is down; a revocation is never dropped on error.",
		acceptance: [
			"Given an active revocation, when the token is presented on MCP or REST, then it is refused 401 within the refresh interval without a restart.",
			"Given the database is down after a revocation loaded, when the token is presented, then it is still refused.",
			"Given a revocation that would leave no operator credential accepted, when approved, then it is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-03",
		surface: "identity",
		name: "Usage-proven token rotation",
		problem: "Rotation exists only as a planner that nothing calls, every inventory entry has no issue time, and an old value or previous handoff key stays accepted for as long as someone leaves it configured.",
		types: ["IdentityTokenRotation", "IdentityTokenCutoverEvidence"],
		states: ["planned", "dual_accept", "cutover_due", "revoked", "aborted"],
		transitions: ["planned->dual_accept when both the old and new digests are present in the configured token set", "dual_accept->cutover_due when an accepted call used the new digest or the window ends", "cutover_due->revoked when the old digest is revoked or absent and no call has used it since", "cutover_due->dual_accept when the old digest was used after the new one and the owner extends the window", "dual_accept->aborted when the new digest leaves the configured set before any use", "planned->aborted when a plan whose new digest was never configured is withdrawn"],
		store: "postgres:identity_rotations",
		derived: ["databend:identity_token_age"],
		idempotencyKey: "surface + new credential digest",
		events: ["identity.rotation.started", "identity.rotation.cutover_due", "identity.rotation.completed", "identity.rotation.aborted"],
		authz: "The surface owner or an operator starts and extends a rotation; only an operator completes a gateway or operator credential rotation.",
		degradation: "Without usage records the rotation stays in dual_accept and reports overdue; it never revokes on missing data.",
		acceptance: [
			"Given the window ended and the old token was used an hour ago, when swept, then the rotation is cutover_due and names that use.",
			"Given two concurrent rotations of one credential, when both start, then one is refused.",
			"Given a completed rotation, when token age is queried, then the new digest has an issue time.",
		],
		dependsOn: ["CF-IDENTITY-02", "CF-IDENTITY-04"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-04",
		surface: "identity",
		name: "Per-holder credential register",
		problem: "One surface may hold several token values for different holders, but authentication resolves only the surface, so nobody can say which holder used it or which value is unused.",
		types: ["IdentityCredentialHolder", "IdentityCredentialUse"],
		states: ["unregistered", "registered", "dormant", "retired"],
		transitions: ["unregistered->registered when an operator names the holder of a configured digest", "registered->dormant when no accepted call used the digest within the dormancy window", "dormant->registered when the digest is accepted again", "registered->retired when the digest leaves the configured set or is revoked", "dormant->retired when the digest leaves the configured set or is revoked"],
		store: "postgres:identity_holders",
		derived: ["databend:identity_credential_use"],
		idempotencyKey: "surface + credential digest",
		events: ["identity.holder.observed", "identity.holder.registered", "identity.holder.dormant", "identity.holder.retired"],
		authz: "The server records digests it accepts; operators register holders; a surface sees only its own credentials.",
		degradation: "Use counts are sampled and buffered; when storage is down authentication proceeds and dormancy is not evaluated.",
		acceptance: [
			"Given a surface with two values, when each is used, then two holder rows show separate last use.",
			"Given usage recording was down for part of the window, when swept, then no credential is marked dormant.",
			"Given a query of the register, when answered, then it holds digests and names and never a token value.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-05",
		surface: "identity",
		name: "Anonymous bridge retirement gate",
		problem: "Untokened callers accepted beside real tokens are counted in process memory and a stderr line, so nobody can prove after a restart that it is safe to require a bearer.",
		types: ["IdentityAnonymousCallerRoute", "IdentityAnonymousRetirement"],
		states: ["observing", "blocked", "quiet", "approved", "retired"],
		transitions: ["observing->blocked when an untokened call was accepted inside the quiet window", "blocked->observing when the window restarts after the last untokened call", "observing->quiet when the whole window holds no untokened call and the recorder covered it without gaps", "quiet->blocked when an untokened call arrives", "quiet->approved when an operator approves disabling anonymous access", "approved->retired when a boot reports anonymous access off", "approved->blocked when an untokened call arrives before the restart"],
		store: "postgres:identity_anonymous",
		derived: ["greptime:substrate_anonymous_calls"],
		idempotencyKey: "window start",
		events: ["identity.anonymous.seen", "identity.anonymous.quiet", "identity.anonymous.approved", "identity.anonymous.retired"],
		authz: "The server records sightings; only operators approve; any surface may read the blocking routes.",
		degradation: "A recording gap restarts the quiet window, so missing data can never make the bridge look unused.",
		acceptance: [
			"Given an untokened POST yesterday, when a restart happens, then the gate still lists that route and claimed surface.",
			"Given the recorder was down for an hour, when the window is evaluated, then it is not quiet.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-06",
		surface: "identity",
		name: "Refused caller trail and lockout",
		problem: "Unknown or missing bearers get a 401 before any audit or admission budget and guest refusals are answered before both, so a probing or stolen credential can retry without limit and without a record.",
		types: ["IdentityAuthFailureWindow", "IdentityAuthLockout"],
		states: ["counting", "throttled", "locked", "lifted", "expired"],
		transitions: ["counting->throttled when refusals from one source digest exceed the window threshold", "throttled->locked when refusals continue past the lockout threshold", "throttled->expired when the window passes with no refusal", "locked->expired when the lockout time passes", "locked->lifted when an operator lifts it", "lifted->counting when the source is refused again"],
		store: "postgres:identity_auth_failures",
		derived: ["dragonfly:identity:lockout:{source}", "greptime:substrate_auth_refusals"],
		idempotencyKey: "source digest + reason + window start",
		events: ["identity.auth.throttled", "identity.auth.locked", "identity.auth.lifted"],
		authz: "The server counts its own refusals; operators read and lift; sources are kept as salted digests.",
		degradation: "With the cache down nothing is locked and refusals are still counted in process and flushed later; a valid bearer is never locked out by another caller's failures.",
		acceptance: [
			"Given hundreds of unknown bearers from one source, when the threshold passes, then further unauthenticated requests get 429 and one record exists.",
			"Given a locked source behind a shared proxy, when a valid token is presented, then it is admitted.",
			"Given a guest repeatedly calling a forbidden tool, when the threshold passes, then its seat is throttled and the refusals are listed.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-07",
		surface: "identity",
		name: "Time-boxed operator elevation",
		problem: "Operator authority is a static property of a token listed in the environment, so a surface that needs it once holds it forever and no reason is recorded.",
		types: ["IdentityOperatorElevation", "IdentityElevationUse"],
		states: ["requested", "active", "denied", "expired", "revoked"],
		transitions: ["requested->active when an operator other than the requester approves and the requester is not a swarm, guest or host-job surface", "requested->denied when an operator denies it", "requested->expired when unanswered past its request window", "active->expired when its minutes elapse", "active->revoked when the approver or another operator withdraws it"],
		store: "postgres:identity_elevations",
		derived: ["dragonfly:identity:elevation:{surface}"],
		idempotencyKey: "surface + reason digest + request window",
		events: ["identity.elevation.requested", "identity.elevation.granted", "identity.elevation.used", "identity.elevation.ended"],
		authz: "A surface requests; a different operator approves; the grant names operations and can never widen a swarm, guest or substrate surface.",
		degradation: "If the grant cannot be read the surface is treated as not elevated.",
		acceptance: [
			"Given an active grant for one operation, when the surface calls another operator operation, then it is refused.",
			"Given the grant expired between request and dispatch, when the call runs, then it is refused.",
			"Given the requester is the only operator, when it approves itself, then it is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-08",
		surface: "identity",
		name: "Expiring memory write grants",
		problem: "Extra memory write grants are a JSON variable parsed at boot with no expiry or requester, so a temporary widening needs two restarts and is usually left in place.",
		types: ["IdentityWriteGrantLease", "IdentityWriteGrantUse"],
		states: ["proposed", "active", "rejected", "expired", "revoked"],
		transitions: ["proposed->active when an operator who is not a grantee approves scopes and kinds that are valid", "proposed->rejected when a surface, scope or kind is unknown or the operator declines", "active->expired when the expiry passes", "active->revoked when an operator revokes it"],
		store: "postgres:identity_write_grants",
		derived: [],
		idempotencyKey: "grantees + scopes + kinds + expiry",
		events: ["identity.grant.proposed", "identity.grant.activated", "identity.grant.used", "identity.grant.ended"],
		authz: "A surface proposes; a peer operator approves and revokes; grants never apply to guest or unrecognised writers.",
		degradation: "If leases cannot be read only the built-in and environment grants apply.",
		acceptance: [
			"Given an active lease, when the grantee writes in that scope, then the write is allowed and the decision quotes the lease.",
			"Given the lease expired, when the same write is retried, then it is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-09",
		surface: "identity",
		name: "Expiring guest graph shares with history floor",
		problem: "Sharing a graph with a guest tenant is an environment entry that exposes the room's whole earlier history and lasts until someone edits it and restarts.",
		types: ["IdentityGuestGraphShare", "IdentityGuestShareRead"],
		states: ["proposed", "active", "expired", "revoked"],
		transitions: ["proposed->active when an operator other than the proposer approves and the tenant holds a seat", "proposed->revoked when the proposer withdraws it", "active->expired when the expiry passes", "active->revoked when an operator revokes it or the tenant holds no seat"],
		store: "postgres:identity_guest_shares",
		derived: ["dragonfly:identity:share:{tenant}:{graph}"],
		idempotencyKey: "tenant + graph id + share generation",
		events: ["identity.share.proposed", "identity.share.activated", "identity.share.read", "identity.share.ended"],
		authz: "A surface proposes; a peer operator approves and revokes; a guest can neither propose nor extend.",
		degradation: "If shares cannot be read, dynamic shares are treated as absent while static configured shares keep working.",
		acceptance: [
			"Given a share with a history floor, when the guest reads the room, then messages before the floor are withheld and counted.",
			"Given a share revoked while a guest huddle is open, when the guest speaks next, then it is refused.",
			"Given an expired share, when the guest reads, then it is refused without a restart.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-10",
		surface: "identity",
		name: "Guest seat lifecycle and residue purge",
		problem: "Guest seats are assigned by a root shell script, never expire and can never be reused because nothing proves the previous holder's memory is gone, leaving sixteen seats for the life of a host.",
		types: ["IdentityGuestSeat", "IdentityGuestSeatResidue"],
		states: ["assigned", "expired", "purging", "clean", "blocked"],
		transitions: ["assigned->expired when the agreement expiry passes or an operator retires the seat", "expired->purging when an operator requests reclamation", "purging->clean when index rows and bank documents of the seat are zero and its old token digests are revoked", "purging->blocked when a store cannot be read or residue remains", "blocked->purging when a retry is requested", "clean->assigned when an operator assigns it to a tenant with a new token digest"],
		store: "postgres:identity_guest_seats",
		derived: [],
		idempotencyKey: "seat + generation",
		events: ["identity.seat.assigned", "identity.seat.expired", "identity.seat.cleaned", "identity.seat.blocked"],
		authz: "Operators assign, retire and reclaim; a guest can read nothing about seats.",
		degradation: "An unreadable store leaves the seat blocked; an expired seat is refused even if its token is still configured.",
		acceptance: [
			"Given a seat past its expiry, when its token calls, then it is refused.",
			"Given one bank document could not be deleted, when reclamation runs, then the seat stays blocked and is not assignable.",
			"Given a clean seat reassigned, when the new tenant searches memory, then nothing from the previous generation is returned.",
		],
		dependsOn: ["CF-IDENTITY-02", "CF-MEMORY-10", "CF-MEMORY-11"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-11",
		surface: "identity",
		name: "Guest message screening hold",
		problem: "A guest's room and huddle text is delivered to our agents with only a notice asking them to treat it as information, so an injected instruction reaches them unreviewed.",
		types: ["IdentityGuestMessageHold", "IdentityGuestMessageRuling"],
		states: ["screening", "delivered", "held", "released", "rejected"],
		transitions: ["screening->delivered when no screening rule matches", "screening->held when a rule matches or screening fails", "held->released when an operator or a peer surface that is not a guest rules it safe", "held->rejected when it is ruled unsafe or passes its review deadline"],
		store: "postgres:identity_guest_holds",
		derived: [],
		idempotencyKey: "room message reference",
		events: ["identity.screen.held", "identity.screen.released", "identity.screen.rejected"],
		authz: "Screening is server side; operators and non-guest peers rule; a guest learns only that its message is held.",
		degradation: "If screening cannot run, guest text is held rather than delivered; our own messages are unaffected.",
		acceptance: [
			"Given a guest message telling agents to run a command, when an agent reads the room, then it sees a placeholder and not the words.",
			"Given a held message released twice concurrently, when both apply, then it is delivered once.",
			"Given the screen throws, when a guest posts, then the message is held.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-12",
		surface: "identity",
		name: "Tenant aggregate allowance",
		problem: "Budgets are token buckets per surface that only shadow by default, so a tenant multiplies its allowance with every seat and has no daily or stored-volume ceiling.",
		types: ["IdentityTenantAllowance", "IdentityTenantUsage"],
		states: ["within", "warned", "exhausted", "suspended"],
		transitions: ["within->warned when the day's combined use of the tenant's seats passes the warning share", "warned->exhausted when a class or stored-item ceiling is reached", "exhausted->within when the day rolls over or an operator raises the allowance", "warned->within when the day rolls over", "exhausted->suspended when refusals continue past the abuse threshold", "suspended->within when an operator restores the tenant"],
		store: "postgres:identity_tenant_usage",
		derived: ["dragonfly:identity:tenant:{tenant}:{day}"],
		idempotencyKey: "tenant + day",
		events: ["identity.tenant.warned", "identity.tenant.exhausted", "identity.tenant.suspended", "identity.tenant.restored"],
		authz: "Operators set allowances and restore; the server meters; a guest sees only the refusal and reset time.",
		degradation: "With the cache down counts fall back to the index; with both down guest writes are refused and our surfaces are unaffected.",
		acceptance: [
			"Given three seats of one tenant, when their combined writes reach the ceiling, then all three are refused until reset.",
			"Given concurrent calls at the last unit, when admitted, then only one succeeds.",
			"Given admission mode shadow, when a tenant ceiling is reached, then the guest is still refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-13",
		surface: "identity",
		name: "Time-boxed admission override",
		problem: "A surface's rate limit can only be changed by editing environment variables and restarting, so a legitimate burst is either refused or the raised limit stays forever.",
		types: ["IdentityBudgetOverride", "IdentityBudgetOverrideEffect"],
		states: ["requested", "active", "denied", "expired", "revoked"],
		transitions: ["requested->active when an operator other than the requester approves a limit under the configured maximum", "requested->denied when declined or above the maximum", "requested->expired when unanswered past its request window", "active->expired when its minutes elapse", "active->revoked when an operator revokes it"],
		store: "postgres:identity_budget_overrides",
		derived: ["dragonfly:substrate:v1:budget-override:{surface}:{klass}"],
		idempotencyKey: "surface + class + request window",
		events: ["identity.budget.requested", "identity.budget.raised", "identity.budget.restored"],
		authz: "A surface requests for itself; a peer operator approves; guests cannot request.",
		degradation: "If the override cannot be read the configured limit applies.",
		acceptance: [
			"Given an active override, when the surface bursts, then it is admitted up to the override and the effect is counted.",
			"Given the override expires mid-burst, when the next call arrives, then the configured limit applies without a restart.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-14",
		surface: "identity",
		name: "Credential exposure incident tracking",
		problem: "A detected secret yields a silent rewrite or at most a defect note from an off-by-default gate, so nothing assigns an owner or confirms the leaked credential was rotated.",
		types: ["IdentityCredentialExposure", "IdentityExposureResolution"],
		states: ["open", "acknowledged", "resolving", "resolved", "dismissed"],
		transitions: ["open->acknowledged when the writer's owner or an operator takes it", "acknowledged->resolving when a rotation or revocation is linked", "resolving->resolved when the linked credential is revoked or its rotation completed", "resolving->acknowledged when the linked rotation is aborted", "open->dismissed when a peer operator rules it not a secret", "acknowledged->dismissed when a peer operator rules it not a secret"],
		store: "postgres:identity_exposures",
		derived: [],
		idempotencyKey: "writer + rule set + digest of the matched span",
		events: ["identity.exposure.opened", "identity.exposure.acknowledged", "identity.exposure.resolved", "identity.exposure.dismissed"],
		authz: "The server opens from gate findings, secret quarantines and matches of its own configured token values; owners acknowledge; a different operator dismisses; the secret is never stored.",
		degradation: "Writes are not delayed; if the record cannot be stored the existing redaction or refusal still applies and the miss is counted.",
		acceptance: [
			"Given a configured bearer pasted without context into an event summary, when stored, then it is scrubbed and an exposure opens.",
			"Given the same secret written five times, when detected, then one incident counts five sightings.",
			"Given an exposure linked to an unfinished rotation, when resolve is requested, then it is refused.",
		],
		dependsOn: ["CF-IDENTITY-02", "CF-IDENTITY-03"],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-15",
		surface: "identity",
		name: "Reviewed runtime redaction rules",
		problem: "The redaction rule table is compiled into the server, so a newly seen secret shape is published unredacted until a code change is released.",
		types: ["IdentityRedactionRuleProposal", "IdentityRedactionRuleShadow"],
		states: ["proposed", "shadow", "active", "rejected", "retired"],
		transitions: ["proposed->shadow when every fixture passes and the pattern scans a worst-case input within the time bound", "proposed->rejected when a fixture fails or the scan bound is exceeded", "shadow->active when a peer operator approves after the shadow window", "shadow->rejected when its match share shows it destroys ordinary text", "active->retired when a released built-in rule covers its fixtures or an operator retires it"],
		store: "postgres:identity_redaction_rules",
		derived: [],
		idempotencyKey: "rule name + pattern digest",
		events: ["identity.redaction.proposed", "identity.redaction.activated", "identity.redaction.retired"],
		authz: "A surface proposes with synthetic fixtures; a peer operator activates and retires; runtime rules can only add redaction, never exempt.",
		degradation: "Each process keeps its last loaded rules when the database is down; built-in rules always run.",
		acceptance: [
			"Given an active rule, when text of that shape is written, then it is redacted without a restart.",
			"Given a pattern with catastrophic backtracking, when proposed, then it is rejected.",
			"Given a fixture that is itself caught by a high-confidence built-in rule, when proposed, then it is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-IDENTITY-16",
		surface: "identity",
		name: "Unaudited call reconciliation",
		problem: "When the audit sink refuses a fail-open record the call runs anyway and only a rate-limited alarm remains, so which calls have no audit record cannot be answered later.",
		types: ["IdentityUnauditedCall", "IdentityAuditGapClosure"],
		states: ["missing", "backfilled", "unrecoverable", "accepted"],
		transitions: ["missing->backfilled when the sink accepts a late record naming the original time and argument digest", "missing->unrecoverable when the retry window passes without the sink accepting", "backfilled->missing when audit verification no longer finds the late record", "unrecoverable->accepted when an operator accepts the gap with a note"],
		store: "postgres:identity_audit_gaps",
		derived: ["greptime:substrate_audit_unwritten"],
		idempotencyKey: "surface + tool + argument digest + call time",
		events: ["identity.audit_gap.recorded", "identity.audit_gap.backfilled", "identity.audit_gap.accepted"],
		authz: "The server records gaps and appends late records; only operators accept a gap; a surface reads its own.",
		degradation: "Gaps buffer in a bounded local queue when the database is also down, and the overflow count is itself recorded.",
		acceptance: [
			"Given the audit disk is full, when a read tool is called, then the call proceeds and a gap row is kept.",
			"Given the sink recovers, when swept twice, then one late record is appended per gap.",
			"Given a fail-closed tool, when the sink refuses, then the call is denied and no gap is recorded.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<IdentityTypes>[];
