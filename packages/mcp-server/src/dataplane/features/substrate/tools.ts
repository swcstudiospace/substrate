/** CF-SUBSTRATE-04 and 05: per-tool quarantine, and tool input contract versions. */
import { z } from "zod";
import type { ToolContractVersion, ToolQuarantine } from "../../catalogue/substrate.ts";
import { action, creation, feature, query, walkRecords } from "../../engine/types.ts";
import type { FeatureApi, FeatureDeps, FeatureModule, FeatureRecord, ServerContext } from "../../engine/types.ts";
import { canonical, ident, listByPrefix, noInput, sha256 } from "./shared.ts";

const QUARANTINE = "CF-SUBSTRATE-04";
const CONTRACT = "CF-SUBSTRATE-05";

// ── 04: quarantine ──────────────────────────────────────────────────────────

type QuarantineReason = "operator" | "failure_rate" | "abuse_rate" | "probe_failed";

interface QuarantineData extends Omit<ToolQuarantine, "expiresAt"> {
	readonly reason: QuarantineReason;
	readonly expiresAt: string | null;
	readonly quarantineId: string;
	readonly ttlSeconds: number;
	readonly failureLimit: number;
	readonly minCalls: number;
	readonly probesRequired: number;
	readonly probationAt: string | null;
}

/** Heartbeat and release tools keep leases honest; a quarantine must never strand one. */
const PROTECTED_TOOL = /(^|_)(heartbeat|release)($|_)/;
/** How far back the failure rate looks. */
const RATE_WINDOW_MS = 900_000;

/**
 * A receipt names a server tool as the harness mounted it (`x`, `substrate_x`, `mcp__substrate__x`,
 * `mcp__plugin_…substrate__x`): the SQL regular expression matching every such name of `tool`.
 */
function receiptNames(tool: string): string {
	return `^(mcp__(plugin_[a-z0-9_-]*)?substrate_{1,2}|substrate_)?${tool.replaceAll(".", "\\.")}$`;
}

interface CallRow {
	readonly surface: string;
	readonly outcome: string;
}

/** The tool's receipted calls since `since`, or null when the receipts cannot be read. */
async function callsSince(deps: FeatureDeps, data: QuarantineData, since: string): Promise<CallRow[] | null> {
	if (deps.sql === null) return null;
	try {
		const rows = (await deps.sql`
			select surface, outcome from tool_call_receipts
			where tool ~ ${receiptNames(data.tool)} and started_at >= ${since}
			order by started_at desc limit 1000`) as CallRow[];
		return data.surface === null ? rows : rows.filter((row) => row.surface === data.surface);
	} catch {
		return null;
	}
}

/** Why the recent calls trip the quarantine, or null. */
async function tripReason(deps: FeatureDeps, data: QuarantineData): Promise<"failure_rate" | "abuse_rate" | null> {
	const calls = await callsSince(deps, data, new Date(deps.now().getTime() - RATE_WINDOW_MS).toISOString());
	if (calls === null || calls.length < data.minCalls) return null;
	if (calls.filter((call) => call.outcome === "error").length / calls.length > data.failureLimit) return "failure_rate";
	return calls.filter((call) => call.outcome === "denied").length / calls.length > data.failureLimit ? "abuse_rate" : null;
}

function expiry(deps: FeatureDeps, ttlSeconds: number): string {
	return new Date(deps.now().getTime() + ttlSeconds * 1000).toISOString();
}

export interface QuarantineRefusal {
	readonly reason: QuarantineReason;
	readonly expiresAt: string | null;
}

interface BlockEntry extends QuarantineRefusal {
	readonly tool: string;
	readonly surface: string | null;
}

/** The last list read by each server (keyed by its configuration): it applies while the store is unreadable. */
const cached = new WeakMap<FeatureDeps["config"], readonly BlockEntry[]>();

