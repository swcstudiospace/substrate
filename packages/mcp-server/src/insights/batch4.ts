/** Batch 4: eight crossovers over operations and cost data. Sources and arguments: docs/insights.md. */
import { redact } from "../redact.ts";
import { Reads } from "./reads.ts";
import type { EventFacts } from "./sources.ts";
import type { Insight, Row } from "./types.ts";

const HOUR_MS = 3_600_000;
/** The most rows one port answers. */
const WINDOW = 500;
/** The session the SLO notifier records its transitions under; those events carry no repository. */
const SLO_SESSION = "slo:notify";
/** The warehouse table that mirrors ledger events. */
const WAREHOUSE_EVENTS = "wh_events";

const ratio = (part: number, whole: number): number | null => (whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000);

/** Whole seconds from an instant to `now`, or null when the instant is absent or unreadable. */
const ageSeconds = (from: string | number | null, now: number): number | null => {
	if (from === null) return null;
	const ms = now - (typeof from === "number" ? from : Date.parse(from));
	return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 1000)) : null;
};

const ledgerGapForecast: Insight = {
	id: "ledger-gap-forecast",
	title: "Ledger anchor gap and the hours about to join it",
	sources: ["ledger jobs (operator)", "ledger events"],
	requires: "operator",
	async run(ctx, args) {
		const columns = ["newest_anchored_hour", "anchor_lag_hours", "uncovered_hours", "last_archive_day", "events_since_anchor", "unanchored_active_hours", "events_per_hour", "forecast"];
		const reads = new Reads();
		const jobs = reads.take("ledger-jobs", await ctx.sources.ledgerJobs());
		if (jobs === null) return reads.unavailable(columns);
		if (jobs.more) reads.gap("ledger-jobs", "uncovered-hours-capped");
		// The anchored hour is covered to its end; with nothing ever anchored, the whole window counts.
		const newest = jobs.newest_anchored_hour === null ? Number.NaN : Date.parse(jobs.newest_anchored_hour);
		const events = reads.take("events", await ctx.sources.events({ repo: args.repo, limit: WINDOW, ...(Number.isFinite(newest) ? { sinceMs: newest + HOUR_MS } : {}) }));
		const times = events?.map((event) => Date.parse(event.ts)).filter(Number.isFinite) ?? [];
		const activeHours = events === null ? null : new Set(times.map((ms) => Math.floor(ms / HOUR_MS))).size;
		const spanHours = Math.max(1, (ctx.now - times.reduce((oldest, ms) => Math.min(oldest, ms), ctx.now)) / HOUR_MS);
		const lagging = jobs.anchor_lag_hours === null || jobs.anchor_lag_hours > 1;
		const forecast = jobs.uncovered_hours > 0 ? (lagging ? "gap-growing" : "gap-open") : lagging && (activeHours ?? 0) > 0 ? "gap-likely" : lagging && activeHours === null ? "lagging" : "covered";
		const rows: Row[] = [
			{
				newest_anchored_hour: jobs.newest_anchored_hour,
				anchor_lag_hours: jobs.anchor_lag_hours,
				uncovered_hours: jobs.uncovered_hours,
				last_archive_day: jobs.last_archive_day,
				events_since_anchor: events === null ? null : times.length,
				unanchored_active_hours: activeHours,
				events_per_hour: events === null ? null : Math.round((times.length / spanHours) * 100) / 100,
				forecast,
			},
		];
		return reads.done(columns, rows, `${jobs.uncovered_hours} hours are uncovered; forecast: ${forecast}.`);
	},
};

