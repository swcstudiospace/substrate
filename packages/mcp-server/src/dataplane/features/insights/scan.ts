/** CF-INSIGHTS-05: a per-loop insight over every granted graph, a few at a time, resumable from its cursor. */
import { z } from "zod";
import type { InsightScan, InsightScanChunk } from "../../catalogue/insights.ts";
import { action, type ActionContext, creation, feature, type FeatureModule, walkRecords } from "../../engine/types.ts";
import type { GraphRef, InsightsPorts } from "./ports.ts";
import { insightRefusal, isOperatorSurface, NONE, RepoName, repoGranted, SurfaceName } from "./shared.ts";
import type { Row } from "./watch.ts";

export const SCAN = "CF-INSIGHTS-05";
export const SCAN_CHUNK = 10;
const RETRY_BUDGET = 3;
const STEPS_PER_SWEEP = 6;
const ROW_BYTES = 180_000;

export interface ScanData {
	readonly scan: InsightScan;
	/** Graphs still to fold, in order. */
	readonly queue: readonly GraphRef[];
	readonly failed: readonly GraphRef[];
	readonly chunks: readonly InsightScanChunk[];
	/** Gaps a retry cannot close: a cut graph list, a chunk that answered only in part, or rows the record could not hold. */
	readonly listGaps: readonly string[];
}

const create = z.strictObject({ insightId: z.string().regex(/^[a-z0-9-]{1,64}$/), repo: RepoName.optional() });

const gapsOf = (data: ScanData): number => data.listGaps.length + data.chunks.reduce((sum, chunk) => sum + chunk.gaps.length, 0);

async function fold(context: ActionContext<ScanData, unknown>, ports: InsightsPorts): Promise<ScanData> {
	const { record, deps } = context;
	const data = record.data;
	const surface = SurfaceName.parse(data.scan.requestedBy);
	const part = data.queue.slice(0, SCAN_CHUNK);
	const granted = part.filter((graph) => repoGranted(deps, surface, graph.repo));
	const gaps = part.filter((graph) => !granted.includes(graph)).map((graph) => `graph ${graph.graph_id}: repository no longer granted`);
	let failed = part.filter((graph) => !granted.includes(graph));
	const listGaps = [...data.listGaps];
	let rows: readonly Row[] = [];
	if (granted.length > 0) {
		let reason = "";
		let done = false;
		for (let attempt = 0; attempt < RETRY_BUDGET && !done; attempt += 1) {
			try {
				const { answer, perGraph } = await ports.runOnGraphs(deps, { surface, isOperator: isOperatorSurface(deps, surface) }, data.scan.insightId, { limit: "50" }, granted);
				if (!answer.ok) reason = answer.problem;
				else if (answer.state === "unavailable") reason = answer.reason ?? "unavailable";
				else if (!perGraph) {
					reason = "the insight does not read graphs, so it cannot be scanned";
					break;
				} else {
					done = true;
					rows = answer.rows;
					if (answer.state === "partial" || answer.truncated) {
						// The rows are kept, so a retry could only repeat them: the gap stays.
						listGaps.push(`graphs ${granted.map((graph) => graph.graph_id).join(",")}: ${answer.reason ?? "rows cut at the limit"}`.slice(0, 400));
					}
				}
			} catch (cause) {
				reason = cause instanceof Error ? cause.message : String(cause);
			}
		}
		if (!done) {
			gaps.push(`graphs ${granted.map((graph) => graph.graph_id).join(",")}: ${reason}`.slice(0, 400));
			failed = [...failed, ...granted];
		}
	}
	const held = JSON.stringify(data.chunks).length;
	if (held + JSON.stringify(rows).length > ROW_BYTES) {
		// A retry would not re-fold these graphs, so the gap stays.
		listGaps.push(`graphs ${granted.map((graph) => graph.graph_id).join(",")}: ${rows.length} row(s) dropped: the scan record is full`.slice(0, 400));
		rows = [];
	}
	const chunk: InsightScanChunk = { scanKey: record.key, index: data.chunks.length, rows, gaps };
	return {
		...data,
		scan: { ...data.scan, cursor: data.scan.cursor + part.length },
		queue: data.queue.slice(part.length),
		failed: [...data.failed, ...failed],
		chunks: [...data.chunks, chunk],
		listGaps,
	};
}

