/** Operations surface of the Continuum data plane catalogue: deploys, rollback, alerts, human-question deadlines, scheduled jobs, backup proof and disk on the host that runs substrate. */
import type { FeatureSpec } from "./spec.ts";

export interface DeployAttempt {
	readonly attemptId: string;
	readonly host: string;
	readonly tag: string;
	readonly commit: string;
	readonly previousCommit: string | null;
	readonly preflightExit: number | null;
	readonly gateExit: number | null;
	readonly failedStage: "resolve" | "disk" | "build" | "preflight" | "gate" | "freeze" | "restart" | "health" | "stores" | null;
	readonly startedAt: string;
	readonly finishedAt: string | null;
}
export interface GateCheckResult {
	readonly id: string;
	readonly status: "pass" | "fail" | "skip";
	readonly ms: number;
}
export interface GateReceiptRecord {
	readonly commit: string;
	readonly runName: string;
	readonly checks: readonly GateCheckResult[];
	readonly unavailable: string | null;
	readonly kept: boolean;
	readonly ranAt: string;
	readonly expiresAt: string;
}
export interface SchemaStepRef {
	readonly step: number;
	readonly name: string;
	readonly kind: "expand" | "contract";
}
export interface RollbackAssessment {
	readonly host: string;
	readonly fromCommit: string;
	readonly toCommit: string;
	readonly stepsOnlyInFrom: readonly SchemaStepRef[];
	readonly installedUnitsNotInTarget: readonly string[];
	readonly overrideReason: string | null;
}
export interface BakeSample {
	readonly at: string;
	readonly breachedObjectives: readonly string[];
	readonly openBreakers: readonly string[];
	readonly unitRestarts: number;
}
export interface BakeWatch {
	readonly attemptId: string;
	readonly commit: string;
	readonly baseline: BakeSample;
	readonly samples: readonly BakeSample[];
	readonly endsAt: string;
}
export interface DeployFreeze {
	readonly objective: string;
	readonly window: string;
	readonly total: number;
	readonly bad: number;
	readonly remaining: number;
	readonly exemptTag: string | null;
	readonly exemptReason: string | null;
}
export interface MaintenanceWindow {
	readonly host: string;
	readonly reason: string;
	readonly objectives: readonly string[];
	readonly startsAt: string;
	readonly endsAt: string;
	readonly heldTransitions: readonly { objective: string; state: string; at: string }[];
}
export interface AlertDelivery {
	readonly target: "webhook" | "inbox";
	readonly at: string;
	readonly outcome: "sent" | "failed";
}
export interface OperationalAlert {
	readonly objective: string;
	readonly sourceEventId: string;
	readonly deliveries: readonly AlertDelivery[];
	readonly acknowledgedBy: string | null;
	readonly escalationLevel: number;
	readonly nextEscalationAt: string | null;
}
export interface UnitFailureIncident {
	readonly host: string;
	readonly unit: string;
	readonly result: string;
	readonly occurrences: number;
	readonly alertEventIds: readonly string[];
	readonly resolution: string | null;
}
export interface ScheduledJobContract {
	readonly host: string;
	readonly timer: string;
	readonly periodSeconds: number;
	readonly graceSeconds: number;
	readonly lastStartedAt: string | null;
	readonly lastSucceededAt: string | null;
	readonly lastResult: string | null;
}
export interface UnitFileDigest {
	readonly path: string;
	readonly releaseSha256: string | null;
	readonly installedSha256: string | null;
}
export interface UnitReconciliation {
	readonly host: string;
	readonly unit: string;
	readonly commit: string;
	readonly files: readonly UnitFileDigest[];
	readonly acceptedReason: string | null;
}
export interface BackupGeneration {
	readonly blob: string;
	readonly sha256: string;
	readonly sizeBytes: number;
	readonly remoteHost: string;
	readonly snapshotTakenAt: string;
	readonly lastVerifiedAt: string | null;
}
export interface RestoreProof {
	readonly blob: string;
	readonly fetchedSha256: string | null;
	readonly tables: readonly { table: string; manifestRows: number; restoredRows: number }[];
	readonly durationMs: number | null;
	readonly failure: string | null;
}
export interface BackupCoverageEntry {
	readonly store: string;
	readonly dataset: string;
	readonly rowEstimate: number;
	readonly method: "index-archive" | "native-backup" | "rebuild" | "none";
	readonly exclusionReason: string | null;
	readonly reviewBy: string | null;
}
export interface RecoveryObjective {
	readonly dataset: string;
	readonly rpoSeconds: number;
	readonly rtoSeconds: number;
	readonly newestCopyAt: string | null;
	readonly measuredRestoreMs: number | null;
}
export interface ReclaimStep {
	readonly category: "release" | "docker-image" | "build-cache" | "journal" | "state-child";
	readonly target: string;
	readonly estimatedBytes: number;
}
export interface DiskReclaimOrder {
	readonly host: string;
	readonly freeBytesBefore: number;
	readonly freeBytesAfter: number | null;
	readonly floorBytes: number;
	readonly steps: readonly ReclaimStep[];
	readonly approvedBy: string | null;
}
export interface HtilSweepRun {
	readonly windowStart: string;
	readonly startedAt: string;
	readonly failure: string | null;
}
export interface HtilSweepEffect {
	readonly questionId: string;
	readonly severity: string;
	readonly effect: "escalated" | "expired";
}

