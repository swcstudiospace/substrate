/**
 * The server side of the recall features: the `RecallPorts` methods `Substrate` carries while the data plane is on. A
 * backend that is not configured leaves its member out, and the feature then refuses the move.
 */
import type { SQL } from "bun";
import { SHARED_SPACE, type NexusPort } from "../../anda/port.ts";
import type { LedgerLink } from "../../anda/ledger-decision.ts";
import { BANDIT_STATE_KEY, type BanditDeps } from "../../recall-bandit.ts";
import { MEMORY_GENERATION_KEY, GRAPHS_GENERATION_KEY, type ReadThroughCache } from "../../cache.ts";
import { deleteDocument, ensureBank, type FetchLike, type HindsightConfig, recallBank, retainMemories } from "../../planes/hindsight.ts";
import type { TeiClient } from "../../planes/tei.ts";
import type { Surface } from "../../types.ts";
import type { ProbePlane, RecallPorts } from "../features/recall/shared.ts";

/** A bank no recall fan-out names, so a sentinel is never served to anyone. */
export const PROBE_BANK = "substrate-recall-probe";
const VERDICT_PAGE = 5000;

export interface RecallPortsDeps {
	readonly sql: SQL | null;
	readonly cache: Pick<ReadThroughCache, "script" | "bump">;
	bandit(): BanditDeps;
	/** The top ids one plane answers; rejects when it cannot be read. */
	topIds(plane: string, query: string, k: number): Promise<readonly string[]>;
	hindsight(): HindsightConfig | null;
	readonly hindsightFetch: FetchLike;
	/** The configured embedding client of one router plane, or of the router itself (`null`). */
	embedder(plane: string | null): Pick<TeiClient, "embed"> | null;
	setEmbedPeerAdmitted(plane: string, admitted: boolean): boolean;
	/** True while the parity sweep runs: the standby plane then serves nothing until a stored verdict admits it. */
	readonly parityChecked: boolean;
	/** The recall leg for one predicted query: fills the caller's cache entry, records no served recall. */
	warmRecall(query: string, caller: Surface, repo: string | null): Promise<{ readonly degraded?: boolean | undefined }>;
	/** Null when no Anda ledger submitter is configured. */
	readonly ledger: {
		enforcing(): boolean;
		submit(memo: string): Promise<string>;
		readonly rpcUrl: string;
		readonly signer: string;
		readonly rpcFetch: FetchLike;
		link(link: LedgerLink): Promise<void>;
	} | null;
	readonly nexus: Pick<NexusPort, "configured" | "executeKip" | "maintain">;
}

/** The space ids a `LIST SPACES` answer names, or null when it cannot be read as one. */
function spaceIds(answer: string): string[] | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(answer);
	} catch {
		return null;
	}
	const listed = Array.isArray(parsed) ? parsed : (parsed as { spaces?: unknown } | null)?.spaces;
	if (!Array.isArray(listed)) return null;
	return listed.flatMap((space: unknown) => {
		if (typeof space === "string") return [space];
		const { id, name } = (space ?? {}) as { id?: unknown; name?: unknown };
		return typeof id === "string" ? [id] : typeof name === "string" ? [name] : [];
	});
}

/** `Number` of a stored mass; a field never set is zero. */
const mass = (value: unknown): number => (typeof value === "string" ? Number(value) || 0 : 0);

/** The signature of the signer's transaction carrying `memo`, or null when there is none. Rejects when the RPC cannot be read. */
export async function findDecisionMemo(fetchImpl: FetchLike, rpcUrl: string, signer: string, memo: string): Promise<string | null> {
	const response = await fetchImpl(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params: [signer, { limit: 1000 }] }), signal: AbortSignal.timeout(8_000) });
	const body = (await response.json()) as { result?: unknown };
	if (!response.ok || !Array.isArray(body.result)) throw new Error("the RPC did not list the signer's transactions");
	// The RPC renders a memo as `[<length>] <text>`; a failed transaction carries nothing.
	const found = (body.result as Array<{ signature?: unknown; memo?: unknown; err?: unknown }>).find((entry) => entry.err == null && typeof entry.memo === "string" && entry.memo.endsWith(`] ${memo}`));
	return typeof found?.signature === "string" ? found.signature : null;
}

