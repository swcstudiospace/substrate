/** Batch 5: seven crossovers over governance and platform data. Sources and arguments: docs/insights.md. */
import { Reads } from "./reads.ts";
import type { EventFacts, FlagFacts, PlaneFacts } from "./sources.ts";
import type { Insight, Row } from "./types.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** How far back usage and adoption are counted. */
const USAGE_DAYS = 30;
/** How far back a collector is looked for, and how long without an event before it counts as quiet. */
const COLLECTOR_DAYS = 7;
const QUIET_MS = DAY_MS;
const CANARY_DAYS = 90;

const ratio = (part: number, whole: number): number | null => (whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000);

interface Usage {
	events: number;
	sessions: Set<string>;
	repos: Set<string>;
	days: Set<string>;
	tools: Map<string, number>;
	tool_calls: number;
	first_ts: string;
	last_ts: string;
}

function usageBySurface(events: readonly EventFacts[]): Map<string, Usage> {
	const usage = new Map<string, Usage>();
	for (const event of events) {
		let seen = usage.get(event.surface);
		if (seen === undefined) {
			seen = { events: 0, sessions: new Set(), repos: new Set(), days: new Set(), tools: new Map(), tool_calls: 0, first_ts: event.ts, last_ts: event.ts };
			usage.set(event.surface, seen);
		}
		seen.events += 1;
		if (event.session_id !== null) seen.sessions.add(event.session_id);
		if (event.repo !== null) seen.repos.add(event.repo);
		seen.days.add(event.ts.slice(0, 10));
		if (event.tool !== null) {
			seen.tool_calls += 1;
			seen.tools.set(event.tool, (seen.tools.get(event.tool) ?? 0) + 1);
		}
		if (event.ts < seen.first_ts) seen.first_ts = event.ts;
		if (event.ts > seen.last_ts) seen.last_ts = event.ts;
	}
	return usage;
}

const auditDenialHotspots: Insight = {
	id: "audit-denial-hotspots",
	title: "Where the access gates refuse most",
	sources: ["repository-scope refusals (operator)", "memory-scope refusals (operator)"],
	requires: "operator",
	async run(ctx) {
		const columns = ["gate", "dimension", "name", "count", "share"];
		const reads = new Reads();
		const denials = reads.take("denials", await ctx.sources.denials());
		if (denials === null) return reads.unavailable(columns);
		const totals = new Map<string, number>();
		let refusals = 0;
		for (const denial of denials) {
			const key = `${denial.gate}\u0000${denial.dimension}`;
			totals.set(key, (totals.get(key) ?? 0) + denial.count);
			// Each refusal is tallied once by reason and once by route.
			if (denial.dimension === "reason") refusals += denial.count;
		}
		const rows: Row[] = [...denials]
			.sort((a, b) => b.count - a.count)
			.map(({ gate, dimension, name, count }) => ({ gate, dimension, name, count, share: ratio(count, totals.get(`${gate}\u0000${dimension}`) ?? 0) }));
		return reads.done(columns, rows, refusals === 0 ? "No refusals counted since the server started." : `${refusals} refusals since the server started.`);
	},
};

