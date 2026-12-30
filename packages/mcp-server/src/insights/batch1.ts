/** Batch 1: ten crossovers over loop, gate, coordination, memory and skill data. Sources and arguments: docs/insights.md. */
import { contentWords, jaccard } from "../gate-precedent.ts";
import type { Pattern } from "../failure-modes.ts";
import type { VerdictNode } from "../verdict-graph.ts";
import { mapBounded, Reads } from "./reads.ts";
import type { GraphRef } from "./sources.ts";
import type { Insight, InsightArgs, InsightContext, Row } from "./types.ts";

/** The most loops one insight folds; each is a bounded ledger read of its own. */
const GRAPH_CAP = 15;
/** The most lessons compared with one another. */
const LESSON_CAP = 200;
/** The wording overlap at which two questions, or a question and a failure, count as the same matter. */
const SIMILAR = 0.4;

const ratio = (part: number, whole: number): number | null => (whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000);
const seconds = (from: string, to: string): number | null => {
	const ms = Date.parse(to) - Date.parse(from);
	return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
};

/** How many to ask a source for, so that {@link capped} can tell whether {@link GRAPH_CAP} cut anything. */
const wanted = (limit: number): number => Math.min(limit, GRAPH_CAP + 1);

/** The first `limit` items, at most {@link GRAPH_CAP}; a cap below what the caller asked for is recorded as a gap. */
function capped<T>(reads: Reads, source: string, items: readonly T[], limit: number): T[] {
	if (limit > GRAPH_CAP && items.length > GRAPH_CAP) reads.gap(source, `capped-at-${GRAPH_CAP}`);
	return items.slice(0, Math.min(limit, GRAPH_CAP));
}

async function graphsFor(ctx: InsightContext, args: InsightArgs, reads: Reads): Promise<GraphRef[] | null> {
	const graphs = reads.take("graphs", await ctx.sources.graphs(args.repo, wanted(args.limit)));
	return graphs === null ? null : capped(reads, "graphs", graphs, args.limit);
}

const loopCostPerVerdict: Insight = {
	id: "loop-cost-per-verdict",
	title: "Loop cost per verdict",
	sources: ["loop health", "loop budget", "verdict graph"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["graph_id", "convergence", "cost_usd", "tokens", "findings", "verdicts", "cost_per_verdict", "budget"];
		const reads = new Reads();
		const graphs = await graphsFor(ctx, args, reads);
		if (graphs === null) return reads.unavailable(columns);
		const nodes = reads.take("verdicts", await ctx.sources.verdicts());
		const loops = await mapBounded(graphs, async (graph) => ({ graph, health: await ctx.sources.loopHealth(graph.graph_id), budget: await ctx.sources.loopBudget(graph.graph_id) }));
		const rows: Row[] = [];
		for (const { graph, health, budget } of loops) {
			const facts = reads.take("loop-health", health);
			if (facts === null) continue;
			const mine = nodes?.filter((node) => node.graph_id === graph.graph_id);
			const verdicts = mine?.filter((node) => node.node_kind === "rereview").length;
			rows.push({
				graph_id: graph.graph_id,
				convergence: facts.convergence,
				cost_usd: facts.cost_usd,
				tokens: facts.tokens,
				findings: mine?.filter((node) => node.node_kind === "finding").length ?? null,
				verdicts: verdicts ?? null,
				cost_per_verdict: verdicts === undefined ? null : ratio(facts.cost_usd, verdicts),
				budget: reads.take("loop-budget", budget),
			});
		}
		if (rows.length === 0 && graphs.length > 0) return reads.unavailable(columns);
		rows.sort((a, b) => Number(b["cost_usd"]) - Number(a["cost_usd"]));
		const spent = rows.reduce((sum, row) => sum + Number(row["cost_usd"]), 0);
		return reads.done(columns, rows, `${rows.length} loops spent $${spent.toFixed(2)}.`);
	},
};

