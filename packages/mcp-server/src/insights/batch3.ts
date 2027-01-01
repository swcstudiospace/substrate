/** Batch 3: nine crossovers over memory, documentation, retrieval and drift data. Sources and arguments: docs/insights.md. */
import { datasetIdentity } from "../dataset-identity.ts";
import { contentWords, jaccard } from "../gate-precedent.ts";
import { canonicalMemoryScope } from "../memory-scope.ts";
import { mapBounded, Reads } from "./reads.ts";
import type { MemoryFacts } from "./sources.ts";
import type { Insight, RecentMemoryReceipt, Row } from "./types.ts";

/** The most loops, or datasets, one insight folds; each is a bounded read of its own. */
const GRAPH_CAP = 15;
/** The most graph nodes one run asks phase history about. */
const NODE_CAP = 30;
/** The newest memory entries or receipts folded. */
const MEMORY_WINDOW = 500;
/** The wording overlap at which a memory subject is about a court question. */
const RELATED = 0.5;

const ratio = (part: number, whole: number): number | null => (whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000);
const age = (iso: string | null | undefined, now: number): number | null => {
	const ms = iso === null || iso === undefined ? Number.NaN : now - Date.parse(iso);
	return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
};
const tokensOf = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token !== "");

const memoryFreshnessByRepo: Insight = {
	id: "memory-freshness-by-repo",
	title: "Memory freshness by repository",
	sources: ["recent memory"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["repo", "entries", "needs_reverification", "reverify_share", "writers", "newest_at", "newest_age_s", "oldest_at"];
		const reads = new Reads();
		const entries = reads.take("recent-memory", await ctx.sources.recentMemory(MEMORY_WINDOW));
		if (entries === null) return reads.unavailable(columns);
		const asked = args.repo?.toLowerCase();
		const byRepo = new Map<string | null, MemoryFacts[]>();
		for (const entry of entries) {
			const repo = entry.repo?.toLowerCase() ?? null;
			if (asked !== undefined && repo !== asked) continue;
			const group = byRepo.get(repo);
			if (group === undefined) byRepo.set(repo, [entry]);
			else group.push(entry);
		}
		const rows: Row[] = [...byRepo].map(([repo, group]) => {
			const created = group.map((entry) => entry.created).sort();
			const newest = created.at(-1) ?? null;
			const stale = group.filter((entry) => entry.needs_reverification).length;
			return {
				repo,
				entries: group.length,
				needs_reverification: stale,
				reverify_share: ratio(stale, group.length),
				writers: new Set(group.map((entry) => entry.writer)).size,
				newest_at: newest,
				newest_age_s: age(newest, ctx.now),
				oldest_at: created[0] ?? null,
			};
		});
		// The repository that has gone longest without a new memory first.
		rows.sort((a, b) => Number(b["newest_age_s"] ?? -1) - Number(a["newest_age_s"] ?? -1));
		return reads.done(columns, rows, rows.length === 0 ? "No memory entries to report." : `${rows.length} repositories hold the memory read.`);
	},
};

const recallMissDocsGap: Insight = {
	id: "recall-miss-docs-gap",
	title: "Recall misses against documentation freshness",
	sources: ["corpus gaps", "docs freshness"],
	requires: "surface",
	async run(ctx) {
		const columns = ["question", "searches", "best_score", "last_seen", "dataset", "dataset_stale", "dataset_age_s", "diagnosis"];
		const reads = new Reads();
		const gaps = reads.take("corpus-gaps", await ctx.sources.corpusGaps());
		if (gaps === null) return reads.unavailable(columns);
		const datasets = reads.take("docs-freshness", await ctx.sources.docsFreshness());
		// A dataset is named by a question when the question holds every word of the dataset's name.
		const named = datasets?.map((dataset) => ({ dataset, words: tokensOf(dataset.dataset) }));
		const rows: Row[] = gaps.map((gap) => {
			const asked = new Set(tokensOf(gap.text ?? ""));
			const match = named?.filter(({ words }) => words.length > 0 && words.every((word) => asked.has(word))).sort((a, b) => b.words.length - a.words.length)[0]?.dataset;
			return {
				question: gap.text,
				searches: gap.searches,
				best_score: gap.best,
				last_seen: gap.last_seen,
				dataset: match?.dataset ?? null,
				dataset_stale: match?.stale ?? null,
				dataset_age_s: match?.age_s ?? null,
				diagnosis: named === undefined ? null : match === undefined ? "no-dataset-named" : match.newest_ingested_at === null ? "never-ingested" : match.stale ? "stale-docs" : "content-missing",
			};
		});
		rows.sort((a, b) => Number(b["searches"]) - Number(a["searches"]));
		return reads.done(columns, rows, rows.length === 0 ? "No recall misses recorded." : `${rows.length} missed questions; ${rows.filter((row) => row["diagnosis"] === "stale-docs").length} name a stale dataset.`);
	},
};

