/** CF-PLANNING-14: which events count as a landing receipt, per graph. */
import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import type { PlanningReceiptPolicy, PlanningReceiptRejection } from "../../catalogue/planning.ts";
import { action, creation, feature, walkLedger, writerOf, type Actor, type FeatureModule, type FeatureRecord, type ServerContext, type Writer } from "../../engine/types.ts";
import { planningBlockerRefusal } from "./blockers.ts";
import { actionOf, allRecords, announce, digestOf, Empty, graphGranted, graphView, holdsClaim, Id } from "./shared.ts";

const ID = "CF-PLANNING-14";
const REJECTED = "planning.receipt_policy.rejected_receipt";

export interface PolicyData extends PlanningReceiptPolicy {
	readonly approvedBy?: string;
	/** Since when the standing revision has been judged in shadow. */
	readonly shadowSince?: string;
}

const Input = z.strictObject({
	graphId: Id,
	acceptedActions: z.array(z.string().min(1).max(128)).min(1).max(32),
	minimumReceipts: z.number().int().min(1).max(16).default(1),
	independentSurface: z.boolean().default(true),
});
type Input = z.infer<typeof Input>;

const policiesOf = (context: ServerContext, graphId: string, state: readonly string[] = ["shadow", "enforced"]) =>
	allRecords<PolicyData>(context, ID, { keyPrefix: `${graphId}|`, state });

/** Whether `actor` holds a claim on any node of the graph: it may not approve or relax what judges its landings. */
async function claims(context: ServerContext, actor: Actor, graphId: string): Promise<boolean> {
	const graph = await graphView(context.deps, graphId);
	if (graph === null) throw new Error("the graph is not known");
	return holdsClaim(graph, actor.surface);
}

async function selfJudging(context: ServerContext & { record: FeatureRecord<PolicyData>; actor: Actor }): Promise<string | null> {
	const { actor, record, deps } = context;
	if (!(await graphGranted(deps, actor, record.data.graphId))) return "the graph is outside this surface's scope";
	return (await claims(context, actor, record.data.graphId)) ? "a graph's claimant cannot approve or relax the policy that judges its own landings" : null;
}

export const receiptPolicies: FeatureModule = feature<PolicyData>({
	id: ID,
	read: "surface",
	create: creation<PolicyData, Input>({
		role: "surface",
		input: Input,
		key: (input) => `${input.graphId}|${digestOf([[...input.acceptedActions].sort(), input.minimumReceipts, input.independentSurface])}`,
		guard: async (context) => ((await graphGranted(context.deps, context.actor, context.input.graphId)) ? null : "the graph is outside this surface's scope"),
		data: ({ input }) => ({ ...input }),
	}),
	actions: {
		approve: action<PolicyData, object>({
			from: ["draft"],
			to: "shadow",
			role: "peer",
			input: Empty,
			guard: selfJudging,
			data: ({ record, actor, deps }) => ({ ...record.data, approvedBy: actor.surface, shadowSince: deps.now().toISOString() }),
			effect: async (context) => {
				for (const other of await policiesOf(context, context.moved.data.graphId, ["shadow"])) if (other.key !== context.moved.key) await context.features.act(ID, other.key, "retire");
			},
			event: "planning.receipt_policy.approved",
		}),
		enforce: action<PolicyData, object>({
			from: ["shadow"],
			to: "enforced",
			role: "operator",
			input: Empty,
			async guard(context) {
				const { record, deps } = context;
				for await (const event of walkLedger(deps, { graph_id: record.data.graphId, action: REJECTED, ...(record.data.shadowSince === undefined ? {} : { since: record.data.shadowSince }) })) {
					if (writerOf(event) === "server" && event.payload["policy"] === record.key) return "a receipt was rejected in shadow since the last edit";
				}
				return null;
			},
			effect: async (context) => {
				for (const other of await policiesOf(context, context.moved.data.graphId, ["enforced"])) {
					if (other.key === context.moved.key) continue;
					await context.features.act(ID, other.key, "relax");
					await context.features.act(ID, other.key, "retire");
				}
			},
			event: "planning.receipt_policy.enforced",
		}),
		relax: action<PolicyData, object>({
			from: ["enforced"],
			to: "shadow",
			role: "operator",
			input: Empty,
			guard: async (context) => (context.actor.isServer ? null : selfJudging(context)),
			data: ({ record, deps }) => ({ ...record.data, shadowSince: deps.now().toISOString() }),
		}),
		retire: action<PolicyData, object>({ from: ["shadow"], to: "retired", role: "operator", input: Empty }),
	},
});

