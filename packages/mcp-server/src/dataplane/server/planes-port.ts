/**
 * The server side of the planes features: what they need from the running server's backends (`Substrate.planesPort()`).
 * A backend that is not configured leaves its member out, and the feature then records nothing.
 */
import type { SQL } from "bun";
import { EVENT_OUTBOX_LOOKBACK_MS } from "../../event-outbox.ts";
import { forgetDocumentId } from "../../memory-forget-plane.ts";
import { isForgetMarker } from "../../memory-forget.ts";
import { bankStats, deleteDocument, type FetchLike, getDocument, type HindsightConfig, listFailedOperationIds, probeVersion, recoverConsolidation, retryOperation, send, triggerConsolidation } from "../../planes/hindsight.ts";
import { FABRIC_STREAM_TEMPLATE } from "../../planes/nats-stream.ts";
import type { Report } from "../../reconcile.ts";
import type { MemoryEntry } from "../../types.ts";
import { PLANE_SUSPENSIONS, type PlaneSuspensions } from "../features/planes/suspension.ts";
import type { DriftApplied, DriftFinding, OutboxTable, PlanesPort, ReadCopyStore, ReconcileRunResult, SignerReading } from "../features/planes/port.ts";

const MENTAL_MODEL_TIMEOUT_MS = 8_000;
const HINDSIGHT_DELETE_TIMEOUT_MS = 8_000;
/** Lamports one anchor transaction costs: the base fee of its single signature. */
const SOLANA_SEND_COST = "5000";
/** Gas an EVM anchor transaction is budgeted at: a plain call carrying a 32-byte root and its memo. */
const EVM_ANCHOR_GAS = 60_000n;

export interface PlanesPortDeps {
	/** Read on each call, so a plane configured after boot is seen. Null when not configured. */
	hindsight(): HindsightConfig | null;
	banks(): readonly string[];
	readonly hindsightFetch: FetchLike;
	readonly index: {
		readEntry(id: string): Promise<MemoryEntry | null>;
		memoryDocumentShared(entry: MemoryEntry): Promise<boolean>;
	} | null;
	/** Forwards one live entry to its bank again. Resolves with a refusal reason, null when stored; throws when the plane is down. */
	resend(entry: MemoryEntry, bank: string, documentId: string): Promise<string | null>;
	chain<T>(key: string, run: () => Promise<T>): Promise<T>;
	/** Planes that have a probe here, and are therefore configured. */
	probes(): Readonly<Record<string, () => Promise<boolean>>>;
	lag(plane: string): Promise<{ readonly lagSeconds: number | null; readonly budgetSeconds: number }>;
	/** Null when the ledger or the index is missing. */
	reconcile(): Promise<{ readonly report: Report; readonly windowHours: number }> | null;
	readonly sql: SQL | null;
	/** The Hindsight version the release pins, or null. */
	readonly pinnedHindsightVersion: string | null;
	cacheInfo(section: "memory" | "stats"): Promise<string>;
	readonly solana: { readonly pubkey: string | null; readonly rpcUrl: string };
	readonly evm: { readonly addresses: readonly string[]; readonly rpcUrl: string } | null;
	readonly rpcFetch: FetchLike;
	/** Watermarks of the configured hosted copies, by store. */
	readonly readCopies: Partial<Record<ReadCopyStore, () => Promise<{ readonly sourceWatermark: string; readonly copyWatermark: string }>>>;
	readonly archiveDir: string | null;
}

export function reconcileRunOf(report: Report, windowHours: number): ReconcileRunResult {
	// An off cache reads nothing: its comparison is left out instead of holding the others incomplete. Memory rows older
	// than the window are not a gap: `windowStart` keeps a run from resolving what it did not look at.
	const cacheOff = report.unchecked_layers.includes("cache");
	const complete = Object.entries(report.truncated).every(([read, cut]) => !cut || (cacheOff && read.startsWith("cache."))) && report.unchecked_layers.every((layer) => layer === "cache");
	return {
		source: "reconcile",
		at: report.generated_at,
		complete,
		comparisons: cacheOff ? ["lease", "memory"] : ["lease", "memory", "generation"],
		windowStart: new Date(Date.parse(report.generated_at) - windowHours * 3_600_000).toISOString(),
		findings: report.findings,
	};
}

