/** Batch 2: nine crossovers over coordination and graph data. Sources and arguments: docs/insights.md. */
import { DEFAULT_LEASE_TTL_SECONDS } from "../lease.ts";
import { mapBounded, Reads } from "./reads.ts";
import type { CrewPhaseFacts, GraphRef } from "./sources.ts";
import type { Insight, InsightArgs, InsightContext, Row } from "./types.ts";

/** The most loops one insight folds; each is a bounded read of its own. */
const GRAPH_CAP = 15;
/** The window fleet utilisation counts ledger events over. */
const FLEET_WINDOW_MS = 24 * 60 * 60 * 1000;
/** A node in one of these states is finished with. */
const CLOSED: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

const seconds = (from: number, to: number): number | null => {
	const ms = to - from;
	return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
};

/** The first `limit` items, at most {@link GRAPH_CAP}; a cap below what the caller asked for is recorded as a gap. */
function capped<T>(reads: Reads, source: string, items: readonly T[], limit: number): T[] {
	if (limit > GRAPH_CAP && items.length > GRAPH_CAP) reads.gap(source, `capped-at-${GRAPH_CAP}`);
	return items.slice(0, Math.min(limit, GRAPH_CAP));
}

async function graphsFor(ctx: InsightContext, args: InsightArgs, reads: Reads): Promise<GraphRef[] | null> {
	// One more than the cap, so that `capped` can tell whether it cut anything.
	const graphs = reads.take("graphs", await ctx.sources.graphs(args.repo, Math.min(args.limit, GRAPH_CAP + 1)));
	return graphs === null ? null : capped(reads, "graphs", graphs, args.limit);
}

function median(values: readonly number[]): number | null {
	const sorted = [...values].sort((a, b) => a - b);
	const upper = sorted[Math.floor(sorted.length / 2)];
	const lower = sorted[Math.floor((sorted.length - 1) / 2)];
	return upper === undefined || lower === undefined ? null : Math.round((lower + upper) / 2);
}

const handoffLatencyHeatmap: Insight = {
	id: "handoff-latency-heatmap",
	title: "Handoff latency by sender and receiver",
	sources: ["coord handoffs", "handoff acknowledgements"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["from", "to", "handoffs", "acked", "unacked", "unknown", "median_latency_s", "max_latency_s", "oldest_waiting_s"];
		const reads = new Reads();
		const graphs = await graphsFor(ctx, args, reads);
		if (graphs === null) return reads.unavailable(columns);
		const listed = await mapBounded(graphs, async (graph) => {
			const handoffs = await ctx.sources.handoffs(graph.graph_id);
			const acks = handoffs.ok && handoffs.data.length > 0 ? await ctx.sources.handoffAcks(graph.graph_id) : null;
			return { handoffs, acks };
		});
		const pairs = new Map<string, { from: string; to: string; handoffs: number; unacked: number; unknown: number; latencies: number[]; waiting: number | null }>();
		let answered = 0;
		for (const { handoffs, acks: loaded } of listed) {
			const packets = reads.take("handoffs", handoffs);
			if (packets === null) continue;
			answered += 1;
			const acks = loaded === null ? null : reads.take("handoff-acks", loaded);
			for (const packet of packets) {
				const key = `${packet.from}\u0000${packet.to}`;
				const pair = pairs.get(key) ?? { from: packet.from, to: packet.to, handoffs: 0, unacked: 0, unknown: 0, latencies: [], waiting: null };
				pairs.set(key, pair);
				pair.handoffs += 1;
				// Without the acknowledgements, a packet is neither picked up nor waiting.
				if (acks === null) {
					pair.unknown += 1;
					continue;
				}
				const acked = acks.filter((ack) => ack.handoff_id === packet.handoff_id).map((ack) => ack.ts).sort()[0];
				if (acked === undefined) {
					pair.unacked += 1;
					const waited = seconds(Date.parse(packet.ts), ctx.now);
					if (waited !== null) pair.waiting = Math.max(pair.waiting ?? 0, waited);
				} else {
					const latency = seconds(Date.parse(packet.ts), Date.parse(acked));
					if (latency !== null) pair.latencies.push(latency);
				}
			}
		}
		if (answered === 0 && graphs.length > 0) return reads.unavailable(columns);
		const rows: Row[] = [...pairs.values()].map((pair) => ({
			from: pair.from,
			to: pair.to,
			handoffs: pair.handoffs,
			acked: pair.handoffs - pair.unacked - pair.unknown,
			unacked: pair.unacked,
			unknown: pair.unknown,
			median_latency_s: median(pair.latencies),
			max_latency_s: pair.latencies.length === 0 ? null : Math.max(...pair.latencies),
			oldest_waiting_s: pair.waiting,
		}));
		rows.sort((a, b) => Number(b["median_latency_s"] ?? -1) - Number(a["median_latency_s"] ?? -1) || Number(b["unacked"]) - Number(a["unacked"]));
		return reads.done(columns, rows, rows.length === 0 ? "No handoffs on the recent graphs." : `${rows.length} surface pairs; ${rows.reduce((sum, row) => sum + Number(row["unacked"]), 0)} handoffs unacknowledged.`);
	},
};