/** The pattern recorded most often at a gate, matched on the tool or phase it was recorded under. */
function echoOf(gate: string, patterns: readonly Pattern[]): { pattern: Pattern; hits: number } | null {
	let best: { pattern: Pattern; hits: number } | null = null;
	for (const pattern of patterns) {
		const hits = Math.max(pattern.tools[gate] ?? 0, pattern.phases[gate] ?? 0);
		if (hits > 0 && (best === null || hits > best.hits)) best = { pattern, hits };
	}
	return best;
}

const riskyDiffFailureEcho: Insight = {
	id: "risky-diff-failure-echo",
	title: "Risky diff shapes and the failures they echo",
	sources: ["diff risk", "failure library"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["shape", "gate", "runs", "failures", "fail_rate", "echo_class", "echo_pattern", "echo_count", "remedy"];
		const reads = new Reads();
		const observations = reads.take("diff-risk", await ctx.sources.diffRisk());
		if (observations === null) return reads.unavailable(columns);
		const patterns = reads.take("failure-library", await ctx.sources.failures()) ?? [];
		const groups = new Map<string, { shape: string; gate: string; runs: number; failures: number }>();
		for (const seen of observations) {
			if (args.repo !== undefined && seen.repo?.toLowerCase() !== args.repo.toLowerCase()) continue;
			const key = `${seen.key}\u0000${seen.gate}`;
			const group = groups.get(key) ?? { shape: seen.key, gate: seen.gate, runs: 0, failures: 0 };
			group.runs += 1;
			if (seen.outcome === "fail") group.failures += 1;
			groups.set(key, group);
		}
		const rows: Row[] = [...groups.values()]
			.filter((group) => group.failures > 0)
			.sort((a, b) => b.failures / b.runs - a.failures / a.runs || b.failures - a.failures)
			.map((group) => {
				const echo = echoOf(group.gate, patterns);
				return { ...group, fail_rate: ratio(group.failures, group.runs), echo_class: echo?.pattern.cls ?? null, echo_pattern: echo?.pattern.normalised ?? null, echo_count: echo?.hits ?? null, remedy: echo?.pattern.remedies[0] ?? null };
			});
		return reads.done(columns, rows, `${rows.length} change shapes have failed a gate; ${rows.filter((row) => row["echo_pattern"] !== null).length} echo a known failure.`);
	},
};

const gatePrecedentSloBurn: Insight = {
	id: "gate-precedent-slo-burn",
	title: "Settled gate questions against SLO burn",
	sources: ["gate precedent", "SLO burn forecast"],
	requires: "surface",
	async run(ctx) {
		const columns = ["header", "question", "rulings", "agreement", "top_answer", "latest_at", "settled", "slo", "hours_to_exhaustion"];
		const reads = new Reads();
		const precedents = reads.take("gate-precedent", await ctx.sources.precedents());
		if (precedents === null) return reads.unavailable(columns);
		const forecast = reads.take("slo-burn", await ctx.sources.sloBurn());
		const slo = forecast === null ? null : forecast.state === "derived" ? forecast.verdict : forecast.state;
		const hours = forecast?.state === "derived" ? forecast.hoursToExhaustion : null;
		const groups = new Map<string, typeof precedents>();
		for (const row of precedents) {
			const group = groups.get(row.fingerprint);
			if (group === undefined) groups.set(row.fingerprint, [row]);
			else group.push(row);
		}
		const rows: Row[] = [...groups.values()].flatMap((group) => {
			const latest = [...group].sort((a, b) => b.answered_at.localeCompare(a.answered_at))[0];
			if (latest === undefined) return [];
			const tally = new Map<string, number>();
			for (const row of group) tally.set(row.answer, (tally.get(row.answer) ?? 0) + 1);
			const [answer, count] = [...tally].sort((a, b) => b[1] - a[1])[0] ?? ([latest.answer, 0] as const);
			return [{ header: latest.header, question: latest.question, rulings: group.length, agreement: ratio(count, group.length), top_answer: answer, latest_at: latest.answered_at, settled: group.length >= 2 && count === group.length, slo, hours_to_exhaustion: hours }];
		});
		rows.sort((a, b) => Number(b["settled"]) - Number(a["settled"]) || Number(b["rulings"]) - Number(a["rulings"]));
		const settled = rows.filter((row) => row["settled"] === true).length;
		return reads.done(columns, rows, `${settled} of ${rows.length} gate questions are settled; recall SLO is ${slo ?? "unknown"}.`);
	},
};