export interface Landing {
	readonly graphId: string;
	readonly nodeId: string;
	/** `event:<id>` references the landing cites. */
	readonly evidenceRefs: readonly string[];
	/** Who appends the landing (`writerOf` it), never the surface it names; null when unauthenticated. */
	readonly surface: Writer | null;
}

/** Graphs last seen with an enforced or only a shadow policy, for when the policy cannot be read. */
const lastSeen = new WeakMap<ServerContext["features"], Map<string, "shadow" | "enforced">>();

const failed = (event: SubstrateEvent): boolean => {
	const { passed, status, verdict } = event.payload;
	return passed === false || status === "failed" || status === "fail" || verdict === "fail" || verdict === "failed";
};

function ruleBroken(policy: PolicyData, event: SubstrateEvent | undefined, surface: Writer | null): string | null {
	if (event === undefined) return "no stored event of this graph has that id";
	const name = actionOf(event);
	if (name === null || !policy.acceptedActions.includes(name)) return `its action must be one of ${policy.acceptedActions.join(", ")}`;
	const writer = writerOf(event);
	if (writer === null) return "its writer is not authenticated";
	if (policy.independentSurface && surface === null) return "the landing's writer is not authenticated, so no receipt is independent of it";
	if (policy.independentSurface && writer === surface) return "it must be written by a surface other than the one landing";
	return failed(event) ? "it reports a failure" : null;
}

/** Judges the cited receipts by one whole revision of the graph's policy. A refusal names the rule. */
export async function planningReceiptRefusal(context: ServerContext, landing: Landing, unknown: "shadow" | "enforce"): Promise<string | null> {
	let memo = lastSeen.get(context.features);
	if (memo === undefined) {
		memo = new Map();
		lastSeen.set(context.features, memo);
	}
	let standing: FeatureRecord<PolicyData>[];
	try {
		// One read: each policy is judged as the whole revision it is here.
		standing = await policiesOf(context, landing.graphId);
	} catch {
		const seen = memo.get(landing.graphId);
		return seen === "shadow" || (seen === undefined && unknown === "shadow") ? null : "the receipt policy cannot be read, so the landing is refused";
	}
	if (standing.length === 0) return null;
	const enforced = standing.some((record) => record.state === "enforced");
	memo.set(landing.graphId, enforced ? "enforced" : "shadow");
	const wanted = new Set(landing.evidenceRefs.map((ref) => ref.replace(/^event:/, "")));
	const events = new Map<string, SubstrateEvent>();
	try {
		for await (const event of walkLedger(context.deps, { graph_id: landing.graphId })) {
			if (wanted.has(event.id)) events.set(event.id, event);
			if (events.size === wanted.size) break;
		}
	} catch {
		return enforced ? "the cited receipts cannot be read, so the landing is refused" : null;
	}
	let refusal: string | null = null;
	for (const policy of standing) {
		let qualifying = 0;
		let broken: PlanningReceiptRejection | undefined;
		for (const id of wanted) {
			const rule = ruleBroken(policy.data, events.get(id), landing.surface);
			if (rule === null) qualifying += 1;
			else broken ??= { graphId: landing.graphId, nodeId: landing.nodeId, eventRef: `event:${id}`, rule };
		}
		if (qualifying >= policy.data.minimumReceipts) continue;
		const rejection = broken ?? { graphId: landing.graphId, nodeId: landing.nodeId, eventRef: "", rule: `${policy.data.minimumReceipts} qualifying receipts are required` };
		await announce(context, REJECTED, policy.key, { graphId: landing.graphId, dedupe: digestOf([policy.key, policy.version, rejection]), payload: { ...rejection, policy: policy.key } });
		if (policy.state === "enforced") refusal = `the receipt ${rejection.eventRef} does not satisfy the policy: ${rejection.rule}`;
	}
	return refusal;
}

/** Everything a landing transition asks of this surface before it is stored. A string refuses it. */
export async function planningLandingRefusal(context: ServerContext, landing: Landing, mode: "shadow" | "enforce"): Promise<string | null> {
	return (await planningBlockerRefusal(context, landing, mode)) ?? (await planningReceiptRefusal(context, landing, mode));
}