const staleLeaseCost: Insight = {
	id: "stale-lease-cost",
	title: "Lapsed or silent leases and what their loops have spent",
	sources: ["graphs", "graph node leases", "loop health"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["graph_id", "node_id", "holder", "session_id", "lapsed_s", "heartbeat_age_s", "loop_cost_usd", "loop_tokens", "convergence"];
		const reads = new Reads();
		const graphs = await graphsFor(ctx, args, reads);
		if (graphs === null) return reads.unavailable(columns);
		const listed = await mapBounded(graphs, async (graph) => ({ graph, loaded: await ctx.sources.graphNodes(graph.graph_id) }));
		let answered = 0;
		const held: Array<{ graphId: string; rows: Row[] }> = [];
		for (const { graph, loaded } of listed) {
			const found = reads.take("graph-nodes", loaded);
			if (found === null) continue;
			answered += 1;
			const rows: Row[] = found.nodes.flatMap((node) => {
				if (node.claimed_by === null || (node.state !== null && CLOSED.has(node.state))) return [];
				const claimed = Date.parse(node.claimed_at ?? "");
				const expires = node.lease_expires_at === null ? claimed + DEFAULT_LEASE_TTL_SECONDS * 1000 : Date.parse(node.lease_expires_at);
				const lapsed = seconds(expires, ctx.now);
				const beat = seconds(Date.parse(node.lease_heartbeat_at ?? node.claimed_at ?? ""), ctx.now);
				// A heartbeat two TTLs old is what the lease plane itself counts as stale.
				if (lapsed === null && (beat === null || beat < 2 * DEFAULT_LEASE_TTL_SECONDS)) return [];
				return [{ graph_id: graph.graph_id, node_id: node.node_id, holder: node.claimed_by, session_id: node.claim_session, lapsed_s: lapsed, heartbeat_age_s: beat }];
			});
			if (rows.length > 0) held.push({ graphId: graph.graph_id, rows });
		}
		if (answered === 0 && graphs.length > 0) return reads.unavailable(columns);
		const costed = await mapBounded(held, async (entry) => ({ ...entry, health: await ctx.sources.loopHealth(entry.graphId) }));
		let spent = 0;
		const rows: Row[] = costed.flatMap((entry) => {
			const health = reads.take("loop-health", entry.health);
			spent += health?.cost_usd ?? 0;
			return entry.rows.map((row) => ({ ...row, loop_cost_usd: health?.cost_usd ?? null, loop_tokens: health?.tokens ?? null, convergence: health?.convergence ?? null }));
		});
		rows.sort((a, b) => Number(b["loop_cost_usd"] ?? -1) - Number(a["loop_cost_usd"] ?? -1) || Number(b["heartbeat_age_s"] ?? -1) - Number(a["heartbeat_age_s"] ?? -1));
		return reads.done(columns, rows, rows.length === 0 ? "No stale leases on the recent graphs." : `${rows.length} stale leases in ${held.length} loops that have spent $${spent.toFixed(2)}.`);
	},
};