export type OperationsTypes = {
	DeployAttempt: DeployAttempt;
	GateCheckResult: GateCheckResult;
	GateReceiptRecord: GateReceiptRecord;
	SchemaStepRef: SchemaStepRef;
	RollbackAssessment: RollbackAssessment;
	BakeSample: BakeSample;
	BakeWatch: BakeWatch;
	DeployFreeze: DeployFreeze;
	MaintenanceWindow: MaintenanceWindow;
	AlertDelivery: AlertDelivery;
	OperationalAlert: OperationalAlert;
	UnitFailureIncident: UnitFailureIncident;
	ScheduledJobContract: ScheduledJobContract;
	UnitFileDigest: UnitFileDigest;
	UnitReconciliation: UnitReconciliation;
	BackupGeneration: BackupGeneration;
	RestoreProof: RestoreProof;
	BackupCoverageEntry: BackupCoverageEntry;
	RecoveryObjective: RecoveryObjective;
	ReclaimStep: ReclaimStep;
	DiskReclaimOrder: DiskReclaimOrder;
	HtilSweepRun: HtilSweepRun;
	HtilSweepEffect: HtilSweepEffect;

};

export const OPERATIONS_FEATURES = [
	{
		id: "CF-OPERATIONS-01",
		surface: "operations",
		name: "Deploy Attempt Journal",
		when: ["record a deploy", "what commit is deployed right now"],
		problem: "A deploy that is refused, fails its health check or is rolled back leaves only terminal output, so nobody can ask what was tried on a host, when, and at which stage it failed.",
		types: ["DeployAttempt"],
		states: ["started", "refused", "published", "reverted"],
		transitions: [
			"started->refused when the deploy script reports a failed stage that precedes the current symlink swap",
			"started->published when the answering server's own release directory names the attempt commit and no failed stage is set",
			"started->reverted when a post-swap stage failed and the answering server's own release directory names previousCommit",
			"published->reverted when a later rollback attempt on the same host names this commit as the release it left",
		],
		store: "postgres:operations_deploy_attempts",
		derived: ["timescale:dataplane_transitions"],
		idempotencyKey: "host + commit + attemptId",
		events: ["operations.deploy.started", "operations.deploy.refused", "operations.deploy.published", "operations.deploy.reverted"],
		authz: "The substrate surface on the deploying host creates and closes its own attempts; any surface reads; only an operator closes an attempt another surface opened.",
		degradation: "The report is fail-open: when substrate is down or mid-restart deploy-release.sh appends the report to a state-directory file, sends it after the health check and never changes the deploy outcome.",
		acceptance: [
			"Given an enforced preflight refusal, when the attempt is reported, then it is refused with failedStage preflight and the previous release stays current.",
			"Given the server is restarting when the script reports, when it becomes healthy, then the queued report is stored once and a second send replays.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-02",
		surface: "operations",
		name: "Commit-Bound Gate Receipts",
		when: ["record the test run results for a commit", "did the gate checks pass on this commit"],
		problem: "The release gate's per-check receipt is printed and discarded, so a deploy cannot tell whether this commit already passed, failed or was never gated.",
		types: ["GateReceiptRecord", "GateCheckResult"],
		states: ["recorded", "passed", "failed", "unavailable", "expired"],
		transitions: [
			"recorded->passed when every required check row is pass",
			"recorded->failed when any check row is fail",
			"recorded->unavailable when no check failed and the receipt carries an unavailable reason",
			"passed->expired when expiresAt is before now",
			"unavailable->passed when a later receipt for the same commit has every required check pass",
			"unavailable->failed when a later receipt for the same commit has a failed check",
			"failed->passed when a different run of the same commit passes every check the failed run failed",
		],
		store: "postgres:operations_gate_receipts",
		derived: [],
		idempotencyKey: "commit + runName",
		events: ["operations.gate.recorded", "operations.gate.superseded", "operations.gate.expired"],
		authz: "Only the substrate surface with the deploy host's credential, or an operator, records a receipt that can satisfy the gate; other surfaces' receipts are kept as advisory and never skip it; the server judges from the check rows, and a receipt cannot be edited.",
		degradation: "If the receipt store is unreachable release-gate.ts keeps its printed receipt and exit code, and a deploy under enforce runs the gate itself.",
		acceptance: [
			"Given a passing receipt for a commit, when deploy-release.sh deploys that commit inside the validity period, then the gate is satisfied without starting containers.",
			"Given a receipt whose checks contain one fail but claim a pass, when it is judged, then the state is failed.",
			"Given an all-pass receipt recorded by an agent surface, when that commit is deployed, then the gate still runs.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-03",
		surface: "operations",
		name: "Rollback Safety Verdict",
		when: ["is it safe to roll back this deploy"],
		problem: "Rollback swaps to the previous release without checking the schema steps or installed units that release cannot run against, and it skips the store check a forward deploy makes.",
		types: ["RollbackAssessment", "SchemaStepRef"],
		states: ["assessing", "safe", "unsafe", "overridden", "executed"],
		transitions: [
			"assessing->safe when no contract step is applied that the target release still reads and every installed unit entry file exists in the target tree",
			"assessing->unsafe when a contract step or a missing unit entry file is found",
			"unsafe->overridden when an operator other than the requester records a reason",
			"safe->executed when a deploy attempt shows the target commit current with index and ledger writable",
			"overridden->executed when a deploy attempt shows the target commit current with index and ledger writable",
		],
		store: "postgres:operations_rollback_assessments",
		derived: [],
		idempotencyKey: "host + fromCommit + toCommit",
		events: ["operations.rollback.assessed", "operations.rollback.overridden", "operations.rollback.executed"],
		authz: "The substrate surface on the host opens an assessment; only an operator overrides an unsafe one, never the surface that opened it.",
		degradation: "When substrate is down deploy-release.sh runs the same comparison locally against the two release trees, prints the verdict and still allows the operator's rollback.",
		acceptance: [
			"Given a contract migration applied by the current release, when rollback to an older release is assessed, then it is unsafe and names the step.",
			"Given an unsafe verdict, when the requester tries to override it, then the action is refused.",
			"Given a rollback whose health answers 200 with index false, when execution is reported, then the assessment does not become executed.",
		],
		dependsOn: ["CF-SUBSTRATE-09", "CF-OPERATIONS-01"],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-04",
		surface: "operations",
		name: "Post-Deploy Bake Watch",
		problem: "A release is accepted once it answers healthy within seconds of restart, so a regression that shows minutes later is not tied to the deploy or acted on.",
		types: ["BakeWatch", "BakeSample"],
		states: ["watching", "passed", "regressed", "inconclusive", "reverted"],
		transitions: [
			"watching->passed when endsAt has passed with enough samples and no objective or breaker is worse than the baseline",
			"watching->regressed when an objective or breaker absent from the baseline is breached in two consecutive samples or unit restarts rise",
			"watching->inconclusive when endsAt has passed with too few samples or a later deploy attempt replaced the commit",
			"regressed->reverted when a later deploy attempt shows the host no longer runs the watched commit",
		],
		store: "postgres:operations_bake_watches",
		derived: ["greptime:substrate_slo"],
		idempotencyKey: "attemptId",
		events: ["operations.bake.started", "operations.bake.passed", "operations.bake.regressed", "operations.bake.reverted"],
		authz: "The server opens a watch for each published attempt and samples it; an operator may close one as inconclusive; no surface can mark one passed.",
		degradation: "A sample that cannot read the SLO evaluator or unit state is recorded as missing and counts toward inconclusive, never toward passed.",
		acceptance: [
			"Given a breaker that opens after deploy and stays open, when two samples see it, then the watch is regressed and a warning names the commit.",
			"Given an objective already breached before the swap, when it stays breached, then it does not by itself mark the release regressed.",
		],
		dependsOn: ["CF-OPERATIONS-01"],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-05",
		surface: "operations",
		name: "Error Budget Deploy Freeze",
		when: ["check before I deploy", "is it safe to deploy now", "are deploys frozen"],
		problem: "Error budget consumption is computed and served but no deploy consults it, so releases keep shipping while an objective has no budget left.",
		types: ["DeployFreeze"],
		states: ["active", "exempted", "lifted"],
		transitions: [
			"active->exempted when an operator records an exempt tag and reason",
			"exempted->active when a published deploy attempt has used the exempt tag and the budget is still exhausted",
			"active->lifted when the evaluator reports positive remaining budget for the objective across the sustain period",
			"exempted->lifted when the evaluator reports positive remaining budget for the objective across the sustain period",
			"lifted->active when the same objective's remaining budget reaches zero again",
		],
		store: "postgres:operations_deploy_freezes",
		derived: [],
		idempotencyKey: "objective + window",
		events: ["operations.freeze.raised", "operations.freeze.exempted", "operations.freeze.lifted"],
		authz: "The server raises and lifts freezes from the evaluator; only an operator grants an exemption, for one tag.",
		degradation: "deploy-release.sh reads freezes before the swap with report or enforce modes; an unreachable server is reported as unknown and never blocks a deploy, because a deploy may be the repair.",
		acceptance: [
			"Given an exhausted emit budget and enforce mode, when an unexempted tag is deployed, then it is refused before current changes.",
			"Given an exemption for one tag, when a different tag is deployed, then the freeze still refuses it.",
			"Given too few samples to judge the objective, when the sweep runs, then no freeze is raised or lifted.",
		],
		dependsOn: ["CF-OPERATIONS-01"],
		phase: 166,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-06",
		surface: "operations",
		name: "Planned Maintenance Window",
		problem: "Planned restarts, drills and migrations raise the same breach and failure alerts as an outage, and there is no way to declare a window that holds them.",
		types: ["MaintenanceWindow"],
		states: ["scheduled", "open", "closed", "cancelled"],
		transitions: [
			"scheduled->open when startsAt is reached",
			"scheduled->cancelled when an operator withdraws it before startsAt",
			"open->closed when endsAt is reached or an operator ends it early",
		],
		store: "postgres:operations_maintenance_windows",
		derived: [],
		idempotencyKey: "host + startsAt + reason",
		events: ["operations.maintenance.scheduled", "operations.maintenance.opened", "operations.maintenance.closed"],
		authz: "Only an operator schedules, cancels or ends a window; duration is capped and objectives must be listed, never all by default; every surface reads.",
		degradation: "The notifier caches the open window; if the store is unreachable and no cache is valid it alerts as today.",
		acceptance: [
			"Given an open window listing an objective, when it breaches, then the transition is held on the window and no webhook is sent.",
			"Given a condition still breached when the window closes, when the sweep runs, then exactly one alert is raised for it.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-07",
		surface: "operations",
		name: "Alert Acknowledgement and Escalation",
		problem: "A sustained breach is announced once with no acknowledgement and a failed webhook is never retried, so an alert nobody saw or a receiver outage stays silent until the condition clears.",
		types: ["OperationalAlert", "AlertDelivery"],
		states: ["firing", "acknowledged", "escalated", "resolved"],
		transitions: [
			"firing->acknowledged when an operator acknowledges it",
			"firing->escalated when nextEscalationAt has passed with no acknowledgement",
			"escalated->acknowledged when an operator acknowledges it",
			"firing->resolved when a recovered slo.transition event for the objective is on the ledger",
			"acknowledged->resolved when a recovered slo.transition event for the objective is on the ledger",
			"escalated->resolved when a recovered slo.transition event for the objective is on the ledger",
		],
		store: "postgres:operations_alerts",
		derived: [],
		idempotencyKey: "objective + sourceEventId",
		events: ["operations.alert.opened", "operations.alert.acknowledged", "operations.alert.escalated", "operations.alert.resolved"],
		authz: "The server opens, escalates and resolves alerts from ledger events; only an operator acknowledges.",
		degradation: "A failed webhook is recorded as a failed delivery and retried with backoff up to a bound, and the next escalation also writes the operator inbox; delivery is at least once with the transition id, and resumes from stored times after a restart.",
		acceptance: [
			"Given an unacknowledged breach, when the escalation time passes, then one further delivery is attempted and the level rises by one.",
			"Given a receiver that fails twice then answers 200, when retries run, then the alert holds three delivery records ending in sent.",
			"Given an acknowledgement racing the escalation sweep, when both act, then one wins the compare-and-swap and no delivery follows the acknowledgement.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-08",
		surface: "operations",
		name: "Unit Failure Incident Tracking",
		when: ["a service crashed or keeps failing"],
		problem: "Failure alerting is one example drop-in for the server, and a failed backup, anchor or sync unit produces nothing that stays open until someone resolves it.",
		types: ["UnitFailureIncident"],
		states: ["open", "recovering", "resolved", "accepted"],
		transitions: [
			"open->recovering when the doctor or a job report shows the unit succeeded after the last alert event",
			"recovering->open when a new alert event for the same unit arrives",
			"recovering->resolved when a second later successful run is observed",
			"open->accepted when an operator records a resolution",
			"resolved->open when a new alert event for the same unit arrives",
			"accepted->open when an alert event with a different result arrives",
		],
		store: "postgres:operations_unit_incidents",
		derived: [],
		idempotencyKey: "host + unit",
		events: ["operations.incident.opened", "operations.incident.recovering", "operations.incident.resolved"],
		authz: "The server opens incidents from substrate-alert warning events and counts repeats; only an operator accepts one; the repository ships OnFailure drop-ins that run substrate-alert@ for every substrate unit.",
		degradation: "If the alert cannot post because substrate is down, the doctor's next run reports the unit's failed Result and the incident opens from that event.",
		acceptance: [
			"Given a nightly backup unit that exits non-zero, when its alert event arrives, then one open incident names the unit and result.",
			"Given the same failure repeating, when the alerts arrive, then occurrences rises and no second incident is created.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-09",
		surface: "operations",
		name: "Scheduled Job Freshness Contract",
		problem: "The doctor expects only a handful of the repository's timers, so a backup, archive, sync or drill timer can stop firing or fail every run with no overdue signal.",
		types: ["ScheduledJobContract"],
		states: ["unobserved", "fresh", "overdue", "failing", "paused"],
		transitions: [
			"unobserved->fresh when a reported run succeeded within the period plus grace",
			"unobserved->failing when the first reported run has a non-success result",
			"fresh->overdue when now exceeds lastSucceededAt plus period plus grace",
			"fresh->failing when the latest run has a non-success result",
			"overdue->fresh when a newer successful run is reported",
			"failing->fresh when a newer successful run is reported",
			"fresh->paused when an operator pauses the contract with a reason",
			"overdue->paused when an operator pauses the contract with a reason",
			"paused->unobserved when an operator resumes it",
		],
		store: "postgres:operations_job_contracts",
		derived: ["greptime:substrate_job_age"],
		idempotencyKey: "host + timer",
		events: ["operations.job.registered", "operations.job.overdue", "operations.job.failing", "operations.job.recovered"],
		authz: "The doctor on a host, as the substrate surface, registers contracts from the timer files and reports LastTrigger and Result; only an operator pauses one.",
		degradation: "With no report the sweep still ages stored contracts, so a silent host or a stopped doctor turns them overdue rather than leaving them fresh.",
		acceptance: [
			"Given an enabled offbox backup timer that has not succeeded for two days, when the sweep runs, then its contract is overdue.",
			"Given a timer in the repository that is not installed, when the doctor reports, then it stays unobserved and is listed, not counted fresh.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-10",
		surface: "operations",
		name: "Installed Unit Reconciliation",
		problem: "Deploys never copy unit files and preflight compares only the server unit and slice, so every other installed timer and job unit can lag the release unnoticed.",
		types: ["UnitReconciliation", "UnitFileDigest"],
		states: ["matched", "drifted", "missing", "accepted"],
		transitions: [
			"matched->drifted when an installed file digest differs from the running release's copy",
			"matched->missing when a release unit has no installed file",
			"missing->matched when the installed digests equal the release digests",
			"drifted->matched when the installed digests equal the release digests",
			"drifted->accepted when an operator records why the host differs",
			"accepted->drifted when either digest changes from the accepted pair",
			"missing->accepted when an operator records that the unit is not wanted on this host",
		],
		store: "postgres:operations_unit_reconciliations",
		derived: [],
		idempotencyKey: "host + unit",
		events: ["operations.unit.drifted", "operations.unit.missing", "operations.unit.matched", "operations.unit.accepted"],
		authz: "The substrate surface on the host reports digests only, never file contents or environment values; only an operator accepts a difference; nothing is installed or reloaded.",
		degradation: "An unreadable unit directory reports unknown and leaves the last verdict with its timestamp instead of marking the unit matched.",
		acceptance: [
			"Given a release that changes the anchor service while the installed copy is older, when digests are reported after deploy, then that unit is drifted.",
			"Given an accepted local drop-in, when the release's unit changes, then the acceptance lapses and the unit is drifted again.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-11",
		surface: "operations",
		name: "Scheduled HTIL Overdue Escalation",
		problem: "Overdue human-in-the-loop questions are escalated or expired only when an operator calls htil_sweep by hand, so a blocking question can pass its deadline indefinitely.",
		types: ["HtilSweepRun", "HtilSweepEffect"],
		states: ["due", "sweeping", "completed", "failed"],
		transitions: [
			"due->sweeping when the sweep interval has passed and no run holds the current window",
			"sweeping->completed when the bus has escalated or expired every open question past its due time and the effects are stored",
			"sweeping->failed when the bus cannot be read or written",
			"sweeping->due when the run stops heartbeating",
			"failed->sweeping when the retry delay has passed",
			"completed->due when the next interval begins",
		],
		store: "postgres:operations_htil_sweeps",
		derived: [],
		idempotencyKey: "sweep window start",
		events: ["operations.htil.swept", "operations.htil.expired", "operations.htil.failed"],
		authz: "Only the server schedules runs, under the existing escalation flag; an operator may force one; no default answer is ever applied.",
		degradation: "With the index unreachable the run is failed, no question changes and the manual tool still works.",
		acceptance: [
			"Given a blocking question past its due time and nobody calling htil_sweep, when the interval passes, then it is escalated one step.",
			"Given a manual sweep racing a scheduled one, when both run in one window, then each question is escalated once.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-12",
		surface: "operations",
		name: "Off-Box Copy Custody",
		problem: "An off-box blob's checksum is compared once at upload and only printed, so later loss, truncation or a silently missed night on the backup host goes unseen.",
		types: ["BackupGeneration"],
		states: ["uploaded", "verified", "missing", "corrupt", "retired"],
		transitions: [
			"uploaded->verified when a remote listing and sha256 match the recorded digest",
			"verified->missing when the blob is absent from the remote listing and retention did not prune it",
			"verified->corrupt when the remote sha256 differs from the recorded digest",
			"uploaded->corrupt when the remote sha256 differs from the recorded digest",
			"uploaded->missing when the blob is absent from the remote listing",
			"missing->verified when a later listing finds it with the recorded digest",
			"verified->retired when the nightly retention plan pruned it",
		],
		store: "postgres:operations_backup_generations",
		derived: ["greptime:substrate_backup_age"],
		idempotencyKey: "remoteHost + blob",
		events: ["operations.backup.uploaded", "operations.backup.verified", "operations.backup.missing", "operations.backup.corrupt"],
		authz: "The substrate surface running the backup job records names, digests and sizes, never keys; only an operator retires a missing or corrupt generation.",
		degradation: "An unreachable backup host leaves states unchanged with a stale lastVerifiedAt, and the age of the newest verified generation keeps rising and alerts.",
		acceptance: [
			"Given a verified blob deleted on the backup host, when the next verification runs, then it is missing and a warning is emitted.",
			"Given a retention prune of an old blob, when verification runs, then it is retired rather than missing.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-13",
		surface: "operations",
		name: "Fetched Blob Restore Proof",
		problem: "The monthly drill restores a database it seeds itself and never fetches the off-box copy, so no run proves that the real backup can be restored.",
		types: ["RestoreProof"],
		states: ["requested", "fetched", "restored", "proven", "failed"],
		transitions: [
			"requested->fetched when the downloaded bytes' sha256 equals the generation record",
			"requested->failed when the fetch fails or the digest differs",
			"fetched->restored when unseal, archive verification and restore into a loopback scratch database succeed",
			"fetched->failed when unseal, verification or restore fails",
			"restored->proven when restored row counts equal the manifest for every table",
			"restored->failed when any table count differs",
		],
		store: "postgres:operations_restore_proofs",
		derived: [],
		idempotencyKey: "blob + requested month",
		events: ["operations.restore.requested", "operations.restore.proven", "operations.restore.failed"],
		authz: "The substrate surface running the drill reports each step for a generation that is verified; restore targets must be loopback scratch databases; any surface reads the proof.",
		degradation: "When the backup host or scratch Postgres is down the proof fails with that reason and the previous proven record keeps its own age; production is never a target.",
		acceptance: [
			"Given the newest verified generation, when the drill fetches and restores it, then the proof is proven with per-table counts and a duration.",
			"Given one flipped byte in the fetched blob, when the digest is compared, then the proof fails before unsealing.",
		],
		dependsOn: ["CF-OPERATIONS-12"],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-14",
		surface: "operations",
		name: "Backup Coverage Register",
		problem: "The index archive covers a fixed list of tables, so authoritative tables added since, including approval and session state, are silently left out of backups.",
		types: ["BackupCoverageEntry"],
		states: ["uncovered", "covered", "excluded", "lapsed"],
		transitions: [
			"uncovered->covered when the dataset is in the archive table list or a verified generation manifest names it",
			"uncovered->excluded when an operator records a reason and a review date",
			"covered->uncovered when the newest verified manifest no longer names the dataset",
			"excluded->lapsed when reviewBy has passed",
			"lapsed->excluded when an operator renews the reason and date",
			"lapsed->covered when a verified generation manifest names the dataset",
		],
		store: "postgres:operations_backup_coverage",
		derived: [],
		idempotencyKey: "store + dataset",
		events: ["operations.coverage.uncovered", "operations.coverage.covered", "operations.coverage.excluded", "operations.coverage.lapsed"],
		authz: "The server derives entries from the database catalogue and archive manifests; only an operator excludes a dataset.",
		degradation: "If the catalogue cannot be read the register keeps its last entries and reports their age; it never infers coverage.",
		acceptance: [
			"Given a new table created by a migration and absent from the archive list, when the sweep runs, then it is uncovered.",
			"Given an exclusion past its review date, when the sweep runs, then it is lapsed and listed as a gap.",
		],
		dependsOn: ["CF-OPERATIONS-12"],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-15",
		surface: "operations",
		name: "Recovery Objective Tracking",
		problem: "No recovery point or recovery time objective is declared or measured, so how much data a host loss costs and how long recovery takes are unknown.",
		types: ["RecoveryObjective"],
		states: ["unmeasured", "met", "breached", "retired"],
		transitions: [
			"unmeasured->met when a verified generation age is within rpoSeconds and a proven restore duration is within rtoSeconds",
			"unmeasured->breached when a measured age or restore duration exceeds its objective",
			"met->breached when the newest verified copy ages past rpoSeconds or a restore proof exceeds rtoSeconds or fails",
			"breached->met when a newer verified generation and proven restore are both within objective",
			"met->retired when an operator retires the dataset",
			"breached->retired when an operator retires the dataset",
			"unmeasured->retired when an operator retires the dataset",
		],
		store: "postgres:operations_recovery_objectives",
		derived: ["greptime:substrate_recovery"],
		idempotencyKey: "dataset",
		events: ["operations.recovery.declared", "operations.recovery.met", "operations.recovery.breached"],
		authz: "Only an operator declares, changes or retires objectives; measurements come from generation and restore proof records, never from a caller.",
		degradation: "Missing measurements leave unmeasured or let age grow into breached; they never produce met.",
		acceptance: [
			"Given a 24 hour recovery point objective and a newest verified copy 30 hours old, when the sweep runs, then it is breached.",
			"Given a fresh copy but no restore proof ever, when evaluated, then it stays unmeasured.",
		],
		dependsOn: ["CF-OPERATIONS-12", "CF-OPERATIONS-13"],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OPERATIONS-16",
		surface: "operations",
		name: "Disk Reclaim Work Order",
		problem: "When free disk falls below the floor the doctor only names candidates and the operator reclaims by hand, leaving no approved list, no recheck and no measured result.",
		types: ["DiskReclaimOrder", "ReclaimStep"],
		states: ["proposed", "approved", "executed", "verified", "rejected", "ineffective"],
		transitions: [
			"proposed->approved when an operator approves the listed steps",
			"proposed->rejected when an operator declines or the host's newer doctor measurement shows free space above the floor",
			"approved->executed when the host reports each approved target removed or skipped",
			"approved->rejected when the approval expires before execution",
			"executed->verified when the host's doctor run after execution measures free space above the floor",
			"executed->ineffective when the host's doctor run after execution measures free space still below the floor",
		],
		store: "postgres:operations_disk_reclaim_orders",
		derived: [],
		idempotencyKey: "host + doctor report event id",
		events: ["operations.disk.proposed", "operations.disk.approved", "operations.disk.executed", "operations.disk.verified", "operations.disk.ineffective"],
		authz: "The server proposes from doctor disk drift; the doctor run reports its free-space measurement for an open order, since drift warnings alone never report recovery; only an operator approves; the host runs only approved targets and refuses audit segments, Docker volumes and release trees in use.",
		degradation: "With substrate unreachable the runbook's manual steps still apply and no step runs without a stored approval.",
		acceptance: [
			"Given a release tree that became a process working directory after approval, when execution runs, then it is skipped and reported.",
			"Given two doctor reports of the same shortage, when both are observed, then one order is open.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "built",
	},
] as const satisfies readonly FeatureSpec<OperationsTypes>[];
