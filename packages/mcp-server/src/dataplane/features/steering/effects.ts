/** CF-STEERING-08: corroboration of `applied` acknowledgements against what the session then did. */
import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import type { EffectEvidence } from "../../catalogue/steering.ts";
import { action, creation, feature, query, type Action, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { ID, NONE, actionOf, held, isMutation, liveSessions, nowIso, pathMatches, pathsOf, readLedger, records, sessionOrigin, signature, writtenBy } from "./lib.ts";

const EFFECTS = "CF-STEERING-08";

type Verdict = "claimed" | "corroborated" | "contradicted" | "unverifiable";

export type EffectData = Omit<EffectEvidence, "verdict"> & {
	verdict: Verdict;
	sessionId: string;
	harnessSessionId: string | null;
	targetSurface: string | null;
	verb: "annotate" | "redirect" | "pause";
	fromMs: number;
	toMs: number;
	expectPaths: string[];
	forbidPaths: string[];
	/** Every verdict reached, so a revision keeps the one it replaces. */
	versions: { verdict: Verdict; eventIds: string[]; at: string }[];
};

interface EffectInput {
	directive_id: string;
	window_s?: number | undefined;
	harness_session_id?: string | undefined;
	expect_paths?: string[] | undefined;
	forbid_paths?: string[] | undefined;
}

interface Judgement {
	/** Null when the receipts cannot be read. */
	verdict: "corroborated" | "contradicted" | "undecided" | null;
	eventIds: string[];
	after: number;
	ended: boolean;
}

/** What the session's own surface or the server recorded of it; null when the ledger cannot be read. */
async function activity(deps: FeatureDeps, data: EffectData): Promise<SubstrateEvent[] | null> {
	const found: SubstrateEvent[] = [];
	for (const session of [data.sessionId, data.harnessSessionId]) {
		if (session === null) continue;
		const events = await readLedger(deps, { session_id: session });
		if (events === null) return null;
		// Anyone may append under a session id: only its own surface's events show what it did.
		found.push(...events.filter((event) => writtenBy(event, data.targetSurface)));
	}
	return found;
}

const isActivity = (event: SubstrateEvent): boolean => event.kind === "tool.call" || isMutation(event);

async function judge(deps: FeatureDeps, data: EffectData): Promise<Judgement> {
	const events = await activity(deps, data);
	const sessions = await liveSessions(deps);
	const ended =
		(events ?? []).some((event) => event.kind === "session.end" || actionOf(event) === "steering.session_ended") ||
		(sessions !== null && !sessions.some((session) => session.session_id === data.sessionId));
	if (events === null) return { verdict: null, eventIds: [], after: 0, ended };
	const before = new Set<string>();
	const after: SubstrateEvent[] = [];
	for (const event of events.filter(isActivity)) {
		const ts = Date.parse(event.ts);
		if (ts < data.fromMs) before.add(signature(event));
		else if (ts <= data.toMs) after.push(event);
	}
	const settled = ended || deps.now().getTime() >= data.toMs;
	const changes = after.filter(isMutation);
	const touching = (patterns: readonly string[]): SubstrateEvent[] => changes.filter((event) => patterns.some((pattern) => pathMatches(pattern, pathsOf(event))));
	const verdict = (name: Judgement["verdict"], evidence: readonly SubstrateEvent[]): Judgement => ({ verdict: name, eventIds: evidence.map((event) => event.id).slice(0, 100), after: after.length, ended });
	const forbidden = touching(data.forbidPaths);
	if (forbidden.length > 0) return verdict("contradicted", forbidden);
	if (data.verb === "pause") {
		if (changes.length > 0) return verdict("contradicted", changes);
		return after.length > 0 && settled ? verdict("corroborated", after) : verdict("undecided", after);
	}
	const expected = touching(data.expectPaths);
	if (expected.length > 0) return verdict("corroborated", expected);
	// A redirect whose every later change repeats an earlier call changed nothing.
	if (data.verb === "redirect" && changes.length > 0 && changes.every((event) => before.has(signature(event)))) return verdict("contradicted", changes);
	return verdict("undecided", after);
}

const revise = (deps: FeatureDeps, data: EffectData, verdict: Verdict, eventIds: string[]): EffectData => ({
	...data,
	verdict,
	eventIds,
	versions: [...data.versions, { verdict, eventIds, at: nowIso(deps) }].slice(-20),
});

const settle = (from: readonly string[], to: "corroborated" | "contradicted"): Action<EffectData, unknown> =>
	action<EffectData, unknown>({
		from,
		to,
		role: "operator",
		input: NONE,
		guard: async ({ deps, record }) => {
			const { verdict } = await judge(deps, record.data);
			if (verdict === null) return "receipts are unavailable; nothing can be confirmed";
			return verdict === to ? null : `the receipts do not show this directive ${to}`;
		},
		data: async ({ deps, record }) => revise(deps, record.data, to, (await judge(deps, record.data)).eventIds),
		event: "steering.effect",
	});

async function evaluate(context: ServerContext, key: string, data: EffectData, state: string): Promise<void> {
	const judgement = await judge(context.deps, data);
	if (judgement.verdict === "corroborated") await context.features.act(EFFECTS, key, "corroborate");
	else if (state === "claimed" && judgement.verdict === "contradicted") await context.features.act(EFFECTS, key, "contradict");
	else if (state === "claimed" && (judgement.verdict === null || (judgement.ended && judgement.after === 0))) await context.features.act(EFFECTS, key, "unverify");
}

export const effectEvidence = feature<EffectData>({
	id: EFFECTS,
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.targetSurface,
	create: creation<EffectData, EffectInput>({
		role: "operator",
		input: z.object({
			directive_id: ID,
			window_s: z.number().int().min(60).max(604_800).optional(),
			harness_session_id: ID.optional(),
			expect_paths: z.array(z.string().min(1).max(500)).max(20).optional(),
			forbid_paths: z.array(z.string().min(1).max(500)).max(20).optional(),
		}),
		key: (input) => `${input.directive_id}:${input.window_s ?? 3600}`,
		guard: ({ deps, input }) => {
			const record = held(deps, input.directive_id);
			return record?.state === "acknowledged" && record.outcome === "applied" ? null : "the directive has not been acknowledged as applied";
		},
		data: async ({ deps, input }) => {
			const record = held(deps, input.directive_id);
			if (record?.state !== "acknowledged") throw new Error("the inbox lost the acknowledgement between guard and record");
			const sessionId = record.directive.targetSessionId;
			const origin = await sessionOrigin(deps, sessionId);
			return {
				directiveId: input.directive_id,
				claimedOutcome: "applied",
				eventIds: [],
				verdict: "claimed",
				sessionId,
				harnessSessionId: input.harness_session_id ?? null,
				targetSurface: origin?.surface ?? null,
				verb: record.directive.action,
				fromMs: record.acknowledgedAtMs,
				toMs: record.acknowledgedAtMs + (input.window_s ?? 3600) * 1000,
				expectPaths: input.expect_paths ?? [],
				forbidPaths: input.forbid_paths ?? [],
				versions: [],
			};
		},
	}),
	actions: {
		corroborate: settle(["claimed", "unverifiable"], "corroborated"),
		contradict: settle(["claimed"], "contradicted"),
		unverify: action<EffectData, unknown>({
			from: ["claimed"],
			to: "unverifiable",
			role: "operator",
			input: NONE,
			guard: async ({ deps, record }) => {
				const judgement = await judge(deps, record.data);
				if (judgement.verdict === null) return null;
				return judgement.ended && judgement.after === 0 ? null : "the session has not ended without receipts";
			},
			data: ({ deps, record }) => revise(deps, record.data, "unverifiable", []),
			event: "steering.effect",
		}),
	},
	queries: {
		verdict: query<{ directive_id: string; window_s?: number | undefined }>({
			role: "surface",
			input: z.object({ directive_id: ID, window_s: z.number().int().optional() }),
			run: async (context) => {
				const record = await context.features.get<EffectData>(EFFECTS, `${context.input.directive_id}:${context.input.window_s ?? 3600}`);
				if (record === null || (!context.actor.isOperator && context.actor.surface !== record.data.targetSurface)) return { found: false };
				return { found: true, verdict: record.state, versions: record.data.versions };
			},
		}),
	},
	observe: {
		wants: (event) => event.session_id !== null && (isActivity(event) || event.kind === "session.end"),
		handle: async (event, context) => {
			for (const record of await records<EffectData>(context, EFFECTS, { state: ["claimed", "unverifiable"] })) {
				if (event.session_id === record.data.sessionId || event.session_id === record.data.harnessSessionId) {
					await evaluate(context, record.key, record.data, record.state);
				}
			}
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for (const record of await records<EffectData>(context, EFFECTS, { state: ["claimed", "unverifiable"] })) {
				await evaluate(context, record.key, record.data, record.state);
			}
		},
	},
});

export const EFFECT_MODULES: readonly FeatureModule[] = [effectEvidence];
