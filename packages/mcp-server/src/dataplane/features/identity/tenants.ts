/**
 * CF-IDENTITY-12: one daily and stored-volume ceiling per tenant, whatever its number of seats and whatever the
 * admission mode. Each admitted call is one record whose insert is the meter, under a per-tenant lock.
 */
import { z } from "zod";
import type { AdmissionClass } from "@substrate/observability";
import { isGuestSurface, type Surface } from "../../../types.ts";
import type { IdentityTenantAllowance } from "../../catalogue/identity.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { message, SHORT } from "./shared.ts";

export const TENANT = "CF-IDENTITY-12";
export const WARN_SHARE = 0.8;
/** Refusals in one day past which the tenant is suspended. */
export const ABUSE_AFTER = 50;
export const DEFAULT_ALLOWANCE: Omit<IdentityTenantAllowance, "tenant"> = { perDay: { read: 5_000, write: 500, coordination: 1_000 }, maxStoredItems: 2_000 };
/** Unit keys count down, so the newest record of a prefix carries the count. */
const TOP = 1_000_000_000;

/** How many memory items the seats' writes keep. */
export type StoredItems = (context: ServerContext, seats: readonly string[]) => Promise<number>;

export const storedInIndex: StoredItems = async (context, seats) => {
	const sql = context.deps.sql;
	if (sql === null) throw new Error("the index is not configured");
	const [row] = (await sql`select count(*)::int as n from memory_entries where writer in ${sql(seats)} and superseded_by is null`) as Array<{ n: number }>;
	return row?.n ?? 0;
};

interface Day extends IdentityTenantAllowance {
	readonly kind: "day";
	readonly day: string;
}
interface Unit {
	readonly kind: "unit";
	readonly tenant: string;
	readonly day: string;
	readonly klass: string;
	readonly seat: string;
}
type Data = Day | Unit;

const CLASSES = ["read", "write", "coordination"] as const;
const NAME = z.string().regex(/^[a-z][a-z0-9]{0,23}$/);
const DAY_TEXT = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const PER_DAY = z.object({ read: z.number().int().min(0), write: z.number().int().min(0), coordination: z.number().int().min(0) });
const ALLOWANCE = z.object({ perDay: PER_DAY, maxStoredItems: z.number().int().min(0) });
type Allowance = z.infer<typeof ALLOWANCE>;
const INPUT = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("day"), tenant: NAME, day: DAY_TEXT, ...ALLOWANCE.shape }),
	z.object({ kind: z.literal("unit"), tenant: NAME, day: DAY_TEXT, klass: z.enum([...CLASSES, "refused"]), seat: SHORT, n: z.number().int().min(1).max(TOP) }),
]);

const today = (context: ServerContext): string => context.deps.now().toISOString().slice(0, 10);
const resetAt = (day: string): string => new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString();
const unitPrefix = (tenant: string, day: string, klass: string): string => `unit:${tenant}:${day}:${klass}:`;

async function used(context: ServerContext, tenant: string, day: string, klass: string): Promise<number> {
	const prefix = unitPrefix(tenant, day, klass);
	const [latest] = await context.features.list(TENANT, { keyPrefix: prefix, limit: 1 });
	return latest === undefined ? 0 : TOP - Number(latest.key.slice(prefix.length));
}

async function addUnit(context: ServerContext, tenant: string, day: string, klass: string, seat: string, count: number): Promise<void> {
	const made = await context.features.create(TENANT, { kind: "unit", tenant, day, klass, seat, n: count });
	if (!made.ok) throw new Error(made.error);
}

async function latestDay(context: ServerContext, tenant: string): Promise<FeatureRecord<Day> | null> {
	let latest: FeatureRecord<Day> | null = null;
	for await (const record of walkRecords<Day>(context, TENANT, { keyPrefix: `day:${tenant}:` })) if (latest === null || record.data.day > latest.data.day) latest = record;
	return latest;
}

export type Metered =
	| { readonly admitted: true }
	| { readonly admitted: false; readonly reason: "exhausted" | "suspended" | "unavailable"; readonly resetAt: string | null };

