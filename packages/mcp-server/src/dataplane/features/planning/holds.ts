/** CF-PLANNING-02: a write to a section of a contested phase is held until the conflict closes or a peer overrides it. */
import { z } from "zod";
import type { PlanningConflict } from "../../../planning/conflicts.ts";
import type { PlanningWriteHold, PlanningWriteOverride } from "../../catalogue/planning.ts";
import { action, creation, feature, type Actor, type FeatureDeps, type FeatureId, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, DocId, Empty, isoAfter, isPast, Scope, scopeAccess, sha256, SectionText, Sha256Hex, Short } from "./shared.ts";

export const HOLD_ID = "CF-PLANNING-02";
const ID = HOLD_ID;
const HOLD_SECONDS = 4 * 3600;

export interface HoldData extends Omit<PlanningWriteHold, "holdId"> {
	readonly repo: string;
	readonly deadline: string;
	readonly override?: Omit<PlanningWriteOverride, "holdId">;
}

/** The phase a planning document names: in its id or in the text being written. */
export function phasesNamed(doc: string, text: string): string[] {
	const found = new Set<string>();
	for (const match of `${doc}\n${text}`.matchAll(/\bphase[-_ #]{0,2}0*(\d+(?:\.\d+)?)/gi)) found.add(match[1] ?? "");
	return [...found];
}

/** The open conflicts of the presence snapshot, or why they cannot be read. */
export async function openConflicts(deps: FeatureDeps): Promise<{ readable: true; conflicts: PlanningConflict[] } | { readable: false; reason: string }> {
	try {
		const view = await deps.substrate.planning.sessions();
		if (view.state !== "ok") return { readable: false, reason: `presence cannot be read (${view.state})` };
		if (view.clock.state !== "server") return { readable: false, reason: "the presence server clock cannot be read" };
		if (view.truncated) return { readable: false, reason: "the presence listing is truncated" };
		const conflicts = [...view.conflicts, ...(view.checkouts ?? []).flatMap((entry) => entry.view.conflicts)];
		return { readable: true, conflicts };
	} catch (cause) {
		return { readable: false, reason: `presence cannot be read: ${cause instanceof Error ? cause.message.slice(0, 200) : "unknown"}` };
	}
}

/** A conflict on a phase within the repository the scope names (any repository for a scope that names none). */
function conflictOn(conflicts: readonly PlanningConflict[], phases: readonly string[], scope: string): PlanningConflict | undefined {
	const repo = scope.startsWith("repo:") ? scope.slice(5).toLowerCase() : null;
	return conflicts.find(
		(conflict) => conflict.phases.some((phase) => phases.includes(phase.replace(/^0+(?=\d)/, ""))) && (repo === null || conflict.repo.toLowerCase() === repo || conflict.repo.toLowerCase().endsWith(`/${repo}`)),
	);
}

export const signatureOf = (conflict: PlanningConflict): string => sha256(JSON.stringify([conflict.repo.toLowerCase(), conflict.key, conflict.phases, conflict.plans, conflict.sessionIds]));

const Input = z.strictObject({ scope: Scope, doc: DocId, section: DocId, text: SectionText, signature: Sha256Hex, attempt: z.number().int().min(0).max(1000).default(0) });
type Input = z.infer<typeof Input>;

const holdKey = (surface: string, scope: string, doc: string, section: string, signature: string, attempt: number): string =>
	`${sha256(JSON.stringify([scope, doc, section, surface]))}|${signature}${attempt === 0 ? "" : `|${attempt}`}`;

async function found(context: ServerContext, input: { scope: string; doc: string; text: string }): Promise<{ conflict: PlanningConflict; phase: string } | string> {
	const phases = phasesNamed(input.doc, input.text);
	const read = await openConflicts(context.deps);
	if (!read.readable) return read.reason;
	const conflict = conflictOn(read.conflicts, phases, input.scope);
	if (conflict === undefined) return "no open conflict on a phase this document names";
	return { conflict, phase: conflict.phases.find((phase) => phases.includes(phase.replace(/^0+(?=\d)/, ""))) ?? conflict.phases[0] ?? "" };
}

const stillContested = async (context: ServerContext, data: HoldData): Promise<boolean | null> => {
	const read = await openConflicts(context.deps);
	return read.readable ? conflictOn(read.conflicts, [data.phase.replace(/^0+(?=\d)/, "")], data.scope) !== undefined : null;
};

export const holds: FeatureModule = feature<HoldData>({
	id: ID,
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || record.state === "held",
	create: creation<HoldData, Input>({
		role: "surface",
		input: Input,
		key: (input, actor) => holdKey(actor.surface, input.scope, input.doc, input.section, input.signature, input.attempt),
		guard: async (context) => {
			const result = await found(context, context.input);
			if (typeof result === "string") return result;
			return signatureOf(result.conflict) === context.input.signature ? null : "the conflict is not the one named by the signature";
		},
		async data(context) {
			const { input, actor } = context;
			const result = await found(context, input);
			if (typeof result === "string") throw new Error(result);
			return {
				scope: input.scope,
				doc: input.doc,
				section: input.section,
				surface: actor.surface,
				phase: result.phase,
				repo: result.conflict.repo,
				conflictSignature: signatureOf(result.conflict),
				deadline: isoAfter(context, HOLD_SECONDS),
			};
		},
		event: "planning.write_gate.held",
	}),
	actions: {
		clear: action<HoldData, object>({
			from: ["held"],
			to: "cleared",
			role: "surface",
			input: Empty,
			async guard(context) {
				const contested = await stillContested(context, context.record.data);
				if (contested === null) return "presence cannot be read, so the hold stays";
				return contested ? "the conflict on this phase is still open" : null;
			},
			event: "planning.write_gate.cleared",
		}),
		override: action<HoldData, { reason: string; ttlSeconds: number }>({
			from: ["held"],
			to: "overridden",
			role: "peer",
			input: z.strictObject({ reason: Short, ttlSeconds: z.number().int().min(60).max(86_400).default(3600) }),
			guard(context) {
				const { record, actor, deps } = context;
				if (actor.surface === record.data.surface) return "the held writer may not override its own hold";
				return actor.isOperator || scopeAccess(deps, actor.surface, record.data.scope, "write") ? null : "an override needs write access to the scope or an operator";
			},
			data(context) {
				const { record, actor, input } = context;
				return { ...record.data, override: { decidedBy: actor.surface, reason: input.reason, expiresAt: isoAfter(context, input.ttlSeconds) } };
			},
			event: "planning.write_gate.overridden",
		}),
		expire: action<HoldData, object>({
			from: ["held", "overridden"],
			to: "expired",
			role: "server",
			input: Empty,
			guard(context) {
				const { state, data } = context.record;
				const until = state === "held" ? data.deadline : (data.override?.expiresAt ?? data.deadline);
				return isPast(context, until) ? null : "it has not expired";
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await allRecords<HoldData>(context, ID, { state: ["held", "overridden"] })) {
				const expired = await context.features.act(ID, record.key, "expire");
				if (!expired.ok && record.state === "held") await context.features.act(ID, record.key, "clear");
			}
		},
	},
});

export interface WriteGateResult {
	readonly allow: boolean;
	readonly reason: string | null;
	readonly holdKey?: string;
	readonly conflictSignature?: string;
}

type Engine = { create(actor: Actor, feature: FeatureId, input: unknown): Promise<{ readonly ok: boolean; readonly record?: FeatureRecord; readonly error?: string }> };

/**
 * What a section write asks before it lands. `enforce` refuses a held or unverifiable write; `shadow` records the hold
 * and lets the write through.
 */
export async function planningWriteGate(
	engine: Engine,
	context: ServerContext,
	writer: { surface: FeatureRecord["owner"]; isOperator: boolean },
	write: { scope: string; doc: string; section: string; text: string },
	mode: "shadow" | "enforce",
): Promise<WriteGateResult> {
	if (phasesNamed(write.doc, write.text).length === 0) return { allow: true, reason: null };
	const judged = (result: WriteGateResult): WriteGateResult => (mode === "shadow" ? { ...result, allow: true } : result);
	const contest = await found(context, write);
	if (typeof contest === "string") {
		if (contest.startsWith("no open conflict")) return { allow: true, reason: null };
		return judged({ allow: false, reason: `unverified: ${contest}` });
	}
	const signature = signatureOf(contest.conflict);
	const earlier = await allRecords<HoldData>(context, ID, { keyPrefix: `${sha256(JSON.stringify([write.scope, write.doc, write.section, writer.surface]))}|` });
	const same = earlier.filter((record) => record.data.conflictSignature === signature);
	let current = same.find((record) => record.state === "held" || record.state === "overridden");
	if (current?.state === "overridden" && current.data.override !== undefined && !isPast(context, current.data.override.expiresAt)) return { allow: true, reason: null, holdKey: current.key };
	if (current?.state === "overridden") current = undefined;
	if (current === undefined) {
		const made = await engine.create({ ...writer, isServer: false }, ID, { ...write, signature, attempt: same.length });
		if (made.record === undefined) return judged({ allow: false, reason: `unverified: ${made.error ?? "the hold was not recorded"}` });
		current = made.record as FeatureRecord<HoldData>;
	}
	return judged({ allow: false, reason: `held: an open planning conflict on phase ${contest.phase} (${signature})`, holdKey: current.key, conflictSignature: signature });
}
