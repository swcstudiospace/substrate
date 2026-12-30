/** CF-EVENTS-07: converting a stored event payload to a reader's version, step by step, without rewriting the original. */
import { z } from "zod";
import { scopeRepoId } from "../../../event.ts";
import type { EventUpcastFailure } from "../../catalogue/events.ts";
import { action, type ActionContext, creation, feature, type FeatureModule, type ServerContext, walkLedger } from "../../engine/types.ts";
import type { BrokerSource } from "./broker.ts";
import { type SchemaData, schemasOf, subjectName, typeOfValue } from "./schema.ts";
import { isObject, NONE, parseObject } from "./util.ts";

export const UPCAST = "CF-EVENTS-07";
const MAX_PAYLOAD = 16_000;

const upcastInput = z.object({
	eventId: z.string().min(1).max(200),
	subject: subjectName,
	targetVersion: z.number().int().min(1).max(10_000),
	/** The repository of a ledger event; required for a session source, and repository scope applies to the record. */
	repo: z.string().max(200).regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/).optional(),
	/** Where the stored original is: a stream sequence (operators only), or the ledger session that holds the event. */
	source: z.union([z.object({ seq: z.number().int().min(1) }), z.object({ sessionId: z.string().min(1).max(128) })]),
});
type UpcastInput = z.infer<typeof upcastInput>;

export interface UpcastData {
	readonly eventId: string;
	readonly subject: string;
	readonly fromVersion: number;
	readonly targetVersion: number;
	readonly original: Readonly<Record<string, unknown>>;
	readonly result: Readonly<Record<string, unknown>> | null;
	readonly failure: EventUpcastFailure | null;
}

async function original(broker: BrokerSource, context: ServerContext, input: UpcastInput): Promise<Record<string, unknown> | null> {
	if ("seq" in input.source) {
		const message = await (await broker(context.deps)).message(input.source.seq);
		if (message === null || message.subject !== input.subject) return null;
		const payload = parseObject(message.payload);
		return payload !== null && (payload["id"] === input.eventId || message.msgId === input.eventId) ? payload : null;
	}
	for await (const event of walkLedger(context.deps, { session_id: input.source.sessionId })) {
		// An event of another repository reads as absent, so a source cannot be probed across scope.
		if (event.id === input.eventId) return scopeRepoId(event.repo) === scopeRepoId(input.repo) ? event.payload : null;
	}
	return null;
}

/** The schema versions between the stored one and the target, in order; null when one is missing. */
async function path(context: ServerContext, data: UpcastData): Promise<SchemaData[] | null> {
	const known = await schemasOf(context, data.subject, ["active", "retired"]);
	const steps: SchemaData[] = [];
	for (let version = data.fromVersion + 1; version <= data.targetVersion; version++) {
		const schema = known.find((record) => record.data.version === version);
		if (schema === undefined) return null;
		steps.push(schema.data);
	}
	return steps;
}

function fromText(text: string, type: string): unknown {
	if (type === "string") return text;
	try {
		const value: unknown = JSON.parse(text);
		return typeOfValue(value) === type ? value : undefined;
	} catch {
		return undefined;
	}
}

/** Applies each version's renames and declared defaults; a required field that is still absent or mistyped is a failure, never a guess. */
export function convert(payload: Readonly<Record<string, unknown>>, steps: readonly SchemaData[]): { ok: true; payload: Record<string, unknown> } | { ok: false; reason: string } {
	const current = new Map(Object.entries(payload));
	for (const step of steps) {
		for (const { from, to } of step.upcast.fields) {
			if (!current.has(from)) continue;
			current.set(to, current.get(from));
			current.delete(from);
		}
		for (const field of step.fields) {
			const fallback = step.upcast.defaults[field.name];
			if (!current.has(field.name) && fallback !== undefined) {
				const value = fromText(fallback, field.type);
				if (value !== undefined) current.set(field.name, value);
			}
			if (!field.required) continue;
			if (!current.has(field.name)) return { ok: false, reason: `version ${step.version}: required field ${field.name} cannot be derived` };
			if (typeOfValue(current.get(field.name)) !== field.type) return { ok: false, reason: `version ${step.version}: field ${field.name} is not a ${field.type}` };
		}
	}
	return { ok: true, payload: Object.fromEntries(current) };
}