/** Whether `surface` may call `tool` now. With no readable store and no cached list, every tool stays available. */
export async function quarantineFor(context: Pick<ServerContext, "features" | "deps">, tool: string, surface: string): Promise<QuarantineRefusal | null> {
	const { features, deps } = context;
	let blocked = cached.get(deps.config) ?? [];
	try {
		const records = await features.list<QuarantineData>(QUARANTINE, { state: "QUARANTINED", limit: 500 });
		blocked = records.map(({ data }) => ({ tool: data.tool, surface: data.surface, reason: data.reason, expiresAt: data.expiresAt }));
		cached.set(deps.config, blocked);
	} catch {
		// The cached list stands.
	}
	const match = blocked.find((entry) => entry.tool === tool && (entry.surface === null || entry.surface === surface));
	return match === undefined ? null : { reason: match.reason, expiresAt: match.expiresAt };
}

export const QUARANTINE_MODULE: FeatureModule = feature<QuarantineData>({
	id: QUARANTINE,
	create: creation({
		role: "operator",
		input: z
			.object({
				tool: ident(120),
				surface: ident(64).optional(),
				quarantineId: ident(64),
				ttlSeconds: z.number().int().min(1).max(604_800).default(3600),
				failureLimit: z.number().min(0).max(1).default(0.5),
				minCalls: z.number().int().min(1).max(1000).default(10),
				probesRequired: z.number().int().min(1).max(100).default(3),
				/** An operator setting the quarantine directly, without waiting for a rate. */
				set: z.boolean().default(false),
			})
			.strict(),
		key: (input) => `${input.tool}|${input.surface ?? "*"}|${input.quarantineId}`,
		state: ({ input }) => (input.set ? "TRIPPED" : "ACTIVE"),
		guard: ({ input }) => (PROTECTED_TOOL.test(input.tool) ? "heartbeat and release tools cannot be quarantined" : null),
		data: ({ input }) => ({
			tool: input.tool,
			surface: input.surface ?? null,
			reason: "operator",
			expiresAt: null,
			quarantineId: input.quarantineId,
			ttlSeconds: input.ttlSeconds,
			failureLimit: input.failureLimit,
			minCalls: input.minCalls,
			probesRequired: input.probesRequired,
			probationAt: null,
		}),
		effect: async ({ record, features, input }) => {
			if (input.set) await features.act(QUARANTINE, record.key, "confirm");
		},
	}),
	actions: {
		trip: action({
			from: ["ACTIVE"],
			to: "TRIPPED",
			role: "server",
			input: noInput,
			guard: async ({ deps, record }) => ((await tripReason(deps, record.data)) === null ? "the failure and abuse rates are within the limit" : null),
			data: async ({ deps, record }) => ({ ...record.data, reason: (await tripReason(deps, record.data)) ?? record.data.reason }),
		}),
		confirm: action({
			from: ["TRIPPED"],
			to: "QUARANTINED",
			role: "operator",
			input: noInput,
			event: "substrate.tool.quarantined",
			data: ({ deps, record }) => ({ ...record.data, expiresAt: expiry(deps, record.data.ttlSeconds) }),
		}),
		probation: action({
			from: ["QUARANTINED"],
			to: "PROBATION",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) => (record.data.expiresAt !== null && Date.parse(record.data.expiresAt) <= deps.now().getTime() ? null : "the quarantine has not expired"),
			data: ({ deps, record }) => ({ ...record.data, probationAt: deps.now().toISOString() }),
		}),
		release: action({
			from: ["PROBATION"],
			to: "ACTIVE",
			role: "operator",
			input: noInput,
			event: "substrate.tool.released",
			guard: async ({ deps, record }) => {
				const calls = await callsSince(deps, record.data, record.data.probationAt ?? record.updatedAt);
				if (calls === null) return "probe calls cannot be read";
				if (calls.some((call) => call.outcome === "error")) return "a probe call failed";
				const passed = calls.filter((call) => call.outcome === "ok").length;
				return passed >= record.data.probesRequired ? null : `${passed} of ${record.data.probesRequired} probe calls succeeded`;
			},
			data: ({ record }) => ({ ...record.data, expiresAt: null, probationAt: null }),
		}),
		fail: action({
			from: ["PROBATION"],
			to: "QUARANTINED",
			role: "operator",
			input: noInput,
			event: "substrate.tool.quarantined",
			guard: async ({ deps, record }) => {
				const calls = await callsSince(deps, record.data, record.data.probationAt ?? record.updatedAt);
				return calls?.some((call) => call.outcome === "error") === true ? null : "no probe call has failed";
			},
			data: ({ deps, record }) => ({ ...record.data, reason: "probe_failed", expiresAt: expiry(deps, record.data.ttlSeconds), probationAt: null }),
		}),
	},
	queries: {
		check: query({
			role: "surface",
			input: z.object({ tool: ident(120) }).strict(),
			run: async (context) => ({ refusal: await quarantineFor(context, context.input.tool, context.actor.surface) }),
		}),
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			const { features } = context;
			for await (const record of walkRecords<QuarantineData>(context, QUARANTINE, { state: ["ACTIVE", "QUARANTINED", "PROBATION"] })) {
				if (record.state === "ACTIVE") await features.act(QUARANTINE, record.key, "trip");
				else if (record.state === "QUARANTINED") await features.act(QUARANTINE, record.key, "probation");
				else if (!(await features.act(QUARANTINE, record.key, "fail")).ok) await features.act(QUARANTINE, record.key, "release");
			}
		},
	},
});

