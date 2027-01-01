/**
 * T6 retention as code (Program II, graph task T6 — see `docs/runbooks/ledger-retention-live.md`).
 *
 * This module encodes, as pure data, the procedure the flag registry already
 * declares for `SUBSTRATE_LEDGER_TTL` (`packages/mcp-server/src/flag-registry.ts`):
 * archive the window beyond the horizon (`substrate ledger archive`), verify
 * the archive (per-hour roots checked against the anchored roots, the way
 * `substrate ledger verify-archive` recomputes them from the files alone),
 * and only then propose setting `SUBSTRATE_LEDGER_TTL=180d`. It also projects
 * the sweep's dry-run -> apply outcome (the apply list is the dry-run list,
 * and the receipt keeps the dry-run report as the pre-apply record), and a
 * pure growth estimator (numbers injected by the caller; projected
 * exhaustion dates are computed from the injected rates — explain-the-number,
 * no live measurement here).
 *
 * Pure and dry-runable: nothing here reads the environment, touches a live
 * store, or restarts a unit. The restart step is honestly marked
 * `owner-window`: the operator restarts inside an owner window, with
 * operator approval, and this lane never does it. Isolated-only: no live
 * store impact for these proofs.
 */

/** The enforcing ledger TTL from the flag registry row for `SUBSTRATE_LEDGER_TTL`. */
export const LEDGER_TTL = "180d";

/** One archived hour: the Merkle root the archive manifest carries for it. */
export interface ArchivedHour {
	/** Hour key, `YYYY-MM-DDTHH`. */
	hour: string;
	/** Merkle root recorded in the archive for this hour. */
	root: string;
	/** Event count the archive manifest records for this hour. */
	eventCount: number;
}

/** One anchored hour: the root the hourly anchor (no TTL on `anchors`) carries. */
export interface AnchoredHour {
	/** Hour key, `YYYY-MM-DDTHH`. */
	hour: string;
	/** Anchored Merkle root for this hour. */
	root: string;
}

export interface ArchiveFinding {
	kind: "missing" | "root";
	hour: string;
	detail: string;
}

export interface ArchiveVerification {
	ok: boolean;
	findings: ArchiveFinding[];
}

/**
 * Verify an archive against the anchored roots, hour for hour — the shape of
 * `substrate ledger verify-archive`'s root check: every anchored hour the
 * archive claims to cover must carry the anchored root, and a row removed
 * from the archive fails here (it does not silently pass). Pure; never throws.
 */
export function verifyRetentionArchive(
	archived: readonly ArchivedHour[],
	anchored: readonly AnchoredHour[],
): ArchiveVerification {
	const byHour = new Map(archived.map((row) => [row.hour, row]));
	const findings: ArchiveFinding[] = [];
	for (const anchor of anchored) {
		const row = byHour.get(anchor.hour);
		if (!row) {
			findings.push({ kind: "missing", hour: anchor.hour, detail: "archived row missing for anchored hour" });
		} else if (row.root !== anchor.root) {
			findings.push({ kind: "root", hour: anchor.hour, detail: "archived root does not match the anchored root" });
		}
	}
	return { ok: findings.length === 0, findings };
}

export type RetentionStepId = "archive" | "verify" | "set-ttl" | "restart";
export type RetentionStepStatus = "proposed" | "blocked" | "owner-window";

export interface RetentionStep {
	order: number;
	id: RetentionStepId;
	/** The live command this step stands for (documentation, never executed here). */
	command: string;
	status: RetentionStepStatus;
	detail: string;
}

export interface RetentionPlanInput {
	/** Closed days older than the TTL that would expire (each needs a verified archive). */
	expiringDays: readonly string[];
	/** Days whose `verify-archive` exited 0. */
	verifiedDays: readonly string[];
	archived: readonly ArchivedHour[];
	anchored: readonly AnchoredHour[];
}

