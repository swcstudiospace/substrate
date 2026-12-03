/**
 * MCP tool schema parity (wave-3 lane): plain schema objects for the loop
 * graph MCP tools, mirroring the handler contracts.
 *
 * `GRAPH_SEARCH_SCHEMA` mirrors `GraphSearchHandlerInput` /
 * `GraphSearchHandlerResult` (`loop-graph-search-handler.ts`, gated through
 * `loop-graph-search-wire.ts`): `kind` selects the query (`blastRadius` /
 * `shortestPath`), `blastRadius` needs `root` with an optional `direction`
 * (defaulting to `downstream` in the handler), `shortestPath` needs
 * non-empty `from` and `to`, and the reply is the `ok` / `result` / `error`
 * envelope (with `kind` echoing the query on success). The input schema
 * carries `conditionalRequired` so the required `root` / `from` / `to`
 * fields are checked per `kind`, exactly as the handler checks them.
 *
 * `GRAPH_FRONTIER_SCHEMA` mirrors the `graph_frontier` reply shape
 * (`loop-graph-query.ts`): a single `graphId` input, and an output carrying
 * the ready `frontier` (one `FrontierNode` per entry: `node_id`, `state`,
 * `phase`) plus the health `counts` (`GraphHealth` from
 * `packages/graph/src/frontier.ts`: `total`, `readyCount`, `blockedCount`,
 * `terminalCount`, `loopBackTotal`) alongside the handler's own `graph_id`
 * and `drift` (`stale`, `projectedThroughSeq`, `fsmSeq`, `lagMs`).
 *
 * `validateToolInput` is a pure validator over these objects: no I/O, no
 * mutation. It answers `{ ok: true }` for a conforming input and
 * `{ ok: false, error }` otherwise, naming the offending field.
 */

/** One field description in a plain tool schema. */
export interface ToolFieldSchema {
	/** The JSON type of the field value. */
	type: string;
	/** The allowed values, when the field is an enum. */
	enum?: readonly string[];
	/** The minimum string length, when non-empty is required. */
	minLength?: number;
	/** Human-readable notes, including nullability the bare type omits. */
	description?: string;
	/** The item schema for `array` fields. */
	items?: ToolFieldSchema;
	/** The nested fields for `object` fields. */
	properties?: Record<string, ToolFieldSchema>;
	/** The nested required fields for `object` fields. */
	required?: readonly string[];
}

/** The input side of a tool schema. */
export interface ToolInputSchema {
	/** Always `"object"`: tool inputs are flat objects. */
	type: "object";
	/** The accepted input fields. */
	properties: Record<string, ToolFieldSchema>;
	/** Fields every input must carry. */
	required: readonly string[];
	/** Extra required fields keyed by the value of a discriminator field. */
	conditionalRequired?: Record<string, readonly string[]>;
}

/** The output side of a tool schema. */
export interface ToolOutputSchema {
	/** Always `"object"`: tool outputs are flat objects. */
	type: "object";
	/** The reply fields. */
	properties: Record<string, ToolFieldSchema>;
	/** Fields every reply must carry. */
	required: readonly string[];
}

/** A plain MCP tool schema: its input and output sides. */
export interface ToolSchema {
	/** The input side. */
	input: ToolInputSchema;
	/** The output side. */
	output: ToolOutputSchema;
}

/** What `validateToolInput` answers. */
export type ValidateToolInputResult = { ok: true } | { ok: false; error: string };

export const GRAPH_SEARCH_SCHEMA: ToolSchema = {
	input: {
		type: "object",
		properties: {
			kind: {
				type: "string",
				enum: ["blastRadius", "shortestPath"],
				description: "the query to run: a blast radius or a shortest path",
			},
			root: {
				type: "string",
				minLength: 1,
				description: "blastRadius only: the node to expand from",
			},
			direction: {
				type: "string",
				enum: ["upstream", "downstream", "both"],
				description: "blastRadius only: traversal direction (defaults to downstream)",
			},
			from: {
				type: "string",
				minLength: 1,
				description: "shortestPath only: the start node",
			},
			to: {
				type: "string",
				minLength: 1,
				description: "shortestPath only: the end node",
			},
		},
		required: ["kind"],
		conditionalRequired: {
			blastRadius: ["root"],
			shortestPath: ["from", "to"],
		},
	},
	output: {
		type: "object",
		properties: {
			ok: { type: "boolean", description: "true when the search ran" },
			kind: { type: "string", enum: ["blastRadius", "shortestPath"] },
			result: {
				type: "array",
				items: { type: "string" },
				description: "node ids, or null for a shortest path that does not exist",
			},
			error: { type: "string", description: "the reason the search did not run" },
		},
		required: ["ok"],
	},
};