const handoffLatency: Insight = {
	id: "handoff-latency",
	title: "Handoff latency and receiver presence",
	sources: ["coord handoffs", "handoff acknowledgements", "presence"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["graph_id", "handoff_id", "from", "to", "sent_at", "latency_s", "waiting_s", "receiver_present"];
		const reads = new Reads();
		const graphs = await graphsFor(ctx, args, reads);
		if (graphs === null) return reads.unavailable(columns);
		const holders = reads.take("presence", await ctx.sources.presence());
		const present = holders === null ? null : new Set(holders.map((holder) => holder.surface));
		const listed = await mapBounded(graphs, async (graph) => ({ graph, handoffs: await ctx.sources.handoffs(graph.graph_id) }));
		const rows: Row[] = [];
		let answered = 0;
		for (const { graph, handoffs } of listed) {
			const packets = reads.take("handoffs", handoffs);
			if (packets === null) continue;
			answered += 1;
			if (packets.length === 0) continue;
			const acks = reads.take("handoff-acks", await ctx.sources.handoffAcks(graph.graph_id));
			for (const packet of packets) {
				// The earliest acknowledgement is when the work was picked up.
				const acked = acks?.filter((ack) => ack.handoff_id === packet.handoff_id).map((ack) => ack.ts).sort()[0];
				rows.push({
					graph_id: graph.graph_id,
					handoff_id: packet.handoff_id,
					from: packet.from,
					to: packet.to,
					sent_at: packet.ts,
					latency_s: acked === undefined ? null : seconds(packet.ts, acked),
					waiting_s: acked !== undefined || acks === null ? null : seconds(packet.ts, new Date(ctx.now).toISOString()),
					receiver_present: present?.has(packet.to) ?? null,
				});
			}
		}
		if (answered === 0 && graphs.length > 0) return reads.unavailable(columns);
		rows.sort((a, b) => Number(b["waiting_s"] ?? -1) - Number(a["waiting_s"] ?? -1) || Number(b["latency_s"] ?? -1) - Number(a["latency_s"] ?? -1));
		return reads.done(columns, rows, `${rows.length} handoffs, ${rows.filter((row) => row["waiting_s"] !== null).length} still unacknowledged.`);
	},
};

const steeringEffectiveness: Insight = {
	id: "steering-effectiveness",
	title: "Did steering change what the session did",
	sources: ["steering receipts (operator)", "graph node history"],
	requires: "operator",
	async run(ctx, args) {
		const columns = ["directive_id", "to_surface", "to_session", "queued_at", "outcome", "delivery_s", "node_events_after", "nodes_after", "first_event_after_s"];
		const reads = new Reads();
		const queued = reads.take("steering-messages", await ctx.sources.steeringMessages(wanted(args.limit)));
		if (queued === null) return reads.unavailable(columns);
		const ids = capped(reads, "steering-messages", queued, args.limit);
		const trails = await mapBounded(ids, async (id) => ({ id, trail: await ctx.sources.steeringTrail(id) }));
		const rows: Row[] = [];
		for (const { id, trail: loaded } of trails) {
			const trail = reads.take("steering-receipts", loaded);
			if (trail === null) continue;
			const events = reads.take("node-history", await ctx.sources.sessionNodeEvents(trail.to_session, trail.queued_at));
			const delivered = trail.receipts.find((receipt) => receipt.kind === "delivered");
			const first = events?.[0];
			rows.push({
				directive_id: id,
				to_surface: trail.to_surface,
				to_session: trail.to_session,
				queued_at: trail.queued_at,
				outcome: trail.receipts.at(-1)?.kind ?? "queued",
				delivery_s: delivered === undefined ? null : seconds(trail.queued_at, delivered.at),
				node_events_after: events?.length ?? null,
				nodes_after: events === null ? null : new Set(events.map((event) => event.node)).size,
				first_event_after_s: first === undefined ? null : seconds(trail.queued_at, first.ts),
			});
		}
		if (rows.length === 0 && ids.length > 0) return reads.unavailable(columns);
		return reads.done(columns, rows, `${rows.filter((row) => row["outcome"] === "applied").length} of ${rows.length} messages were applied.`);
	},
};

