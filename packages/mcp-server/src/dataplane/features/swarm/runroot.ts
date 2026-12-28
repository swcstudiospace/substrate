/** CF-SWARM-13: a finished run's gate evidence rooted, written to the ledger and covered by the hourly anchor. */
import { HOUR_MS, hourIso, hourStart, merkleProofHex, merkleRootHex } from "@substrate/ledger";
import { z } from "zod";
import { eventHash } from "../../../event.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { SwarmRunProof, SwarmRunRoot } from "../../catalogue/swarm.ts";
import { action, creation, feature, query, walkLedger, writerOf } from "../../engine/types.ts";
import type { FeatureDeps, ServerContext } from "../../engine/types.ts";
import { everyRecord, reason } from "./shared.ts";

const ID = "CF-SWARM-13";
const ROOT_ACTION = "swarm.run.root";
/** A run with more events than this is not sealed: a root over part of its evidence would claim the whole. */
const MAX_RUN_EVENTS = 100_000;
const DONE = new Set(["completed", "canceled", "duplicate"]);

export interface Leaf {
	readonly eventId: string;
	readonly hash: string;
}

export interface RunRootData {
	readonly run: SwarmRunRoot;
	readonly leaves: readonly Leaf[];
	readonly anchor: { readonly periodStart: string; readonly root: string; readonly txSig: string; readonly eventId: string; readonly eventHash: string } | null;
}

const runId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const key = z.string().min(1).max(256);
const INPUT = z.object({ runId, root: hex });
const NONE = z.object({}).strict();

const actionOf = (event: SubstrateEvent): string => event.action ?? String(event.payload["action"] ?? "");
const isGate = (event: SubstrateEvent): boolean => {
	const name = actionOf(event);
	return !name.startsWith("event.gate.") && /(^|\.)gate(\.|$)/.test(name);
};

/** The run's events that `keep` wants, over every page of the run. */
async function runEvents(deps: FeatureDeps, run: string, keep: (event: SubstrateEvent) => boolean): Promise<SubstrateEvent[]> {
	const kept: SubstrateEvent[] = [];
	let read = 0;
	for await (const event of walkLedger(deps, { graph_id: run }, MAX_RUN_EVENTS + 1)) {
		read += 1;
		if (read > MAX_RUN_EVENTS) throw new Error("the run has more events than can be sealed");
		if (keep(event)) kept.push(event);
	}
	return kept;
}

async function gateLeaves(deps: FeatureDeps, run: string): Promise<Leaf[]> {
	const events = await runEvents(deps, run, isGate);
	events.sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
	return events.map((event) => ({ eventId: event.id, hash: event.hash }));
}

async function terminal(deps: FeatureDeps, run: string): Promise<boolean> {
	const graph = await deps.substrate.index?.getGraph(run);
	return graph !== undefined && graph !== null && graph.nodes.length > 0 && graph.nodes.every((node) => node.state !== null && DONE.has(node.state));
}

/** The server's append of this root, or null. Throws when the ledger cannot answer. */
async function submission(deps: FeatureDeps, run: SwarmRunRoot): Promise<SubstrateEvent | null> {
	for await (const event of walkLedger(deps, { graph_id: run.runId, action: ROOT_ACTION })) {
		if (writerOf(event) === "server" && event.payload["root"] === run.root) return event;
	}
	return null;
}

/**
 * The anchored hour that holds the submission. The job's note only says when to look: the proof is the ledger's own
 * verification of that hour, which reads the memo transaction back from the chain and checks its signer.
 */
async function anchorOf(deps: FeatureDeps, run: SwarmRunRoot): Promise<NonNullable<RunRootData["anchor"]> | null> {
	const appended = await submission(deps, run);
	if (appended === null) return null;
	const first = hourStart(Date.parse(appended.ts));
	/* An event is filed in the hour it was ingested, which may be the hour after its own time. */
	for (const period of [first, first + HOUR_MS]) {
		const periodStart = hourIso(period);
		const notes = await deps.ledger({ session_id: `anchor:${periodStart.slice(0, 13)}`, limit: 50 });
		if (!notes.some((event) => event.payload["action"] === "anchor" && event.payload["period_start"] === periodStart)) continue;
		const digest = await deps.substrate.hourDigest(period, deps.now().getTime());
		if (digest.root === null || !digest.event_ids.includes(appended.id)) continue;
		const verdict = await deps.substrate.verifyGraph(run.runId, { now: deps.now().getTime() });
		const hour = verdict.hours.find((report) => report.period_start === periodStart);
		if (hour?.status !== "anchored" || hour.root !== digest.root || hour.tx_sig === undefined) continue;
		return { periodStart, root: digest.root, txSig: hour.tx_sig, eventId: appended.id, eventHash: appended.hash };
	}
	return null;
}