const driftDeadLetterLink: Insight = {
	id: "drift-dead-letter-link",
	title: "Sessions with both drift findings and dead letters",
	sources: ["drift scan", "dead letters (operator)"],
	requires: "operator",
	async run(ctx, args) {
		const columns = ["session_id", "surface", "findings", "drift_kinds", "severity", "dead_letters", "causes", "max_attempts", "last_reason", "last_dead_at"];
		const reads = new Reads();
		if (args.repo === undefined) {
			reads.gap("args", "repo-required");
			return reads.unavailable(columns);
		}
		const [scanned, loaded] = await Promise.all([ctx.sources.drift(args.repo), ctx.sources.deadLetters(500)]);
		const drift = reads.take("drift", scanned);
		const letters = reads.take("dead-letters", loaded);
		if (drift === null || letters === null) return reads.unavailable(columns);
		const drifted = new Map<string, typeof drift.findings>();
		for (const finding of drift.findings) {
			if (finding.session_id === null || finding.session_id === "") continue;
			const group = drifted.get(finding.session_id);
			if (group === undefined) drifted.set(finding.session_id, [finding]);
			else group.push(finding);
		}
		const rows: Row[] = [...drifted].flatMap(([sessionId, findings]) => {
			const dead = letters.filter((letter) => letter.session_id === sessionId).sort((a, b) => b.dead_at.localeCompare(a.dead_at));
			const newest = dead[0];
			if (newest === undefined) return [];
			return [{
				session_id: sessionId,
				surface: findings.find((finding) => finding.surface !== null)?.surface ?? null,
				findings: findings.length,
				drift_kinds: [...new Set(findings.map((finding) => finding.kind))].sort().join(", "),
				severity: findings.some((finding) => finding.severity === "warn") ? "warn" : "info",
				dead_letters: dead.length,
				causes: [...new Set(dead.map((letter) => letter.cause))].sort().join(", "),
				max_attempts: Math.max(...dead.map((letter) => letter.attempts)),
				last_reason: newest.last_reason,
				last_dead_at: newest.dead_at,
			}];
		});
		rows.sort((a, b) => Number(b["dead_letters"]) - Number(a["dead_letters"]));
		return reads.done(columns, rows, `${rows.length} of ${drifted.size} drifted sessions also lost events to the dead-letter store.`);
	},
};

/** The crew phases of the recent graphs, or null when the graphs or every crew read is missing. */
async function crewFor(ctx: InsightContext, args: InsightArgs, reads: Reads): Promise<Array<{ graph_id: string; phases: CrewPhaseFacts[] }> | null> {
	const graphs = await graphsFor(ctx, args, reads);
	if (graphs === null) return null;
	const listed = await mapBounded(graphs, async (graph) => ({ graph, loaded: await ctx.sources.crew(graph.graph_id) }));
	const crews = listed.flatMap(({ graph, loaded }) => {
		const phases = reads.take("crew", loaded);
		return phases === null ? [] : [{ graph_id: graph.graph_id, phases }];
	});
	return crews.length === 0 && graphs.length > 0 ? null : crews;
}

const presenceRoutingGaps: Insight = {
	id: "presence-routing-gaps",
	title: "Crew phases no present surface can take",
	sources: ["graphs", "crew status", "presence"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["graph_id", "node_id", "loop", "phase", "state", "holder", "requires", "eligible"];
		const reads = new Reads();
		const holders = reads.take("presence", await ctx.sources.presence());
		if (holders === null) return reads.unavailable(columns);
		const crews = await crewFor(ctx, args, reads);
		if (crews === null) return reads.unavailable(columns);
		const present = new Set(holders.map((holder) => holder.surface));
		const rows: Row[] = crews.flatMap(({ graph_id, phases }) =>
			phases.flatMap((phase) => {
				// A phase that requires nothing (null) can go to anyone; an empty list means no surface holds what it needs.
				if (phase.eligible === null || (phase.state !== null && CLOSED.has(phase.state)) || phase.eligible.some((surface) => present.has(surface))) return [];
				return [{ graph_id, node_id: phase.node_id, loop: phase.loop, phase: phase.phase, state: phase.state, holder: phase.holder, requires: phase.requires.join(", "), eligible: phase.eligible.join(", ") }];
			}),
		);
		return reads.done(columns, rows, rows.length === 0 ? "Every open crew phase has an eligible surface present, or requires none." : `${rows.length} open crew phases have no eligible surface present.`);
	},
};