const courtCaseRecurrence: Insight = {
	id: "court-case-recurrence",
	title: "Contradictions that keep coming back",
	sources: ["court cases", "failure library"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["case_id", "status", "question", "similar_cases", "ruling", "matching_failure", "failure_count"];
		const reads = new Reads();
		const cases = reads.take("court", await ctx.sources.courtCases(args.scope ?? "global"));
		if (cases === null) return reads.unavailable(columns);
		const patterns = reads.take("failure-library", await ctx.sources.failures()) ?? [];
		const worded = patterns.map((pattern) => ({ pattern, words: contentWords(`${pattern.normalised} ${pattern.exemplar}`) }));
		const asked = cases.map((found) => ({ found, words: contentWords(found.question) }));
		const rows: Row[] = asked.map(({ found, words }) => {
			const match = worded.map((entry) => ({ entry, score: jaccard(words, entry.words) })).filter((scored) => scored.score >= SIMILAR).sort((a, b) => b.score - a.score)[0];
			return {
				case_id: found.case_id,
				status: found.status,
				question: found.question,
				similar_cases: asked.filter((other) => other.found.case_id !== found.case_id && jaccard(words, other.words) >= SIMILAR).length,
				ruling: found.ruling,
				matching_failure: match?.entry.pattern.normalised ?? null,
				failure_count: match?.entry.pattern.count ?? null,
			};
		});
		rows.sort((a, b) => Number(b["similar_cases"]) - Number(a["similar_cases"]) || Number(b["failure_count"] ?? 0) - Number(a["failure_count"] ?? 0));
		return reads.done(columns, rows, `${rows.filter((row) => Number(row["similar_cases"]) > 0 || row["matching_failure"] !== null).length} of ${rows.length} cases recur.`);
	},
};

const SEVERITY_RANK: Readonly<Record<string, number>> = { critical: 3, high: 2, normal: 1 };

const htilBacklogStall: Insight = {
	id: "htil-backlog-stall",
	title: "Human questions waiting and the loops they stall",
	sources: ["HTIL bus", "loop health"],
	requires: "surface",
	async run(ctx) {
		const columns = ["graph_id", "open_questions", "blocking", "oldest_age_s", "severity", "convergence", "idle_s", "stalled_on_question"];
		const reads = new Reads();
		const questions = reads.take("htil", await ctx.sources.openQuestions());
		if (questions === null) return reads.unavailable(columns);
		const byGraph = new Map<string, typeof questions>();
		for (const question of questions) {
			const group = byGraph.get(question.graph_id);
			if (group === undefined) byGraph.set(question.graph_id, [question]);
			else group.push(question);
		}
		// The longest waiting loops are kept when there are more than one run folds.
		if (byGraph.size > GRAPH_CAP) reads.gap("loop-health", `oldest-${GRAPH_CAP}-of-${byGraph.size}-loops`);
		const oldest = [...byGraph]
			.map(([graphId, open]) => ({ graphId, open, asked: open.map((question) => question.asked_at).sort()[0] ?? "" }))
			.sort((a, b) => a.asked.localeCompare(b.asked))
			.slice(0, GRAPH_CAP);
		const rows: Row[] = await mapBounded(oldest, async ({ graphId, open, asked }) => {
			const health = reads.take("loop-health", await ctx.sources.loopHealth(graphId));
			const blocking = open.filter((question) => question.blocking).length;
			return {
				graph_id: graphId,
				open_questions: open.length,
				blocking,
				oldest_age_s: seconds(asked, new Date(ctx.now).toISOString()),
				severity: [...open].sort((a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0))[0]?.severity ?? null,
				convergence: health?.convergence ?? null,
				idle_s: health === null || health.idle_ms === null ? null : Math.round(health.idle_ms / 1000),
				stalled_on_question: health === null ? null : blocking > 0 && health.convergence === "stalled",
			};
		});
		return reads.done(columns, rows, `${questions.length} open questions; ${rows.filter((row) => row["stalled_on_question"] === true).length} loops are stalled on one.`);
	},
};