const forgotten = (entry: MemoryEntry): boolean => entry.superseded_by !== undefined && isForgetMarker(entry.superseded_by);

function driftPort(deps: PlanesPortDeps, hindsight: HindsightConfig, index: NonNullable<PlanesPortDeps["index"]>): NonNullable<PlanesPort["drift"]> {
	const documentAt = async (finding: DriftFinding): Promise<boolean> => {
		const found = await getDocument(hindsight, finding.bank, finding.documentId, deps.hindsightFetch);
		if (!found.ok) throw new Error("hindsight did not answer the document read");
		return found.value !== null;
	};
	const remove = async (finding: DriftFinding): Promise<DriftApplied> => {
		const deleted = await deleteDocument(hindsight, finding.bank, finding.documentId, deps.hindsightFetch, HINDSIGHT_DELETE_TIMEOUT_MS);
		if (deleted.ok) return "applied";
		if (deleted.error.status === undefined || deleted.error.status >= 500) throw new Error("hindsight did not answer the delete");
		return { refused: `the plane refused the delete (${deleted.error.status})` };
	};
	return {
		async inspect(finding) {
			const entry = await index.readEntry(finding.entryId);
			const present = await documentAt(finding);
			if (finding.code === "index_entry_missing_in_plane") return { holds: entry !== null && entry.superseded_by === undefined && !present };
			if (finding.code === "forgotten_entry_in_plane") return { holds: entry !== null && forgotten(entry) && present };
			return { holds: (entry === null || entry.superseded_by !== undefined) && present };
		},
		apply: (finding) =>
			deps.chain(`${hindsight.url} ${finding.bank} ${finding.documentId}`, async (): Promise<DriftApplied> => {
				const entry = await index.readEntry(finding.entryId);
				if (finding.code === "index_entry_missing_in_plane") {
					if (entry !== null && forgotten(entry)) return "forgotten";
					if (entry === null || entry.superseded_by !== undefined) return "superseded";
					const refused = await deps.resend(entry, finding.bank, finding.documentId);
					return refused === null ? "applied" : { refused };
				}
				if (finding.code === "forgotten_entry_in_plane") {
					if (entry === null || !forgotten(entry)) return "superseded";
				} else if (entry !== null && entry.superseded_by === undefined) return "superseded";
				// Another live entry writes the same document: deleting it would take that entry's text with it.
				if (entry !== null && forgetDocumentId(entry) === finding.documentId && (await index.memoryDocumentShared(entry))) return "superseded";
				return remove(finding);
			}),
	};
}

function outboxPort(sql: SQL): NonNullable<PlanesPort["outbox"]> {
	const horizon = Math.ceil(Math.max(FABRIC_STREAM_TEMPLATE.max_age / 1_000_000, EVENT_OUTBOX_LOOKBACK_MS) / 1000);
	return {
		horizonSeconds: () => horizon,
		async count(table: OutboxTable, cutoff: string) {
			const rows = (table === "fabric_outbox"
				? await sql`select count(*) filter (where published_at < ${cutoff}::timestamptz)::int as eligible, count(*) filter (where published_at is null and created_at < ${cutoff}::timestamptz)::int as pending from fabric_outbox`
				: await sql`select count(*) filter (where consumed_at < ${cutoff}::timestamptz)::int as eligible, 0 as pending from fabric_consumed`) as Array<{ eligible: number; pending: number }>;
			return { eligible: rows[0]?.eligible ?? 0, pendingKept: rows[0]?.pending ?? 0 };
		},
		async removeBatch(table: OutboxTable, cutoff: string, limit: number) {
			const rows = (table === "fabric_outbox"
				? await sql`delete from fabric_outbox where id in (select id from fabric_outbox where published_at < ${cutoff}::timestamptz order by id limit ${limit}) returning 1`
				: await sql`delete from fabric_consumed where (consumer, dedupe_key) in (select consumer, dedupe_key from fabric_consumed where consumed_at < ${cutoff}::timestamptz limit ${limit}) returning 1`) as unknown[];
			return rows.length;
		},
	};
}

