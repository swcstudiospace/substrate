/** CF-OBSERVABILITY-07: one turn's generations, receipts and recalls exported to Langfuse under one session trace. */
import { extractUsage, SPAN_KIND, SPAN_STATUS, type ExportResult, type SpanRecord } from "@substrate/observability";
import { z } from "zod";
import { createTraceExporter } from "../../../observe.ts";
import { redact } from "../../../redact.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import type { ObsScore, ObsTurnTrace } from "../../catalogue/observability.ts";
import { captureOf } from "../../receipts.ts";
import { operatorSurfaces } from "../../../config.ts";
import { action, creation, feature, query, trustedRunner, writerOf, type ActionContext, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { HISTORY_MAX, ID, LEDGER_DOWN, NAME, NO_INPUT, actionOf, findEvent, foreignSession, readAll, recordKey, sessionOwner, sha, text } from "./shared.ts";

const TURN = "CF-OBSERVABILITY-07";
/** Turns waiting for export; past it a turn is dropped and counted. */
const QUEUE_MAX = 500;
const ATTRIBUTE_MAX = 2000;

export type SpanSink = (spans: SpanRecord[]) => Promise<Pick<ExportResult, "ok" | "error">>;

export interface TurnData extends ObsTurnTrace {
	readonly traceId: string;
	/** Whose session it is; that surface may read the record the server made of its turn. */
	readonly sessionSurface?: Surface;
	readonly scores: readonly ObsScore[];
}

function langfuseSink(deps: FeatureDeps): SpanSink | null {
	const target = deps.config.gpc?.langfuse;
	if (!target) return null;
	const exporter = createTraceExporter(target, { serviceName: "substrate-turns", serviceVersion: "1", serviceInstanceId: "substrate" });
	return (spans) => exporter.exportSpans(spans);
}

/** The events of the n-th prompt of a session, oldest first, and whether a later prompt or the session end closed it. */
async function turnEvents(deps: FeatureDeps, sessionId: string, turn: number): Promise<{ events: SubstrateEvent[]; closed: boolean } | null> {
	// Turns are numbered from the session's start, so a session that cannot be read whole has none.
	const read = await readAll(deps, { session_id: sessionId }, HISTORY_MAX);
	if (read === null || read.truncated) return null;
	const ordered = read.events.reverse();
	const prompts = ordered.flatMap((event, index) => (event.kind === "prompt" ? [index] : []));
	const from = prompts[turn - 1];
	if (from === undefined) return { events: [], closed: false };
	const next = prompts[turn];
	const events = ordered.slice(from, next);
	return { events, closed: next !== undefined || events.some((event) => event.kind === "session.end") };
}

const isRecall = (event: SubstrateEvent): boolean => event.payload["recall_id"] !== undefined;
const isGeneration = (event: SubstrateEvent): boolean => event.payload["usage"] !== undefined || event.payload["model"] !== undefined;

/** Only redacted text leaves the authoritative store. */
const clean = (value: string): string => redact(value).slice(0, ATTRIBUTE_MAX);

/** What makes Langfuse show a span as a generation. Unreported values are absent, never zero. */
function generationAttributes(payload: Record<string, unknown>): SpanRecord["attributes"] {
	const usage = extractUsage(payload);
	const model = usage?.model ?? text(payload, "model");
	return {
		"langfuse.observation.type": "generation",
		...(model === undefined ? {} : { "gen_ai.request.model": clean(model) }),
		...(usage !== null && usage.inputTokens + usage.outputTokens > 0 ? { "gen_ai.usage.input_tokens": usage.inputTokens, "gen_ai.usage.output_tokens": usage.outputTokens } : {}),
		...(usage !== null && usage.costUsd > 0 ? { "gen_ai.usage.cost": usage.costUsd } : {}),
	};
}

export function turnSpans(data: TurnData, events: readonly SubstrateEvent[]): SpanRecord[] {
	const rootId = sha(`${data.sessionId}:${data.turn}`).slice(0, 16);
	const span = (event: SubstrateEvent, name: string, spanId: string, parentSpanId: string | null): SpanRecord => {
		const output = text(event.payload, "output");
		const capture = captureOf(event);
		return {
			traceId: data.traceId,
			spanId,
			parentSpanId,
			name,
			kind: SPAN_KIND.internal,
			startEpochMs: Date.parse(capture?.started_at ?? event.ts),
			endEpochMs: Date.parse(capture?.started_at ?? event.ts) + (capture?.duration_ms ?? 0),
			attributes: {
				"langfuse.session.id": data.sessionId,
				"substrate.event_id": event.id,
				"substrate.summary": clean(capture?.summary ?? event.summary),
				...(output === undefined ? {} : { "substrate.output": clean(output) }),
				...(capture === null ? {} : { "substrate.tool": capture.tool }),
				...(name === "generation" ? generationAttributes(event.payload) : {}),
			},
			status: { code: capture?.outcome === "error" ? SPAN_STATUS.error : SPAN_STATUS.ok },
		};
	};
	const [prompt, ...rest] = events;
	if (prompt === undefined) return [];
	const children = rest.flatMap((event) => {
		const name = captureOf(event) !== null ? "tool" : isRecall(event) ? "recall" : isGeneration(event) ? "generation" : null;
		return name === null ? [] : [span(event, name, sha(event.id).slice(0, 16), rootId)];
	});
	return [span(prompt, `turn ${data.turn}`, rootId, null), ...children];
}

const scoreInput = z.object({ name: NAME, value: z.number().min(0).max(1), source: z.enum(["gate", "human", "eval"]), evidenceEventId: ID });
type ScoreInput = z.infer<typeof scoreInput>;
type Context = ActionContext<TurnData, unknown>;

export interface TurnTraceOptions {
	readonly sink?: (deps: FeatureDeps) => SpanSink | null;
}

export function turnTraceModule(options: TurnTraceOptions = {}): FeatureModule {
	const sinkOf = options.sink ?? langfuseSink;
	/** What the last export attempt of a turn came to: the evidence `export` and `reject` read. */
	const attempts = new Map<string, boolean>();
	let dropped = 0;

	async function send(deps: FeatureDeps, spans: SpanRecord[]): Promise<boolean> {
		const sink = sinkOf(deps);
		if (sink === null) return false;
		try {
			return (await sink(spans)).ok;
		} catch {
			return false;
		}
	}

	async function createClosedTurns(event: SubstrateEvent, context: ServerContext): Promise<void> {
		const sessionId = event.session_id;
		if (sessionId === null) return;
		const read = await readAll(context.deps, { session_id: sessionId, kind: "prompt" }, HISTORY_MAX);
		if (read === null || read.truncated) return;
		// Newest first: a prompt closes the turn numbered by the prompts before it.
		const prompts = read.events;
		const at = prompts.findIndex((prompt) => prompt.id === event.id);
		const turn = event.kind === "prompt" ? prompts.length - 1 - Math.max(at, 0) : prompts.length;
		if (turn >= 1) await context.features.create(TURN, { sessionId, turn });
	}

	return feature<TurnData>({
		id: TURN,
		read: (actor, record) => actor.isOperator || record.owner === actor.surface || record.data.sessionSurface === actor.surface,
		create: creation({
			role: "surface",
			input: z.object({ sessionId: ID, turn: z.number().int().min(1).max(10_000) }),
			key: (input) => recordKey(input.sessionId, input.turn),
			guard: async ({ deps, actor, input, features }) => {
				const foreign = await foreignSession(deps, actor, input.sessionId);
				if (foreign !== null) return foreign;
				const found = await turnEvents(deps, input.sessionId, input.turn);
				if (found === null) return LEDGER_DOWN;
				if (found.events.length === 0) return "the session has no such turn";
				if ((await features.list(TURN, { state: "assembling", limit: QUEUE_MAX })).length >= QUEUE_MAX) {
					dropped++;
					return "the export queue is full; the turn was dropped and counted";
				}
				return null;
			},
			data: async ({ deps, input }) => {
				const events = (await turnEvents(deps, input.sessionId, input.turn))?.events ?? [];
				const ids = (matches: (event: SubstrateEvent) => boolean) => events.filter(matches).map((event) => event.id);
				const session = await sessionOwner(deps, input.sessionId);
				return {
					...("owner" in session && session.owner !== null ? { sessionSurface: session.owner } : {}),
					sessionId: input.sessionId,
					turn: input.turn,
					traceId: sha(input.sessionId).slice(0, 32),
					generations: ids(isGeneration),
					receipts: ids((event) => captureOf(event) !== null),
					recalls: ids(isRecall),
					scores: [],
				};
			},
		}),
		actions: {
			export: action({
				from: ["assembling"],
				to: "exported",
				// Server only: the call to Langfuse happens in the sweep, never inside a caller's request.
				role: "server",
				input: NO_INPUT,
				guard: async (context: Context) => {
					const found = await turnEvents(context.deps, context.record.data.sessionId, context.record.data.turn);
					if (found === null) return LEDGER_DOWN;
					if (!found.closed) return "the turn is still open";
					const ok = await send(context.deps, turnSpans(context.record.data, found.events));
					attempts.set(context.record.key, ok);
					return ok ? null : "the exporter did not accept the turn";
				},
				event: "substrate.langfuse.turn.exported",
			}),
			reject: action({
				from: ["assembling"],
				to: "failed",
				role: "server",
				input: NO_INPUT,
				guard: (context: Context) => (attempts.get(context.record.key) === false ? null : "no export of this turn was refused"),
			}),
			retry: action({
				from: ["failed"],
				to: "assembling",
				role: "surface",
				input: NO_INPUT,
				effect: async (context) => {
					attempts.delete(context.record.key);
				},
			}),
			score: action({
				from: ["exported"],
				to: "scored",
				role: "surface",
				input: scoreInput,
				guard: async (context: ActionContext<TurnData, ScoreInput>) => {
					const event = await findEvent(context.deps, context.input.evidenceEventId, { session_id: context.record.data.sessionId });
					if (!event) return "no result event of this session backs the score";
					const { source } = context.input;
					const { config } = context.deps;
					const writer = writerOf(event);
					// `actor` and the payload are the writer's words: a human result counts from an operator, a gate or eval result from a runner.
					if (source === "human") {
						const operator = writer === "server" || (writer !== null && operatorSurfaces(config).has(writer));
						return operator && event.actor === "human" ? null : "the event is not a human result";
					}
					const result = source === "gate" ? event.payload["gate"] !== undefined || actionOf(event) === "verdict.record" : event.payload["eval"] !== undefined;
					return result && trustedRunner(config, writer) ? null : `the event is not a trusted ${source} result`;
				},
				data: (context) => {
					const { name, value, source } = context.input;
					return { ...context.record.data, scores: [{ turnRef: context.record.key, name, value, source }] };
				},
				effect: async (context) => {
					const { traceId, sessionId, turn, scores } = context.moved.data;
					const at = context.deps.now().getTime();
					const spans = scores.map((score): SpanRecord => ({
						traceId,
						spanId: sha(`${context.record.key}:${score.name}`).slice(0, 16),
						parentSpanId: sha(`${sessionId}:${turn}`).slice(0, 16),
						name: "score",
						kind: SPAN_KIND.internal,
						startEpochMs: at,
						endEpochMs: at,
						attributes: { "langfuse.session.id": sessionId, "substrate.score.name": clean(score.name), "substrate.score.value": score.value, "substrate.score.source": score.source },
						status: { code: SPAN_STATUS.ok },
					}));
					if (!(await send(context.deps, spans))) dropped++;
				},
			}),
		},
		queries: {
			drops: query({ role: "surface", input: NO_INPUT, run: async () => ({ dropped }) }),
		},
		observe: {
			wants: (event) => event.kind === "prompt" || event.kind === "session.end",
			handle: createClosedTurns,
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for (const record of await context.features.list(TURN, { state: "assembling", limit: 50 })) {
					attempts.delete(record.key);
					if (!(await context.features.act(TURN, record.key, "export")).ok) await context.features.act(TURN, record.key, "reject");
				}
			},
		},
	});
}
