/** CF-PLANES-07: every graph's hash chain and anchors, verified in rotation by the service's own verifier. */
import { z } from "zod";
import type { VerifyVerdict } from "../../../service.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { ChainVerification, ChainVerificationRound } from "../../catalogue/planes.ts";
import { budgetedRotation, deadline } from "../rotation.ts";
import { appendServer, eachIsolated, sha, stored } from "./shared.ts";

export const CHAIN = "CF-PLANES-07";
export const CHAINS_PER_RUN = 20;
/** Past this a run starts no further verification, so it ends within the engine's sweep slot. */
export const VERIFY_BUDGET_MS = 30_000;
/** Settled records asked per run whether they came due, and how long that may take: each may read the ledger. */
const DUE_CHECKS_PER_RUN = 100;
const DUE_BUDGET_MS = 10_000;
const RECHECK_MS = 24 * 3_600_000;
const RETRY_MS = 15 * 60_000;
export const GRAPHS_PER_RUN = 500;
/** The longest graph id a record key holds. */
const MAX_GRAPH_ID = 256;
const none = z.object({});

export interface ChainData extends Omit<ChainVerification, "newestEventId" | "checkedAt"> {
	readonly newestEventId: string | null;
	readonly checkedAt: string | null;
	readonly reason: string | null;
}

type Verdict =
	| { readonly name: "pass"; readonly input: { newestEventId: string | null } }
	| { readonly name: "break"; readonly input: { newestEventId: string | null; firstBadEventId: string | null; reason: string } }
	| { readonly name: "unprovable"; readonly input: { reason: string } };

function judge(verdict: VerifyVerdict, newestEventId: string | null): Verdict {
	const mismatch = verdict.hours.find((hour) => hour.status === "mismatch");
	// An event with no ingest record entered the store around the append path.
	if (!verdict.chain.ok || verdict.missing.count > 0 || verdict.uncovered.count > 0 || mismatch !== undefined) {
		const firstBadEventId = verdict.chain.brokenAt ?? verdict.brokenAt ?? verdict.missing.ids[0] ?? verdict.uncovered.ids[0] ?? null;
		const reason = verdict.chain.reason ?? verdict.reason ?? (mismatch !== undefined ? `anchored root differs for ${mismatch.period_start}` : verdict.uncovered.count > 0 ? "events have no ingest record" : "events are missing");
		return { name: "break", input: { newestEventId, firstBadEventId, reason: reason.slice(0, 300) } };
	}
	if (!verdict.ok || verdict.hours.some((hour) => hour.status === "unverified")) return { name: "unprovable", input: { reason: (verdict.reason ?? "an anchor could not be verified").slice(0, 300) } };
	return { name: "pass", input: { newestEventId } };
}

const newestEvent = async (context: Pick<ServerContext, "deps">, graphId: string): Promise<string | null> => (await context.deps.ledger({ graph_id: graphId, limit: 1 }))[0]?.id ?? null;

/** Verifies a graph already in `verifying`. An unreadable store or RPC is `unprovable`, never a verdict on the chain. */
async function verify(context: ServerContext, key: string, graphId: string): Promise<void> {
	let verdict: Verdict;
	try {
		const newestEventId = await newestEvent(context, graphId);
		verdict = judge(await context.deps.substrate.verifyGraph(graphId), newestEventId);
	} catch (cause) {
		verdict = { name: "unprovable", input: { reason: String(cause instanceof Error ? cause.message : cause).slice(0, 300) } };
	}
	stored(await context.features.act(CHAIN, key, verdict.name, verdict.input));
}

const settled = budgetedRotation<ChainData>(CHAIN, { state: ["verified", "unprovable"] }, DUE_CHECKS_PER_RUN);
/** The last graph id discovery read, per engine; a restart reads from the start. */
const discoveredThrough = new WeakMap<FeatureDeps, string>();

/** Records the graphs of one page of the index; the next run reads the page after it. */
async function discover(context: ServerContext): Promise<void> {
	const { deps } = context;
	if (deps.sql === null) return;
	const after = discoveredThrough.get(deps) ?? "";
	const rows = (await deps.sql`select graph_id, repo from graph_index where graph_id > ${after} order by graph_id limit ${GRAPHS_PER_RUN}`) as { graph_id: string; repo: string | null }[];
	const last = rows.at(-1);
	if (rows.length < GRAPHS_PER_RUN || last === undefined) discoveredThrough.delete(deps);
	else discoveredThrough.set(deps, last.graph_id);
	let oversized = 0;
	await eachIsolated(rows, async (row) => {
		if (row.graph_id.length > MAX_GRAPH_ID) oversized += 1;
		else if ((await context.features.get(CHAIN, row.graph_id)) === null) stored(await context.features.create(CHAIN, { graphId: row.graph_id, repo: row.repo }));
	});
	if (oversized > 0) process.stderr.write(`[substrate] chain verification: ${oversized} graph id(s) longer than ${MAX_GRAPH_ID} characters are not verified\n`);
}