/** Why the run's anchored root no longer proves, or null. */
async function rootProblem(deps: FeatureDeps, data: RunRootData): Promise<string | null> {
	const { anchor, run, leaves } = data;
	if (anchor === null) return "not anchored";
	if (merkleRootHex(leaves.map((leaf) => leaf.hash)) !== run.root) return "the leaf is not under the run root";
	const appended = await submission(deps, run);
	if (appended === null) return "the root is no longer on the ledger";
	const { hash: _appendedHash, ...appendedContent } = appended;
	if (appended.id !== anchor.eventId || eventHash(appendedContent) !== anchor.eventHash) return "the root's ledger event was altered";
	const digest = await deps.substrate.hourDigest(Date.parse(anchor.periodStart), deps.now().getTime());
	return digest.root === anchor.root && digest.event_ids.includes(anchor.eventId) ? null : "the anchored hour no longer matches the memo root";
}

async function step(context: ServerContext, name: "seal" | "submit" | "confirm" | "reject", state: string): Promise<void> {
	for (const record of await everyRecord<RunRootData>(context, ID, { state })) await context.features.act(ID, record.key, name);
}

/** The anchor the confirm guard verified, handed to `data` of the same move so the chain is read once. */
const verified = new WeakMap<object, NonNullable<RunRootData["anchor"]>>();