async function conversion(context: ActionContext<UpcastData, unknown>): Promise<ReturnType<typeof convert>> {
	const steps = await path(context, context.record.data);
	return steps === null ? { ok: false, reason: "no conversion path" } : convert(context.record.data.original, steps);
}

export function upcastModule(broker: BrokerSource): FeatureModule {
	return feature<UpcastData>({
		id: UPCAST,
		create: creation<UpcastData, UpcastInput>({
			role: "surface",
			input: upcastInput,
			key: (input) => `${input.eventId}:${input.targetVersion}`,
			repo: (input) => input.repo,
			guard: async (context) => {
				const { source, repo } = context.input;
				if ("seq" in source) {
					// A stream message names no repository, so no scope could apply to it.
					if (!context.actor.isOperator && !context.actor.isServer) return "only an operator converts from a stream sequence";
				} else if (repo === undefined) return "a session source names the repository of its event";
				const payload = await original(broker, context, context.input);
				if (payload === null) return "the stored event was not found at that source";
				if (JSON.stringify(payload).length > MAX_PAYLOAD) return `the payload is larger than ${MAX_PAYLOAD} bytes`;
				const from = payload["schema_version"] ?? 1;
				return typeof from === "number" && Number.isInteger(from) && from >= 1 && from <= context.input.targetVersion ? null : "the stored version is newer than the target, or unreadable";
			},
			data: async (context) => {
				const { eventId, subject, targetVersion } = context.input;
				const payload = await original(broker, context, context.input);
				if (!isObject(payload)) throw new Error("the stored event can no longer be read");
				const from = payload["schema_version"];
				return { eventId, subject, targetVersion, fromVersion: typeof from === "number" ? from : 1, original: payload, result: null, failure: null };
			},
			effect: async (context) => {
				const { key, data } = context.record;
				if (data.fromVersion === data.targetVersion) {
					await context.features.act(UPCAST, key, "keep");
					return;
				}
				const started = await context.features.act(UPCAST, key, "convert");
				if (!started.ok) return;
				const finished = await context.features.act(UPCAST, key, "finish");
				if (!finished.ok) await context.features.act(UPCAST, key, "fail");
			},
		}),
		actions: {
			keep: action<UpcastData, unknown>({
				from: ["original"],
				to: "current",
				role: "surface",
				input: NONE,
				guard: ({ record }) => (record.data.fromVersion === record.data.targetVersion ? null : "the stored version is not the reader version"),
				data: ({ record }) => ({ ...record.data, result: record.data.original }),
			}),
			convert: action<UpcastData, unknown>({
				from: ["original"],
				to: "upcasting",
				role: "surface",
				input: NONE,
				guard: async (context) => {
					const steps = await path(context, context.record.data);
					return steps !== null && steps.length > 0 ? null : "no conversion path to the target version";
				},
			}),
			finish: action<UpcastData, unknown>({
				from: ["upcasting"],
				to: "current",
				role: "surface",
				input: NONE,
				guard: async (context) => {
					const outcome = await conversion(context);
					return outcome.ok ? null : outcome.reason;
				},
				data: async (context) => {
					const outcome = await conversion(context);
					if (!outcome.ok) throw new Error(outcome.reason);
					return { ...context.record.data, result: { ...outcome.payload, schema_version: context.record.data.targetVersion } };
				},
			}),
			fail: action<UpcastData, unknown>({
				from: ["upcasting"],
				to: "unconvertible",
				role: "surface",
				input: NONE,
				guard: async (context) => ((await conversion(context)).ok ? "every step succeeds" : null),
				data: async (context) => {
					const outcome = await conversion(context);
					const { data } = context.record;
					return { ...data, failure: { eventId: data.eventId, fromVersion: data.fromVersion, reason: outcome.ok ? "" : outcome.reason } };
				},
				event: "events.upcast.failed",
			}),
		},
	});
}