const docStalenessVsChurn: Insight = {
	id: "doc-staleness-vs-churn",
	title: "Documentation staleness against code churn",
	sources: ["docs freshness", "ledger events"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["dataset", "repo", "ingested_at", "age_s", "stale", "commits_since", "latest_commit_at"];
		const reads = new Reads();
		const datasets = reads.take("docs-freshness", await ctx.sources.docsFreshness());
		if (datasets === null) return reads.unavailable(columns);
		const asked = args.repo?.toLowerCase();
		const owned = datasets
			.map((dataset) => {
				const identity = datasetIdentity(dataset.dataset);
				return { dataset, repo: identity.includes("/") ? identity : null };
			})
			.filter(({ repo }) => asked === undefined || repo?.toLowerCase() === asked)
			.sort((a, b) => (b.dataset.age_s ?? -1) - (a.dataset.age_s ?? -1));
		if (owned.length > GRAPH_CAP) reads.gap("docs-freshness", `oldest-${GRAPH_CAP}-of-${owned.length}-datasets`);
		const rows: Row[] = await mapBounded(owned.slice(0, GRAPH_CAP), async ({ dataset, repo }) => {
			const since = dataset.newest_ingested_at === null ? Number.NaN : Date.parse(dataset.newest_ingested_at);
			if (repo === null) reads.gap("dataset-repo", "unmapped-dataset");
			const commits = repo === null || !Number.isFinite(since) ? null : reads.take("events", await ctx.sources.events({ repo: args.repo ?? repo, kind: "commit", sinceMs: since }));
			return {
				dataset: dataset.dataset,
				repo,
				ingested_at: dataset.newest_ingested_at,
				age_s: dataset.age_s,
				stale: dataset.stale,
				commits_since: commits?.length ?? null,
				latest_commit_at: commits?.map((commit) => commit.ts).sort().at(-1) ?? null,
			};
		});
		rows.sort((a, b) => Number(b["commits_since"] ?? -1) - Number(a["commits_since"] ?? -1) || Number(b["age_s"] ?? -1) - Number(a["age_s"] ?? -1));
		return reads.done(columns, rows, rows.length === 0 ? "No documentation datasets to report." : `${rows.filter((row) => Number(row["commits_since"] ?? 0) > 0).length} of ${rows.length} datasets have commits since their last ingest.`);
	},
};

const phaseRetrievalHitRate: Insight = {
	id: "phase-retrieval-hit-rate",
	title: "How often phase entry finds similar history",
	sources: ["graphs", "graph nodes", "phase history"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["graph_id", "node_id", "state", "hit", "similar", "worked", "failed", "worked_rate", "median_usd", "scanned"];
		const reads = new Reads();
		let ids: string[];
		if (args.graph_id === undefined) {
			const graphs = reads.take("graphs", await ctx.sources.graphs(args.repo, GRAPH_CAP + 1));
			if (graphs === null) return reads.unavailable(columns);
			if (graphs.length > GRAPH_CAP) reads.gap("graphs", `capped-at-${GRAPH_CAP}`);
			ids = graphs.slice(0, GRAPH_CAP).map((graph) => graph.graph_id);
		} else ids = [args.graph_id];
		const listed = await mapBounded(ids, async (graphId) => ({ graphId, graph: await ctx.sources.graphNodes(graphId) }));
		const phases: Array<{ graphId: string; nodeId: string; state: string | null }> = [];
		let answered = 0;
		for (const { graphId, graph } of listed) {
			const data = reads.take("graph-nodes", graph);
			if (data === null) continue;
			answered += 1;
			for (const node of data.nodes) phases.push({ graphId, nodeId: node.node_id, state: node.state });
		}
		if (answered === 0 && ids.length > 0) return reads.unavailable(columns);
		if (phases.length > NODE_CAP) reads.gap("phase-history", `first-${NODE_CAP}-of-${phases.length}-nodes`);
		const looked = phases.slice(0, NODE_CAP);
		const histories = await mapBounded(looked, async (phase) => ({ phase, history: await ctx.sources.phaseHistory(phase.graphId, phase.nodeId) }));
		const rows: Row[] = [];
		for (const { phase, history } of histories) {
			const found = reads.take("phase-history", history);
			if (found === null) continue;
			rows.push({
				graph_id: phase.graphId,
				node_id: phase.nodeId,
				state: phase.state,
				hit: found.similar > 0,
				similar: found.similar,
				worked: found.worked,
				failed: found.failed,
				worked_rate: ratio(found.worked, found.worked + found.failed),
				median_usd: found.median_usd,
				scanned: found.scanned,
			});
		}
		if (rows.length === 0 && looked.length > 0) return reads.unavailable(columns);
		rows.sort((a, b) => Number(a["similar"]) - Number(b["similar"]));
		const hits = rows.filter((row) => row["hit"] === true).length;
		return reads.done(columns, rows, rows.length === 0 ? "No phases to look up." : `${hits} of ${rows.length} phases found similar history.`);
	},
};

