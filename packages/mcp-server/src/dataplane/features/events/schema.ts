/** CF-EVENTS-01: the versioned schema registry for fabric subjects, and its shadow validator. */
import { z } from "zod";
import { FABRIC_SUBJECT_PREFIX } from "../../../planes/nats.ts";
import type { EventSchema, EventSchemaViolation } from "../../catalogue/events.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { BrokerSource, ConsumerState } from "./broker.ts";
import { digest, isObject, NONE, parseObject, subjectMatches } from "./util.ts";

export const SCHEMA = "CF-EVENTS-01";
/** The durable consumer the shadow validator reads through. */
export const SHADOW_CONSUMER = "dp_schema_shadow";
const VIOLATION_ACTION = "events.schema.violated";
const MAX_PROBLEMS = 5;

const fieldType = z.enum(["string", "number", "boolean", "object", "array"]);
const fieldName = z.string().min(1).max(100);
export const subjectName = z.string().max(180).regex(/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/);

const schemaInput = z.object({
	subject: subjectName,
	version: z.number().int().min(1).max(10_000),
	compatibility: z.enum(["backward", "forward", "full"]).default("backward"),
	fields: z.array(z.object({ name: fieldName, type: fieldType, required: z.boolean() })).min(1).max(100),
	/** How to convert a payload of the previous version into this one. */
	upcast: z.object({ fields: z.array(z.object({ from: fieldName, to: fieldName })).max(50), defaults: z.record(fieldName, z.string().max(200)) }).default({ fields: [], defaults: {} }),
});

export interface SchemaData extends EventSchema {
	readonly upcast: { readonly fields: readonly { from: string; to: string }[]; readonly defaults: Readonly<Record<string, string>> };
	readonly consumersAffected: readonly string[];
	readonly reason: string | null;
}

export function typeOfValue(value: unknown): string {
	return Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
}

/** The registry's records of one subject in the given states, highest version first. */
export async function schemasOf(context: ServerContext, subject: string, state: string | readonly string[]): Promise<FeatureRecord<SchemaData>[]> {
	const records = await Array.fromAsync(walkRecords<SchemaData>(context, SCHEMA, { keyPrefix: `${subject}:`, state }));
	return records.sort((a, b) => b.data.version - a.data.version);
}

/** Required fields of the previous version that `next` removed, made optional or retyped. */
function breaks(previous: EventSchema, next: EventSchema): string[] {
	const fields = new Map(next.fields.map((field) => [field.name, field]));
	return previous.fields.flatMap((field) => {
		if (!field.required) return [];
		const after = fields.get(field.name);
		if (after === undefined || !after.required) return [`${field.name} removed`];
		return after.type === field.type ? [] : [`${field.name} retyped`];
	});
}

async function breaksAgainstActive(context: ServerContext, schema: EventSchema): Promise<string[]> {
	const previous = (await schemasOf(context, schema.subject, "active")).find((record) => record.data.version < schema.version);
	return previous === undefined ? [] : breaks(previous.data, schema);
}

function reads(consumer: ConsumerState, subject: string): boolean {
	return consumer.name !== SHADOW_CONSUMER && (consumer.filterSubjects.length === 0 || consumer.filterSubjects.some((filter) => subjectMatches(filter, subject)));
}

export function payloadProblems(schema: EventSchema, payload: Record<string, unknown> | null): { path: string; problem: string }[] {
	if (payload === null) return [{ path: "(payload)", problem: "not a JSON object" }];
	return schema.fields.flatMap((field) => {
		const value = payload[field.name];
		if (value === undefined) return field.required ? [{ path: field.name, problem: "missing" }] : [];
		return typeOfValue(value) === field.type ? [] : [{ path: field.name, problem: `expected ${field.type}, got ${typeOfValue(value)}` }];
	});
}