export const runRoot = feature<RunRootData>({
	id: ID,
	create: creation<RunRootData, z.infer<typeof INPUT>>({
		role: "surface",
		input: INPUT,
		key: (input) => `${input.runId}:${input.root}`,
		data: ({ input }) => ({ run: { runId: input.runId, root: input.root, leafCount: 0, sealedAt: "" }, leaves: [], anchor: null }),
		effect: async ({ features, record }) => {
			await features.act(ID, record.key, "seal");
		},
	}),
	actions: {
		seal: action<RunRootData, z.infer<typeof NONE>>({
			from: ["open"],
			to: "sealed",
			role: "owner",
			input: NONE,
			guard: async ({ record, deps }) => {
				try {
					if (!(await terminal(deps, record.data.run.runId))) return "the run is not terminal";
					const leaves = await gateLeaves(deps, record.data.run.runId);
					if (leaves.length === 0) return "the run has no gate evidence";
					return merkleRootHex(leaves.map((leaf) => leaf.hash)) === record.data.run.root ? null : "the root does not match the gate evidence on the ledger";
				} catch (cause) {
					return reason(cause);
				}
			},
			data: async ({ record, deps }) => {
				const leaves = await gateLeaves(deps, record.data.run.runId);
				return { ...record.data, leaves, run: { ...record.data.run, leafCount: leaves.length, sealedAt: deps.now().toISOString() } };
			},
			effect: async ({ features, moved }) => {
				await features.act(ID, moved.key, "submit");
			},
			event: "swarm.run.sealed",
		}),
		submit: action<RunRootData, z.infer<typeof NONE>>({
			from: ["sealed"],
			to: "submitted",
			role: "owner",
			input: NONE,
			/* The append is idempotent; a refused one moves the record back. */
			effect: async ({ features, deps, moved }) => {
				const { run } = moved.data;
				const result = await deps.substrate.emit({
					surface: "substrate",
					kind: "note",
					summary: `swarm run ${run.runId} gate evidence root`,
					graph_id: run.runId,
					session_id: `swarm-run:${run.runId}`,
					idempotency_key: `swarm-run-root:${run.runId}:${run.root}`,
					payload: { action: ROOT_ACTION, run_id: run.runId, root: run.root, leaf_count: run.leafCount },
				}, { writer: "server" });
				if (!result.stored) await features.act(ID, moved.key, "reject");
			},
		}),
		reject: action<RunRootData, z.infer<typeof NONE>>({
			from: ["submitted"],
			to: "sealed",
			role: "server",
			input: NONE,
			guard: async ({ record, deps }) => {
				try {
					return (await submission(deps, record.data.run)) === null ? null : "the root is on the ledger";
				} catch {
					return "the ledger cannot say whether the append landed";
				}
			},
		}),
		confirm: action<RunRootData, z.infer<typeof NONE>>({
			from: ["submitted"],
			to: "anchored",
			role: "surface",
			input: NONE,
			guard: async ({ record, deps }) => {
				try {
					const anchor = await anchorOf(deps, record.data.run);
					if (anchor === null) return "no confirmed anchor holds the root yet";
					verified.set(record, anchor);
					return null;
				} catch (cause) {
					return reason(cause);
				}
			},
			data: ({ record }) => {
				const anchor = verified.get(record);
				if (anchor === undefined) throw new Error("the anchor was not verified");
				return { ...record.data, anchor };
			},
		}),
	},
	queries: {
		preview: query<{ runId: string }>({
			role: "surface",
			input: z.object({ runId }),
			run: async ({ input, deps }) => {
				const leaves = await gateLeaves(deps, input.runId);
				return { terminal: await terminal(deps, input.runId), leafCount: leaves.length, root: leaves.length === 0 ? null : merkleRootHex(leaves.map((leaf) => leaf.hash)) };
			},
		}),
		proof: query<{ key: string; eventId: string }>({
			role: "surface",
			input: z.object({ key, eventId: z.string().min(1).max(128) }),
			run: async ({ input, features }): Promise<{ status: "pending" | "anchored" | "unknown"; proof: (SwarmRunProof & { index: number; size: number }) | null }> => {
				const record = await features.get<RunRootData>(ID, input.key);
				if (record === null) return { status: "unknown", proof: null };
				const { leaves, run, anchor } = record.data;
				if (record.state !== "anchored" || anchor === null) return { status: "pending", proof: null };
				const index = leaves.findIndex((leaf) => leaf.eventId === input.eventId);
				const leaf = leaves[index];
				if (leaf === undefined) return { status: "unknown", proof: null };
				const { path, size } = merkleProofHex(
					leaves.map((entry) => entry.hash),
					index,
				);
				return { status: "anchored", proof: { runId: run.runId, leaf: leaf.hash, siblings: path, anchorRoot: anchor.root, anchorTx: anchor.txSig, index, size } };
			},
		}),
		verify: query<{ key: string }>({
			role: "surface",
			input: z.object({ key }),
			run: async ({ input, features, deps }) => {
				const record = await features.get<RunRootData>(ID, input.key);
				if (record === null || record.state !== "anchored") return { verified: false, status: "pending", failures: [] };
				const sealed = new Set(record.data.leaves.map((leaf) => leaf.eventId));
				const events = new Map((await runEvents(deps, record.data.run.runId, (event) => sealed.has(event.id))).map((event) => [event.id, event]));
				const unrooted = await rootProblem(deps, record.data);
				const failures: { eventId: string; problem: string }[] = [];
				for (const leaf of record.data.leaves) {
					const event = events.get(leaf.eventId);
					let problem = unrooted;
					if (event === undefined) problem = "the evidence event is gone";
					else {
						const { hash: _stored, ...content } = event;
						if (eventHash(content) !== leaf.hash) problem = "the evidence was altered after sealing";
					}
					if (problem !== null) failures.push({ eventId: leaf.eventId, problem });
				}
				return { verified: failures.length === 0, status: "anchored", failures };
			},
		}),
	},
	observe: {
		wants: (event) => event.surface === "substrate" && event.kind === "note" && event.payload["action"] === "anchor",
		handle: (_event, context) => step(context, "confirm", "submitted"),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			await step(context, "seal", "open");
			await step(context, "submit", "sealed");
			await step(context, "confirm", "submitted");
			await step(context, "reject", "submitted");
		},
	},
	observedEvents: ["ledger.anchor.sent"],
});