// ── 05: contracts ───────────────────────────────────────────────────────────

export interface ContractShape {
	readonly properties: Readonly<Record<string, string>>;
	readonly required: readonly string[];
}

interface ContractData extends ToolContractVersion, ContractShape {
	readonly releasedAt: string;
	readonly successorSha256: string | null;
}

export function contractHash(shape: ContractShape): string {
	return sha256(canonical({ properties: shape.properties, required: [...shape.required].sort() }));
}

/** What in `next` breaks a caller of `previous`: a removed or retyped argument, or a newly required one. */
export function incompatibilities(previous: ContractShape, next: ContractShape): string[] {
	const found: string[] = [];
	for (const [name, type] of Object.entries(previous.properties)) {
		const now = next.properties[name];
		if (now === undefined) found.push(`${name} removed`);
		else if (now !== type) found.push(`${name} changed from ${type} to ${now}`);
	}
	for (const name of next.required) if (!previous.required.includes(name)) found.push(`${name} now required`);
	return found;
}

function fits(shape: ContractShape, args: readonly string[]): boolean {
	return args.every((name) => Object.hasOwn(shape.properties, name)) && shape.required.every((name) => args.includes(name));
}

function contracts(features: FeatureApi, tool: string): Promise<FeatureRecord<ContractData>[]> {
	return listByPrefix<ContractData>(features, CONTRACT, `${tool}|`);
}

export interface ContractAnswer {
	/** False only for a shape whose contract was removed. */
	readonly accepted: boolean;
	readonly registered: boolean;
	readonly successor: { readonly version: number; readonly inputSchemaSha256: string; readonly required: readonly string[] } | null;
}

/** How a call with these argument names stands against the tool's contracts. An unregistered shape is served and reported. */
export async function negotiateContract(features: FeatureApi, tool: string, args: readonly string[]): Promise<ContractAnswer> {
	let records: FeatureRecord<ContractData>[];
	try {
		records = await contracts(features, tool);
	} catch {
		return { accepted: true, registered: false, successor: null };
	}
	const current = records.find((record) => record.state === "CURRENT");
	if (current !== undefined && fits(current.data, args)) return { accepted: true, registered: true, successor: null };
	const older = records.filter((record) => record.state !== "CURRENT" && fits(record.data, args));
	if (older.length === 0) return { accepted: true, registered: false, successor: null };
	const successor = current === undefined ? null : { version: current.data.version, inputSchemaSha256: current.data.inputSchemaSha256, required: current.data.required };
	return { accepted: older.some((record) => record.state !== "REMOVED"), registered: true, successor };
}

const shapeInput = z
	.object({
		tool: ident(120),
		version: z.number().int().min(1).max(1_000_000),
		properties: z.record(z.string().max(120), z.string().max(120)),
		required: z.array(z.string().max(120)).max(100),
	})
	.strict()
	.refine((input) => Object.keys(input.properties).length <= 100, "at most 100 arguments");

/** How recent a call must be to hold a removal back. */
const RECENT_CALLER_MS = 7 * 86_400_000;