export function createRecallPorts(deps: RecallPortsDeps): RecallPorts {
	const { sql, cache } = deps;
	// Visibility to recall, not mere storage: the sentinel is there once a recall returns it.
	const probeRecall = async (sentinelId: string): Promise<boolean | null> => {
		const hindsight = deps.hindsight();
		if (hindsight === null) return null;
		const found = await recallBank(hindsight, PROBE_BANK, { query: `probe sentinel ${sentinelId}`, tags: [sentinelId], tags_match: "all_strict", keep: (hit) => hit.document_id === sentinelId }, deps.hindsightFetch);
		return found.ok ? found.value.length > 0 : null;
	};
	const ledger = deps.ledger;
	if (deps.parityChecked) deps.setEmbedPeerAdmitted("tailnet", false);
	return {
		goldenTopIds: (plane, query, k) => deps.topIds(plane, query, k),
		warmRecall: (query, caller, repo) => deps.warmRecall(query, caller, repo),
		async readRecallArms(intent) {
			const read = await cache.script("return redis.call('HGETALL', KEYS[1])", [BANDIT_STATE_KEY], []);
			if (!read.ok || !Array.isArray(read.value)) return null;
			const arms = new Map<string, { alpha: number; beta: number }>();
			for (let index = 0; index + 1 < read.value.length; index += 2) {
				const [armIntent, source, kind] = String(read.value[index]).split(":");
				if (armIntent !== intent || source === undefined) continue;
				const arm = arms.get(source) ?? { alpha: 1, beta: 1 };
				if (kind === "s") arm.alpha = 1 + mass(read.value[index + 1]);
				else arm.beta = 1 + mass(read.value[index + 1]);
				arms.set(source, arm);
			}
			return [...arms].map(([source, arm]) => ({ source, ...arm }));
		},
		async writeRecallArms(intent, arms) {
			const args = arms.flatMap((arm) => [`${intent}:${arm.source}:s`, String(arm.alpha - 1), `${intent}:${arm.source}:f`, String(arm.beta - 1)]);
			const written = await cache.script("for i = 1, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1]) end; return 1", [BANDIT_STATE_KEY], args);
			if (!written.ok || sql === null) return false;
			const at = new Date(deps.bandit().now());
			// A rollback lowers the mass, so this replaces the row where the reward path only moves it forward.
			for (const arm of arms) {
				await sql`insert into recall_bandit_snapshot (intent, source, alpha, beta, updated_at) values (${intent}, ${arm.source}, ${arm.alpha}, ${arm.beta}, ${at}) on conflict (intent, source) do update set alpha = excluded.alpha, beta = excluded.beta, updated_at = excluded.updated_at`;
			}
			return true;
		},
		async memoryEpoch() {
			const read = await cache.script("return (tonumber(redis.call('GET', KEYS[1]) or '0')) + (tonumber(redis.call('GET', KEYS[2]) or '0'))", [MEMORY_GENERATION_KEY, GRAPHS_GENERATION_KEY], []);
			const epoch = read.ok ? Number(read.value) : Number.NaN;
			return Number.isSafeInteger(epoch) ? epoch : null;
		},
		...(sql === null
			? {}
			: {
					async recallVerdictsSince(intent: string, sinceIso: string) {
						const verdicts: { writer: string; source: string; outcome: string; at: string }[] = [];
						// Keyset pages over the stored text of the timestamp, which keeps its microseconds.
						let cursor = { at: sinceIso, recallId: "", itemKey: "" };
						for (;;) {
							const rows = (await sql`select i.caller_scope as writer, f.source, f.outcome, f.created_at, f.created_at::text as exact, f.recall_id, f.item_key from recall_feedback f join recall_issued i on i.recall_id = f.recall_id where f.intent = ${intent} and f.created_at > ${sinceIso}::timestamptz and (f.created_at, f.recall_id, f.item_key) > (${cursor.at}::timestamptz, ${cursor.recallId}, ${cursor.itemKey}) order by f.created_at, f.recall_id, f.item_key limit ${VERDICT_PAGE}`) as Array<{ writer: string; source: string; outcome: string; created_at: Date | string; exact: string; recall_id: string; item_key: string }>;
							for (const row of rows) verdicts.push({ writer: row.writer, source: row.source, outcome: row.outcome, at: new Date(row.created_at).toISOString() });
							const last = rows.at(-1);
							if (rows.length < VERDICT_PAGE || last === undefined) return verdicts;
							cursor = { at: last.exact, recallId: last.recall_id, itemKey: last.item_key };
						}
					},
					async recallVerdictHighWater(intent: string) {
						const rows = (await sql`select max(f.created_at) as at from recall_feedback f join recall_issued i on i.recall_id = f.recall_id where f.intent = ${intent}`) as Array<{ at: Date | string | null }>;
						const at = rows[0]?.at;
						return at == null ? null : new Date(at).toISOString();
					},
					async stampReverifyAfter(memoryId: string, iso: string) {
						const rows = (await sql`update memory_entries set reverify_after = ${iso}::timestamptz where id = ${memoryId} and superseded_by is null returning id`) as unknown[];
						return rows.length > 0;
					},
				}),
		recallProbe: {
			async write(plane: ProbePlane, sentinelId: string) {
				if (plane === "index") {
					if (sql === null) return false;
					await sql`insert into recall_probe_sentinels (sentinel_id) values (${sentinelId}) on conflict do nothing`;
					return true;
				}
				const hindsight = deps.hindsight();
				// The nexus cannot remove what it observed by id, so no sentinel is left there.
				if (plane === "anda" || hindsight === null) return false;
				// Stored as written: an extraction step could drop the sentinel, which would read as lag.
				if (!(await ensureBank(hindsight, PROBE_BANK, deps.hindsightFetch)).ok) return false;
				const stored = await retainMemories(hindsight, PROBE_BANK, [{ content: `probe sentinel ${sentinelId}`, tags: ["probe", sentinelId], document_id: sentinelId }], deps.hindsightFetch);
				return stored.ok;
			},
			async read(plane: ProbePlane, sentinelId: string) {
				if (plane === "hindsight") return probeRecall(sentinelId);
				if (plane !== "index" || sql === null) return null;
				return ((await sql`select 1 from recall_probe_sentinels where sentinel_id = ${sentinelId}`) as unknown[]).length > 0;
			},
			async forget(plane: ProbePlane, sentinelId: string) {
				if (plane === "index") {
					if (sql === null) return false;
					await sql`delete from recall_probe_sentinels where sentinel_id = ${sentinelId}`;
					return true;
				}
				const hindsight = deps.hindsight();
				if (plane === "anda" || hindsight === null) return false;
				return (await deleteDocument(hindsight, PROBE_BANK, sentinelId, deps.hindsightFetch)).ok;
			},
		},
		async embedOnPlane(plane, texts) {
			const client = deps.embedder(plane);
			if (client === null) return { ok: false, reason: "plane not configured" };
			const answered = await client.embed(texts);
			return answered.ok ? { ok: true, vectors: answered.vectors, model: answered.model, dim: answered.dim } : { ok: false, reason: answered.reason };
		},
		setEmbedPeerAdmitted: async (plane, admitted) => deps.setEmbedPeerAdmitted(plane, admitted),
		// The cache digest carries the generation itself; the semantic cache is keyed by the write epoch, which this moves.
		async switchEmbedGeneration() {
			await cache.bump(MEMORY_GENERATION_KEY);
			return true;
		},
		...(ledger === null
			? {}
			: {
					ledgerDecisions: {
						enforcing: () => ledger.enforcing(),
						submit: (memo: string) => ledger.submit(memo),
						findMemo: (memo: string) => findDecisionMemo(ledger.rpcFetch, ledger.rpcUrl, ledger.signer, memo),
						link: (link: LedgerLink) => ledger.link(link),
					},
				}),
		...(deps.nexus.configured
			? {
					async nexusSpaces() {
						const listed = await deps.nexus.executeKip(SHARED_SPACE, "LIST SPACES");
						return listed.ok ? spaceIds(listed.value) : null;
					},
					// The settlement read only describes the space, so it is its own dry run.
					async nexusMaintenanceProbe(space: string) {
						const report = await deps.nexus.maintain(space, "daydream");
						return report.ok ? { ok: true as const } : { ok: false as const, reason: report.reason };
					},
				}
			: {}),
	};
}