const tokenInventoryVsUsage: Insight = {
	id: "token-inventory-vs-usage",
	title: "Tokens issued per surface against what each surface does",
	sources: ["token inventory (operator)", "ledger events"],
	requires: "operator",
	async run(ctx, args) {
		const columns = ["surface", "tokens", "operator_tokens", "events", "sessions", "last_event_at", "unused"];
		const reads = new Reads();
		const inventory = reads.take("token-inventory", await ctx.sources.tokenInventory());
		if (inventory === null) return reads.unavailable(columns);
		const loaded = await ctx.sources.events({ repo: args.repo, sinceMs: ctx.now - USAGE_DAYS * DAY_MS });
		const events = reads.take("events", loaded);
		const usage = events === null ? null : usageBySurface(events);
		// In a cut window a surface with no event may only be older than the window.
		const complete = loaded.ok && loaded.partial === undefined;
		const held = new Map(inventory.map((entry) => [entry.surface, entry]));
		const rows: Row[] = [...new Set([...held.keys(), ...(usage?.keys() ?? [])])].map((surface) => {
			const tokens = held.get(surface)?.tokens ?? 0;
			const seen = usage?.get(surface);
			return {
				surface,
				tokens,
				operator_tokens: held.get(surface)?.operator_tokens ?? 0,
				events: usage === null ? null : (seen?.events ?? 0),
				sessions: usage === null ? null : (seen?.sessions.size ?? 0),
				last_event_at: seen?.last_ts ?? null,
				unused: seen !== undefined ? false : complete ? tokens > 0 : null,
			};
		});
		rows.sort((a, b) => Number(b["unused"] === true) - Number(a["unused"] === true) || Number(b["operator_tokens"]) - Number(a["operator_tokens"]) || String(a["surface"]).localeCompare(String(b["surface"])));
		const unused = rows.filter((row) => row["unused"] === true).length;
		const summary = rows.length === 0 ? "No tokens are configured and no events were recorded." : events === null ? `${inventory.length} surfaces hold tokens; usage is unknown.` : `${unused} of ${inventory.length} surfaces with tokens wrote no event${args.repo === undefined ? "" : ` in ${args.repo}`} in ${USAGE_DAYS} days.`;
		return reads.done(columns, rows, summary);
	},
};

const surfaceAdoptionMap: Insight = {
	id: "surface-adoption-map",
	title: "Which surfaces use the substrate, and how",
	sources: ["ledger events"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["surface", "events", "share", "sessions", "active_days", "repos", "tool_calls", "distinct_tools", "top_tool", "first_event_at", "last_event_at"];
		const reads = new Reads();
		const events = reads.take("events", await ctx.sources.events({ repo: args.repo, sinceMs: ctx.now - USAGE_DAYS * DAY_MS }));
		if (events === null) return reads.unavailable(columns);
		const rows: Row[] = [...usageBySurface(events)]
			.sort((a, b) => b[1].events - a[1].events)
			.map(([surface, seen]) => ({
				surface,
				events: seen.events,
				share: ratio(seen.events, events.length),
				sessions: seen.sessions.size,
				active_days: seen.days.size,
				repos: seen.repos.size,
				tool_calls: seen.tool_calls,
				distinct_tools: seen.tools.size,
				top_tool: [...seen.tools].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
				first_event_at: seen.first_ts,
				last_event_at: seen.last_ts,
			}));
		return reads.done(columns, rows, rows.length === 0 ? `No events in the last ${USAGE_DAYS} days.` : `${rows.length} surfaces wrote ${events.length} events in the last ${USAGE_DAYS} days.`);
	},
};

const collectorGapDetector: Insight = {
	id: "collector-gap-detector",
	title: "Surfaces that are active but not reporting",
	sources: ["ledger events", "presence"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["surface", "status", "present", "events", "last_event_at", "silent_h"];
		const reads = new Reads();
		const loaded = await ctx.sources.events({ repo: args.repo, sinceMs: ctx.now - COLLECTOR_DAYS * DAY_MS });
		const events = reads.take("events", loaded);
		if (events === null) return reads.unavailable(columns);
		const holders = reads.take("presence", await ctx.sources.presence());
		const present = holders === null ? null : new Set(holders.map((holder) => holder.surface));
		const usage = usageBySurface(events);
		const oldest = events.reduce<number>((least, event) => Math.min(least, Date.parse(event.ts)), ctx.now);
		// A cut window says nothing about a surface's events older than the oldest one loaded.
		const covered = !loaded.ok || loaded.partial === undefined || ctx.now - oldest >= QUIET_MS;
		const rows: Row[] = [...new Set([...usage.keys(), ...(present ?? [])])].map((surface) => {
			const seen = usage.get(surface);
			const silent = seen === undefined ? null : ctx.now - Date.parse(seen.last_ts);
			const here = present?.has(surface) ?? null;
			const quiet = silent === null ? (covered ? "present-silent" : "unseen-in-window") : silent >= QUIET_MS ? (here === true ? "present-silent" : "quiet") : "reporting";
			return {
				surface,
				status: quiet,
				present: here,
				events: seen?.events ?? 0,
				last_event_at: seen?.last_ts ?? null,
				silent_h: silent === null ? null : Math.round(silent / HOUR_MS),
			};
		});
		const rank: Readonly<Record<string, number>> = { "present-silent": 3, quiet: 2, "unseen-in-window": 1 };
		rows.sort((a, b) => (rank[String(b["status"])] ?? 0) - (rank[String(a["status"])] ?? 0) || Number(b["silent_h"] ?? 0) - Number(a["silent_h"] ?? 0));
		const gaps = rows.filter((row) => row["status"] === "present-silent").length;
		return reads.done(columns, rows, rows.length === 0 ? `No surface is present and none wrote an event in ${COLLECTOR_DAYS} days.` : `${gaps} of ${rows.length} surfaces are present but silent.`);
	},
};