const crewBottleneck: Insight = {
	id: "crew-bottleneck",
	title: "Crew phases that others are waiting on",
	sources: ["graphs", "crew status"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["graph_id", "node_id", "loop", "phase", "state", "holder", "waiting", "waiting_nodes", "requires", "eligible"];
		const reads = new Reads();
		const crews = await crewFor(ctx, args, reads);
		if (crews === null) return reads.unavailable(columns);
		const rows: Row[] = crews.flatMap(({ graph_id, phases }) => {
			const waiting = new Map<string, string[]>();
			for (const phase of phases) {
				if (phase.state !== null && CLOSED.has(phase.state)) continue;
				for (const seam of phase.seams) {
					// The seam's own status is judged for the caller, so only the upstream node's state says whether it holds anyone up.
					if (seam.upstream_state === "completed") continue;
					const behind = waiting.get(seam.from_node);
					if (behind === undefined) waiting.set(seam.from_node, [phase.node_id]);
					else behind.push(phase.node_id);
				}
			}
			return [...waiting].map(([nodeId, behind]) => {
				const upstream = phases.find((phase) => phase.node_id === nodeId);
				return {
					graph_id,
					node_id: nodeId,
					loop: upstream?.loop ?? null,
					phase: upstream?.phase ?? null,
					state: upstream?.state ?? null,
					holder: upstream?.holder ?? null,
					waiting: behind.length,
					waiting_nodes: behind.join(", "),
					requires: upstream?.requires.join(", ") ?? null,
					eligible: upstream?.eligible?.join(", ") ?? null,
				};
			});
		});
		rows.sort((a, b) => Number(b["waiting"]) - Number(a["waiting"]));
		return reads.done(columns, rows, rows.length === 0 ? "No crew phase is holding another up." : `${rows.length} crew phases are holding others up.`);
	},
};

const programmeCriticalPath: Insight = {
	id: "programme-critical-path",
	title: "The longest chain of unlanded loops in a programme",
	sources: ["programme frontier", "loop health"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["graph_id", "path_step", "chain_length", "ready", "blocked", "waiting_on", "convergence", "idle_s", "cost_usd"];
		const reads = new Reads();
		if (args.graph_id === undefined) {
			reads.gap("args", "graph_id-required");
			return reads.unavailable(columns);
		}
		const programme = reads.take("programme", await ctx.sources.programme(args.graph_id));
		if (programme === null) return reads.unavailable(columns);
		if (programme.hidden > 0) reads.gap("programme", `${programme.hidden}-members-hidden`);
		const open = new Map(programme.members.filter((member) => !member.landed).map((member) => [member.graph_id, member]));
		// The longest chain ending at each member, and the dependency that makes it so. A cycle stops where it closes.
		const chains = new Map<string, { length: number; via: string | null }>();
		const visiting = new Set<string>();
		const chainOf = (graphId: string): number => {
			const known = chains.get(graphId);
			if (known !== undefined) return known.length;
			visiting.add(graphId);
			let length = 1;
			let via: string | null = null;
			for (const dependency of open.get(graphId)?.waiting_on ?? []) {
				if (!open.has(dependency) || visiting.has(dependency)) continue;
				const through = chainOf(dependency) + 1;
				if (through > length) {
					length = through;
					via = dependency;
				}
			}
			visiting.delete(graphId);
			chains.set(graphId, { length, via });
			return length;
		};
		const ranked = [...open.values()].map((member) => ({ member, length: chainOf(member.graph_id) })).sort((a, b) => b.length - a.length);
		const path: string[] = [];
		let at = ranked[0]?.member.graph_id ?? null;
		while (at !== null) {
			path.unshift(at);
			at = chains.get(at)?.via ?? null;
		}
		// Step 1 is what must land first; members off the path follow it.
		const step = (graphId: string): number => (path.includes(graphId) ? path.indexOf(graphId) : path.length);
		ranked.sort((a, b) => step(a.member.graph_id) - step(b.member.graph_id) || b.length - a.length);
		const shown = capped(reads, "programme-members", ranked, args.limit);
		const rows: Row[] = await mapBounded(shown, async ({ member, length }) => {
			const health = reads.take("loop-health", await ctx.sources.loopHealth(member.graph_id));
			return {
				graph_id: member.graph_id,
				path_step: path.includes(member.graph_id) ? path.indexOf(member.graph_id) + 1 : null,
				chain_length: length,
				ready: member.ready.length,
				blocked: member.blocked.length,
				waiting_on: member.waiting_on.join(", "),
				convergence: health?.convergence ?? null,
				idle_s: health === null || health.idle_ms === null ? null : Math.round(health.idle_ms / 1000),
				cost_usd: health?.cost_usd ?? null,
			};
		});
		return reads.done(columns, rows, open.size === 0 ? "No unlanded loops in this programme." : `The critical path is ${path.length} of ${open.size} unlanded loops: ${path.join(" then ")}.`);
	},
};

