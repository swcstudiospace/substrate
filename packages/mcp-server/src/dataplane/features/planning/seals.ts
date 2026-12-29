/** CF-PLANNING-07: a section a peer approved is sealed; no write replaces it until a peer or operator releases it. */
import { z } from "zod";
import { canonicalMemoryScope } from "../../../memory-scope.ts";
import type { Surface } from "../../../types.ts";
import type { PlanningSealApproval, PlanningSectionSeal } from "../../catalogue/planning.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, DocId, readSection, Scope, scopeAccess, sha256, Short } from "./shared.ts";

const ID = "CF-PLANNING-07";

export interface SealData extends PlanningSectionSeal {
	/** The surface that wrote the sealed version: it may not approve. */
	readonly writer: string;
	readonly approval?: PlanningSealApproval;
	readonly releaseReason?: string;
}

// Writes look a seal up under the scope as the memory gate spells it, so it is kept that way.
const CanonicalScope = Scope.transform((scope, context) => {
	const canonical = canonicalMemoryScope(scope);
	if (canonical !== null) return canonical;
	context.addIssue({ code: "custom", message: "not a memory scope" });
	return z.NEVER;
});
const Input = z.strictObject({ scope: CanonicalScope, doc: DocId, section: DocId, sealedVersion: z.number().int().min(1) });
type Input = z.infer<typeof Input>;
const Note = z.strictObject({ note: Short.default("approved") });

const docPrefix = (scope: string, doc: string): string => `${sha256(JSON.stringify([scope, doc])).slice(0, 32)}|`;

/** Why a section may not be written, or null. A seal state that cannot be read refuses the write as unverified. */
export async function planningSealRefusal(context: ServerContext, write: { scope: string; doc: string; section: string }): Promise<string | null> {
	try {
		const sealed = await allRecords<SealData>(context, ID, { keyPrefix: `${docPrefix(canonicalMemoryScope(write.scope) ?? write.scope, write.doc)}${write.section}|`, state: "sealed" });
		const seal = sealed[0];
		return seal === undefined ? null : `the section is sealed at version ${seal.data.sealedVersion} (seal ${seal.key}); release it before writing`;
	} catch (cause) {
		return `unverified: seal state cannot be read (${cause instanceof Error ? cause.message.slice(0, 200) : "unknown"})`;
	}
}

async function moved(context: ServerContext & { record: FeatureRecord<SealData> }, reader: Surface): Promise<boolean> {
	const { data } = context.record;
	const current = await readSection(context.deps, reader, data.scope, data.doc, data.section);
	return current === null || current.version !== data.sealedVersion;
}

/** An approval or rejection: a peer with access to the scope who did not write the version. */
function judge(context: ServerContext & { record: FeatureRecord<SealData>; actor: { surface: Surface } }): string | null {
	const { record, actor, deps } = context;
	if (actor.surface === record.data.writer) return "the writer of the sealed version cannot decide its own seal";
	return scopeAccess(deps, actor.surface, record.data.scope, "write") ? null : "deciding a seal needs write access to the scope";
}

export const sectionSeals: FeatureModule = feature<SealData>({
	id: ID,
	read: "surface",
	create: creation<SealData, Input>({
		role: "surface",
		input: Input,
		key: (input) => `${docPrefix(input.scope, input.doc)}${input.section}|${input.sealedVersion}`,
		lock: ({ input }) => `planning-seal:${docPrefix(input.scope, input.doc)}${input.section}`,
		async guard(context) {
			const { input, actor, deps } = context;
			if (!scopeAccess(deps, actor.surface, input.scope, "write")) return "requesting a seal needs write access to the scope";
			const current = await readSection(deps, actor.surface, input.scope, input.doc, input.section);
			if (current === null || current.version !== input.sealedVersion) return "that version of the section is not standing";
			const live = await allRecords<SealData>(context, ID, { keyPrefix: `${docPrefix(input.scope, input.doc)}${input.section}|`, state: ["requested", "sealed"] });
			return live.length > 0 ? "the section already has a seal or a pending request" : null;
		},
		async data(context) {
			const { input, actor, deps } = context;
			const current = await readSection(deps, actor.surface, input.scope, input.doc, input.section);
			return { ...input, requestedBy: actor.surface, writer: current?.writer ?? "" };
		},
		event: "planning.seal.requested",
	}),
	actions: {
		approve: action<SealData, { note: string }>({
			from: ["requested"],
			to: "sealed",
			role: "peer",
			input: Note,
			async guard(context) {
				const refusal = judge(context);
				if (refusal !== null) return refusal;
				if (!(await moved(context, context.actor.surface))) return null;
				await context.features.act(ID, context.record.key, "reject", { note: "the section changed while approval was pending" });
				return "the section changed while approval was pending; the seal is rejected";
			},
			data: ({ record, actor, input }) => ({ ...record.data, approval: { surface: actor.surface, version: record.data.sealedVersion, decision: "approve", note: input.note } }),
			event: "planning.seal.sealed",
		}),
		reject: action<SealData, { note: string }>({
			from: ["requested"],
			to: "rejected",
			role: "surface",
			input: Note,
			async guard(context) {
				if (context.actor.isServer) return (await moved(context, context.record.owner)) ? null : "the standing version has not changed";
				if (context.actor.surface === context.record.owner) return "the requester cannot decide its own seal";
				return judge(context);
			},
			data: ({ record, actor, input }) => ({ ...record.data, approval: { surface: actor.surface, version: record.data.sealedVersion, decision: "reject", note: input.note } }),
		}),
		release: action<SealData, { reason: string }>({
			from: ["sealed"],
			to: "unsealed",
			role: "surface",
			input: z.strictObject({ reason: Short }),
			guard({ record, actor, deps }) {
				if (actor.isOperator) return null;
				if (actor.surface === record.owner || actor.surface === record.data.writer) return "a peer or operator releases the seal";
				return scopeAccess(deps, actor.surface, record.data.scope, "write") ? null : "releasing a seal needs write access to the scope";
			},
			data: ({ record, input }) => ({ ...record.data, releaseReason: input.reason }),
			event: "planning.seal.released",
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for (const record of await allRecords<SealData>(context, ID, { state: "requested" })) await context.features.act(ID, record.key, "reject", {});
		},
	},
});
