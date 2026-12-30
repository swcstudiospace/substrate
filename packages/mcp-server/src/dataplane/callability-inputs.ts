/**
 * Input synthesis for callability-run.ts: candidate values built from the JSON Schema `dataplane_describe` answers.
 * Refinements are not in a JSON Schema, so this yields many candidates; the caller takes the first the engine accepts.
 */
export type Json = unknown;
export interface Schema {
	readonly type?: string | readonly string[];
	readonly properties?: Readonly<Record<string, Schema>>;
	readonly required?: readonly string[];
	readonly items?: Schema;
	readonly prefixItems?: readonly Schema[];
	readonly enum?: readonly Json[];
	readonly const?: Json;
	readonly anyOf?: readonly Schema[];
	readonly oneOf?: readonly Schema[];
	readonly allOf?: readonly Schema[];
	readonly format?: string;
	readonly pattern?: string;
	readonly minLength?: number;
	readonly maxLength?: number;
	readonly minimum?: number;
	readonly maximum?: number;
	readonly exclusiveMinimum?: number;
	readonly exclusiveMaximum?: number;
	readonly minItems?: number;
	readonly maxItems?: number;
	readonly minProperties?: number;
	readonly additionalProperties?: boolean | Schema;
	readonly propertyNames?: Schema;
	readonly $ref?: string;
	readonly $defs?: Readonly<Record<string, Schema>>;
}

/** Values that already exist in the scratch database, or that the realistic caller would use. */
export interface Seeds {
	readonly repo: string;
	readonly session: string;
	readonly graph: string;
	readonly node: string;
}

export const SHA40 = "0123456789abcdef0123456789abcdef01234567";
export const SHA64 = "0123456789abcdef".repeat(4);

interface Shape {
	/** Which branch of every union. */
	readonly branch: number;
	/** `all`, `required`, or required plus this one optional property name. */
	readonly optional: string;
	/** Numbers take the upper bound, booleans false, arrays two items. */
	readonly high: boolean;
}

function hinted(name: string, seeds: Seeds): readonly string[] {
	const n = name.toLowerCase();
	const now = new Date();
	const hour = (back: number) => new Date((Math.floor(now.getTime() / 3_600_000) - back) * 3_600_000).toISOString();
	if (/^(chunkStart|before|bucket|hour|fromHour)$/.test(name)) return [hour(48)];
	if (name === "toHour") return [hour(47)];
	if (name === "traceId") return [SHA64.slice(0, 32)];
	if (/^(spanId|parentSpanId)$/.test(name)) return [SHA64.slice(0, 16)];
	if (name === "checkpointId") return [`ckpt_${"0".repeat(26)}`];
	if (name === "contract") return [`0x${SHA40}`];
	if (name === "scope") return [`repo:${seeds.repo}`, "loop", "shared"];
	if (/^(sourceEvent|forwarded)$/.test(name)) return ["claude-mem:observations:1"];
	if (name === "view") return ["wh_memory"];
	if (name === "asset") return ["dashboard:callability"];
	if (/At$/.test(name)) return [now.toISOString()];
	if (/^(repo|repository)$|_repo$|Repo$/.test(name)) return [seeds.repo];
	if (/session/.test(n)) return [seeds.session];
	if (/graph/.test(n)) return [seeds.graph];
	if (/node/.test(n)) return [seeds.node];
	if (/surface|^(owner|actor|assignee|holder|from|to|target|peer|borrower|lender|writer|seat|by|agent)$/.test(n)) return ["omp", "codex"];
	if (/branch/.test(n)) return ["main"];
	if (/sha256|digest|hash|fingerprint|root/.test(n)) return [SHA64, `sha256:${SHA64}`, SHA40];
	if (/sha|commit|revision/.test(n)) return [SHA40];
	if (/url|uri|link/.test(n)) return ["https://github.com/swcstudiospace/agent-substrate/pull/1"];
	if (/^(date|day)$|_day$|_date$/.test(n)) return [now.toISOString().slice(0, 10), now.toISOString()];
	if (/month|period/.test(n)) return [now.toISOString().slice(0, 10), now.toISOString().slice(0, 7)];
	if (/(_at|since|until|before|after|expires|deadline|time|from_ts|to_ts)$|^(ts|at)$/.test(n)) return [now.toISOString()];
	if (/path|file|dir/.test(n)) return ["packages/mcp-server/src/service.ts", "/tmp/callability"];
	if (/feature/.test(n)) return ["CF-CORE-01"];
	if (/version/.test(n)) return ["1.0.0", "1"];
	// Distinct ends: a path step from a bank to itself is a cycle no walk produces (and CF-MEMORY-05 never leaves it).
	if (/bank/.test(n)) return /^to/.test(n) ? ["substrate", "omp"] : ["omp", "substrate"];
	if (/skill/.test(n)) return ["callability-skill"];
	if (/linear|issue|ticket/.test(n)) return ["SPE-1"];
	if (/pr$|pr_/.test(n)) return ["swcstudiospace/agent-substrate#1", "1"];
	if (/subject/.test(n)) return ["substrate.event.v1.omp", "callability subject"];
	if (/period|window/.test(n)) return ["24h"];
	return [];
}