export const chainModule: FeatureModule = feature<ChainData>({
	id: CHAIN,
	read: "surface",
	create: creation({
		role: "operator",
		input: z.object({ graphId: z.string().min(1).max(MAX_GRAPH_ID), repo: z.string().max(256).nullable().default(null) }),
		key: (input) => input.graphId,
		repo: (input) => input.repo,
		data: ({ input }) => ({ graphId: input.graphId, newestEventId: null, firstBadEventId: null, checkedAt: null, reason: null }),
	}),
	actions: {
		pick: action({ from: ["due"], to: "verifying", role: "server", input: none }),
		force: action({
			from: ["due"],
			to: "verifying",
			role: "operator",
			input: none,
			effect: async (context) => verify(context, context.record.key, context.record.data.graphId),
		}),
		pass: action({
			from: ["verifying"],
			to: "verified",
			role: "server",
			input: z.object({ newestEventId: z.string().max(128).nullable() }),
			data: ({ record, input, deps }) => ({ ...record.data, newestEventId: input.newestEventId, firstBadEventId: null, reason: null, checkedAt: deps.now().toISOString() }),
			event: "planes.chain.verified",
		}),
		break: action({
			from: ["verifying"],
			to: "broken",
			role: "server",
			input: z.object({ newestEventId: z.string().max(128).nullable(), firstBadEventId: z.string().max(128).nullable(), reason: z.string().max(300) }),
			data: ({ record, input, deps }) => ({ ...record.data, ...input, checkedAt: deps.now().toISOString() }),
			// A warning, not the engine's note.
			effect: async (context) => {
				const { moved } = context;
				await appendServer(context, {
					kind: "warning",
					action: "planes.chain.broken",
					summary: `ledger chain of graph ${moved.data.graphId} is broken: ${moved.data.reason}`,
					graph_id: moved.data.graphId,
					...(moved.repo === null ? {} : { repo: moved.repo }),
					payload: { action: "planes.chain.broken", feature: CHAIN, key: moved.key, first_bad_event_id: moved.data.firstBadEventId },
					idempotency_key: `planes.chain.broken.${sha(moved.key).slice(0, 32)}.${moved.version}`,
				});
			},
		}),
		unprovable: action({
			from: ["verifying"],
			to: "unprovable",
			role: "server",
			input: z.object({ reason: z.string().max(300) }),
			data: ({ record, input, deps }) => ({ ...record.data, reason: input.reason, checkedAt: deps.now().toISOString() }),
		}),
		due: action({
			from: ["verified"],
			to: "due",
			role: "server",
			input: none,
			guard: async (context) => {
				const { record, deps } = context;
				if (record.data.checkedAt === null || deps.now().getTime() - Date.parse(record.data.checkedAt) >= RECHECK_MS) return null;
				return (await newestEvent(context, record.data.graphId)) !== record.data.newestEventId ? null : "no new events and the recheck interval has not passed";
			},
		}),
		retry: action({
			from: ["unprovable"],
			to: "due",
			role: "server",
			input: none,
			guard: ({ record, deps }) => (record.data.checkedAt === null || deps.now().getTime() - Date.parse(record.data.checkedAt) >= RETRY_MS ? null : "the retry delay has not passed"),
		}),
		recheck: action({ from: ["broken"], to: "due", role: "operator", input: none }),
	},
	queries: {
		rounds: {
			role: "operator",
			input: z.object({}),
			run: async (context) => {
				let checked = 0;
				let remaining = 0;
				let round = Number.POSITIVE_INFINITY;
				for await (const record of walkRecords<ChainData>(context, CHAIN)) {
					// A graph is picked and judged in two moves, so its version counts the checks it has had.
					const checks = Math.floor(record.version / 3);
					if (checks < round) round = checks;
					if (record.data.checkedAt === null) remaining += 1;
					else checked += 1;
				}
				const result: ChainVerificationRound = { round: Number.isFinite(round) ? round + 1 : 1, checked, remaining };
				return result;
			},
		},
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			const started = context.deps.now().getTime();
			// Neither discovery nor one record may stop the others from being verified.
			const failures: unknown[] = [];
			const isolated = (step: Promise<void>): Promise<void> => step.catch((cause: unknown) => void failures.push(cause));
			await isolated(discover(context));
			await isolated(settled(context, deadline(context.deps, DUE_BUDGET_MS), async (record) => {
				const name = record.state === "verified" ? "due" : "retry";
				// A refusal only means it is not due yet.
				const outcome = await context.features.act(CHAIN, record.key, name);
				if (!outcome.ok && outcome.code !== "dataplane.refused") stored(outcome);
			}));
			// Longest-unchanged first: a graph never checked is picked before one that came due again.
			const interrupted: FeatureRecord<ChainData>[] = await context.features.list<ChainData>(CHAIN, { state: "verifying", order: "oldest", limit: CHAINS_PER_RUN });
			const due = await context.features.list<ChainData>(CHAIN, { state: "due", order: "oldest", limit: Math.max(1, CHAINS_PER_RUN - interrupted.length) });
			let verified = 0;
			await eachIsolated([...interrupted, ...due], async (record) => {
				// The first is always verified, so a slow run still makes progress.
				if (verified > 0 && context.deps.now().getTime() - started >= VERIFY_BUDGET_MS) return;
				verified += 1;
				if (record.state === "due") stored(await context.features.act(CHAIN, record.key, "pick"));
				await verify(context, record.key, record.data.graphId);
			});
			if (failures.length > 0) throw failures[0];
		},
	},
});
