/**
 * CF-LEDGER-06 the status of each anchoring leg per hour, and CF-LEDGER-10 the backlog of unanchored hours.
 */
import { createEvmRpc, hourEnd, hourIso, isClosed, parseMemo } from "@substrate/ledger";
import { z } from "zod";
import { ANCHOR_LOOKBACK_MS, MAX_HOURS_PER_RUN } from "../../../anchor.ts";
import { readEvmAnchor } from "../../../config.ts";
import { evmToggleWarning, EVM_RPC_TIMEOUT_MS } from "../../../evm-anchor.ts";
import { INGEST_LAG_MS } from "../../../greptime.ts";
import { ANCHOR_REANCHOR_ACTION } from "../../../reanchor-plan.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { AnchorBacklog, ChainLegStatus } from "../../catalogue/ledger.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, query, type ServerContext, walkLedger, writerOf } from "../../engine/types.ts";
import { allRecords, carry, describe, type LedgerPorts, noInput, operatorRead, refusal, step, store, zHour } from "./common.ts";

const HOUR = 3_600_000;
/** A leg that has not landed this long after its hour closed is failing. */
export const LEG_OVERDUE_MS = 2 * HOUR;
export const FAILURES_BEFORE_FAILING = 3;
const CHAINS = ["solana-devnet", "evm"] as const;
type Chain = (typeof CHAINS)[number];

export interface LegData extends ChainLegStatus {
	txRef: string | null;
}

function legConfig(deps: FeatureDeps, chain: Chain): { enabled: boolean; problem: string | null } {
	if (chain === "evm") return { enabled: deps.config.evmAnchor !== null, problem: deps.config.evmAnchor?.problem ?? null };
	const solana = deps.config.solana;
	return { enabled: solana.pubkey !== null || solana.keypairPath !== null, problem: solana.problem };
}

/**
 * `auto` at quorum 1 with no genesis pinned at boot is absent from `config.evmAnchor`, which reads as off. This says what
 * the leg waits for; null when chain B really is off. The leg stays disabled: no records, no part in verification.
 */
function heldEvmLeg(env: LedgerPorts["env"]): { status: "waiting" | "misconfigured"; lastError: string } | null {
	const evm = readEvmAnchor(env);
	if (evm?.auto === undefined) return null;
	if (evm.problem !== null) return { status: "misconfigured", lastError: evm.problem };
	const lastError =
		evm.genesisHash === null
			? `${evm.network} genesis is not pinned yet: SUBSTRATE_EVM_ANCHOR=auto waits until the anchor job reaches an RPC endpoint of chain id ${evm.chainId} and the explorer's block 0 agrees`
			: `${evm.network} genesis is pinned: this server uses the leg from its next start`;
	return { status: "waiting", lastError };
}

async function landing(deps: FeatureDeps, data: LegData): Promise<{ memo: string; tx: string } | null> {
	if (data.chain === "solana-devnet") {
		const row = await store(deps).anchorForPeriod(data.periodStartMs);
		return row === null ? null : { memo: row.memo, tx: row.tx_sig };
	}
	const evm = deps.config.evmAnchor;
	if (evm === null) return null;
	const row = await store(deps).evmAnchorForPeriod(data.periodStartMs, evm.chainId);
	return row === null || row.block_number === null ? null : { memo: row.memo, tx: row.tx_hash };
}