const FALLBACKS = [
	"callability",
	"1.0",
	"callability-1",
	"callability probe: an ordinary sentence with enough words to satisfy a minimum length",
	"CF-CORE-01",
	SHA40,
	SHA64,
	`0x${SHA64}`,
	`sha256:${SHA64}`,
	"swcstudiospace/agent-substrate",
	"1.0.0",
	"2026-12-29",
	"2026-12",
	"main",
	"SPE-1",
	"ABC",
	"a.b",
	"a.b.c",
	"evt_callability",
	"omp",
	"/tmp/callability",
	"https://example.com/x",
	"11111111-1111-4111-8111-111111111111",
	"A".repeat(43),
	"A".repeat(44),
	"1".repeat(64),
];

function fit(value: string, schema: Schema): string | null {
	let out = value;
	const min = schema.minLength ?? 0;
	const max = schema.maxLength ?? Number.POSITIVE_INFINITY;
	if (out.length < min) out = out.padEnd(min, out.at(-1) ?? "a");
	if (out.length > max) out = out.slice(0, max);
	if (schema.pattern === undefined) return out;
	const pattern = new RegExp(schema.pattern, "u");
	if (pattern.test(out)) return out;
	// An exact-length hex or base58 pattern wants the value at its own length.
	return pattern.test(value) && value.length >= min && value.length <= max ? value : null;
}

function text(schema: Schema, name: string, seeds: Seeds, nonce: string): string {
	const now = new Date().toISOString();
	const formats: Record<string, string> = {
		"date-time": now,
		date: now.slice(0, 10),
		time: now.slice(11),
		duration: "PT1H",
		uuid: "11111111-1111-4111-8111-111111111111",
		email: "callability@example.com",
		uri: "https://github.com/swcstudiospace/agent-substrate",
		url: "https://github.com/swcstudiospace/agent-substrate",
	};
	const formatted = schema.format === undefined ? undefined : formats[schema.format];
	if (formatted !== undefined) return formatted;
	const hints = hinted(name, seeds);
	// The nonce makes a fresh record key; seeded references stay as they are.
	const free = hints.length === 0 && nonce !== "" ? [`callability-${nonce}`] : [];
	for (const candidate of [...hints, ...free, ...FALLBACKS]) {
		const value = fit(candidate, schema);
		if (value !== null) return value;
	}
	const { pattern: _pattern, ...unpatterned } = schema;
	return fit("callability", unpatterned) ?? "callability";
}