async function rpc(fetchImpl: FetchLike, url: string, method: string, params: readonly unknown[]): Promise<unknown> {
	const response = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(8_000) });
	const body = (await response.json()) as { result?: unknown };
	if (!response.ok || body.result === undefined) throw new Error(`${method} failed`);
	return body.result;
}

/** Balances by public key. A signer whose RPC does not answer is left out. */
export async function readSigners(deps: Pick<PlanesPortDeps, "solana" | "evm" | "rpcFetch">): Promise<SignerReading[]> {
	const reads: Array<Promise<SignerReading>> = [];
	const { solana, evm, rpcFetch } = deps;
	if (solana.pubkey !== null) {
		const publicKey = solana.pubkey;
		reads.push(
			rpc(rpcFetch, solana.rpcUrl, "getBalance", [publicKey]).then((result): SignerReading => {
				const value = (result as { value?: unknown }).value;
				if (typeof value !== "number") throw new Error("getBalance answered no value");
				return { chain: "solana", publicKey, balance: String(value), sendCost: SOLANA_SEND_COST };
			}),
		);
	}
	for (const publicKey of evm?.addresses ?? []) {
		const url = evm?.rpcUrl ?? "";
		reads.push(
			Promise.all([rpc(rpcFetch, url, "eth_getBalance", [publicKey, "latest"]), rpc(rpcFetch, url, "eth_gasPrice", [])]).then(
				([balance, price]): SignerReading => ({ chain: "evm", publicKey, balance: BigInt(String(balance)).toString(), sendCost: (BigInt(String(price)) * EVM_ANCHOR_GAS).toString() }),
			),
		);
	}
	return (await Promise.allSettled(reads)).flatMap((read) => (read.status === "fulfilled" ? [read.value] : []));
}

const infoNumber = (info: string, field: string): number | null => {
	const found = new RegExp(`^${field}:(\\d+)`, "m").exec(info)?.[1];
	return found === undefined ? null : Number(found);
};