const canaryTrendVsDeploy: Insight = {
	id: "canary-trend-vs-deploy",
	title: "Docs canary recall against deployments",
	sources: ["docs canary events", "Railway deploy events"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["at", "recall5", "change", "outcome", "deploys_since_previous", "last_deploy_at"];
		const reads = new Reads();
		const window = { repo: args.repo, sinceMs: ctx.now - CANARY_DAYS * DAY_MS };
		const canaries = reads.take("canary-events", await ctx.sources.events({ ...window, action: "docs.canary" }));
		if (canaries === null) return reads.unavailable(columns);
		const loaded = await ctx.sources.events({ ...window, action: "railway.deploy" });
		const deployEvents = reads.take("deploy-events", loaded);
		const applied = deployEvents?.filter((event) => event.outcome === "applied").map((event) => event.ts).sort() ?? null;
		// When the deploy window is cut, deploys before its oldest event are unknown.
		const knownFrom = loaded.ok && loaded.partial !== undefined ? (loaded.data.map((event) => event.ts).sort()[0] ?? null) : "";
		const rows: Row[] = [];
		let previousAt: string | null = null;
		let previousRecall: number | null = null;
		for (const canary of [...canaries].sort((a, b) => a.ts.localeCompare(b.ts))) {
			const since: string | null = previousAt;
			const between: string[] | null = applied === null || since === null || knownFrom === null || since < knownFrom ? null : applied.filter((ts) => ts > since && ts <= canary.ts);
			rows.push({
				at: canary.ts,
				recall5: canary.recall5,
				change: canary.recall5 === null || previousRecall === null ? null : Math.round((canary.recall5 - previousRecall) * 10_000) / 10_000,
				outcome: canary.outcome,
				deploys_since_previous: between?.length ?? null,
				last_deploy_at: applied?.filter((ts) => ts <= canary.ts).at(-1) ?? null,
			});
			previousAt = canary.ts;
			previousRecall = canary.recall5 ?? previousRecall;
		}
		rows.reverse();
		const dropped = rows.filter((row) => Number(row["change"]) < 0 && Number(row["deploys_since_previous"]) > 0).length;
		const summary = rows.length === 0 ? `No docs canary reports in the last ${CANARY_DAYS} days.` : applied === null ? `${rows.length} canary reports; deploys are unknown.` : `${dropped} of ${rows.length} canary reports show recall falling after a deploy.`;
		return reads.done(columns, rows, summary);
	},
};

