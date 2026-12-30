/** CF-PLANNING-17: `substrate.graph` documents validated, kept as revisions and compared. */
import { z } from "zod";
import { canonicalJson, contentHash, withoutMeta } from "../../../graph-model/canonical.ts";
import { diff } from "../../../graph-model/diff.ts";
import type { GraphDocument } from "../../../graph-model/types.ts";
import { validateGraph } from "../../../graph-model/validate.ts";
import type { PlanningGraphDocumentDiff, PlanningGraphDocumentRevision } from "../../catalogue/planning.ts";
import { withStringsCleaned } from "../../engine/engine.ts";
import { action, creation, feature, query, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, Empty, graphGranted, graphView, Id, RepoName, sha256 } from "./shared.ts";

const ID = "CF-PLANNING-17";
/** Room for the record around a document inside the engine's data cap. */
const MAX_DOCUMENT_BYTES = 220_000;

export interface DocumentIssue {
	readonly code: string;
	readonly path: string;
	readonly message: string;
}

export interface DocumentData extends PlanningGraphDocumentRevision {
	readonly document: GraphDocument | null;
	readonly errors: readonly DocumentIssue[];
}

interface Judged {
	readonly document: GraphDocument | null;
	readonly errors: readonly DocumentIssue[];
	readonly contentHash: string;
}

/** The redacted document and its server-computed hash, or what each validation layer reported. */
export function judgeDocument(input: unknown): Judged {
	const checked = validateGraph(input, { maxBytes: MAX_DOCUMENT_BYTES });
	if (checked.ok) {
		const document = withStringsCleaned(checked.graph) as GraphDocument;
		return { document, errors: [], contentHash: contentHash(document) };
	}
	const errors = checked.errors.slice(0, 20).map((error) => ({ code: error.code, path: error.path, message: error.message }));
	// An invalid document has no canonical form: it is named by its own text without `meta`.
	const content = input !== null && typeof input === "object" ? withoutMeta(input) : input;
	let text: string;
	try {
		text = canonicalJson(content);
	} catch {
		text = JSON.stringify(content) ?? "";
	}
	return { document: null, errors, contentHash: sha256(text) };
}

const revisionsOf = (context: ServerContext, graphId: string) => allRecords<DocumentData>(context, ID, { keyPrefix: `${graphId}|` });

const Input = z.strictObject({ graphId: Id, repo: RepoName.nullable().default(null), document: z.record(z.string(), z.unknown()) });
type Input = z.infer<typeof Input>;

const judged = (context: ServerContext & { record: FeatureRecord<DocumentData> }, valid: boolean): string | null =>
	(context.record.data.errors.length === 0) === valid ? null : valid ? "validation reported errors" : "validation passed";

export const graphDocuments: FeatureModule = feature<DocumentData>({
	id: ID,
	read: "surface",
	create: creation<DocumentData, Input>({
		role: "surface",
		input: Input,
		key: (input) => `${input.graphId}|${judgeDocument(input.document).contentHash}`,
		repo: (input) => input.repo,
		lock: ({ input }) => `planning-document:${input.graphId}`,
		async guard(context) {
			const { input, actor } = context;
			if (input.document["graphId"] !== input.graphId) return "the document names another graph id";
			const graph = await graphView(context.deps, input.graphId);
			if (graph === null) return "the graph is not registered";
			if (!(await graphGranted(context.deps, actor, input.graphId))) return "the graph's repository is not granted";
			return (graph.repo?.toLowerCase() ?? null) === (input.repo?.toLowerCase() ?? null) ? null : `name the graph's repository (${graph.repo ?? "none"})`;
		},
		async data(context) {
			const { input } = context;
			const result = judgeDocument(input.document);
			const { document } = result;
			return {
				graphId: input.graphId,
				revision: (await revisionsOf(context, input.graphId)).length + 1,
				contentHash: result.contentHash,
				producer: document?.producer.name ?? "",
				nodeCount: document?.nodes.length ?? 0,
				edgeCount: document?.edges.length ?? 0,
				document,
				errors: result.errors,
			};
		},
		async effect(context) {
			await context.features.act(ID, context.record.key, context.record.data.errors.length === 0 ? "accept" : "refuse");
		},
	}),
	actions: {
		accept: action<DocumentData, object>({
			from: ["submitted"],
			to: "valid",
			role: "server",
			input: Empty,
			guard: (context) => judged(context, true),
			event: "planning.graph_document.accepted",
			async effect(context) {
				for (const record of await revisionsOf(context, context.moved.data.graphId)) {
					if (record.state === "valid" && record.data.revision < context.moved.data.revision) await context.features.act(ID, record.key, "supersede");
				}
			},
		}),
		refuse: action<DocumentData, object>({ from: ["submitted"], to: "invalid", role: "server", input: Empty, guard: (context) => judged(context, false), event: "planning.graph_document.rejected" }),
		supersede: action<DocumentData, object>({
			from: ["valid"],
			to: "superseded",
			role: "server",
			input: Empty,
			async guard(context) {
				const { data } = context.record;
				const later = (await revisionsOf(context, data.graphId)).some((record) => record.data.revision > data.revision && (record.state === "valid" || record.state === "superseded"));
				return later ? null : "no later valid revision is stored";
			},
		}),
	},
	queries: {
		/** Validation alone: answered with no storage at all. */
		validate: query<{ document: Record<string, unknown> }>({
			role: "surface",
			input: z.strictObject({ document: z.record(z.string(), z.unknown()) }),
			async run(context) {
				const result = judgeDocument(context.input.document);
				return { valid: result.errors.length === 0, errors: result.errors, contentHash: result.document === null ? null : result.contentHash };
			},
		}),
		diff: query<{ graphId: string; from: number; to: number }>({
			role: "surface",
			input: z.strictObject({ graphId: Id, from: z.number().int().min(1), to: z.number().int().min(1) }),
			async run(context) {
				const { graphId, from, to } = context.input;
				if (!(await graphGranted(context.deps, context.actor, graphId))) return { found: false };
				const revisions = await revisionsOf(context, graphId);
				const at = (revision: number) => revisions.find((record) => record.data.revision === revision)?.data.document ?? null;
				const a = at(from);
				const b = at(to);
				if (a === null || b === null) return { found: false };
				const { nodes } = diff(a, b);
				const result: PlanningGraphDocumentDiff = { graphId, from, to, added: nodes.added.map((node) => node.id), removed: nodes.removed.map((node) => node.id), changed: nodes.changed.map((change) => change.id) };
				return { found: true, ...result };
			},
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for (const record of await allRecords<DocumentData>(context, ID, { state: "submitted" })) await context.features.act(ID, record.key, record.data.errors.length === 0 ? "accept" : "refuse");
		},
	},
});