export function chainLegs(ports: LedgerPorts): FeatureModule {
	const warning = evmToggleWarning(ports.env["SUBSTRATE_EVM_ANCHOR"]);
	if (warning !== null) ports.log(`[substrate] ${warning}`);
	/** Consecutive failed probes of chain B's endpoint, per leg hour. */
	const probeFailures = new Map<number, number>();
	const failed = carry<{ attempts: number; error: string }>();

	/** Why the leg is failing now, or null: repeated job failures, an unreachable endpoint, or an overdue hour. */
	const failure = async (deps: FeatureDeps, data: LegData): Promise<{ attempts: number; error: string } | null> => {
		if ((await landing(deps, data)) !== null) return null;
		const hour = hourIso(data.periodStartMs);
		if (data.chain === "solana-devnet") {
			// Only the anchor job's own warnings count; anyone can append one to the hour's session.
			const warnings: SubstrateEvent[] = [];
			for await (const event of walkLedger(deps, { session_id: `anchor:${hour.slice(0, 13)}`, kind: "warning" })) {
				if (event.payload["period_start"] === hour && writerOf(event) === "server") warnings.push(event);
			}
			if (warnings.length >= FAILURES_BEFORE_FAILING) return { attempts: warnings.length, error: String(warnings[0]?.payload["reason"] ?? "the anchor job failed") };
		} else if (deps.config.evmAnchor !== null) {
			try {
				await createEvmRpc({ url: deps.config.evmAnchor.rpcUrl, timeoutMs: EVM_RPC_TIMEOUT_MS, fetchImpl: ports.fetch }).blockNumber();
				probeFailures.delete(data.periodStartMs);
			} catch (cause) {
				const failures = (probeFailures.get(data.periodStartMs) ?? 0) + 1;
				probeFailures.set(data.periodStartMs, failures);
				if (failures >= FAILURES_BEFORE_FAILING) return { attempts: failures, error: describe(cause) };
			}
		}
		if (deps.now().getTime() - hourEnd(data.periodStartMs) < LEG_OVERDUE_MS) return null;
		return { attempts: data.attempts + 1, error: "no confirmed memo two hours after the hour closed" };
	};

	const advance = async (context: ServerContext, key: string): Promise<void> => {
		let record = await context.features.get<LegData>("CF-LEDGER-06", key);
		if (record?.state === "disabled") record = await step<LegData>(context.features, "CF-LEDGER-06", key, ["enable"]);
		if (record?.state === "misconfigured") record = await step<LegData>(context.features, "CF-LEDGER-06", key, ["correct"]);
		if (record?.state === "pending") await step(context.features, "CF-LEDGER-06", key, ["refuse", "land", "fail"]);
		else if (record?.state === "failing") await step(context.features, "CF-LEDGER-06", key, ["land"]);
	};

	const legInput = z.strictObject({ period_start: zHour, chain: z.enum(CHAINS) });
	return feature<LegData>({
		id: "CF-LEDGER-06",
		read: operatorRead,
		create: creation<LegData, z.infer<typeof legInput>>({
			role: "operator",
			input: legInput,
			key: (input) => `${hourIso(Date.parse(input.period_start))}:${input.chain}`,
			data: ({ input }) => {
				const periodStartMs = Date.parse(input.period_start);
				return { periodStartMs, chain: input.chain, memo: { periodStartMs, rootHex: "", count: 0 }, attempts: 0, lastError: null, txRef: null };
			},
		}),
		actions: {
			enable: action<LegData, unknown>({
				from: ["disabled"],
				to: "pending",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) => (legConfig(deps, record.data.chain).enabled ? null : "the leg is not enabled"),
			}),
			land: action<LegData, unknown>({
				from: ["pending", "failing"],
				to: "landed",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) => refusal(async () => ((await landing(deps, record.data)) === null ? "no confirmed memo for this hour" : null)),
				data: async ({ deps, record }) => {
					const found = await landing(deps, record.data);
					if (found === null) throw new Error("the anchor row is gone");
					const memo = parseMemo(found.memo);
					if (memo === null) throw new Error("the recorded memo is not an anchor memo");
					return { ...record.data, memo: { periodStartMs: memo.periodStartMs, rootHex: memo.rootHex, count: memo.count }, lastError: null, txRef: found.tx };
				},
				event: "anchor.leg.landed",
			}),
			fail: action<LegData, unknown>({
				from: ["pending"],
				to: "failing",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						const found = await failure(deps, record.data);
						if (found === null) return "the leg is not failing";
						failed.put(record, found);
						return null;
					}),
				data: ({ record }) => {
					const found = failed.get(record);
					return { ...record.data, attempts: found.attempts, lastError: found.error };
				},
				event: "anchor.leg.failing",
			}),
			refuse: action<LegData, unknown>({
				from: ["pending"],
				to: "misconfigured",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) => (legConfig(deps, record.data.chain).problem === null ? "the configuration is accepted" : null),
				data: ({ deps, record }) => ({ ...record.data, lastError: legConfig(deps, record.data.chain).problem }),
			}),
			correct: action<LegData, unknown>({
				from: ["misconfigured"],
				to: "pending",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) => {
					const config = legConfig(deps, record.data.chain);
					return config.enabled && config.problem === null ? null : "the configuration is still refused";
				},
				data: ({ record }) => ({ ...record.data, lastError: null }),
			}),
		},
		queries: {
			health: query({
				role: "operator",
				input: noInput,
				run: async (context) => {
					const { deps } = context;
					const records = await allRecords<LegData>(context, "CF-LEDGER-06");
					const legs = CHAINS.map((chain) => {
						const config = legConfig(deps, chain);
						const held = chain === "evm" && !config.enabled ? heldEvmLeg(ports.env) : null;
						if (held !== null) return { chain, ...held };
						const latest = records.filter((record) => record.data.chain === chain).toSorted((a, b) => b.data.periodStartMs - a.data.periodStartMs)[0];
						const status = !config.enabled ? "disabled" : config.problem !== null ? "misconfigured" : (latest?.state ?? "pending");
						return { chain, status, lastError: config.problem ?? latest?.data.lastError ?? null };
					});
					const degraded = warning !== null || legs.some((leg) => leg.status === "failing" || leg.status === "misconfigured");
					return { status: degraded ? "degraded" : "ok", legs, toggleWarning: warning };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				const now = context.deps.now().getTime();
				const greptime = store(context.deps);
				const hours = new Set((await greptime.anchorsBetween(now - 24 * HOUR, now)).map((row) => hourIso(Date.parse(row.period_start))));
				for (const hour of (await greptime.anchorCoverage({ now })).uncoveredHours) if (now - Date.parse(hour) <= 25 * HOUR) hours.add(hour);
				for (const hour of hours) {
					for (const chain of CHAINS) {
						if (legConfig(context.deps, chain).enabled) await context.features.create("CF-LEDGER-06", { period_start: hour, chain });
					}
				}
				for (const record of await allRecords(context, "CF-LEDGER-06", { state: ["disabled", "pending", "failing", "misconfigured"] })) await advance(context, record.key);
			},
		},
	});
}

