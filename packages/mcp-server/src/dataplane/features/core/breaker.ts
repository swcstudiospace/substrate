/**
 * CF-CORE-09 fanout circuit breaker. Unit outcomes are ledger events of the run, written by a trusted runner:
 * `{ action: "fanout.unit", pool_id, failure_class, unit_id, outcome: "failed" | "succeeded" }`.
 */
import { z } from "zod";
import type { FanoutBreaker, IsoTime, RunId } from "../../catalogue/core.ts";
import { action, creation, feature, query, trustedRunner, writerOf, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { addSeconds, allLedger, allRecords, Empty, field, Id, isoAt, LEDGER_DOWN, LIST_LIMIT, past } from "./shared.ts";

const BREAKER = "CF-CORE-09";
const UNIT_ACTION = "fanout.unit";

export interface BreakerData extends Pick<FanoutBreaker, "runId" | "poolId" | "failureClass" | "threshold"> {
	readonly epoch: number;
	readonly cooldownSeconds: number;
	/** Failures before this instant are already answered for. */
	readonly since: IsoTime;
	readonly openUntil?: IsoTime;
	readonly probeUnit?: string;
	readonly probeAt?: IsoTime;
	readonly forcedBy?: string;
}

const BreakerInput = z.strictObject({
	runId: Id,
	poolId: Id,
	failureClass: Id,
	epoch: z.number().int().min(1).max(1_000_000).default(1),
	threshold: z.number().int().min(1).max(100).default(3),
	cooldownSeconds: z.number().int().min(1).max(86_400).default(60),
});
type BreakerInput = z.infer<typeof BreakerInput>;

/** Distinct units with `outcome` since `since`: a redelivered event names the same unit and counts once. */
async function units(context: ServerContext, data: BreakerData, outcome: string, since: string): Promise<Set<string> | null> {
	const events = await allLedger(context, { graph_id: data.runId, action: UNIT_ACTION, since });
	if (events === null) return null;
	const found = events.filter((event) => trustedRunner(context.deps.config, writerOf(event)) && field(event, "pool_id") === data.poolId && field(event, "failure_class") === data.failureClass && field(event, "outcome") === outcome);
	return new Set(found.map((event) => field(event, "unit_id")).filter((id) => id !== null));
}

async function probeResult(context: ServerContext & { record: FeatureRecord<BreakerData> }, outcome: string): Promise<string | null> {
	const { data } = context.record;
	const found = await units(context, data, outcome, data.probeAt ?? data.since);
	if (found === null) return LEDGER_DOWN;
	return data.probeUnit !== undefined && found.has(data.probeUnit) ? null : `the probe has not ${outcome}`;
}

const keyPrefix = (runId: string, poolId: string): string => `${runId}|${poolId}|`;

const breaker = feature<BreakerData>({
	id: BREAKER,
	read: "surface",
	create: creation<BreakerData, BreakerInput>({
		role: "surface",
		input: BreakerInput,
		key: (input) => `${keyPrefix(input.runId, input.poolId)}${input.failureClass}|${input.epoch}`,
		data: ({ input, deps }) => ({
			runId: input.runId as RunId,
			poolId: input.poolId,
			failureClass: input.failureClass,
			threshold: input.threshold,
			epoch: input.epoch,
			cooldownSeconds: input.cooldownSeconds,
			since: isoAt(deps.now()),
		}),
	}),
	actions: {
		trip: action<BreakerData, Record<string, never>>({
			from: ["closed"],
			to: "open",
			role: "surface",
			input: Empty,
			event: "core.breaker.opened",
			async guard(context) {
				const { data } = context.record;
				const failed = await units(context, data, "failed", data.since);
				if (failed === null) return LEDGER_DOWN;
				return failed.size >= data.threshold ? null : `${failed.size} of ${data.threshold} failures`;
			},
			data: (context) => ({ ...context.record.data, openUntil: addSeconds(context.deps.now(), context.record.data.cooldownSeconds) }),
		}),
		probe: action<BreakerData, { unitId: string }>({
			from: ["open"],
			to: "half_open",
			role: "surface",
			input: z.strictObject({ unitId: Id }),
			guard: (context) => (context.record.data.openUntil !== undefined && past(context, context.record.data.openUntil) ? null : "the cooldown has not elapsed"),
			data: (context) => ({ ...context.record.data, probeUnit: context.input.unitId, probeAt: isoAt(context.deps.now()) }),
		}),
		close: action<BreakerData, Record<string, never>>({
			from: ["half_open"],
			to: "closed",
			role: "surface",
			input: Empty,
			event: "core.breaker.closed",
			guard: (context) => probeResult(context, "succeeded"),
			data(context) {
				const { openUntil: _o, probeUnit: _u, probeAt: _a, forcedBy: _f, ...rest } = context.record.data;
				return { ...rest, since: isoAt(context.deps.now()) };
			},
		}),
		reopen: action<BreakerData, Record<string, never>>({
			from: ["half_open"],
			to: "open",
			role: "surface",
			input: Empty,
			event: "core.breaker.opened",
			guard: (context) => probeResult(context, "failed"),
			data(context) {
				const { probeUnit: _u, probeAt: _a, ...rest } = context.record.data;
				return { ...rest, openUntil: addSeconds(context.deps.now(), rest.cooldownSeconds) };
			},
		}),
		force: action<BreakerData, Record<string, never>>({
			from: ["closed"],
			to: "forced_open",
			role: "operator",
			input: Empty,
			event: "core.breaker.opened",
			data: ({ record, actor }) => ({ ...record.data, forcedBy: actor.surface }),
		}),
		release: action<BreakerData, { unitId: string }>({
			from: ["forced_open"],
			to: "half_open",
			role: "operator",
			input: z.strictObject({ unitId: Id }),
			data: (context) => ({ ...context.record.data, probeUnit: context.input.unitId, probeAt: isoAt(context.deps.now()) }),
		}),
	},
	queries: {
		dispatch: query<{ runId: string; poolId: string }>({
			role: "surface",
			input: z.strictObject({ runId: Id, poolId: Id }),
			async run(context) {
				try {
					const records = await context.features.list<BreakerData>(BREAKER, { keyPrefix: keyPrefix(context.input.runId, context.input.poolId), limit: LIST_LIMIT });
					const blocking = records.find((record) => record.state !== "closed");
					return blocking === undefined ? { mode: "fanout" } : { mode: "hold", state: blocking.state, key: blocking.key };
				} catch {
					return { mode: "serial", reason: "the breaker state cannot be read; dispatch one unit at a time" };
				}
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === UNIT_ACTION,
		async handle(event, context) {
			const poolId = field(event, "pool_id");
			if (event.graph_id === null || poolId === null || !trustedRunner(context.deps.config, writerOf(event))) return;
			const records = await allRecords<BreakerData>(context, BREAKER, { keyPrefix: keyPrefix(event.graph_id, poolId) });
			for (const record of records) {
				if (record.data.failureClass !== field(event, "failure_class")) continue;
				if (record.state === "closed") await context.features.act(BREAKER, record.key, "trip", {});
				else if (record.state === "half_open") await context.features.act(BREAKER, record.key, field(event, "outcome") === "succeeded" ? "close" : "reopen", {});
			}
		},
	},
});

export const breakerModules: readonly FeatureModule[] = [breaker];
