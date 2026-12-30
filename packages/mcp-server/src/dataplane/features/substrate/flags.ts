/** CF-SUBSTRATE-02 and 03: flag fingerprints across boots and hosts, and evidence-gated promotion to enforce. */
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { z } from "zod";
import { flagByName, registeredNames } from "../../../flag-registry.ts";
import type { FlagChangeRecord, PromotionEvidence } from "../../catalogue/substrate.ts";
import { action, creation, feature, query, walkLedger, walkRecords, writerOf } from "../../engine/types.ts";
import type { FeatureApi, FeatureDeps, FeatureModule, FeatureRecord } from "../../engine/types.ts";
import { budgetedRotation, deadline } from "../rotation.ts";
import { ident, ledgerAnswers, listByPrefix, noInput, sha256, sha256Hex } from "./shared.ts";
import type { LedgerProbe } from "./shared.ts";

const PROMOTION = "CF-SUBSTRATE-02";
const FINGERPRINT = "CF-SUBSTRATE-03";
const COMPARISON = "substrate.flag.comparison";
/** The most comparison events one judgement reads; a longer window is truncated and judges nothing. */
const EVIDENCE_MAX = 50_000;
/** Per run: boot flags recorded, drifting records looked at, and how long each may take. */
const FINGERPRINTS_PER_RUN = 50;
const FINGERPRINT_BUDGET_MS = 20_000;
const DRIFT_CHECKS_PER_RUN = 25;
const DRIFT_BUDGET_MS = 10_000;

/** The ledger session the comparisons of one flag are appended under, so a judgement reads only its own flag. */
export function comparisonSession(flag: string): string {
	return `dataplane:flag:${flag}`;
}

// ── 03: fingerprints ────────────────────────────────────────────────────────

interface FingerprintData extends FlagChangeRecord {
	readonly bootId: string;
	readonly bootedAt: string;
}

/** The hash recorded for a variable that is not set. */
const UNSET_SHA = sha256("\u0000unset");

/** The fingerprint of a flag value. Only this leaves the process: the value itself is never stored. */
export function fingerprint(value: string | undefined): string {
	return value === undefined ? UNSET_SHA : sha256(value);
}

/** The newest record of each host for one flag. */
async function latestPerHost(features: FeatureApi, flag: string): Promise<Map<string, FeatureRecord<FingerprintData>>> {
	const latest = new Map<string, FeatureRecord<FingerprintData>>();
	for (const record of await listByPrefix<FingerprintData>(features, FINGERPRINT, `${flag}|`)) {
		const held = latest.get(record.data.host);
		if (held === undefined || held.data.bootedAt < record.data.bootedAt) latest.set(record.data.host, record);
	}
	return latest;
}

export interface FingerprintOptions {
	readonly boot?: { readonly host: string; readonly bootId: string };
	readonly env?: Readonly<Record<string, string | undefined>>;
	/** The flags fingerprinted at boot; default every registered name. */
	readonly names?: readonly string[];
	/** How long hosts may disagree before it is drift. */
	readonly graceMs?: number;
	readonly ledgerProbe?: LedgerProbe;
}