const DIVERGENCE = /^(?:work\.unclaimed$|lease\.|edge\.)/;

const planningLedgerDivergence: Insight = {
	id: "planning-ledger-divergence",
	title: "Where the plan and the ledger disagree",
	sources: ["drift scan"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["kind", "severity", "graph_id", "node_id", "surface", "session_id", "surface_last_at", "detail"];
		const reads = new Reads();
		if (args.repo === undefined) {
			reads.gap("args", "repo is required");
			return reads.unavailable(columns);
		}
		const scan = reads.take("drift", await ctx.sources.drift(args.repo));
		if (scan === null) return reads.unavailable(columns);
		const lastSeen = new Map(scan.surfaces.map((entry) => [entry.surface, entry.last_ts]));
		const rows: Row[] = scan.findings
			.filter((found) => DIVERGENCE.test(found.kind) && (args.graph_id === undefined || found.graph_id === args.graph_id))
			.map((found) => ({
				kind: found.kind,
				severity: found.severity,
				graph_id: found.graph_id,
				node_id: found.node_id,
				surface: found.surface,
				session_id: found.session_id,
				surface_last_at: found.surface === null ? null : (lastSeen.get(found.surface) ?? null),
				detail: found.detail,
			}));
		rows.sort((a, b) => Number(b["severity"] === "warn") - Number(a["severity"] === "warn") || String(a["kind"]).localeCompare(String(b["kind"])));
		return reads.done(columns, rows, rows.length === 0 ? "No planning divergence found." : `${rows.length} places where the plan and the ledger disagree.`);
	},
};

const contradictionMap: Insight = {
	id: "contradiction-map",
	title: "Contradictions and the memory they touch",
	sources: ["court cases", "recent memory"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["case_id", "status", "question", "ruling", "related_entries", "needs_reverification", "writers", "newest_entry_at"];
		const reads = new Reads();
		const scope = args.scope ?? "global";
		const cases = reads.take("court", await ctx.sources.courtCases(scope));
		if (cases === null) return reads.unavailable(columns);
		const entries = reads.take("recent-memory", await ctx.sources.recentMemory(MEMORY_WINDOW));
		const wanted = canonicalMemoryScope(scope);
		const subjects = entries
			?.filter((entry) => canonicalMemoryScope(entry.scope) === wanted && entry.subject !== null)
			.map((entry) => ({ entry, words: contentWords(entry.subject ?? "") }));
		const rows: Row[] = cases.map((found) => {
			const question = contentWords(found.question);
			const related = subjects?.filter(({ words }) => words.size > 0 && ([...words].filter((word) => question.has(word)).length / words.size >= RELATED || jaccard(words, question) >= RELATED)).map(({ entry }) => entry);
			return {
				case_id: found.case_id,
				status: found.status,
				question: found.question,
				ruling: found.ruling,
				related_entries: related?.length ?? null,
				needs_reverification: related?.filter((entry) => entry.needs_reverification).length ?? null,
				writers: related === undefined ? null : [...new Set(related.map((entry) => entry.writer))].sort().join(", "),
				newest_entry_at: related?.map((entry) => entry.created).sort().at(-1) ?? null,
			};
		});
		// Unruled cases first, then the ones touching the most memory.
		rows.sort((a, b) => Number(a["ruling"] !== null) - Number(b["ruling"] !== null) || Number(b["related_entries"] ?? 0) - Number(a["related_entries"] ?? 0));
		return reads.done(columns, rows, rows.length === 0 ? "No contradictions recorded in this scope." : `${rows.length} cases; ${rows.filter((row) => row["ruling"] === null).length} unruled.`);
	},
};