const verdictExplainTrail: Insight = {
	id: "verdict-explain-trail",
	title: "Why a verdict stands: fixes, reviews and memory",
	sources: ["verdict graph", "memory search", "memory provenance"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["finding", "severity", "status", "graph_id", "pr_url", "summary", "fixes", "reviews", "memory_id", "memory_hops", "memory_gaps"];
		const reads = new Reads();
		const nodes = reads.take("verdicts", await ctx.sources.verdicts());
		if (nodes === null) return reads.unavailable(columns);
		const named = (node: VerdictNode): boolean =>
			(args.ref === undefined || node.ref === args.ref || node.targets.includes(args.ref)) &&
			(args.graph_id === undefined || node.graph_id === args.graph_id) &&
			(args.pr_url === undefined || node.pr_url === args.pr_url);
		// With nothing named, the findings still to be settled; a named finding, loop or PR is explained whatever its status.
		const unscoped = args.ref === undefined && args.graph_id === undefined && args.pr_url === undefined;
		const picked = new Set(nodes.filter(named).flatMap((node) => (node.node_kind === "finding" ? [node.ref] : node.targets)));
		const matched = nodes
			.filter((node) => node.node_kind === "finding" && picked.has(node.ref) && (!unscoped || node.status === "open" || node.status === "reopened"))
			.sort((a, b) => b.at.localeCompare(a.at));
		const findings = capped(reads, "findings", matched, args.limit);
		const rows: Row[] = await mapBounded(findings, async (finding) => {
			const answers = nodes.filter((node) => node.targets.includes(finding.ref));
			const memory = reads.take("memory", await ctx.sources.memoryTrail(finding.ref, args.repo));
			return {
				finding: finding.ref,
				severity: finding.severity,
				status: finding.status,
				graph_id: finding.graph_id,
				pr_url: finding.pr_url,
				summary: finding.summary,
				fixes: answers.filter((node) => node.node_kind === "fix").map((node) => node.ref).join(", "),
				reviews: answers.filter((node) => node.node_kind === "rereview").map((node) => `${node.ref} ${node.outcome ?? ""}`.trim()).join(", "),
				memory_id: memory?.id ?? null,
				memory_hops: memory?.hops ?? null,
				memory_gaps: memory?.dangling ?? null,
			};
		});
		return reads.done(columns, rows, `${rows.length} findings explained.`);
	},
};

const lessonSkillCandidates: Insight = {
	id: "lesson-skill-candidates",
	title: "Lessons that could become skills",
	sources: ["lessons (teachables)", "skills registry"],
	requires: "surface",
	async run(ctx) {
		const columns = ["subject", "lesson", "scope", "similar_lessons", "covered_by", "candidate"];
		const reads = new Reads();
		const lessons = reads.take("lessons", await ctx.sources.lessons());
		if (lessons === null) return reads.unavailable(columns);
		const skills = reads.take("skills", await ctx.sources.skills());
		const named = skills?.map((skill) => ({ name: skill.name, words: contentWords(skill.name) }));
		if (lessons.length > LESSON_CAP) reads.gap("lessons", `first-${LESSON_CAP}-of-${lessons.length}`);
		const worded = lessons.slice(0, LESSON_CAP).map((lesson) => {
			const topic = lesson.subject.slice(lesson.subject.indexOf(":") + 1);
			return { lesson, topic: contentWords(topic), words: contentWords(`${topic} ${lesson.text}`) };
		});
		const rows: Row[] = worded.map(({ lesson, topic, words }) => {
			const covered = named?.find((skill) => jaccard(topic, skill.words) >= SIMILAR);
			const similar = worded.filter((other) => other.lesson !== lesson && jaccard(words, other.words) >= SIMILAR).length;
			return {
				subject: lesson.subject,
				lesson: lesson.text,
				scope: lesson.scope,
				similar_lessons: similar,
				covered_by: covered?.name ?? null,
				candidate: named === undefined ? null : covered === undefined,
			};
		});
		rows.sort((a, b) => Number(b["candidate"] === true) - Number(a["candidate"] === true) || Number(b["similar_lessons"]) - Number(a["similar_lessons"]));
		return reads.done(columns, rows, `${rows.filter((row) => row["candidate"] === true).length} of ${rows.length} lessons have no skill yet.`);
	},
};