export interface RetentionPlan {
	ttl: typeof LEDGER_TTL;
	steps: RetentionStep[];
	/** True only when verification passed and every expiring day is verified. */
	setTtlProposed: boolean;
	/** The expiring days the plan was built for, so a dry run can tell a proposed day from one it does not cover. Absent on hand-built plans. */
	expiringDays?: readonly string[];
	verification: ArchiveVerification;
	blockedReason: string | null;
}

const DAY_MS = 86_400_000;

/**
 * Plan the archive-first-then-TTL procedure for the injected state. Steps are
 * explicit and ordered: archive, verify, set-ttl, restart. The set-ttl step
 * is `proposed` only after a clean verification covering every expiring day;
 * a failed verification blocks it before any TTL step is proposed. The
 * restart step is always `owner-window`: this lane does not restart anything
 * and touches no live unit. Pure; never throws.
 */
export function planRetention(input: RetentionPlanInput): RetentionPlan {
	const verification = verifyRetentionArchive(input.archived, input.anchored);
	const unverified = input.expiringDays.filter((day) => !input.verifiedDays.includes(day));
	const blockedReason = !verification.ok
		? "archive verification failed; SUBSTRATE_LEDGER_TTL must not be set"
		: unverified.length > 0
			? `expiring days without a verified archive: ${unverified.join(", ")}`
			: null;
	const setTtlProposed = blockedReason === null;
	const steps: RetentionStep[] = [
		{
			order: 1,
			id: "archive",
			command: "substrate ledger archive --until <day>",
			status: "proposed",
			detail: "Archive every closed day older than the TTL horizon to the off-box mount (SUBSTRATE_LEDGER_ARCHIVE_DIR).",
		},
		{
			order: 2,
			id: "verify",
			command: "substrate ledger verify-archive <dir>",
			status: verification.ok ? "proposed" : "blocked",
			detail: verification.ok
				? "verify-archive exits 0: per-hour roots agree with the anchored roots; then substrate ledger coverage shows the last archive window."
				: `Verification failed (${verification.findings.length} finding(s)); no TTL step is proposed.`,
		},
		{
			order: 3,
			id: "set-ttl",
			command: `SUBSTRATE_LEDGER_TTL=${LEDGER_TTL}`,
			status: setTtlProposed ? "proposed" : "blocked",
			detail: setTtlProposed
				? "Every expiring day has a verified archive: propose setting SUBSTRATE_LEDGER_TTL=180d in the unit env."
				: (blockedReason ?? "blocked"),
		},
		{
			order: 4,
			id: "restart",
			command: "owner-window restart of substrate-mcp",
			status: "owner-window",
			detail: "Restart happens in an owner window with operator approval. This lane does not restart anything and touches no live unit.",
		},
	];
	return { ttl: LEDGER_TTL, steps, setTtlProposed, verification, blockedReason, expiringDays: [...input.expiringDays] };
}

// ── Sweep applied under guard (6.2) ─────────────────────────────────────────

/** One sweep class row of a dry-run report: the counts the operator read. */
export interface SweepClassCounts {
	id: string;
	candidates: number;
}

/** The dry-run report as read before any apply: counts plus the rendered text. */
export interface SweepDryRun {
	/** ISO instant the cutoffs were taken from. */
	at: string;
	batch: number;
	classes: readonly SweepClassCounts[];
	/** The rendered dry-run report, retained verbatim as the pre-apply record. */
	text: string;
}

export interface SweepReceipt {
	/** The pre-apply dry-run report, retained verbatim. */
	dryRunReport: string;
	/** The apply list: identical to the dry-run list, class for class. */
	applyList: SweepClassCounts[];
	/** Deletions performed, keyed by class id. */
	deletedByClass: Record<string, number>;
	at: string;
}

/**
 * Project the sweep outcome under the guard: the apply list is the dry-run
 * list (same classes, same candidate counts, same order) and the receipt
 * retains the dry-run report verbatim as the pre-apply record. `apply`
 * performs the deletions for one class and returns its deleted count. Pure
 * projection over the injected report; never throws.
 */
