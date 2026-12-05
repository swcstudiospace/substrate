/**
 * Weekly loop ops digest (S8 evidence shape): measured bars over per-night
 * `{canary, anchors, replay}` records, or their deliberate absence.
 *
 * One night is one `LoopOpsNightInput`. Each leg is either measured
 * (canary green/red, anchors present, replay clean/findings) or deliberately
 * absent (`missing` / `anchorsPresent: false`): absence is a bar, never a
 * pass. Missed anchor hours and failed nights are carried as explicit rows
 * with causes, never averaged away into a mean. The last-success age is read
 * at an injected `nowMs`, never the wall clock. Pure: no I/O.
 */

/** One night's loop canary verdict, or its deliberate absence. */
export type LoopOpsCanaryStatus = "green" | "red" | "missing";

/** One night's scheduled replay verdict, or its deliberate absence. */
export type LoopOpsReplayStatus = "clean" | "findings" | "missing";

/** One missed anchor hour and why it was missed, in one line. */
export interface LoopOpsMissedHour {
	/** The missed hour, as an ISO string (`period_start`). */
	hour: string;
	/** Why the hour was missed, in one line. */
	cause: string;
}

/** One night's ops record: the three legs, or the deliberate absence of one. */
export interface LoopOpsNightInput {
	/** The calendar date of the night, `YYYY-MM-DD`. */
	date: string;
	/** The canary verdict for the night (`loop-canary.ts`). */
	canary: LoopOpsCanaryStatus;
	/** Why the canary was red, in one line; null when green or missing. */
	canaryCause?: string | null;
	/** Whether any anchor record exists for the night. Defaults to true. */
	anchorsPresent?: boolean;
	/** The anchor hours the night missed, with causes; empty when all anchored. */
	missedHours?: ReadonlyArray<LoopOpsMissedHour>;
	/** The scheduled replay verdict for the night (`loop-replay.ts`). */
	replay: LoopOpsReplayStatus;
	/** Why the replay filed findings, in one line; null when clean or missing. */
	replayCause?: string | null;
	/** When the night's last loop success landed, epoch ms; null/undefined when unknown. */
	succeededAtMs?: number | null;
}

/** One missed anchor hour in the digest, tagged with its night. */
export interface LoopOpsMissedHourRow {
	date: string;
	hour: string;
	cause: string;
}

/** One failed night (red canary and/or replay findings) with its causes. */
export interface LoopOpsFailedNightRow {
	date: string;
	canary: LoopOpsCanaryStatus;
	canaryCause: string | null;
	replay: LoopOpsReplayStatus;
	replayCause: string | null;
}

/**
 * The digest verdict: `pass` only when at least one night was present and
 * nothing failed or went missing; `attention` when something did; `no-data`
 * when no night was present at all. A zero-night digest is `no-data`, never
 * `pass`.
 */
export type LoopOpsDigestVerdict = "pass" | "attention" | "no-data";

/** The measured bars over a set of nights. */
export interface LoopOpsDigest {
	/** Nights in the record set. */
	nightsTotal: number;
	/** Nights with at least one leg present. */
	nightsPresent: number;
	/** Nights with every leg absent. */
	nightsAbsent: number;
	canaryGreen: number;
	canaryRed: number;
	canaryMissing: number;
	replayClean: number;
	replayFindings: number;
	replayMissing: number;
	/** Every missed anchor hour, in night/input order; never averaged away. */
	missedHours: LoopOpsMissedHourRow[];
	missedHourCount: number;
	/** Every failed night (red canary and/or replay findings), in input order. */
	failedNights: LoopOpsFailedNightRow[];
	failedNightCount: number;
	/** Age of the newest success at `nowMs`, in ms; null when no success is known. */
	lastSuccessAgeMs: number | null;
	verdict: LoopOpsDigestVerdict;
}

/**
 * Compute the measured bars over `nights`, reading the last-success age at
 * `nowMs`. A night is present when any leg is measured; it is failed when the
 * canary is red or replay filed findings; missed anchor hours ride along with
 * their causes. Rows stay in input order. Pure: no I/O, no clock of its own.
 */