export function scanModule(ports: InsightsPorts): FeatureModule {
	const lock = ({ record }: ActionContext<ScanData, unknown>): string => `insights.scan:${record.key}`;
	const requester = (context: ActionContext<ScanData, unknown>): string | null =>
		context.actor.isServer || context.actor.isOperator || context.actor.surface === context.record.data.scan.requestedBy ? null : "only the requester or an operator";
	return feature<ScanData>({
		id: SCAN,
		create: creation<ScanData, z.infer<typeof create>>({
			role: "surface",
			input: create,
			key: (input, actor) => `${actor.surface}|${input.insightId}|${input.repo ?? ""}|${new Date().toISOString().slice(0, 10)}`,
			repo: (input) => input.repo,
			guard: ({ input, actor, deps }) => insightRefusal(deps, ports, actor.surface, input.insightId, input.repo, actor.isOperator),
			data: ({ input, actor }) => ({
				scan: { insightId: input.insightId, graphIds: [], cursor: 0, requestedBy: actor.surface, ...(input.repo === undefined ? {} : { repo: input.repo }) },
				queue: [],
				failed: [],
				chunks: [],
				listGaps: [],
			}),
		}),
		actions: {
			start: action<ScanData, unknown>({
				from: ["queued"],
				to: "scanning",
				role: "owner",
				input: NONE,
				lock,
				guard: ({ record, deps }) => insightRefusal(deps, ports, record.owner, record.data.scan.insightId, record.data.scan.repo),
				data: async ({ record, deps }) => {
					const list = await ports.graphs(deps, record.owner, record.repo);
					if (!list.ok) throw new Error(`the graph list is unreadable: ${list.reason}`);
					const queue = list.graphs.filter((graph) => repoGranted(deps, record.owner, graph.repo));
					return { ...record.data, scan: { ...record.data.scan, graphIds: queue.map((graph) => graph.graph_id) }, queue, listGaps: list.partial === undefined ? [] : [list.partial] };
				},
			}),
			step: action<ScanData, unknown>({
				from: ["scanning"],
				to: "scanning",
				role: "server",
				repeat: "move",
				input: NONE,
				lock,
				guard: ({ record }) => (record.data.queue.length > 0 ? null : "every graph has been folded"),
				data: (context) => fold(context, ports),
			}),
			finish: action<ScanData, unknown>({
				from: ["scanning"],
				to: "complete",
				role: "server",
				input: NONE,
				lock,
				guard: ({ record }) => (record.data.queue.length === 0 && gapsOf(record.data) === 0 ? null : "the cursor has not passed the last graph without a gap"),
				event: "insights.scan.completed",
			}),
			stop_incomplete: action<ScanData, unknown>({
				from: ["scanning"],
				to: "incomplete",
				role: "server",
				input: NONE,
				lock,
				guard: ({ record }) => (record.data.queue.length === 0 && gapsOf(record.data) > 0 ? null : "no chunk has spent its retry budget"),
				event: "insights.scan.incomplete",
			}),
			retry: action<ScanData, unknown>({
				from: ["incomplete"],
				to: "scanning",
				role: "owner",
				input: NONE,
				lock,
				guard: (context) => requester(context) ?? (context.record.data.failed.length > 0 ? null : "no failed chunk to retry"),
				data: ({ record }) => ({
					...record.data,
					scan: { ...record.data.scan, cursor: record.data.scan.cursor - record.data.failed.length },
					queue: record.data.failed,
					failed: [],
					chunks: record.data.chunks.map((chunk) => ({ ...chunk, gaps: [] })),
				}),
			}),
			cancel: action<ScanData, unknown>({ from: ["queued", "scanning"], to: "cancelled", role: "owner", input: NONE, lock }),
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for await (const record of walkRecords<ScanData>(context, SCAN, { state: ["queued", "scanning"] })) {
					if (record.state === "queued") await context.features.act(SCAN, record.key, "start");
					for (let steps = 0; steps < STEPS_PER_SWEEP; steps += 1) if (!(await context.features.act(SCAN, record.key, "step")).ok) break;
					if (!(await context.features.act(SCAN, record.key, "finish")).ok) await context.features.act(SCAN, record.key, "stop_incomplete");
				}
			},
		},
	});
}