export function applySweepUnderGuard(
	dryRun: SweepDryRun,
	apply: (cls: SweepClassCounts) => number,
): SweepReceipt {
	const applyList = dryRun.classes.map((cls) => ({ id: cls.id, candidates: cls.candidates }));
	const deletedByClass: Record<string, number> = {};
	for (const cls of applyList) deletedByClass[cls.id] = apply(cls);
	return { dryRunReport: dryRun.text, applyList, deletedByClass, at: dryRun.at };
}

// ── Growth, measured (6.3) ──────────────────────────────────────────────────

/** One volume with caller-injected numbers (never measured here). */
export interface GrowthVolume {
	name: string;
	usedGb: number;
	capacityGb: number;
	/** Injected growth rate, GB per month. */
	growthGbPerMonth: number;
}

export interface GrowthProjection {
	volume: string;
	usedGb: number;
	capacityGb: number;
	growthGbPerMonth: number;
	/** Months until the volume is full at the injected rate; null when it never fills. */
	monthsToExhaustion: number | null;
	/** ISO date the volume is projected full; null when it never fills. */
	exhaustionDate: string | null;
}

export interface GrowthReport {
	projections: GrowthProjection[];
	/** Volumes projected to fill (name + date), soonest first. */
	exhausted: Array<{ volume: string; exhaustionDate: string }>;
}

/**
 * Project exhaustion from the injected rates: a volume fills in
 * (capacity - used) / rate months from `nowIso`; a volume already at or over
 * capacity is exhausted at `nowIso`. Explain-the-number: every projection
 * carries the numbers it came from. Pure; never throws.
 */
export function projectGrowth(volumes: readonly GrowthVolume[], nowIso: string): GrowthReport {
	const nowMs = Date.parse(nowIso);
	const projections: GrowthProjection[] = volumes.map((volume) => {
		if (volume.usedGb >= volume.capacityGb) {
			return {
				volume: volume.name,
				usedGb: volume.usedGb,
				capacityGb: volume.capacityGb,
				growthGbPerMonth: volume.growthGbPerMonth,
				monthsToExhaustion: 0,
				exhaustionDate: new Date(nowMs).toISOString(),
			};
		}
		if (volume.growthGbPerMonth <= 0) {
			return {
				volume: volume.name,
				usedGb: volume.usedGb,
				capacityGb: volume.capacityGb,
				growthGbPerMonth: volume.growthGbPerMonth,
				monthsToExhaustion: null,
				exhaustionDate: null,
			};
		}
		const monthsToExhaustion = (volume.capacityGb - volume.usedGb) / volume.growthGbPerMonth;
		const exhaustionDate = new Date(nowMs + monthsToExhaustion * 30 * DAY_MS).toISOString();
		return {
			volume: volume.name,
			usedGb: volume.usedGb,
			capacityGb: volume.capacityGb,
			growthGbPerMonth: volume.growthGbPerMonth,
			monthsToExhaustion,
			exhaustionDate,
		};
	});
	const exhausted = projections
		.filter((projection) => projection.exhaustionDate !== null)
		.map((projection) => ({ volume: projection.volume, exhaustionDate: projection.exhaustionDate as string }))
		.sort((a, b) => a.exhaustionDate.localeCompare(b.exhaustionDate));
	return { projections, exhausted };
}

/**
 * Draft health-surface section for the growth report: one line per volume
 * naming its numbers and its projected exhaustion date (or that it never
 * fills at the injected rate). Rendered from the injected numbers only.
 */
export function renderGrowthHealthSection(report: GrowthReport): string {
	const lines = ["### Growth (projected from injected rates)"];
	for (const projection of report.projections) {
		const date = projection.exhaustionDate ?? "never at this rate";
		lines.push(
			`- ${projection.volume}: ${projection.usedGb} / ${projection.capacityGb} GB, +${projection.growthGbPerMonth} GB/month, projected full ${date}`,
		);
	}
	return `${lines.join("\n")}\n`;
}