// --- CF-LEDGER-10 ---

export const LAG_SLO_MS = 2 * HOUR;
/** An unanchored hour this old has one day left inside the anchor job's lookback. */
export const AT_RISK_MS = ANCHOR_LOOKBACK_MS - 24 * HOUR;

export interface BacklogData extends AnchorBacklog {
	periodStartMs: number;
}

const unanchored = async (deps: FeatureDeps, periodMs: number): Promise<boolean> => (await store(deps).anchorForPeriod(periodMs)) === null;

const measured = (data: BacklogData, pending: boolean, atRisk: boolean): BacklogData => ({
	...data,
	oldestUnanchoredMs: pending ? data.periodStartMs : null,
	pendingPeriods: pending ? 1 : 0,
	atRiskPeriods: atRisk ? 1 : 0,
});

const hourInput = z.strictObject({ period_start: zHour });

/** Moves one hour as far as the facts allow. */
async function advanceBacklog(context: ServerContext, key: string): Promise<void> {
	for (let moves = 0; moves < 4; moves++) {
		const record = await context.features.get("CF-LEDGER-10", key);
		if (record === null || record.state === "breached") return;
		const actions = record.state === "healthy" ? ["lag"] : record.state === "lagging" ? ["recover", "risk"] : ["progress", "breach"];
		if ((await step(context.features, "CF-LEDGER-10", key, actions)) === null) return;
	}
}