const crossRepoFanoutLedger: Insight = {
	id: "cross-repo-fanout-ledger",
	title: "Cross-repository operations and where each stands",
	sources: ["cross-repo operations"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["key", "status", "repos", "applied", "pending", "failed", "compensated", "stuck_repo", "stuck_detail", "created_at", "age_s", "duration_s"];
		const reads = new Reads();
		const operations = reads.take("cross-repo", await ctx.sources.crossRepoOperations(args.limit));
		if (operations === null) return reads.unavailable(columns);
		const rows: Row[] = operations.map((operation) => {
			const count = (...states: string[]): number => operation.steps.filter((step) => states.includes(step.state)).length;
			const stuck = operation.steps.find((step) => step.state === "failed" || step.state === "parked");
			const settled = operation.status === "done" || operation.status === "rolled-back";
			return {
				key: operation.key,
				status: operation.status,
				repos: new Set(operation.steps.map((step) => step.repo)).size,
				applied: count("applied"),
				pending: count("pending", "applying", "compensating"),
				failed: count("failed", "parked"),
				compensated: count("compensated"),
				stuck_repo: stuck?.repo ?? null,
				stuck_detail: stuck?.detail ?? null,
				created_at: operation.created_at,
				age_s: seconds(Date.parse(operation.created_at), ctx.now),
				duration_s: settled ? seconds(Date.parse(operation.created_at), Date.parse(operation.updated_at)) : null,
			};
		});
		return reads.done(columns, rows, rows.length === 0 ? "No cross-repository operations recorded." : `${rows.filter((row) => row["duration_s"] === null).length} of ${rows.length} operations are unsettled.`);
	},
};

const worktreeConflictForecast: Insight = {
	id: "worktree-conflict-forecast",
	title: "Files live sessions are changing at the same time",
	sources: ["worktree registry", "live sessions"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["repo", "file", "overlap", "sessions", "surfaces", "worktrees", "branches", "dirty_worktrees", "max_behind"];
		const reads = new Reads();
		const [live, listed] = await Promise.all([ctx.sources.liveSessions(args.repo), ctx.sources.worktrees(args.repo)]);
		const sessions = reads.take("live-sessions", live);
		if (sessions === null) return reads.unavailable(columns);
		const worktrees = reads.take("worktrees", listed);
		const byPath = new Map((worktrees ?? []).map((worktree) => [worktree.path, worktree]));
		// A checkout one session names a repository for is that repository for the others in it too, registry or not.
		const repoByPath = new Map((worktrees ?? []).map((worktree) => [worktree.path, worktree.repo]));
		for (const entry of sessions.entries) {
			if (entry.repo !== null && entry.worktree_path !== null && !repoByPath.has(entry.worktree_path)) repoByPath.set(entry.worktree_path, entry.repo);
		}
		const touched = new Map<string, { repo: string | null; file: string; entries: typeof sessions.entries }>();
		for (const entry of sessions.entries) {
			const repo = entry.repo ?? (entry.worktree_path === null ? null : (repoByPath.get(entry.worktree_path) ?? null));
			// A file name means nothing without the checkout or repository it belongs to.
			const home = repo ?? entry.worktree_path;
			if (home === null) continue;
			for (const file of entry.files) {
				const key = `${home.toLowerCase()}\u0000${file}`;
				const group = touched.get(key);
				if (group === undefined) touched.set(key, { repo, file, entries: [entry] });
				else group.entries.push(entry);
			}
		}
		const rows: Row[] = [...touched.values()].flatMap(({ repo, file, entries }) => {
			const ids = [...new Set(entries.map((entry) => entry.session_id))];
			if (ids.length < 2) return [];
			const paths = [...new Set(entries.flatMap((entry) => (entry.worktree_path === null ? [] : [entry.worktree_path])))];
			const known = paths.flatMap((path) => byPath.get(path) ?? []);
			const behind = known.flatMap((worktree) => (worktree.behind === null ? [] : [worktree.behind]));
			const shared = paths.some((path) => new Set(entries.filter((entry) => entry.worktree_path === path).map((entry) => entry.session_id)).size > 1);
			return [{
				repo,
				file,
				// One checkout: the writes collide now. Several: they collide at merge.
				overlap: shared ? "same-worktree" : "cross-worktree",
				sessions: ids.join(", "),
				surfaces: [...new Set(entries.flatMap((entry) => (entry.surface === null ? [] : [entry.surface])))].sort().join(", "),
				worktrees: paths.join(", "),
				branches: worktrees === null ? null : [...new Set(known.flatMap((worktree) => (worktree.branch === null ? [] : [worktree.branch])))].join(", "),
				dirty_worktrees: worktrees === null ? null : known.filter((worktree) => worktree.dirty).length,
				max_behind: behind.length === 0 ? null : Math.max(...behind),
			}];
		});
		rows.sort((a, b) => Number(b["overlap"] === "same-worktree") - Number(a["overlap"] === "same-worktree") || Number(b["dirty_worktrees"] ?? 0) - Number(a["dirty_worktrees"] ?? 0));
		return reads.done(columns, rows, rows.length === 0 ? "No two live sessions are changing the same file." : `${rows.length} files are being changed by more than one session.`);
	},
};