export function flagFingerprintModule(options: FingerprintOptions = {}): FeatureModule {
	const boot = options.boot ?? { host: hostname().replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 64), bootId: randomUUID() };
	const env = options.env ?? process.env;
	const graceMs = options.graceMs ?? 900_000;
	const probe = options.ledgerProbe ?? ledgerAnswers;
	/** The names this process has still to record; a failed one stays queued, so a store that is down delays nothing else. */
	let pending: string[] | null = null;
	const unsettled = budgetedRotation<FingerprintData>(FINGERPRINT, { state: ["CHANGED", "DRIFTING"] }, DRIFT_CHECKS_PER_RUN);
	return feature<FingerprintData>({
		id: FINGERPRINT,
		create: creation({
			role: "server",
			input: z.object({ host: ident(64), bootId: ident(64), flag: ident(120), valueSha256: sha256Hex, actor: ident(64).optional() }).strict(),
			key: (input) => `${input.flag}|${input.host}|${input.bootId}`,
			data: async ({ input, features, deps }) => {
				const previous = (await latestPerHost(features, input.flag)).get(input.host);
				return {
					flag: input.flag,
					host: input.host,
					bootId: input.bootId,
					previousSha256: previous?.data.nextSha256 ?? null,
					nextSha256: input.valueSha256,
					actor: input.actor ?? "substrate",
					bootedAt: deps.now().toISOString(),
				};
			},
			effect: async ({ record, features }) => {
				const { previousSha256, nextSha256, flag, host } = record.data;
				if (previousSha256 === null || previousSha256 === nextSha256) return;
				await features.act(FINGERPRINT, record.key, "detectChange");
				for (const older of await listByPrefix<FingerprintData>(features, FINGERPRINT, `${flag}|${host}|`)) {
					if (older.key !== record.key && older.state === "ACKNOWLEDGED") await features.act(FINGERPRINT, older.key, "supersede");
				}
			},
		}),
		actions: {
			detectChange: action({
				from: ["BASELINE"],
				to: "CHANGED",
				role: "server",
				input: noInput,
				event: "substrate.flag.changed",
				guard: async ({ record, deps }) => {
					if (record.data.previousSha256 === null || record.data.previousSha256 === record.data.nextSha256) return "the boot fingerprint does not differ";
					return (await probe(deps)) ? null : "the ledger is down; the change is held until it answers";
				},
			}),
			acknowledge: action({ from: ["CHANGED"], to: "ACKNOWLEDGED", role: "operator", input: noInput }),
			drift: action({
				from: ["CHANGED"],
				to: "DRIFTING",
				role: "server",
				input: noInput,
				event: "substrate.flag.drift",
				guard: async ({ record, features, deps }) => {
					const hosts = await latestPerHost(features, record.data.flag);
					if (hosts.get(record.data.host)?.key !== record.key) return "a later boot of this host replaced the record";
					if (![...hosts.values()].some((other) => other.data.nextSha256 !== record.data.nextSha256)) return "every host agrees";
					return deps.now().getTime() - Date.parse(record.updatedAt) >= graceMs ? null : "the grace period has not passed";
				},
			}),
			converge: action({
				from: ["DRIFTING"],
				to: "ACKNOWLEDGED",
				role: "server",
				input: noInput,
				guard: async ({ record, features }) => {
					const values = new Set([...(await latestPerHost(features, record.data.flag)).values()].map((other) => other.data.nextSha256));
					return values.size <= 1 ? null : "hosts still disagree";
				},
			}),
			supersede: action({
				from: ["ACKNOWLEDGED"],
				to: "CHANGED",
				role: "server",
				input: noInput,
				guard: async ({ record, features }) => {
					const latest = (await latestPerHost(features, record.data.flag)).get(record.data.host);
					return latest !== undefined && latest.data.bootedAt > record.data.bootedAt && latest.data.nextSha256 !== record.data.nextSha256 ? null : "no later boot differs";
				},
			}),
		},
		queries: {
			compare: query({
				role: "surface",
				input: z.object({ flag: ident(120) }).strict(),
				run: async ({ features, input }) => {
					const byValue = new Map<string, string[]>();
					for (const record of (await latestPerHost(features, input.flag)).values()) {
						const hosts = byValue.get(record.data.nextSha256) ?? [];
						hosts.push(record.data.host);
						byValue.set(record.data.nextSha256, hosts);
					}
					return { flag: input.flag, agree: byValue.size <= 1, values: [...byValue].map(([sha, hosts]) => ({ sha256: sha, hosts: hosts.sort() })) };
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				const { features } = context;
				pending ??= [...(options.names ?? registeredNames())];
				const batch = pending.splice(0, FINGERPRINTS_PER_RUN);
				const expired = deadline(context.deps, FINGERPRINT_BUDGET_MS);
				for (const [at, flag] of batch.entries()) {
					if (at > 0 && expired()) {
						pending.unshift(...batch.slice(at));
						break;
					}
					const outcome = await features.create(FINGERPRINT, { ...boot, flag, valueSha256: fingerprint(env[flag]) });
					if (!outcome.ok) pending.push(flag);
				}
				// Changes held while the ledger was down (recent boots, so the newest page), then drift and convergence.
				for (const record of await features.list<FingerprintData>(FINGERPRINT, { state: "BASELINE", limit: 500 })) {
					const { previousSha256, nextSha256 } = record.data;
					if (previousSha256 === null || previousSha256 === nextSha256) continue;
					// Refused while the ledger is down: asking again for each record would cost one timeout each.
					if (!(await features.act(FINGERPRINT, record.key, "detectChange")).ok) break;
				}
				await unsettled(context, deadline(context.deps, DRIFT_BUDGET_MS), (record) => features.act(FINGERPRINT, record.key, record.state === "CHANGED" ? "drift" : "converge"));
			},
		},
	});
}

// ── 02: promotion ───────────────────────────────────────────────────────────

interface PromotionData extends PromotionEvidence {
	readonly windowStart: string;
	readonly minComparisons: number;
	/** Largest share of comparisons that may mismatch, 0 to 1. */
	readonly mismatchLimit: number;
	/** Largest share of comparisons that may error, 0 to 1. */
	readonly errorLimit: number;
	readonly errors: number;
	readonly promotedAt: string | null;
	readonly revertedAt: string | null;
}

interface Comparisons {
	readonly comparisons: number;
	readonly mismatches: number;
	readonly errors: number;
	readonly samples: readonly string[];
}

/**
 * The comparisons the server recorded for `flag` between two instants: `substrate.flag.comparison` events written by
 * the server, each with `flag`, `comparisons`, `mismatches`, `errors` and `samples`. Null when the ledger cannot give
 * the whole window, which never counts as passing.
 */
async function comparisonsIn(deps: FeatureDeps, flag: string, since: string, until: number): Promise<Comparisons | null> {
	let read = 0;
	let comparisons = 0;
	let mismatches = 0;
	let errors = 0;
	const samples: string[] = [];
	const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
	const filter = { action: COMPARISON, surface: "substrate", session_id: comparisonSession(flag), since, until: new Date(until).toISOString() } as const;
	try {
		for await (const event of walkLedger(deps, filter, EVIDENCE_MAX + 1)) {
			read += 1;
			if (read > EVIDENCE_MAX) return null;
			if (writerOf(event) !== "server" || event.payload.flag !== flag) continue;
			comparisons += count(event.payload.comparisons);
			mismatches += count(event.payload.mismatches);
			errors += count(event.payload.errors);
			if (Array.isArray(event.payload.samples)) {
				for (const sample of event.payload.samples) {
					if (samples.length < 5 && typeof sample === "string") samples.push(sample.slice(0, 200));
				}
			}
		}
	} catch {
		return null;
	}
	return { comparisons, mismatches, errors, samples };
}

function overLimit(seen: Comparisons, data: PromotionData): boolean {
	const base = Math.max(seen.comparisons, 1);
	return seen.mismatches / base > data.mismatchLimit || seen.errors / base > data.errorLimit;
}

function windowEvidence(deps: FeatureDeps, data: PromotionData): Promise<Comparisons | null> {
	const end = Date.parse(data.windowStart) + data.windowHours * 3_600_000;
	return comparisonsIn(deps, data.flag, data.windowStart, Math.min(end, deps.now().getTime()));
}

/** A reason the evidence does not allow enforcing, or null. */
function refusal(seen: Comparisons | null, data: PromotionData): string | null {
	if (seen === null) return "the evidence could not be read in full";
	if (seen.comparisons < data.minComparisons) return `${seen.comparisons} comparisons, ${data.minComparisons} needed`;
	if (!overLimit(seen, data)) return null;
	return `over the limit: ${seen.mismatches} mismatches and ${seen.errors} errors in ${seen.comparisons} comparisons; samples: ${seen.samples.join("; ") || "none recorded"}`;
}

async function withEvidence(deps: FeatureDeps, data: PromotionData): Promise<PromotionData> {
	const seen = await windowEvidence(deps, data);
	return seen === null ? data : { ...data, comparisons: seen.comparisons, mismatches: seen.mismatches, errors: seen.errors };
}

/** What an enforcement point applies for `flag`: enforce only while a recorded promotion stands. */
export async function effectiveEnforcement(features: FeatureApi, flag: string): Promise<"enforce" | "shadow"> {
	const records = await listByPrefix<PromotionData>(features, PROMOTION, `${flag}|`);
	return records.some((record) => record.state === "ENFORCING") ? "enforce" : "shadow";
}

export const PROMOTION_MODULE: FeatureModule = feature<PromotionData>({
	id: PROMOTION,
	create: creation({
		role: "operator",
		input: z
			.object({
				flag: ident(120),
				windowStart: z.iso.datetime(),
				windowHours: z.number().int().min(1).max(720),
				minComparisons: z.number().int().min(1).max(1_000_000_000),
				mismatchLimit: z.number().min(0).max(1),
				errorLimit: z.number().min(0).max(1),
			})
			.strict(),
		key: (input) => `${input.flag}|${input.windowStart}`,
		state: "OFF",
		guard: ({ input }) => (flagByName(input.flag) === undefined ? `${input.flag} is not a registered flag` : null),
		data: ({ input }) => ({ ...input, comparisons: 0, mismatches: 0, errors: 0, promotedAt: null, revertedAt: null }),
	}),
	actions: {
		shadow: action({
			from: ["OFF"],
			to: "SHADOWING",
			role: "operator",
			input: noInput,
			guard: async ({ record, features }) => {
				const hosts = [...(await latestPerHost(features, record.data.flag)).values()];
				if (hosts.length === 0) return "no host has reported the flag's value";
				const other = hosts.filter((host) => host.data.nextSha256 !== fingerprint("shadow")).map((host) => host.data.host);
				return other.length === 0 ? null : `the flag is not set to shadow on: ${other.join(", ")}`;
			},
		}),
		qualify: action({
			from: ["SHADOWING"],
			to: "ELIGIBLE",
			role: "surface",
			input: noInput,
			guard: async ({ deps, record }) => refusal(await windowEvidence(deps, record.data), record.data),
			data: ({ deps, record }) => withEvidence(deps, record.data),
		}),
		promote: action({
			from: ["ELIGIBLE"],
			to: "ENFORCING",
			role: "operator",
			input: noInput,
			event: "substrate.flag.promoted",
			guard: async ({ deps, record, features }) => {
				const reason = refusal(await windowEvidence(deps, record.data), record.data);
				if (reason !== null) return reason;
				return (await effectiveEnforcement(features, record.data.flag)) === "enforce" ? "another window already enforces this flag" : null;
			},
			data: async ({ deps, record }) => ({ ...(await withEvidence(deps, record.data)), promotedAt: deps.now().toISOString() }),
		}),
		revert: action({
			from: ["ENFORCING"],
			to: "REVERTED",
			role: "server",
			input: noInput,
			event: "substrate.flag.reverted",
			guard: async ({ deps, record }) => {
				// The last window of hours since the promotion: an old clean record cannot outweigh a recent failure.
				const now = deps.now().getTime();
				const from = Math.max(Date.parse(record.data.promotedAt ?? record.data.windowStart), now - record.data.windowHours * 3_600_000);
				const seen = await comparisonsIn(deps, record.data.flag, new Date(from).toISOString(), now);
				if (seen === null) return "the evidence could not be read in full";
				return overLimit(seen, record.data) ? null : "within the mismatch and error limits";
			},
			data: ({ deps, record }) => ({ ...record.data, revertedAt: deps.now().toISOString() }),
		}),
		reshadow: action({
			from: ["REVERTED"],
			to: "SHADOWING",
			role: "operator",
			input: noInput,
			guard: async ({ deps, record }) => refusal(await comparisonsIn(deps, record.data.flag, record.data.revertedAt ?? record.data.windowStart, deps.now().getTime()), record.data),
		}),
	},
	observe: {
		wants: (event) => event.action === COMPARISON && writerOf(event) === "server",
		handle: async (event, { features }) => {
			const { flag } = event.payload;
			if (typeof flag !== "string") return;
			for (const record of await listByPrefix<PromotionData>(features, PROMOTION, `${flag}|`)) {
				if (record.state === "ENFORCING") await features.act(PROMOTION, record.key, "revert");
			}
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for await (const record of walkRecords<PromotionData>(context, PROMOTION, { state: "ENFORCING" })) await context.features.act(PROMOTION, record.key, "revert");
		},
	},
});