const skillRoi: Insight = {
	id: "skill-roi",
	title: "Skill return: who borrows it and how their fixes fare",
	sources: ["skills registry", "skill lends (operator)", "verdict graph"],
	requires: "operator",
	async run(ctx) {
		const columns = ["skill", "owner", "borrowers", "fixes", "verified", "reopened", "verified_rate"];
		const reads = new Reads();
		const skills = reads.take("skills", await ctx.sources.skills());
		if (skills === null) return reads.unavailable(columns);
		const lends = reads.take("skill-lends", await ctx.sources.skillLends());
		const nodes = reads.take("verdicts", await ctx.sources.verdicts());
		const verdictOn = new Map<string, string>();
		for (const node of [...(nodes ?? [])].sort((a, b) => a.at.localeCompare(b.at))) {
			if (node.node_kind !== "rereview" || node.outcome === null) continue;
			for (const target of node.targets) verdictOn.set(target, node.outcome);
		}
		const rows: Row[] = skills.map((skill) => {
			// `*` lends all of one owner's skills, so it cannot count for a skill with no recorded owner.
			const granted = lends?.filter((lend) => (skill.proposed_by === null ? lend.skill === skill.name : lend.owner === skill.proposed_by && (lend.skill === skill.name || lend.skill === "*"))) ?? [];
			const borrowers = [...new Set(granted.map((lend) => lend.borrower))].sort();
			// A borrower's fix counts for the skill only once the skill was lent to it. Instants are compared: a seeded grant may carry an offset.
			const fixes = nodes?.filter((node) => node.node_kind === "fix" && granted.some((lend) => lend.borrower === node.by && Date.parse(node.at) >= Date.parse(lend.granted_at))) ?? [];
			const judged = fixes.flatMap((fix) => fix.targets.map((target) => verdictOn.get(target)));
			const verified = judged.filter((outcome) => outcome === "resolved").length;
			const reopened = judged.filter((outcome) => outcome === "unresolved").length;
			return {
				skill: skill.name,
				owner: skill.proposed_by,
				borrowers: lends === null ? null : borrowers.join(", "),
				fixes: lends === null || nodes === null ? null : fixes.length,
				verified: lends === null || nodes === null ? null : verified,
				reopened: lends === null || nodes === null ? null : reopened,
				verified_rate: ratio(verified, verified + reopened),
			};
		});
		rows.sort((a, b) => Number(b["verified"] ?? 0) - Number(a["verified"] ?? 0) || Number(b["fixes"] ?? 0) - Number(a["fixes"] ?? 0));
		return reads.done(columns, rows, `${rows.filter((row) => row["borrowers"] !== "" && row["borrowers"] !== null).length} of ${rows.length} skills are lent.`);
	},
};

export const BATCH1: readonly Insight[] = [
	loopCostPerVerdict,
	riskyDiffFailureEcho,
	gatePrecedentSloBurn,
	handoffLatency,
	steeringEffectiveness,
	courtCaseRecurrence,
	htilBacklogStall,
	verdictExplainTrail,
	lessonSkillCandidates,
	skillRoi,
];