export const GRAPH_FRONTIER_SCHEMA: ToolSchema = {
	input: {
		type: "object",
		properties: {
			graphId: {
				type: "string",
				minLength: 1,
				description: "the loop graph to read the frontier for",
			},
		},
		required: ["graphId"],
	},
	output: {
		type: "object",
		properties: {
			frontier: {
				type: "array",
				items: {
					type: "object",
					properties: {
						node_id: { type: "string" },
						state: { type: "string", description: "projected state, or null" },
						phase: { type: "string", description: "projected phase, or null" },
					},
					required: ["node_id", "state", "phase"],
				},
				description: "the nodes that can proceed now",
			},
			counts: {
				type: "object",
				properties: {
					total: { type: "integer" },
					readyCount: { type: "integer" },
					blockedCount: { type: "integer" },
					terminalCount: { type: "integer" },
					loopBackTotal: { type: "integer" },
				},
				required: ["total", "readyCount", "blockedCount", "terminalCount", "loopBackTotal"],
				description: "whole-graph counts: every node in exactly one bucket",
			},
			graph_id: { type: "string" },
			drift: {
				type: "object",
				properties: {
					stale: { type: "boolean" },
					projectedThroughSeq: { type: "integer" },
					fsmSeq: { type: "integer" },
					lagMs: { type: "integer" },
				},
				required: ["stale", "projectedThroughSeq", "fsmSeq", "lagMs"],
				description: "the projection's watermark versus the FSM truth",
			},
		},
		required: ["frontier", "counts"],
	},
};

/** Whether `value` matches one JSON field type. */
function matchesType(type: string, value: unknown): boolean {
	switch (type) {
		case "string":
			return typeof value === "string";
		case "number":
			return typeof value === "number" && Number.isFinite(value);
		case "integer":
			return typeof value === "number" && Number.isInteger(value);
		case "boolean":
			return typeof value === "boolean";
		case "array":
			return Array.isArray(value);
		case "object":
			return typeof value === "object" && value !== null && !Array.isArray(value);
		case "null":
			return value === null;
		default:
			return true;
	}
}

/**
 * Validate `input` against `schema.input`: every `required` field and every
 * `conditionalRequired` field for the input's discriminator value must be
 * present, and every present field must match its declared type, enum and
 * minimum length. Pure: never mutates `input`, never does I/O.
 */
export function validateToolInput(schema: ToolSchema, input: unknown): ValidateToolInputResult {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		return { ok: false, error: "input must be an object" };
	}
	const record = input as Record<string, unknown>;
	const inputSchema = schema.input;
	const required: string[] = [...inputSchema.required];
	const kind = record["kind"];
	if (typeof kind === "string") {
		const extra = inputSchema.conditionalRequired?.[kind];
		if (extra !== undefined) {
			required.push(...extra);
		}
	}
	for (const field of required) {
		if (record[field] === undefined) {
			return { ok: false, error: `missing required field: ${field}` };
		}
	}
	for (const [field, fieldSchema] of Object.entries(inputSchema.properties)) {
		const value = record[field];
		if (value === undefined) {
			continue;
		}
		if (!matchesType(fieldSchema.type, value)) {
			return { ok: false, error: `field ${field} must be of type ${fieldSchema.type}` };
		}
		if (fieldSchema.enum !== undefined && !fieldSchema.enum.includes(value as string)) {
			return { ok: false, error: `unknown value for field ${field}: ${String(value)}` };
		}
		if (fieldSchema.minLength !== undefined && typeof value === "string" && value.length < fieldSchema.minLength) {
			return { ok: false, error: `field ${field} must be a non-empty string` };
		}
	}
	return { ok: true };
}