function build(schema: Schema, root: Schema, name: string, shape: Shape, seeds: Seeds, nonce: string, depth: number): Json {
	if (schema.$ref !== undefined) {
		const target = schema.$ref === "#" ? root : root.$defs?.[schema.$ref.slice(schema.$ref.lastIndexOf("/") + 1)];
		return target === undefined || depth > 6 ? null : build(target, root, name, shape, seeds, nonce, depth + 1);
	}
	if (schema.const !== undefined) return schema.const;
	if (schema.enum !== undefined) return schema.enum[shape.branch % schema.enum.length];
	const union = schema.anyOf ?? schema.oneOf;
	if (union !== undefined) {
		const real = union.filter((option) => option.type !== "null");
		const pick = (real.length === 0 ? union[0] : real[shape.branch % real.length]) ?? {};
		const { anyOf: _anyOf, oneOf: _oneOf, ...base } = schema;
		return build({ ...base, ...pick }, root, name, shape, seeds, nonce, depth + 1);
	}
	if (schema.allOf !== undefined) return build(Object.assign({}, schema, { allOf: undefined }, ...schema.allOf), root, name, shape, seeds, nonce, depth + 1);
	const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
	switch (type) {
		case "object": {
			const out: Record<string, Json> = {};
			const required = new Set(schema.required ?? []);
			for (const [key, child] of Object.entries(schema.properties ?? {})) {
				if (!required.has(key) && shape.optional !== "all" && !(depth === 0 && shape.optional === key)) continue;
				out[key] = build(child, root, key, shape, seeds, nonce, depth + 1);
			}
			const extra = schema.additionalProperties;
			// A record keyed by an enum wants every key.
			if (schema.propertyNames?.enum !== undefined && typeof extra === "object") {
				for (const key of schema.propertyNames.enum) out[String(key)] = build(extra, root, String(key), shape, seeds, nonce, depth + 1);
				return out;
			}
			if (schema.properties === undefined && ((schema.minProperties ?? 0) > 0 || shape.optional === "all") && extra !== false) {
				const key = schema.propertyNames === undefined ? "note" : text({ type: "string", ...schema.propertyNames }, "key", seeds, "");
				out[key] = typeof extra === "object" ? build(extra, root, key, shape, seeds, nonce, depth + 1) : "callability";
			}
			return out;
		}
		case "array": {
			const count = Math.min(Math.max(schema.minItems ?? 0, shape.high ? 2 : 1), schema.maxItems ?? 8);
			if (schema.prefixItems !== undefined) return schema.prefixItems.map((item) => build(item, root, name, shape, seeds, nonce, depth + 1));
			return Array.from({ length: depth > 6 ? 0 : count }, (_, i) => build(schema.items ?? { type: "string" }, root, name, shape, seeds, i === 0 ? nonce : `${nonce}${i}`, depth + 1));
		}
		case "integer":
		case "number": {
			const low = schema.minimum ?? (schema.exclusiveMinimum === undefined ? undefined : schema.exclusiveMinimum + 1);
			const top = schema.maximum ?? (schema.exclusiveMaximum === undefined ? undefined : schema.exclusiveMaximum - 1);
			if (shape.high) return Math.min(top ?? 100, Math.max(low ?? 0, 100));
			return Math.min(Math.max(low ?? 1, 1), top ?? Number.MAX_SAFE_INTEGER);
		}
		case "boolean":
			return !shape.high;
		case "null":
			return null;
		case "string":
			return text(schema, name, seeds, nonce);
		default:
			return schema.properties === undefined ? "callability" : build({ ...schema, type: "object" }, root, name, shape, seeds, nonce, depth);
	}
}

/** Distinct inputs, smallest first. */
export function candidates(schema: Schema, seeds: Seeds, nonce = ""): Json[] {
	const top = schema.anyOf ?? schema.oneOf;
	const properties = [...new Set([schema, ...(top ?? [])].flatMap((s) => Object.keys(s.properties ?? {})))];
	const optionals = ["required", "all", ...properties];
	const out = new Map<string, Json>();
	for (const high of [false, true]) {
		for (let branch = 0; branch < 8; branch += 1) {
			for (const optional of branch === 0 ? optionals : ["required", "all"]) {
				const value = build(schema, schema, "input", { branch, optional, high }, seeds, nonce, 0);
				out.set(JSON.stringify(value), value);
				// Exclusive fields: everything but one.
				if (optional === "all" && value !== null && typeof value === "object") {
					for (const key of Object.keys(value)) {
						if (schema.required?.includes(key)) continue;
						const { [key]: _, ...rest } = value as Record<string, Json>;
						out.set(JSON.stringify(rest), rest);
					}
				}
			}
		}
	}
	return [...out.values()];
}