const outboxVsConsumerLag: Insight = {
	id: "outbox-vs-consumer-lag",
	title: "Outbox backlog against consumer lag",
	sources: ["fabric outbox (operator)", "consumer lag"],
	requires: "operator",
	async run(ctx) {
		const columns = ["stage", "name", "surface", "programme", "state", "pending_events", "lag_seconds", "behind_outbox"];
		const reads = new Reads();
		const outbox = reads.take("outbox", await ctx.sources.outboxLag());
		const consumers = reads.take("consumer-lag", await ctx.sources.consumerLags());
		if (outbox === null && consumers === null) return reads.unavailable(columns);
		// An empty outbox has waited no time at all.
		const outboxAge = outbox === null ? null : outbox.pending === 0 ? 0 : ageSeconds(outbox.oldest_created_at, ctx.now);
		const rows: Row[] = [...(consumers ?? [])]
			.sort((a, b) => (b.lag_seconds ?? -1) - (a.lag_seconds ?? -1) || (b.lag_events ?? -1) - (a.lag_events ?? -1))
			.map((consumer) => ({
				stage: "consumer",
				name: consumer.name,
				surface: consumer.surface,
				programme: consumer.programme,
				state: consumer.state,
				pending_events: consumer.lag_events,
				lag_seconds: consumer.lag_seconds,
				behind_outbox: outboxAge === null || consumer.lag_seconds === null ? null : consumer.lag_seconds > outboxAge,
			}));
		if (outbox !== null) {
			rows.unshift({ stage: "outbox", name: "relay", surface: null, programme: null, state: outbox.relay_drained ? "drained" : "not-drained", pending_events: outbox.pending, lag_seconds: outboxAge, behind_outbox: null });
		}
		const behind = rows.filter((row) => row["behind_outbox"] === true).length;
		return reads.done(columns, rows, `Outbox holds ${outbox?.pending ?? "an unknown number of"} events; ${behind} of ${consumers?.length ?? "unknown"} consumers lag more than the outbox does.`);
	},
};

const deadLetterRootCause: Insight = {
	id: "dead-letter-root-cause",
	title: "Dead letters grouped by root cause",
	sources: ["dead letters (operator)"],
	requires: "operator",
	async run(ctx) {
		const columns = ["cause", "reason", "letters", "share", "sessions", "max_attempts", "first_dead_at", "last_dead_at"];
		const reads = new Reads();
		const letters = reads.take("dead-letters", await ctx.sources.deadLetters(WINDOW));
		if (letters === null) return reads.unavailable(columns);
		const groups = new Map<string, { cause: string; reason: string; letters: number; sessions: Set<string>; max_attempts: number; first_dead_at: string; last_dead_at: string }>();
		for (const letter of letters) {
			// Redacted before the ids are blanked: blanking first could break a secret out of its pattern.
			const reason = redact(letter.last_reason).replace(/\b(?=[0-9a-f-]*\d)[0-9a-f]{8}[0-9a-f-]*\b|\d+/gi, "#");
			const key = `${letter.cause}\u0000${reason}`;
			const group = groups.get(key) ?? { cause: letter.cause, reason, letters: 0, sessions: new Set<string>(), max_attempts: 0, first_dead_at: letter.dead_at, last_dead_at: letter.dead_at };
			group.letters += 1;
			if (letter.session_id !== null) group.sessions.add(letter.session_id);
			group.max_attempts = Math.max(group.max_attempts, letter.attempts);
			if (letter.dead_at < group.first_dead_at) group.first_dead_at = letter.dead_at;
			if (letter.dead_at > group.last_dead_at) group.last_dead_at = letter.dead_at;
			groups.set(key, group);
		}
		const rows: Row[] = [...groups.values()]
			.sort((a, b) => b.letters - a.letters || b.last_dead_at.localeCompare(a.last_dead_at))
			.map((group) => ({ ...group, sessions: group.sessions.size, share: ratio(group.letters, letters.length) }));
		return reads.done(columns, rows, `${letters.length} dead letters share ${rows.length} root causes.`);
	},
};