export const CONTRACT_MODULE: FeatureModule = feature<ContractData>({
	id: CONTRACT,
	// Catalogue: releases register contracts, surfaces read.
	read: "surface",
	create: creation({
		role: "operator",
		input: shapeInput,
		key: (input) => `${input.tool}|${contractHash(input)}`,
		guard: async ({ input, features }) => {
			const hash = contractHash(input);
			for (const record of await contracts(features, input.tool)) {
				if (record.state !== "CURRENT" || record.data.inputSchemaSha256 === hash) continue;
				if (input.version < record.data.version) return `version ${input.version} is older than the current ${record.data.version}`;
				const broken = incompatibilities(record.data, input);
				if (broken.length > 0 && input.version === record.data.version) return `incompatible change without a version bump: ${broken.join(", ")}`;
			}
			return null;
		},
		data: ({ input, deps }) => ({
			tool: input.tool,
			version: input.version,
			inputSchemaSha256: contractHash(input),
			removalAfter: null,
			properties: input.properties,
			required: input.required,
			releasedAt: deps.now().toISOString(),
			successorSha256: null,
		}),
		effect: async ({ record, features }) => {
			for (const other of await contracts(features, record.data.tool)) {
				if (other.key !== record.key && other.state === "CURRENT") await features.act(CONTRACT, other.key, "supersede", { successorSha256: record.data.inputSchemaSha256 });
			}
		},
	}),
	actions: {
		supersede: action({
			from: ["CURRENT"],
			to: "SUPERSEDED",
			role: "server",
			input: z.object({ successorSha256: z.string().max(64) }).strict(),
			guard: async ({ record, input, features }) => {
				const released = (await contracts(features, record.data.tool)).some((other) => other.state === "CURRENT" && other.key !== record.key && other.data.inputSchemaSha256 === input.successorSha256);
				return released ? null : "no new schema hash is released";
			},
			data: ({ record, input }) => ({ ...record.data, successorSha256: input.successorSha256 }),
		}),
		deprecate: action({
			from: ["SUPERSEDED"],
			to: "DEPRECATED",
			role: "operator",
			input: z.object({ removalAfter: z.iso.datetime() }).strict(),
			event: "substrate.tool.deprecated",
			guard: ({ input, deps }) => (Date.parse(input.removalAfter) > deps.now().getTime() ? null : "the removal date must be in the future"),
			data: ({ record, input }) => ({ ...record.data, removalAfter: input.removalAfter }),
		}),
		withdraw: action({
			from: ["DEPRECATED"],
			to: "SUPERSEDED",
			role: "operator",
			input: noInput,
			data: ({ record }) => ({ ...record.data, removalAfter: null }),
		}),
		remove: action({
			from: ["DEPRECATED"],
			to: "REMOVED",
			role: "operator",
			input: noInput,
			event: "substrate.tool.removed",
			guard: async ({ record, deps, features }) => {
				const { removalAfter, tool } = record.data;
				const now = deps.now().getTime();
				if (removalAfter === null || Date.parse(removalAfter) > now) return "the removal date has not passed";
				if (!deps.config.toolReceipts || deps.sql === null) return "caller history is unavailable: tool receipts are off";
				const since = new Date(now - RECENT_CALLER_MS).toISOString();
				let calls: { args_keys: string[] }[];
				try {
					calls = (await deps.sql`
						select distinct args_keys from tool_call_receipts
						where tool ~ ${receiptNames(tool)} and started_at >= ${since} limit 1000`) as { args_keys: string[] }[];
				} catch {
					return "caller history could not be read";
				}
				const current = (await contracts(features, tool)).find((other) => other.state === "CURRENT");
				const held = calls.some((call) => fits(record.data, call.args_keys) && (current === undefined || !fits(current.data, call.args_keys)));
				return held ? "a caller used this shape in the last 7 days" : null;
			},
		}),
	},
	queries: {
		resolve: query({
			role: "surface",
			input: z.object({ tool: ident(120), args: z.array(z.string().max(120)).max(100) }).strict(),
			run: ({ features, input }) => negotiateContract(features, input.tool, input.args),
		}),
	},
	sweep: {
		everySeconds: 3600,
		run: async (context) => {
			for await (const record of walkRecords<ContractData>(context, CONTRACT, { state: "DEPRECATED" })) await context.features.act(CONTRACT, record.key, "remove");
		},
	},
});