const forgetBlastRadius: Insight = {
	id: "forget-blast-radius",
	title: "What forgetting a subject would remove",
	sources: ["governed forget plan (operator)"],
	requires: "operator",
	async run(ctx, args) {
		const columns = ["entry_id", "state", "scope", "kind", "writer"];
		const reads = new Reads();
		// A forget selector is a scope and a subject together.
		if (args.scope === undefined || args.ref === undefined) {
			const missing = [...(args.scope === undefined ? ["scope"] : []), ...(args.ref === undefined ? ["ref (the subject)"] : [])];
			reads.gap("args", `${missing.join(" and ")} required`);
			return reads.unavailable(columns);
		}
		const plan = reads.take("forget-plan", await ctx.sources.forgetPlan({ scope: args.scope, subject: args.ref }));
		if (plan === null) return reads.unavailable(columns);
		const rows: Row[] = plan.entries.map((entry) => ({ entry_id: entry.id, state: entry.state, scope: entry.scope, kind: entry.kind, writer: entry.writer }));
		rows.sort((a, b) => Number(b["state"] === "in-force") - Number(a["state"] === "in-force"));
		return reads.done(columns, rows, rows.length === 0 ? "Nothing would be forgotten." : `${plan.will_forget} entries would be forgotten and ${plan.left_alone} left alone; nothing was changed.`);
	},
};

const receiptFreshnessAudit: Insight = {
	id: "receipt-freshness-audit",
	title: "Memory write receipts: anchoring and agreement",
	sources: ["memory receipts (operator)"],
	requires: "operator",
	async run(ctx) {
		const columns = ["bank", "receipts", "unanchored", "oldest_unanchored_age_s", "unrecorded", "hash_mismatches", "newest_recorded_at", "newest_age_s"];
		const reads = new Reads();
		const receipts = reads.take("memory-receipts", await ctx.sources.memoryReceipts(MEMORY_WINDOW));
		if (receipts === null) return reads.unavailable(columns);
		const byBank = new Map<string, RecentMemoryReceipt[]>();
		for (const receipt of receipts) {
			const group = byBank.get(receipt.bank);
			if (group === undefined) byBank.set(receipt.bank, [receipt]);
			else group.push(receipt);
		}
		const rows: Row[] = [...byBank].map(([bank, group]) => {
			const open = group.filter((receipt) => receipt.anchor_period === null);
			const newest = group.map((receipt) => receipt.recorded_at).sort().at(-1) ?? null;
			return {
				bank,
				receipts: group.length,
				unanchored: open.length,
				oldest_unanchored_age_s: age(open.map((receipt) => receipt.recorded_at).sort()[0], ctx.now),
				unrecorded: group.filter((receipt) => receipt.entry_id === null).length,
				hash_mismatches: group.filter((receipt) => receipt.hash_matches === false).length,
				newest_recorded_at: newest,
				newest_age_s: age(newest, ctx.now),
			};
		});
		rows.sort((a, b) => Number(b["hash_mismatches"]) - Number(a["hash_mismatches"]) || Number(b["unrecorded"]) - Number(a["unrecorded"]) || Number(b["unanchored"]) - Number(a["unanchored"]));
		const bad = rows.reduce((sum, row) => sum + Number(row["hash_mismatches"]), 0);
		return reads.done(columns, rows, rows.length === 0 ? "No memory receipts recorded." : `${receipts.length} receipts across ${rows.length} banks; ${bad} disagree with their write.`);
	},
};

const briefCompositionExplain: Insight = {
	id: "brief-composition-explain",
	title: "What a brief is made of",
	sources: ["brief composition"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["part", "status", "bytes", "share"];
		const reads = new Reads();
		if (args.repo === undefined) {
			reads.gap("args", "repo is required");
			return reads.unavailable(columns);
		}
		const brief = reads.take("brief", await ctx.sources.brief(args.repo, args.graph_id));
		if (brief === null) return reads.unavailable(columns);
		if (brief.state !== "complete") reads.gap("brief", brief.state);
		if (brief.failed.length > 0) reads.gap("brief-sources", brief.failed.join(", "));
		const total = brief.sections.reduce((sum, section) => sum + section.bytes, 0);
		const sections = [...brief.sections].sort((a, b) => b.bytes - a.bytes);
		// Failed sources lead, so the row bound cannot hide them.
		const rows: Row[] = [
			...brief.failed.map((source) => ({ part: source, status: "failed", bytes: null, share: null })),
			...sections.map((section) => ({ part: section.heading, status: "included", bytes: section.bytes, share: ratio(section.bytes, total) })),
		];
		return reads.done(columns, rows, rows.length === 0 ? "The brief is empty." : `${sections.length} sections, ${total} bytes; ${brief.failed.length} sources failed.`);
	},
};

export const BATCH3: readonly Insight[] = [
	memoryFreshnessByRepo,
	recallMissDocsGap,
	docStalenessVsChurn,
	phaseRetrievalHitRate,
	planningLedgerDivergence,
	contradictionMap,
	forgetBlastRadius,
	receiptFreshnessAudit,
	briefCompositionExplain,
];