export function computeLoopOpsDigest(nights: ReadonlyArray<LoopOpsNightInput>, nowMs: number): LoopOpsDigest {
	let nightsPresent = 0;
	let nightsAbsent = 0;
	let canaryGreen = 0;
	let canaryRed = 0;
	let canaryMissing = 0;
	let replayClean = 0;
	let replayFindings = 0;
	let replayMissing = 0;
	const missedHours: LoopOpsMissedHourRow[] = [];
	const failedNights: LoopOpsFailedNightRow[] = [];
	let newestSuccessMs: number | null = null;

	for (const night of nights) {
		const anchorsPresent = night.anchorsPresent ?? true;
		const missed = night.missedHours ?? [];
		const present = night.canary !== "missing" || anchorsPresent || night.replay !== "missing";
		if (present) {
			nightsPresent += 1;
		} else {
			nightsAbsent += 1;
		}
		if (night.canary === "green") {
			canaryGreen += 1;
		} else if (night.canary === "red") {
			canaryRed += 1;
		} else {
			canaryMissing += 1;
		}
		if (night.replay === "clean") {
			replayClean += 1;
		} else if (night.replay === "findings") {
			replayFindings += 1;
		} else {
			replayMissing += 1;
		}
		for (const missedHour of missed) {
			missedHours.push({ date: night.date, hour: missedHour.hour, cause: missedHour.cause });
		}
		if (night.canary === "red" || night.replay === "findings") {
			failedNights.push({
				date: night.date,
				canary: night.canary,
				canaryCause: night.canaryCause ?? null,
				replay: night.replay,
				replayCause: night.replayCause ?? null,
			});
		}
		if (night.succeededAtMs !== null && night.succeededAtMs !== undefined) {
			if (newestSuccessMs === null || night.succeededAtMs > newestSuccessMs) {
				newestSuccessMs = night.succeededAtMs;
			}
		}
	}

	const lastSuccessAgeMs = newestSuccessMs === null ? null : nowMs - newestSuccessMs;
	const verdict: LoopOpsDigestVerdict =
		nightsPresent === 0 ? "no-data" : failedNights.length > 0 || missedHours.length > 0 || nightsAbsent > 0 ? "attention" : "pass";
	return {
		nightsTotal: nights.length,
		nightsPresent,
		nightsAbsent,
		canaryGreen,
		canaryRed,
		canaryMissing,
		replayClean,
		replayFindings,
		replayMissing,
		missedHours,
		missedHourCount: missedHours.length,
		failedNights,
		failedNightCount: failedNights.length,
		lastSuccessAgeMs,
		verdict,
	};
}

/**
 * The S8 SUMMARY table for one digest: one row per measured bar, then the
 * missed-hour and failed-night rows with causes, so a reader asked whether
 * the week carries a missed hour or a failed night finds the answer in the
 * table. A zero-night digest renders explicit zeros and `no-data`, never a
 * pass. Pure: no I/O.
 */
export function renderLoopOpsSummary(digest: LoopOpsDigest): string {
	const lines: string[] = [
		"## Weekly loop ops digest",
		"",
		"| bar | value |",
		"| --- | --- |",
		`| nights present | ${digest.nightsPresent} / ${digest.nightsTotal} |`,
		`| nights absent | ${digest.nightsAbsent} |`,
		`| canary green/red/missing | ${digest.canaryGreen}/${digest.canaryRed}/${digest.canaryMissing} |`,
		`| replay clean/findings/missing | ${digest.replayClean}/${digest.replayFindings}/${digest.replayMissing} |`,
		`| missed anchor hours | ${digest.missedHourCount} |`,
		`| failed nights | ${digest.failedNightCount} |`,
		`| last success age (ms) | ${digest.lastSuccessAgeMs === null ? "unknown" : digest.lastSuccessAgeMs} |`,
		`| verdict | ${digest.verdict} |`,
		"",
		"### Missed anchor hours",
		"",
		"| date | hour | cause |",
		"| --- | --- | --- |",
	];
	if (digest.missedHours.length === 0) {
		lines.push("| (none) | | |");
	} else {
		for (const row of digest.missedHours) {
			lines.push(`| ${row.date} | ${row.hour} | ${row.cause} |`);
		}
	}
	lines.push("", "### Failed nights", "", "| date | canary | canary cause | replay | replay cause |", "| --- | --- | --- | --- | --- |");
	if (digest.failedNights.length === 0) {
		lines.push("| (none) | | | | |");
	} else {
		for (const row of digest.failedNights) {
			lines.push(`| ${row.date} | ${row.canary} | ${row.canaryCause ?? ""} | ${row.replay} | ${row.replayCause ?? ""} |`);
		}
	}
	if (digest.nightsPresent === 0) {
		lines.push("", "no nights recorded — zero-night digest, not a pass");
	}
	return `${lines.join("\n")}\n`;
}

/**
 * The install command set for the staged nightly units, as documented text.
 * Nothing here is executed by this module: live install and the first week
 * are an operator window (HITL).
 */
export const LOOP_OPS_INSTALL_COMMANDS: readonly string[] = [
	"install -m 0644 infra/vps/substrate-replay.service /etc/systemd/system/substrate-replay.service",
	"install -m 0644 infra/vps/substrate-replay.timer /etc/systemd/system/substrate-replay.timer",
	"install -d -m 0755 /etc/systemd/system/substrate-replay.service.d",
	"install -m 0644 infra/vps/substrate-replay.service.d/30-sandbox.conf.example /etc/systemd/system/substrate-replay.service.d/30-sandbox.conf",
	"systemctl daemon-reload",
	"systemctl enable --now substrate-replay.timer",
];

/**
 * Current install state, from a read-only check of this host: no
 * substrate-canary, substrate-anchor or substrate-replay timer is installed.
 * Stated as observed evidence, not as a live probe — re-check before the
 * operator window.
 */
export const LOOP_OPS_INSTALL_STATE =
	"read-only check (this host): substrate-canary, substrate-anchor and substrate-replay timers not installed; staged units declared, not installed";

/** The install note appended to the digest output: commands and state, never executed. */
export function renderLoopOpsInstallNote(): string {
	return ["### Install (documented, not executed)", "", `\`${LOOP_OPS_INSTALL_STATE}\``, "", "```sh", ...LOOP_OPS_INSTALL_COMMANDS, "```", ""].join("\n");
}

/** The full digest output: the S8 SUMMARY table plus the install note. */
export function renderLoopOpsDigest(digest: LoopOpsDigest): string {
	return `${renderLoopOpsSummary(digest)}\n${renderLoopOpsInstallNote()}`;
}