export function createPlanesPort(deps: PlanesPortDeps): PlanesPort {
	const hindsight = deps.hindsight();
	const { index, sql } = deps;
	const readCopyStores = Object.keys(deps.readCopies) as ReadCopyStore[];
	return {
		...(hindsight === null
			? {}
			: {
					consolidation: {
						banks: () => deps.banks(),
						async read(bank: string) {
							const stats = await bankStats(hindsight, bank, deps.hindsightFetch);
							if (!stats.ok) throw new Error(`bank stats for ${bank} could not be read`);
							return { failedUnits: stats.value.failed_consolidation ?? 0, failedOperations: stats.value.failed_operations ?? 0 };
						},
						async recover(bank: string) {
							const ids = await listFailedOperationIds(hindsight, bank, deps.hindsightFetch);
							if (!ids.ok) throw new Error(`failed operations for ${bank} could not be read`);
							for (const id of ids.value) {
								if (!(await retryOperation(hindsight, bank, id, deps.hindsightFetch)).ok) throw new Error(`retry of an operation for ${bank} failed`);
							}
							const stats = await bankStats(hindsight, bank, deps.hindsightFetch);
							if (!stats.ok) throw new Error(`bank stats for ${bank} could not be read`);
							if ((stats.value.failed_consolidation ?? 0) === 0) return;
							if (!(await recoverConsolidation(hindsight, bank, deps.hindsightFetch)).ok) throw new Error(`recover for ${bank} failed`);
							if (!(await triggerConsolidation(hindsight, bank, deps.hindsightFetch)).ok) throw new Error(`consolidate for ${bank} failed`);
						},
					},
					backendVersion: {
						pinned: () => deps.pinnedHindsightVersion,
						async observe() {
							const probed = await probeVersion(hindsight, deps.hindsightFetch);
							if (!probed.ok) throw new Error("hindsight did not answer its version");
							return probed.value.api_version;
						},
					},
					mentalModels: {
						async refresh(bank: string, modelId: string) {
							const path = `/v1/default/banks/${encodeURIComponent(bank)}/mental-models/${encodeURIComponent(modelId)}/refresh`;
							const sent = await send(hindsight, "POST", path, {}, { fetchImpl: deps.hindsightFetch, timeoutMs: MENTAL_MODEL_TIMEOUT_MS });
							if (!sent.ok) return { failure: sent.error.kind };
							if (sent.value.status < 200 || sent.value.status > 299) return { failure: `status-${sent.value.status}` };
							const operationId = (sent.value.body as { operation_id?: unknown } | null)?.operation_id;
							return typeof operationId === "string" && operationId !== "" ? { operationId } : { failure: "invalid-response" };
						},
					},
					...(index === null ? {} : { drift: driftPort(deps, hindsight, index) }),
				}),
		suspension: {
			classify(plane) {
				if (plane === "greptime" || plane === "ledger") return "ledger";
				if (plane === "index") return "index";
				if (!Object.hasOwn(deps.probes(), plane)) return "unconfigured";
				// A suspension of a plane whose writers do not consult it would be reported while writes go on.
				return Object.hasOwn(PLANE_WRITES, plane) ? "derived" : "ungated";
			},
			async probe(plane) {
				const probes = deps.probes();
				return Object.hasOwn(probes, plane) ? ((await probes[plane]?.()) ?? false) : false;
			},
			lag: (plane) => deps.lag(plane),
		},
		reconcile: async () => {
			const run = deps.reconcile();
			if (run === null) throw new Error("reconcile needs the ledger and the index");
			const { report, windowHours } = await run;
			return reconcileRunOf(report, windowHours);
		},
		...(sql === null ? {} : { outbox: outboxPort(sql) }),
		cacheEvictions: async () => {
			const [stats, memory] = await Promise.all([deps.cacheInfo("stats"), deps.cacheInfo("memory")]);
			const evictedKeys = infoNumber(stats, "evicted_keys");
			if (evictedKeys === null) throw new Error("the cache reports no eviction count");
			const used = infoNumber(memory, "used_memory");
			const max = infoNumber(memory, "maxmemory");
			return { evictedKeys, usedRatio: used === null || max === null || max === 0 ? null : used / max };
		},
		signers: () => readSigners(deps),
		...(readCopyStores.length === 0
			? {}
			: {
					readCopies: {
						stores: () => readCopyStores,
						measure: (store: ReadCopyStore) => {
							const measure = deps.readCopies[store];
							return measure === undefined ? Promise.reject(new Error(`${store} is not configured`)) : measure();
						},
					},
				}),
		archiveDir: () => deps.archiveDir,
	};
}

/** Whether a request to a plane changes what it holds: reads (recall, reflect, query, listings) still go through. */
export const PLANE_WRITES = {
	hindsight: (path: string, method: string): boolean => method !== "GET" && !/\/(recall|reflect)$/.test(path),
	lightrag: (path: string, method: string): boolean => method !== "GET" && path.includes("/documents") && !path.endsWith("/paginated"),
} as const;

/** `inner`, refusing this plane's writes while it is suspended: the caller sees a transport failure and keeps the work retryable. */
export function suspendableFetch(plane: keyof typeof PLANE_WRITES, inner: FetchLike, suspensions: PlaneSuspensions = PLANE_SUSPENSIONS): FetchLike {
	return async (input, init) => {
		if (!suspensions.suspended(plane)) return inner(input, init);
		const path = new URL(input instanceof Request ? input.url : input).pathname;
		if (!PLANE_WRITES[plane](path, (init?.method ?? "GET").toUpperCase())) return inner(input, init);
		const call = await suspensions.call(plane, () => inner(input, init));
		if (call.skipped) throw new Error(`${plane} is suspended`);
		return call.value;
	};
}
