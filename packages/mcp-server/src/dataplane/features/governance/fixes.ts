/** CF-GOVERNANCE-15 independent fix verification assignment, over the reserved `verdict.record` provenance chain. */
import { z } from "zod";
import type { GovernanceFixReview, GovernanceFixVerdict } from "../../catalogue/governance.ts";
import { foldVerdicts, repoOfPr, VERDICT_RECORD_ACTION, VERDICT_SESSION, type VerdictGraph, type VerdictNode } from "../../../verdict-graph.ts";
import { action, creation, feature, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { after, attempt, events, Id, past, records } from "./common.ts";

const REVIEW = "CF-GOVERNANCE-15";
const DUE_SECONDS = 2 * 86_400;
const none = z.strictObject({});

export interface FixData extends GovernanceFixReview {
	readonly prUrl: string | null;
	readonly fixedAt: string;
	readonly verdict?: GovernanceFixVerdict;
}

/** The verdict graph in chain order. Throws when the chain cannot be read: then nothing advances. */
async function graph(context: ServerContext): Promise<VerdictGraph> {
	const chain = (await events(context, { session_id: VERDICT_SESSION })).reverse();
	return foldVerdicts(chain.map((event) => ({ surface: event.surface, ts: event.ts, payload: event.payload })));
}

/** For each finding, the re-reviews recorded after the fix that judge it. */
async function reviews(context: ServerContext, data: FixData): Promise<VerdictNode[][]> {
	const nodes = [...(await graph(context)).nodes.values()].filter((node) => node.node_kind === "rereview" && node.at >= data.fixedAt);
	return data.findingRefs.map((ref) => nodes.filter((node) => node.targets.includes(ref)));
}
const resolvedBy = (found: VerdictNode[][], accept: (by: string) => boolean): boolean => found.length > 0 && found.every((list) => list.some((node) => node.outcome === "resolved" && accept(node.by)));
const verdictOf = (found: VerdictNode[][], by: (who: string) => boolean, outcome: GovernanceFixVerdict["outcome"]): GovernanceFixVerdict | undefined => {
	const node = found.flat().find((item) => item.outcome === outcome && by(item.by));
	return node === undefined ? undefined : { reReviewRef: node.ref, outcome, independent: true };
};

const Input = z.strictObject({ fixRef: Id });
type Input = z.infer<typeof Input>;
const fixLock = ({ record }: { record: { key: string } }) => `fix|${record.key}`;

const review = feature<FixData>({
	id: REVIEW,
	read: "surface",
	create: creation<FixData, Input>({
		role: "surface",
		input: Input,
		key: (input) => input.fixRef,
		async guard(context) {
			return (await graph(context)).nodes.get(context.input.fixRef)?.node_kind === "fix" ? null : "no such fix on the provenance chain";
		},
		async data(context) {
			const node = (await graph(context)).nodes.get(context.input.fixRef);
			if (node === undefined) throw new Error("the fix cannot be read");
			return { fixRef: node.ref, findingRefs: node.targets, fixer: node.by, reviewer: null, dueAt: null, prUrl: node.pr_url, fixedAt: node.at };
		},
		async effect(context) {
			await attempt(context, REVIEW, context.record.key, ["verify", "selfCertify"]);
		},
		event: "governance.fix_review.opened",
	}),
	actions: {
		claim: action<FixData, Record<string, never>>({
			from: ["unassigned", "self_certified"],
			to: "assigned",
			role: "surface",
			input: none,
			lock: fixLock,
			async guard(context) {
				const { record, actor } = context;
				if (actor.surface === record.data.fixer) return "the fixer does not review its own fix";
				const repo = record.data.prUrl === null ? null : repoOfPr(record.data.prUrl);
				return repo !== null && (await context.deps.substrate.scopedRepoRefusal("dataplane_act", actor.surface, repo, false)) !== null ? "the finding's repository is not granted" : null;
			},
			data: (context) => ({ ...context.record.data, reviewer: context.actor.surface, dueAt: after(context, DUE_SECONDS) }),
			event: "governance.fix_review.assigned",
		}),
		lapse: action<FixData, Record<string, never>>({
			from: ["assigned"],
			to: "unassigned",
			role: "operator",
			input: none,
			async guard(context) {
				const { record, actor } = context;
				if (!actor.isServer) return null;
				const { dueAt, reviewer } = record.data;
				if (dueAt === null || !past(context, dueAt)) return "the review is not overdue";
				return (await reviews(context, record.data)).flat().some((node) => node.by === reviewer) ? "the assignee recorded a re-review" : null;
			},
			data: ({ record }) => ({ ...record.data, reviewer: null, dueAt: null }),
		}),
		verify: action<FixData, Record<string, never>>({
			from: ["assigned", "unassigned"],
			to: "verified",
			role: "server",
			input: none,
			async guard(context) {
				const { record } = context;
				const { reviewer, fixer } = record.data;
				const accept = record.state === "assigned" ? (by: string) => by === reviewer : (by: string) => by !== fixer;
				return resolvedBy(await reviews(context, record.data), accept) ? null : "not every finding has an independent resolved re-review";
			},
			async data(context) {
				const { data } = context.record;
				const verdict = verdictOf(await reviews(context, data), (by) => by !== data.fixer, "resolved");
				return verdict === undefined ? data : { ...data, verdict };
			},
			event: "governance.fix_review.verified",
		}),
		reject: action<FixData, Record<string, never>>({
			from: ["assigned"],
			to: "rejected",
			role: "server",
			input: none,
			async guard(context) {
				const { data } = context.record;
				return verdictOf(await reviews(context, data), (by) => by === data.reviewer, "unresolved") === undefined ? "the assignee has not recorded unresolved" : null;
			},
			async data(context) {
				const { data } = context.record;
				const verdict = verdictOf(await reviews(context, data), (by) => by === data.reviewer, "unresolved");
				return verdict === undefined ? data : { ...data, verdict };
			},
			event: "governance.fix_review.rejected",
		}),
		selfCertify: action<FixData, Record<string, never>>({
			from: ["unassigned"],
			to: "self_certified",
			role: "server",
			input: none,
			async guard(context) {
				const { data } = context.record;
				const found = await reviews(context, data);
				return resolvedBy(found, (by) => by === data.fixer) && !resolvedBy(found, (by) => by !== data.fixer) ? null : "the fixer is not the only resolver";
			},
			event: "governance.fix_review.self_certified",
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === VERDICT_RECORD_ACTION,
		async handle(event, context) {
			const { node_kind: kind, ref } = event.payload;
			if (kind === "fix" && typeof ref === "string") await context.features.create(REVIEW, { fixRef: ref });
			if (kind !== "rereview") return;
			for (const record of await records<FixData>(context, REVIEW, ["assigned", "unassigned"])) await attempt(context, REVIEW, record.key, record.state === "assigned" ? ["verify", "reject"] : ["verify", "selfCertify"]);
		},
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for (const record of await records<FixData>(context, REVIEW, ["assigned", "unassigned"])) await attempt(context, REVIEW, record.key, record.state === "assigned" ? ["verify", "reject", "lapse"] : ["verify", "selfCertify"]);
		},
	},
});

export const fixModules: readonly FeatureModule[] = [review];