const configDriftFlagRegistry: Insight = {
	id: "config-drift-flag-registry",
	title: "Flags set in this process, and variables with no registry row",
	sources: ["flag registry (operator)"],
	requires: "operator",
	async run(ctx) {
		const columns = ["name", "plane", "drift", "default", "read_by", "policy"];
		const reads = new Reads();
		const flags = reads.take("flags", await ctx.sources.flags());
		if (flags === null) return reads.unavailable(columns);
		const drifted = flags.filter((flag) => !flag.registered || flag.set);
		drifted.sort((a, b) => Number(a.registered) - Number(b.registered) || a.plane.localeCompare(b.plane) || a.name.localeCompare(b.name));
		const rows: Row[] = drifted.map((flag) => ({ name: flag.name, plane: flag.plane, drift: flag.registered ? "set" : "unregistered", default: flag.default, read_by: flag.read_by, policy: flag.policy }));
		const unregistered = drifted.filter((flag) => !flag.registered).length;
		return reads.done(columns, rows, rows.length === 0 ? "No flag is set and no variable is unregistered." : `${rows.length - unregistered} flags are set; ${unregistered} variables have no registry row.`);
	},
};

/** The health planes behind a flag plane whose name differs from theirs. */
const HEALTH_OF: Readonly<Record<string, readonly string[]>> = { recall: ["hindsight", "lightrag"] };

/** One plane's health across the stores behind it: down when any is down, unknown when none reports. */
function planeHealth(plane: string, planes: readonly PlaneFacts[]): { plane_ok: boolean | null; breaker: string | null; last_error_at: string | null } {
	const names = HEALTH_OF[plane] ?? [plane];
	const behind = planes.filter((state) => names.includes(state.plane));
	const breakers = behind.flatMap((state) => (state.breaker === null ? [] : [state.breaker]));
	const errors = behind.flatMap((state) => (state.last_error_at === null ? [] : [state.last_error_at]));
	return {
		plane_ok: behind.some((state) => state.ok === false) ? false : behind.some((state) => state.ok === true) ? true : null,
		breaker: breakers.find((state) => state !== "closed") ?? breakers[0] ?? null,
		last_error_at: errors.length === 0 ? null : new Date(Math.max(...errors)).toISOString(),
	};
}

const flagBlastRadius: Insight = {
	id: "flag-blast-radius",
	title: "What a flag or plane touches, and how healthy it is",
	sources: ["flag registry (operator)", "plane health (operator)"],
	requires: "operator",
	async run(ctx, args) {
		const columns = ["name", "relation", "plane", "set", "default", "read_by", "policy", "plane_ok", "breaker", "last_error_at"];
		const reads = new Reads();
		const { ref } = args;
		if (ref === undefined) {
			reads.gap("ref", "name a flag or a plane");
			return reads.unavailable(columns);
		}
		const flags = reads.take("flags", await ctx.sources.flags());
		if (flags === null) return reads.unavailable(columns);
		const planes = reads.take("planes", await ctx.sources.planes());
		const named = flags.find((flag) => flag.name === ref);
		const plane = named?.plane ?? ref;
		// Unregistered variables share the placeholder plane "unknown", which relates them to nothing.
		const siblings = named !== undefined && !named.registered ? [named] : flags.filter((flag) => flag.plane === plane);
		const health = planes === null ? { plane_ok: null, breaker: null, last_error_at: null } : planeHealth(plane, planes);
		const relation = (flag: FlagFacts): string => (flag === named ? "named" : named === undefined ? "in-plane" : "same-plane");
		const rows: Row[] = [...siblings]
			.sort((a, b) => Number(b === named) - Number(a === named) || Number(b.set) - Number(a.set) || a.name.localeCompare(b.name))
			.map((flag) => ({ name: flag.name, relation: relation(flag), plane: flag.plane, set: flag.set, default: flag.default, read_by: flag.read_by, policy: flag.policy, ...health }));
		const state = health.plane_ok === null ? "of unknown health" : health.plane_ok ? "healthy" : "down";
		return reads.done(columns, rows, rows.length === 0 ? `No flag or flag plane is called ${ref}.` : `Plane ${plane} is ${state} and has ${rows.length} flags, ${rows.filter((row) => row["set"] === true).length} set.`);
	},
};

export const BATCH5: readonly Insight[] = [
	auditDenialHotspots,
	tokenInventoryVsUsage,
	surfaceAdoptionMap,
	collectorGapDetector,
	canaryTrendVsDeploy,
	configDriftFlagRegistry,
	flagBlastRadius,
];