const planeDriftScoreboard: Insight = {
	id: "plane-drift-scoreboard",
	title: "Plane drift scoreboard",
	sources: ["plane health (operator)", "fabric outbox (operator)", "ledger jobs (operator)"],
	requires: "operator",
	async run(ctx) {
		const columns = ["plane", "status", "breaker", "last_error_age_s", "backlog", "backlog_unit"];
		const reads = new Reads();
		const planes = reads.take("planes", await ctx.sources.planes());
		if (planes === null) return reads.unavailable(columns);
		const outbox = reads.take("outbox", await ctx.sources.outboxLag());
		const jobs = reads.take("ledger-jobs", await ctx.sources.ledgerJobs());
		if (jobs?.more === true) reads.gap("ledger-jobs", "uncovered-hours-capped");
		const rows: Row[] = planes.map((plane) => ({
			plane: plane.plane,
			status: plane.ok === null ? "unconfigured" : plane.ok ? "ok" : "down",
			breaker: plane.breaker,
			last_error_age_s: ageSeconds(plane.last_error_at, ctx.now),
			backlog: null,
			backlog_unit: null,
		}));
		if (outbox !== null) rows.push({ plane: "outbox", status: outbox.pending === 0 ? "ok" : "behind", breaker: null, last_error_age_s: null, backlog: outbox.pending, backlog_unit: "events" });
		if (jobs !== null) rows.push({ plane: "anchors", status: jobs.uncovered_hours === 0 ? "ok" : "behind", breaker: null, last_error_age_s: null, backlog: jobs.uncovered_hours, backlog_unit: "uncovered hours" });
		const rank = (row: Row): number => (row["status"] === "down" ? 0 : row["status"] === "behind" ? 1 : row["status"] === "ok" ? 2 : 3);
		rows.sort((a, b) => rank(a) - rank(b) || String(a["plane"]).localeCompare(String(b["plane"])));
		return reads.done(columns, rows, `${rows.filter((row) => row["status"] === "down").length} planes down, ${rows.filter((row) => row["status"] === "behind").length} behind.`);
	},
};

const warehouseParity: Insight = {
	id: "warehouse-parity",
	title: "Warehouse rows against the ledger census",
	sources: ["warehouse coverage (operator)", "retention plan census (operator)"],
	requires: "operator",
	async run(ctx) {
		const columns = ["table", "warehouse_rows", "ledger_rows", "missing_rows", "parity", "newest_ingest_age_s"];
		const reads = new Reads();
		const warehouse = reads.take("warehouse", await ctx.sources.warehouse());
		if (warehouse === null) return reads.unavailable(columns);
		const census = reads.take("retention-plan", await ctx.sources.retentionPlan());
		const ledger = census === null ? null : census.rows.reduce((sum, row) => sum + row.total, 0);
		if (!warehouse.tables.some((table) => table.table === WAREHOUSE_EVENTS)) reads.gap("warehouse", `no-${WAREHOUSE_EVENTS}-table`);
		// Only the event table has a ledger counterpart; it is listed first.
		const rows: Row[] = [...warehouse.tables]
			.sort((a, b) => Number(b.table === WAREHOUSE_EVENTS) - Number(a.table === WAREHOUSE_EVENTS) || a.table.localeCompare(b.table))
			.map((table) => {
				const expected = table.table === WAREHOUSE_EVENTS ? ledger : null;
				return {
					table: table.table,
					warehouse_rows: table.rows,
					ledger_rows: expected,
					missing_rows: expected === null ? null : expected - table.rows,
					parity: expected === null ? null : ratio(table.rows, expected),
					newest_ingest_age_s: ageSeconds(table.newest_ingested_at, ctx.now),
				};
			});
		const events = warehouse.tables.find((table) => table.table === WAREHOUSE_EVENTS);
		return reads.done(columns, rows, `Warehouse holds ${events?.rows ?? "no"} event rows against ${ledger ?? "an unknown number of"} in the ledger.`);
	},
};

const scaleSuggestionSloEvidence: Insight = {
	id: "scale-suggestion-slo-evidence",
	title: "Scale suggestion with SLO evidence",
	sources: ["Railway scale suggestion (operator)", "SLO burn forecast"],
	requires: "operator",
	async run(ctx, args) {
		const columns = ["resource", "current", "p95", "suggested", "change", "samples", "status", "slo", "hours_to_exhaustion", "evidence"];
		const reads = new Reads();
		const [environmentId, serviceId, ...rest] = args.ref?.split(":") ?? [];
		if (!environmentId || !serviceId || rest.length > 0) {
			reads.gap("ref", "pass-ref-as-<environment_id>:<service_id>");
			return reads.unavailable(columns);
		}
		const scale = reads.take("scale-suggestion", await ctx.sources.scaleSuggestion(environmentId, serviceId));
		if (scale === null) return reads.unavailable(columns);
		const forecast = reads.take("slo-burn", await ctx.sources.sloBurn());
		if (forecast?.state === "unknown") reads.gap("slo-burn", forecast.reason);
		const slo = forecast?.state === "derived" ? forecast.verdict : null;
		const rows: Row[] = (["vCPUs", "memoryGB"] as const).map((resource) => {
			const current = scale.current[resource];
			const suggested = scale.suggested?.[resource] ?? null;
			const change = current === null || suggested === null ? null : Math.round((suggested - current) * 100) / 100;
			const pressed = slo === "burning" || slo === "exhausted";
			const evidence = change === null || slo === null ? null : change > 0 ? (pressed ? "slo-supports-increase" : "usage-only-increase") : change < 0 ? (pressed ? "slo-argues-against-cut" : "slo-allows-cut") : pressed ? "slo-pressure-not-sizing" : "no-change";
			return {
				resource,
				current,
				p95: scale.p95[resource],
				suggested,
				change,
				samples: scale.samples,
				status: scale.status,
				slo,
				hours_to_exhaustion: forecast?.state === "derived" ? forecast.hoursToExhaustion : null,
				evidence,
			};
		});
		return reads.done(columns, rows, `Scale suggestion is ${scale.status} over ${scale.samples} samples; recall SLO is ${slo ?? "unknown"}.`);
	},
};