const fleetUtilisation: Insight = {
	id: "fleet-utilisation",
	title: "What each surface is doing",
	sources: ["live sessions", "presence", "ledger events"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["surface", "live_sessions", "holding_lease", "present", "events_24h", "active_sessions_24h", "last_event_at"];
		const reads = new Reads();
		const [live, holding, window] = await Promise.all([ctx.sources.liveSessions(args.repo), ctx.sources.presence(), ctx.sources.events({ repo: args.repo, sinceMs: ctx.now - FLEET_WINDOW_MS })]);
		const sessions = reads.take("live-sessions", live);
		const presence = reads.take("presence", holding);
		const events = reads.take("events", window);
		if (sessions === null && presence === null && events === null) return reads.unavailable(columns);
		const surfaces = new Set<string>([
			...(sessions?.entries.flatMap((entry) => (entry.surface === null ? [] : [entry.surface])) ?? []),
			...(presence?.map((holder) => holder.surface) ?? []),
			...(events?.map((event) => event.surface) ?? []),
		]);
		const present = presence === null ? null : new Set(presence.map((holder) => holder.surface));
		const rows: Row[] = [...surfaces].sort().map((surface) => {
			const mine = sessions?.entries.filter((entry) => entry.surface === surface);
			const wrote = events?.filter((event) => event.surface === surface);
			return {
				surface,
				live_sessions: mine?.length ?? null,
				holding_lease: mine?.filter((entry) => entry.held).length ?? null,
				present: present?.has(surface) ?? null,
				events_24h: wrote?.length ?? null,
				active_sessions_24h: wrote === undefined ? null : new Set(wrote.flatMap((event) => (event.session_id === null ? [] : [event.session_id]))).size,
				last_event_at: wrote?.map((event) => event.ts).sort().at(-1) ?? null,
			};
		});
		rows.sort((a, b) => Number(b["events_24h"] ?? 0) - Number(a["events_24h"] ?? 0) || Number(b["live_sessions"] ?? 0) - Number(a["live_sessions"] ?? 0));
		return reads.done(columns, rows, rows.length === 0 ? "No surface has been seen in the last 24 hours." : `${rows.filter((row) => Number(row["live_sessions"] ?? 0) > 0).length} of ${rows.length} surfaces have a live session.`);
	},
};

export const BATCH2: readonly Insight[] = [
	handoffLatencyHeatmap,
	staleLeaseCost,
	driftDeadLetterLink,
	presenceRoutingGaps,
	crewBottleneck,
	programmeCriticalPath,
	crossRepoFanoutLedger,
	worktreeConflictForecast,
	fleetUtilisation,
];