/** Meters one guest call. Our own surfaces are never metered; with the store down guests may read and nothing else. */
export async function meter(context: ServerContext, surface: Surface, klass: AdmissionClass, storedItems: StoredItems): Promise<Metered> {
	if (!isGuestSurface(surface)) return { admitted: true };
	const tenant = context.deps.config.guests.tenantOf.get(surface);
	if (tenant === undefined) return { admitted: true };
	const day = today(context);
	try {
		return await context.lock(`identity:tenant:${tenant}`, async (): Promise<Metered> => {
			let record = await latestDay(context, tenant);
			if (record?.state === "suspended") return { admitted: false, reason: "suspended", resetAt: null };
			if (record === null || record.data.day !== day) {
				const allowance = record?.data ?? DEFAULT_ALLOWANCE;
				const made = await context.features.create<Day>(TENANT, { kind: "day", tenant, day, perDay: allowance.perDay, maxStoredItems: allowance.maxStoredItems });
				if (!made.ok) throw new Error(made.error);
				record = made.record;
			}
			const { key, data } = record;
			const limit = data.perDay[klass];
			const spent = await used(context, tenant, day, klass);
			const seats = [...context.deps.config.guests.tenantOf].flatMap(([seat, holder]) => (holder === tenant ? [seat] : []));
			const full = klass === "write" && (await storedItems(context, seats)) >= data.maxStoredItems;
			const step = async (action: string, input: unknown = {}): Promise<void> => {
				await context.features.act(TENANT, key, action, input);
			};
			if (spent >= limit || full) {
				await step("warn");
				await step("exhaust");
				const refusals = (await used(context, tenant, day, "refused")) + 1;
				await addUnit(context, tenant, day, "refused", surface, refusals);
				if (refusals > ABUSE_AFTER) await step("suspend", { refusals });
				return { admitted: false, reason: "exhausted", resetAt: resetAt(day) };
			}
			await addUnit(context, tenant, day, klass, surface, spent + 1);
			if (spent + 1 >= limit * WARN_SHARE) await step("warn");
			if (spent + 1 >= limit) await step("exhaust");
			return { admitted: true };
		});
	} catch (cause) {
		process.stderr.write(`[substrate] tenant allowance not metered: ${message(cause)}\n`);
		return klass === "read" ? { admitted: true } : { admitted: false, reason: "unavailable", resetAt: null };
	}
}

export function tenantModule(): FeatureModule {
	const day = (data: Data): Day => {
		if (data.kind !== "day") throw new Error("not a tenant day");
		return data;
	};
	return feature<Data>({
		id: TENANT,
		read: (actor) => actor.isOperator,
		create: creation<Data, z.infer<typeof INPUT>>({
			role: "operator",
			input: INPUT,
			key: (input) => (input.kind === "day" ? `day:${input.tenant}:${input.day}` : `${unitPrefix(input.tenant, input.day, input.klass)}${String(TOP - input.n).padStart(10, "0")}`),
			state: "within",
			conflict: ({ record, input }) => {
				if (input.kind !== "day" || record.data.kind !== "day") return null;
				const stored = record.data;
				const same = stored.maxStoredItems === input.maxStoredItems && CLASSES.every((klass) => stored.perDay[klass] === input.perDay[klass]);
				return same ? null : "that day already has another allowance; raise an exhausted one with reset";
			},
			data: ({ input }) => {
				if (input.kind === "day") return input;
				const { n: _n, ...unit } = input;
				return unit;
			},
		}),
		actions: {
			warn: action<Data, unknown>({
				from: ["within"],
				to: "warned",
				role: "server",
				input: z.object({}).default({}),
				event: "identity.tenant.warned",
			}),
			exhaust: action<Data, unknown>({
				from: ["warned"],
				to: "exhausted",
				role: "server",
				input: z.object({}).default({}),
				event: "identity.tenant.exhausted",
			}),
			reset: action<Data, { allowance?: Allowance | undefined }>({
				from: ["exhausted", "warned"],
				to: "within",
				role: "surface",
				input: z.object({ allowance: ALLOWANCE.optional() }).default({}),
				guard: async (context) => {
					const { actor, record, input } = context;
					const data = day(record.data);
					if (actor.isServer) return data.day < today(context) ? null : "the day has not rolled over";
					if (!actor.isOperator) return "only an operator raises an allowance";
					if (record.state !== "exhausted" || input.allowance === undefined) return "raising applies to an exhausted tenant with a new allowance";
					for (const klass of CLASSES) {
						if ((await used(context, data.tenant, data.day, klass)) > input.allowance.perDay[klass]) return `the new ${klass} ceiling is below the day's use`;
					}
					const raised = input.allowance.maxStoredItems > data.maxStoredItems || CLASSES.some((klass) => (input.allowance?.perDay[klass] ?? 0) > data.perDay[klass]);
					return raised ? null : "the allowance is not higher";
				},
				data: ({ record, input }) => ({ ...day(record.data), ...input.allowance }),
				event: "identity.tenant.restored",
			}),
			suspend: action<Data, { refusals: number }>({
				from: ["exhausted"],
				to: "suspended",
				role: "server",
				input: z.object({ refusals: z.number().int().min(1) }),
				guard: ({ input }) => (input.refusals > ABUSE_AFTER ? null : "the abuse threshold is not passed"),
				event: "identity.tenant.suspended",
			}),
			restore: action<Data, unknown>({
				from: ["suspended"],
				to: "within",
				role: "operator",
				input: z.object({}).default({}),
				event: "identity.tenant.restored",
			}),
		},
		queries: {
			usage: query<{ tenant: string }>({
				role: "operator",
				input: z.object({ tenant: NAME }),
				run: async (context) => {
					const { tenant } = context.input;
					const now = today(context);
					const calls: Record<string, number> = {};
					for (const klass of CLASSES) calls[klass] = await used(context, tenant, now, klass);
					const record = await latestDay(context, tenant);
					return { tenant, day: now, calls, state: record?.state ?? "within", allowance: record?.data ?? DEFAULT_ALLOWANCE };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for await (const record of walkRecords(context, TENANT, { keyPrefix: "day:", state: ["warned", "exhausted"] })) await context.features.act(TENANT, record.key, "reset");
			},
		},
	});
}