const incidentTimeline: Insight = {
	id: "incident-timeline",
	title: "Incident timeline",
	sources: ["warning events", "SLO transitions", "SLO burn forecast"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["at", "type", "surface", "repo", "session_id", "graph_id", "summary"];
		const reads = new Reads();
		const warnings = reads.take("warnings", await ctx.sources.events({ repo: args.repo, kind: "warning", limit: WINDOW }));
		// The notifier records no repository, so a repository filter would drop every transition.
		const transitions = reads.take("slo-transitions", await ctx.sources.events({ sessionId: SLO_SESSION, limit: WINDOW }));
		if (warnings === null && transitions === null) return reads.unavailable(columns);
		const forecast = reads.take("slo-burn", await ctx.sources.sloBurn());
		const row = (event: EventFacts): Row => ({
			at: event.ts,
			// A breach is recorded as a warning and its recovery as a note.
			type: event.session_id !== SLO_SESSION ? "warning" : event.kind === "warning" ? "slo-breach" : "slo-recovery",
			surface: event.surface,
			repo: event.repo,
			session_id: event.session_id,
			graph_id: event.graph_id,
			summary: event.summary,
		});
		// A breach is in both reads when no repository filters it out; it is listed once.
		const rows: Row[] = [...(warnings?.filter((event) => event.session_id !== SLO_SESSION) ?? []), ...(transitions?.filter((event) => event.action === "slo.transition") ?? [])].map(row).sort((a, b) => String(b["at"]).localeCompare(String(a["at"])));
		const slo = forecast === null ? "unknown" : forecast.state === "derived" ? forecast.verdict : forecast.state;
		return reads.done(columns, rows, `${rows.filter((entry) => entry["type"] === "warning").length} warnings and ${rows.filter((entry) => entry["type"] !== "warning").length} SLO transitions; recall SLO is ${slo}.`);
	},
};

const retentionWhatIf: Insight = {
	id: "retention-what-if",
	title: "What the retention windows would move",
	sources: ["retention plan (operator)"],
	requires: "operator",
	async run(ctx) {
		const columns = ["kind", "window_days", "total", "beyond_window", "moves_share", "share_of_all_moved", "oldest_age_days"];
		const reads = new Reads();
		const plan = reads.take("retention-plan", await ctx.sources.retentionPlan());
		if (plan === null) return reads.unavailable(columns);
		const total = plan.rows.reduce((sum, row) => sum + row.total, 0);
		const moved = plan.rows.reduce((sum, row) => sum + row.beyond_window, 0);
		const rows: Row[] = [...plan.rows]
			.sort((a, b) => b.beyond_window - a.beyond_window || b.total - a.total)
			.map((row) => ({ kind: row.kind, window_days: row.window_days, total: row.total, beyond_window: row.beyond_window, moves_share: row.moves_share, share_of_all_moved: ratio(row.beyond_window, total), oldest_age_days: row.oldest_age_days }));
		return reads.done(columns, rows, `${moved} of ${total} events are beyond their window; nothing was moved.`);
	},
};

export const BATCH4: readonly Insight[] = [
	ledgerGapForecast,
	outboxVsConsumerLag,
	deadLetterRootCause,
	planeDriftScoreboard,
	warehouseParity,
	scaleSuggestionSloEvidence,
	incidentTimeline,
	retentionWhatIf,
];
