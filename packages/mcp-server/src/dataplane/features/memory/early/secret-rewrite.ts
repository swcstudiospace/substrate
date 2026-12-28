/** CF-MEMORY-12: applying a new secret rule to documents already retained. */
import { z } from "zod";
import { sha256Hex } from "../../../../event.ts";
import { bankForSurface, type HindsightDocument } from "../../../../planes/hindsight.ts";
import { redactPattern } from "../../../../redact.ts";
import type { RedactionRewrite } from "../../../catalogue/memory.ts";
import { action, creation, feature, type FeatureModule, type ServerContext } from "../../../engine/types.ts";
import { allRecords, treeView } from "../common.ts";
import { BANK, DOCUMENT_ID, entryItem, isForgotten, NO_INPUT, putDocument, readDocument, readEntry, removeDocument, type DocumentRef, type Plane } from "./shared.ts";

const FEATURE = "CF-MEMORY-12";

type RewriteData = RedactionRewrite & DocumentRef & { readonly pattern: string };

const INPUT = z.object({
	ruleId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
	pattern: z.string().min(4).max(200),
	bank: BANK,
	documentId: DOCUMENT_ID,
});

const matches = (text: string, pattern: string): boolean => new RegExp(pattern).test(text);

export function secretRewriteModule(plane: Plane): FeatureModule {
	const text = async (ref: DocumentRef): Promise<string | null | undefined> => {
		const read = await readDocument(plane, ref);
		if (!read.ok) return undefined;
		return read.document === null ? null : read.document.text;
	};

	/**
	 * Replaces the document with the redacted form of what it should hold now. A source superseded meanwhile is replaced by
	 * its successor's text and a forgotten one is deleted, so old text is never put back.
	 */
	const replace = async (context: ServerContext, data: RewriteData, document: HindsightDocument): Promise<void> => {
		const { deps } = context;
		const entryId = document.metadata["entry_id"];
		const source = typeof entryId === "string" && deps.substrate.index ? await readEntry(deps, entryId) : null;
		if (source?.superseded_by) {
			const successor = isForgotten(source) ? null : await readEntry(deps, source.superseded_by);
			if (successor === null || !source.subject || successor.subject !== source.subject) {
				await removeDocument(plane, data);
				return;
			}
			// Any bank but the writer's own is a tree bank: a successor not every surface may read does not go there.
			const own = data.bank === bankForSurface({ bankPrefix: plane.prefix() }, successor.writer);
			const held = own ? successor : (await treeView(context))(successor);
			if (held === null) {
				await removeDocument(plane, data);
				return;
			}
			const item = entryItem(held, data.documentId);
			await putDocument(plane, data.bank, { ...item, content: redactPattern(item.content, data.pattern), tags: document.tags });
			return;
		}
		if (document.text === undefined) return;
		const metadata = Object.fromEntries(Object.entries(document.metadata).flatMap(([name, value]) => (typeof value === "string" ? [[name, value]] : [])));
		await putDocument(plane, data.bank, { content: redactPattern(document.text, data.pattern), tags: document.tags, metadata, document_id: data.documentId });
	};

	const rewrite = async (context: ServerContext, key: string, data: RewriteData): Promise<void> => {
		const read = await readDocument(plane, data);
		if (read.ok && read.document !== null && read.document.text !== undefined && matches(read.document.text, data.pattern)) {
			await replace(context, data, read.document);
			// The source may have changed between the read and the write.
			const after = await readDocument(plane, data);
			if (after.ok && after.document !== null) {
				const entryId = after.document.metadata["entry_id"];
				const source = typeof entryId === "string" && context.deps.substrate.index ? await readEntry(context.deps, entryId) : null;
				if (source?.superseded_by) await replace(context, data, after.document);
			}
		}
		const done = await context.features.act(FEATURE, key, "rewritten");
		if (!done.ok) await context.features.act(FEATURE, key, "failed");
	};

	return feature<RewriteData>({
		id: FEATURE,
		create: creation<RewriteData, z.infer<typeof INPUT>>({
			role: "operator",
			input: INPUT,
			key: (input) => `${input.ruleId}:${sha256Hex(`${input.bank}/${input.documentId}`)}`,
			guard: async ({ input, features }) => {
				// A rerun replays the finished record; its document no longer matches.
				if ((await features.get(FEATURE, `${input.ruleId}:${sha256Hex(`${input.bank}/${input.documentId}`)}`)) !== null) return null;
				try {
					new RegExp(input.pattern);
				} catch {
					return "pattern is not a regular expression";
				}
				const held = await text(input);
				if (held === undefined) return "the document cannot be read";
				return held !== null && matches(held, input.pattern) ? null : "the rule hits nothing in this document";
			},
			data: async ({ input }) => {
				const held = (await text(input)) ?? "";
				return { ...input, oldSha256: sha256Hex(held), newSha256: sha256Hex(redactPattern(held, input.pattern)) };
			},
			effect: async ({ record, features }) => {
				await features.act(FEATURE, record.key, "rewrite");
			},
		}),
		actions: {
			rewrite: action<RewriteData, object>({
				from: ["MATCHED"],
				to: "REWRITING",
				role: "operator",
				input: NO_INPUT,
				effect: async (context) => rewrite(context, context.record.key, context.record.data),
			}),
			rewritten: action<RewriteData, object>({
				from: ["REWRITING"],
				to: "REWRITTEN",
				role: "server",
				input: NO_INPUT,
				guard: async ({ record }) => {
					const held = await text(record.data);
					return held === null || (held !== undefined && !matches(held, record.data.pattern)) ? null : "the redacted document has not replaced the old one";
				},
				event: "memory.redaction.rewritten",
			}),
			failed: action<RewriteData, object>({
				from: ["REWRITING"],
				to: "FAILED",
				role: "server",
				input: NO_INPUT,
				guard: async ({ record }) => {
					const held = await text(record.data);
					return held === null || (held !== undefined && !matches(held, record.data.pattern)) ? "the replace succeeded" : null;
				},
			}),
			retry: action<RewriteData, object>({
				from: ["FAILED"],
				to: "REWRITING",
				role: "operator",
				input: NO_INPUT,
				effect: async (context) => rewrite(context, context.record.key, context.record.data),
			}),
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				for (const row of await allRecords<RewriteData>(context, FEATURE, { state: "REWRITING" })) await rewrite(context, row.key, row.data);
				for (const row of await allRecords(context, FEATURE, { state: ["MATCHED", "FAILED"] })) {
					await context.features.act(FEATURE, row.key, row.state === "MATCHED" ? "rewrite" : "retry");
				}
			},
		},
	});
}