export function schemaModule(broker: BrokerSource): FeatureModule {
	const counters = { unchecked: 0, violations: 0 };

	const record = async (context: ServerContext, violation: EventSchemaViolation): Promise<boolean> => {
		const emitted = await context.deps.substrate.emit(
			{
				surface: "substrate",
				kind: "note",
				session_id: "events:schema",
				summary: `schema violation on ${violation.subject}: ${violation.path} ${violation.problem}`,
				payload: { action: VIOLATION_ACTION, ...violation },
				idempotency_key: `viol:${digest([violation.eventId, violation.subject, violation.version, violation.path])}`,
			},
			{ writer: "server" },
		);
		return emitted.stored;
	};

	return feature<SchemaData>({
		id: SCHEMA,
		// Producers and consumers only read.
		read: "surface",
		// The violation is a ledger record, not a move of the schema's lifecycle, so the sweep below writes it.
		observedEvents: [VIOLATION_ACTION],
		create: creation<SchemaData, z.infer<typeof schemaInput>>({
			role: "operator",
			input: schemaInput,
			key: (input) => `${input.subject}:${digest([input.compatibility, input.fields, input.upcast])}`,
			guard: async (context) => {
				const taken = await schemasOf(context, context.input.subject, ["draft", "checking", "active"]);
				return taken.some((other) => other.data.version === context.input.version) ? `version ${context.input.version} of ${context.input.subject} already exists` : null;
			},
			data: ({ input }) => ({ ...input, digest: digest([input.compatibility, input.fields, input.upcast]), consumersAffected: [], reason: null }),
		}),
		actions: {
			propose: action<SchemaData, unknown>({
				from: ["draft"],
				to: "checking",
				role: "operator",
				input: NONE,
				effect: async (context) => {
					const verdict = (await breaksAgainstActive(context, context.record.data)).length === 0 ? "check" : "reject";
					await context.features.act(SCHEMA, context.record.key, verdict);
				},
			}),
			check: action<SchemaData, unknown>({
				from: ["checking"],
				to: "active",
				role: "operator",
				input: NONE,
				guard: async (context) => {
					const broken = await breaksAgainstActive(context, context.record.data);
					return broken.length === 0 ? null : `incompatible with the active version: ${broken.join(", ")}`;
				},
				event: "events.schema.activated",
			}),
			reject: action<SchemaData, unknown>({
				from: ["checking"],
				to: "rejected",
				role: "operator",
				input: NONE,
				guard: async (context) => ((await breaksAgainstActive(context, context.record.data)).length === 0 ? "the version removes and retypes nothing required" : null),
				data: async (context) => {
					const { data } = context.record;
					const reason = (await breaksAgainstActive(context, data)).join(", ");
					try {
						const consumers = await (await broker(context.deps)).consumers();
						return { ...data, reason, consumersAffected: consumers.filter((consumer) => reads(consumer, data.subject)).map((consumer) => consumer.name).slice(0, 100) };
					} catch {
						return { ...data, reason: `${reason}; affected consumers unknown: the broker did not answer` };
					}
				},
			}),
			retire: action<SchemaData, unknown>({
				from: ["active"],
				to: "retired",
				role: "operator",
				input: NONE,
				guard: async (context) => {
					const { subject, version } = context.record.data;
					let consumers: ConsumerState[];
					try {
						consumers = await (await broker(context.deps)).consumers();
					} catch {
						return "the broker did not answer, so no consumer can be shown to have stopped reading this version";
					}
					const latest = (await schemasOf(context, subject, "active"))[0]?.data.version;
					// A consumer that declares no `schema_version` reads the latest one.
					const readers = consumers.filter((consumer) => {
						if (!reads(consumer, subject)) return false;
						const declared = consumer.metadata["schema_version"];
						return declared === undefined ? version === latest : Number(declared) === version;
					});
					return readers.length === 0 ? null : `still read by ${readers.map((consumer) => consumer.name).slice(0, 10).join(", ")}`;
				},
			}),
		},
		queries: {
			stats: query({ role: "surface", input: NONE, run: async () => ({ ...counters }) }),
		},
		sweep: {
			everySeconds: 15,
			run: async (context) => {
				let active: Map<string, SchemaData> | null = new Map();
				try {
					for await (const found of walkRecords<SchemaData>(context, SCHEMA, { state: "active" })) {
						const current = active.get(found.data.subject);
						if (current === undefined || current.version < found.data.version) active.set(found.data.subject, found.data);
					}
				} catch {
					active = null;
				}
				if (active !== null && active.size === 0) return;
				const deliveries = await (await broker(context.deps)).pull(SHADOW_CONSUMER, `${FABRIC_SUBJECT_PREFIX}>`, 200);
				for (const delivery of deliveries) {
					if (active === null) {
						counters.unchecked += 1;
						await delivery.ack();
						continue;
					}
					const schema = active.get(delivery.subject);
					let recorded = true;
					if (schema !== undefined) {
						const payload = parseObject(delivery.payload);
						const id = isObject(payload) && typeof payload["id"] === "string" ? payload["id"] : (delivery.messageId ?? `seq-${delivery.streamSequence}`);
						for (const found of payloadProblems(schema, payload).slice(0, MAX_PROBLEMS)) {
							const stored = await record(context, { subject: schema.subject, version: schema.version, eventId: id.slice(0, 200), ...found });
							if (stored) counters.violations += 1;
							recorded &&= stored;
						}
					}
					// The message is already delivered to its own consumers; only the validator's copy waits for the record.
					if (recorded) await delivery.ack();
				}
			},
		},
	});
}