export const backlog: FeatureModule = feature<BacklogData>({
	id: "CF-LEDGER-10",
	read: operatorRead,
	create: creation<BacklogData, z.infer<typeof hourInput>>({
		role: "server",
		input: hourInput,
		key: (input) => hourIso(Date.parse(input.period_start)),
		guard: ({ deps, input }) => {
			const periodMs = Date.parse(input.period_start);
			if (!isClosed(periodMs, deps.now().getTime(), INGEST_LAG_MS)) return "the hour is still open";
			return refusal(async () => ((await unanchored(deps, periodMs)) ? null : "the hour is anchored"));
		},
		data: ({ input }) => {
			const periodStartMs = Date.parse(input.period_start);
			return { periodStartMs, oldestUnanchoredMs: periodStartMs, pendingPeriods: 1, atRiskPeriods: 0, lagSloMs: LAG_SLO_MS };
		},
	}),
	actions: {
		lag: action<BacklogData, unknown>({
			from: ["healthy"],
			to: "lagging",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) =>
				refusal(async () => (deps.now().getTime() - hourEnd(record.data.periodStartMs) > LAG_SLO_MS && (await unanchored(deps, record.data.periodStartMs)) ? null : "within the objective")),
		}),
		risk: action<BacklogData, unknown>({
			from: ["lagging"],
			to: "at-risk",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) =>
				refusal(async () => (deps.now().getTime() - record.data.periodStartMs >= AT_RISK_MS && (await unanchored(deps, record.data.periodStartMs)) ? null : "not near the lookback")),
			data: ({ record }) => measured(record.data, true, true),
			event: "anchor.backlog.at_risk",
		}),
		progress: action<BacklogData, unknown>({
			from: ["at-risk"],
			to: "lagging",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) => refusal(async () => ((await unanchored(deps, record.data.periodStartMs)) ? "catch-up has not reached the hour" : null)),
			data: ({ record }) => measured(record.data, false, false),
		}),
		recover: action<BacklogData, unknown>({
			from: ["lagging"],
			to: "healthy",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) => refusal(async () => ((await unanchored(deps, record.data.periodStartMs)) ? "the hour is still unanchored" : null)),
			data: ({ record }) => measured(record.data, false, false),
		}),
		breach: action<BacklogData, unknown>({
			from: ["at-risk"],
			to: "breached",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) =>
				refusal(async () => (deps.now().getTime() - record.data.periodStartMs > ANCHOR_LOOKBACK_MS && (await unanchored(deps, record.data.periodStartMs)) ? null : "still inside the lookback")),
			data: ({ record }) => measured(record.data, true, true),
			event: "anchor.backlog.breached",
		}),
	},
	queries: {
		backlog: query({
			role: "operator",
			input: noInput,
			run: async (context) => {
				const { deps } = context;
				try {
					const coverage = await store(deps).anchorCoverage({ now: deps.now().getTime(), wholeGap: true });
					const breachedRecords = await allRecords<BacklogData>(context, "CF-LEDGER-10", { state: "breached" });
					const reanchors: SubstrateEvent[] = [];
					for await (const event of walkLedger(deps, { action: ANCHOR_REANCHOR_ACTION })) reanchors.push(event);
					const breached = breachedRecords.map((record) => ({
						periodStart: record.key,
						reanchorRequired: true,
						reanchorEventId: reanchors.find((event) => event.payload["period_start"] === record.key)?.id ?? null,
					}));
					const periods = new Set([...coverage.uncoveredHours, ...breached.filter((entry) => entry.reanchorEventId === null).map((entry) => entry.periodStart)]);
					const atRisk = await allRecords(context, "CF-LEDGER-10", { state: "at-risk" });
					const lagging = await allRecords(context, "CF-LEDGER-10", { state: "lagging" });
					const status = breached.some((entry) => entry.reanchorEventId === null) ? "breached" : atRisk.length > 0 ? "at-risk" : lagging.length > 0 ? "lagging" : "healthy";
					return {
						status,
						unanchored: [...periods].sort(),
						truncated: coverage.more,
						catchUp: { hoursPerRun: MAX_HOURS_PER_RUN, runs: Math.ceil(coverage.uncoveredHours.length / MAX_HOURS_PER_RUN) },
						breached,
					};
				} catch (cause) {
					return { status: "unknown", error: describe(cause) };
				}
			},
		}),
	},
	sweep: {
		everySeconds: 600,
		run: async (context) => {
			const coverage = await store(context.deps).anchorCoverage({ now: context.deps.now().getTime(), wholeGap: true });
			const keys = new Set((await allRecords(context, "CF-LEDGER-10", { state: ["healthy", "lagging", "at-risk"] })).map((record) => record.key));
			for (const hour of coverage.uncoveredHours) {
				if (keys.has(hour)) continue;
				// An hour already recorded replays.
				if ((await context.features.create("CF-LEDGER-10", { period_start: hour })).ok) keys.add(hour);
			}
			for (const key of keys) await advanceBacklog(context, key);
		},
	},
});
