/**
 * The continuum ledger in Databend (ADR 0028: a required record, not a derived copy). One row per kernel edge, appended
 * once: a row's id is its transition's key and step. The table is created with UNIQUE KEY (id) so the store
 * itself refuses a second row for an id a racing publisher inserted, and `append`'s retry SELECT settles that
 * refusal. A store whose parser rejects UNIQUE KEY (deployed Databend v1.2.881) gets the plain-table fallback
 * in `ensure`, where `heads` dedups by id so a raced duplicate still cannot inflate node_seq. Rows are never
 * updated or deleted, and the warehouse pruner does not know this table.
 */
import type { DatabendClient } from "../planes/databend.ts";
import { escapeDatabendString } from "../planes/databend.ts";
import type { GpcRecord } from "./machine.ts";

export const GPC_LEDGER_TABLE = "continuum_transitions";

export interface GpcHead {
	node_seq: number;
	state: string;
}

export type GpcStoreAnswer<T> = { ok: true; value: T } | { ok: false; reason: string };

export interface GpcLedger {
	ensure(): Promise<GpcStoreAnswer<void>>;
	/** Appends the records not yet stored and answers the ids of the new ones. */
	append(records: readonly GpcRecord[]): Promise<GpcStoreAnswer<string[]>>;
	/** `ensure: false` is the read-only form: it never creates the database or table, so a report cannot write. */
	heads(graphId: string, options?: { readonly ensure?: boolean }): Promise<GpcStoreAnswer<Map<string, GpcHead>>>;
}

const COLUMNS = ["id", "graph_id", "node_id", "node_seq", "event", "from_state", "to_state", "origin", "evidence_ref", "at", "source_key", "recorded_at", "seq"] as const;

// Private: a non-integer number is a caller bug, never silently truncated or emitted as NaN/Infinity SQL.
function literal(value: string | number | null): string {
	if (value === null) return "NULL";
	if (typeof value === "number") {
		if (!Number.isSafeInteger(value)) throw new TypeError(`ledger numeric literal must be a safe integer, got ${value}`);
		return String(value);
	}
	return `'${escapeDatabendString(value)}'`;
}

const SEQ_PROBE_TTL_MS = 30_000;

export function createGpcLedger(client: Pick<DatabendClient, "query">, database: string | undefined, now: () => Date = () => new Date()): GpcLedger {
	const db = database !== undefined && /^[A-Za-z_][A-Za-z0-9_]*$/.test(database) ? database : "substrate_warehouse";
	const table = `${db}.${GPC_LEDGER_TABLE}`;
	let ready = false;
	let ensurePromise: Promise<GpcStoreAnswer<void>> | null = null;
	// Whether the table carries seq: true after a successful ALTER, false when the ALTER was refused and the
	// columns probe found no seq (a legacy store), null when unknown (no ensure yet). A `false` is never
	// trusted forever: a peer may ALTER the column in later, so append/heads re-probe before using seq-less
	// shapes (see `currentHasSeq`), keeping instances converged instead of diverged on ordering.
	let hasSeq: boolean | null = null;
	let lastSeqProbeAt = 0;
	// CSPRNG hex, or null when no usable source exists. getRandomValues is the primary source; randomUUID
	// is the fallback when getRandomValues is unavailable: all 16 UUID bytes are XOR-folded into the
	// requested length (never sliced, so entropy in any UUID position reaches a short suffix), and a
	// repeated UUID (a stubbed/broken constant CSPRNG) poisons this instance permanently
	// (`uuidPoisoned`) so no further names are minted beside an already-predictable owner. Predictable
	// patterns are rejected: all-zero, repeated, constant-byte, arithmetic-progression bytes, and
	// sparse candidates (at least half zero bytes — an incrementing-integer stub's shape).
	const seenRandomHex = new Set<string>();
	const seenUuids = new Set<string>();
	let uuidPoisoned = false;
	const acceptRandomHex = (candidate: string, byteLength: number): string | null => {
		if (candidate.length !== byteLength * 2 || !/^[0-9a-f]+$/.test(candidate)) return null;
		if (/^0+$/.test(candidate) || seenRandomHex.has(candidate)) return null;
		const bytes = [...candidate.matchAll(/../g)].map((match) => Number.parseInt(match[0] as string, 16));
		if (bytes.every((byte) => byte === bytes[0])) return null;
		if (bytes.filter((byte) => byte === 0).length * 2 >= bytes.length) return null;
		const step = (((bytes[1] as number) - (bytes[0] as number)) % 256 + 256) % 256;
		if (bytes.every((byte, index) => {
			const prev = bytes[index - 1];
			return prev === undefined || (((byte - prev) % 256) + 256) % 256 === step;
		})) return null;
		seenRandomHex.add(candidate);
		return candidate;
	};
	const randomHex = (byteLength: number): string | null => {
		if (uuidPoisoned) return null;
		try {
			const cryptoObj = globalThis.crypto;
			if (cryptoObj?.getRandomValues) {
				const bytes = new Uint8Array(byteLength);
				cryptoObj.getRandomValues(bytes);
				return acceptRandomHex([...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join(""), byteLength);
			}
		} catch {
			return null;
		}
		try {
			const uuid = globalThis.crypto?.randomUUID?.();
			if (typeof uuid === "string" && byteLength <= 16) {
				if (seenUuids.has(uuid)) {
					uuidPoisoned = true;
					return null;
				}
				seenUuids.add(uuid);
				const stripped = uuid.replace(/-/g, "").toLowerCase();
				if (!/^[0-9a-f]{32}$/.test(stripped)) return null;
				const uuidBytes = [...stripped.matchAll(/../g)].map((match) => Number.parseInt(match[0] as string, 16));
				const folded = Array.from({ length: byteLength }, (_, index) => {
					let byte = 0;
					for (let j = index; j < uuidBytes.length; j += byteLength) byte ^= uuidBytes[j] as number;
					return byte.toString(16).padStart(2, "0");
				}).join("");
				return acceptRandomHex(folded, byteLength);
			}
		} catch {
			return null;
		}
		return null;
	};
	// Owner prefix for probe tables, generated once per ledger instance from a CSPRNG: probe names are not
	// predictable to a peer instance, and no DROP runs against a name this instance did not create (see
	// ensure). There is no predictable fallback: without crypto.randomUUID/getRandomValues the parser-
	// rejection probes cannot run, so ensure fails closed with the original UNIQUE error rather than
	// minting guessable names a peer could pre-create to force a probe outcome — surfaced as a normal
	// `GpcStoreAnswer` failure from ensure/append/heads, never a synchronous throw from construction.
	// Each probe also carries a fresh CSPRNG suffix (not a sequential counter): an observer who learns
	// the owner prefix from one logged probe statement still cannot predict the next probe name.
	let probeOwner: string | null = randomHex(16);
	// Probe tables whose DROP failed, retried at the start of the next probe round (see ensureOnce)
	// so a store refusing DROP does not accumulate one fresh orphan per failed ensure.
	const leakedProbeTables = new Set<string>();
	const run = async (sql: string): Promise<GpcStoreAnswer<Array<Record<string, unknown>>>> => {
		const answer = await client.query(sql);
		return answer.ok ? { ok: true, value: answer.rows as Array<Record<string, unknown>> } : { ok: false, reason: answer.reason };
	};
	const probeHasSeq = () => run(`SELECT column_name FROM information_schema.columns WHERE table_schema = ${literal(db)} AND table_name = ${literal(GPC_LEDGER_TABLE)} AND column_name = ${literal("seq")}`);
	// Seq-ness for one append/heads: probed when unknown or the cached shape is older than
	// SEQ_PROBE_TTL_MS, so the hot path pays no information_schema round-trip per call while a peer's
	// shape change is still picked up within the TTL. A cached shape gone stale inside the TTL is
	// corrected by the probe-guarded seq-less retry on the failure path below (any failure reason), and
	// a cached `false` ages out via this TTL. A transient (`bad-response`) probe failure keeps the last
	// known shape for this call; a concrete (auth/unavailable) probe failure propagates rather than
	// being swallowed behind a stale shape.
	const currentHasSeq = async (): Promise<GpcStoreAnswer<boolean>> => {
		const probedAt = Date.now();
		if (hasSeq !== null && probedAt - lastSeqProbeAt < SEQ_PROBE_TTL_MS) return { ok: true, value: hasSeq };
		const probe = await probeHasSeq();
		if (!probe.ok) {
			if (probe.reason !== "bad-response") return probe;
			// Unknown defaults to the with-seq shape for this attempt only; the append failure-path
			// retry still rescues a legacy store (probe-confirmed, or by a settled-guarded seq-less
			// attempt when the retry probe is itself an inconclusive bad-response).
			return { ok: true, value: hasSeq !== false };
		}
		hasSeq = probe.value.length > 0;
		// A confirmed probe (either shape) is TTL-cached: a legacy store must not pay an
		// information_schema probe on every append/heads forever. The lag concern applies
		// only immediately after an ALTER, which leaves seq-ness unknown (`hasSeq === null`
		// in ensure) rather than caching a probed `false`.
		lastSeqProbeAt = probedAt;
		return { ok: true, value: hasSeq };
	};
	const ensureOnce = async (): Promise<GpcStoreAnswer<void>> => {
		const columns = "id STRING NOT NULL, graph_id STRING NOT NULL, node_id STRING NOT NULL, node_seq BIGINT NOT NULL, event STRING NOT NULL, from_state STRING NOT NULL, to_state STRING NOT NULL, origin STRING NULL, evidence_ref STRING NULL, at STRING NOT NULL, source_key STRING NOT NULL, recorded_at TIMESTAMP NOT NULL, seq BIGINT NOT NULL";
		const created = await run(`CREATE DATABASE IF NOT EXISTS ${db}`);
		if (!created.ok) return created;
		// UNIQUE KEY (id) makes the store refuse a duplicate id, closing the SELECT-then-INSERT race in
		// `append`. Only a proven parser rejection falls back to the plain table: the Databend client collapses
		// a Failed/query error (the v1.2.881 parser rejecting UNIQUE KEY) to `bad-response`, while auth and
		// transient failures keep their own reasons, and the client exposes no finer error detail. Two failed
		// `bad-response` creates therefore prove nothing on their own — they may both be transient. So parser
		// rejection is *proven* on throwaway probe tables before any downgrade: the UNIQUE create is retried
		// once (a transient failure then succeeds as UNIQUE); probes then use the *full* column list, so a
		// parser rejection that only bites at that scale/type is reproduced by the probe itself, and the
		// rejection must hold across four rounds, each round running a plain probe (must succeed)
		// immediately before its UNIQUE probe (must fail `bad-response`), so a transient blip
		// collapsing to `bad-response` cannot prove it: four independent UNIQUE failures each paired
		// with an immediately preceding plain success are not a plausible transient pattern. If a UNIQUE
		// probe succeeds the failures were transient: the original error is returned and no plain table
		// (and no peer table accepted as-is) is substituted, so the next `ensure` retries fresh. A shared
		// failure — columns, engine, DDL permission — fails the plain probe too and the original error is
		// returned, never masked as ready. Probe names carry this instance's CSPRNG owner prefix (128 bits,
		// no predictable fallback) and are never DROPed before CREATE, so a peer cannot pre-create/collide
		// to force a downgrade by guessing a name; only a probe this instance just created is dropped, and
		// any probe CREATE failure fails closed (original error, no plain table). Once proven, a peer-created
		// table carrying every required column wins as-is; the
		// plain create otherwise runs, and its own failure returns the original UNIQUE error. (If a peer
		// creates a UNIQUE table between the existence check and that IF NOT EXISTS create, the create is
		// a no-op over a stronger table: both append paths settle its refusals by re-SELECT, so proceeding
		// is safe.)
		const uniqueSql = `CREATE TABLE IF NOT EXISTS ${table} (${columns}, UNIQUE KEY (id)) ENGINE = Fuse`;
		let unique = await run(uniqueSql);
		if (!unique.ok && unique.reason === "bad-response") unique = await run(uniqueSql);
		if (!unique.ok && unique.reason !== "bad-response") return unique;
		if (!unique.ok) {
			// No CSPRNG owner prefix: the probes cannot run safely, so fail closed with the original
			// UNIQUE error (next ensure retries fresh) instead of downgrading on guessable names.
			// A transient weak/rejected draw at construction must not disable the fallback for the
			// instance's lifetime: redraw the owner here (a poisoned/repeated UUID still fails).
			if (probeOwner === null) probeOwner = randomHex(16);
			if (probeOwner === null) return unique;
			// Sweep probe tables leaked by earlier instances/processes: recorded names die with
			// their instance, so rediscover orphans by name pattern each downgrade attempt and
			// record them for the bounded retry below.
			const sweptProbes = await run(`SELECT table_name FROM information_schema.tables WHERE table_schema = ${literal(db)} AND table_name LIKE ${literal(`${GPC_LEDGER_TABLE}_unique_probe_%`)}`);
			if (!sweptProbes.ok) return unique;
			for (const row of sweptProbes.value) {
				const sweptName = String(row["table_name"] ?? "");
				if (sweptName !== "") leakedProbeTables.add(`${db}.${sweptName}`);
			}
			// Retry dropping any probe leaked by an earlier failed ensure before minting new ones;
			// a still-failing cleanup fails closed here, so orphans stay bounded to the recorded names.
			for (const leaked of [...leakedProbeTables]) {
				const droppedLeaked = await run(`DROP TABLE IF EXISTS ${leaked}`);
				if (!droppedLeaked.ok) return unique;
				leakedProbeTables.delete(leaked);
			}
			for (let round = 0; round < 4; round++) {
				const plainSuffix = randomHex(8);
				if (plainSuffix === null) return unique;
				const plainProbe = `${db}.${GPC_LEDGER_TABLE}_unique_probe_${probeOwner}_${plainSuffix}`;
				const probePlain = await run(`CREATE TABLE ${plainProbe} (${columns}) ENGINE = Fuse`);
				// A failed DROP of a created probe leaks it (fresh names each ensure would accumulate
				// orphans) and may itself be the DDL-permission problem behind the UNIQUE failure, so
				// it fails closed with the original error instead of falling through to downgrade.
				if (probePlain.ok) {
					const droppedPlain = await run(`DROP TABLE IF EXISTS ${plainProbe}`);
					if (!droppedPlain.ok) {
						leakedProbeTables.add(plainProbe);
						return unique;
					}
				}
				if (!probePlain.ok) return unique;
				const uniqSuffix = randomHex(8);
				if (uniqSuffix === null) return unique;
				const uniqProbe = `${db}.${GPC_LEDGER_TABLE}_unique_probe_${probeOwner}_${uniqSuffix}`;
				const probeUnique = await run(`CREATE TABLE ${uniqProbe} (${columns}, UNIQUE KEY (id)) ENGINE = Fuse`);
				if (probeUnique.ok) {
					const droppedUnique = await run(`DROP TABLE IF EXISTS ${uniqProbe}`);
					if (!droppedUnique.ok) {
						leakedProbeTables.add(uniqProbe);
						return unique;
					}
				}
				if (probeUnique.ok) return unique;
				if (probeUnique.reason !== "bad-response") return unique;
			}
			const existing = await run(`SELECT table_name FROM information_schema.tables WHERE table_schema = ${literal(db)} AND table_name = ${literal(GPC_LEDGER_TABLE)}`);
			// A concrete (auth/unavailable) tables-probe failure propagates like the ALTER path below
			// rather than falling into the plain-create branch and being masked as the UNIQUE
			// `bad-response`; only a `bad-response` (possibly transient) may fall through to that branch.
			if (!existing.ok && existing.reason !== "bad-response") return existing;
			if (existing.ok && existing.value.length > 0) {
				// A pre-existing peer table is accepted only if it carries every required column (seq
				// exempt: the ALTER below adds it, and a legacy table legitimately lacks it). A peer
				// table missing any other column would pass ensure here yet fail every append, masking
				// the original UNIQUE error — so return that error instead of marking ready. A failed
				// columns probe is likewise inconclusive: return the probe failure itself (not the UNIQUE
				// error, whose provenance it does not share), retry next ensure.
				const present = await run(`SELECT column_name FROM information_schema.columns WHERE table_schema = ${literal(db)} AND table_name = ${literal(GPC_LEDGER_TABLE)}`);
				if (!present.ok) return present;
				const presentNames = new Set(present.value.map((row) => String(row["column_name"] ?? "")));
				if (COLUMNS.some((column) => column !== "seq" && !presentNames.has(column))) return unique;
			} else {
				const plain = await run(`CREATE TABLE IF NOT EXISTS ${table} (${columns}) ENGINE = Fuse`);
				if (!plain.ok) return unique;
				// The IF NOT EXISTS create is a no-op if a peer created the table in between; then the
				// columns just landed in may not be ours. When a peer table may have won that race,
				// same verification as above before proceeding to the ALTER: required columns or the
				// original UNIQUE error (never ready over a table appends cannot write).
				const present = await run(`SELECT column_name FROM information_schema.columns WHERE table_schema = ${literal(db)} AND table_name = ${literal(GPC_LEDGER_TABLE)}`);
				if (!present.ok) return present;
				const presentNames = new Set(present.value.map((row) => String(row["column_name"] ?? "")));
				if (COLUMNS.some((column) => column !== "seq" && !presentNames.has(column))) return unique;
			}
		}
		// Existing tables predate seq: add it. A refusal is not fatal — a legacy store that refuses the alter
		// stayed readable (and writable, seq-less) before seq existed, so ensure probes the columns and marks
		// the store ready seq-less (`hasSeq === false`): `append` then omits seq from its INSERT and `heads`
		// uses the seq-less ordering, instead of every read/write failing on a store that worked before.
		const altered = await run(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS seq BIGINT DEFAULT 0`);
		if (altered.ok) {
			// Verify by probe before caching `true`: IF NOT EXISTS can be a no-op and
			// information_schema can lag the ALTER, so an empty/failed probe leaves seq-ness
			// unknown (re-probed next call) rather than caching either shape unconditionally.
			const probe = await probeHasSeq();
			if (probe.ok && probe.value.length > 0) {
				hasSeq = true;
				lastSeqProbeAt = Date.now();
			} else {
				hasSeq = null;
				lastSeqProbeAt = 0;
			}
		}
		else {
			// An auth/unavailable ALTER failure is a persistent DDL problem, not legacy shape: propagate it
			// instead of marking ready seq-less/from-probe and hiding it until the next deploy. A
			// `bad-response` ALTER failure with seq already present is likewise propagated below (it may
			// be a collapsed DDL-permission failure); only a probe finding no seq proves the legacy shape.
			if (altered.reason !== "bad-response") return altered;
			const probe = await probeHasSeq();
			// A failed probe leaves seq-ness unknown: do not mark ready (append would name seq against a
			// possibly seq-less table and fail). Return the probe failure; the next ensure retries fresh.
			if (!probe.ok) return { ok: false, reason: probe.reason };
			if (probe.value.length > 0) return altered;
			// Probe-confirmed legacy shape: TTL-cache the `false` like any confirmed probe.
			hasSeq = false;
			lastSeqProbeAt = Date.now();
		}
		ready = true;
		return { ok: true, value: undefined };
	};
	// Concurrent ensure() calls share one in-flight run: without memoization each would race the
	// CREATE/probe DDL above and could overwrite hasSeq with conflicting values.
	const ensure = (): Promise<GpcStoreAnswer<void>> => {
		if (ready) return Promise.resolve({ ok: true, value: undefined });
		// Each concurrent caller gets its own copy, so one caller's mutation cannot smudge another's answer.
		if (ensurePromise !== null) return ensurePromise.then((answer) => ({ ...answer }));
		ensurePromise = (async () => {
			try {
				return await ensureOnce();
			} finally {
				ensurePromise = null;
			}
		})();
		// The first caller gets a copy too, so its mutation cannot smudge concurrent waiters' answers.
		return ensurePromise.then((answer) => ({ ...answer }));
	};
	// A probe-confirmed missing table is surfaced exactly once (by whichever append/heads detects
	// it) before any caller recreates it empty: `dropSurfaced` records that the DROP signal has
	// been returned, so the next ensure-taking call may recreate instead of losing the signal.
	// Read-only heads (`ensure: false`) never recreate and keep surfacing the missing reason.
	let dropSurfaced = false;
	const missingReason = (context: string): string => `ledger table ${table} is missing (dropped?); ${context}`;
	const probeTableMissing = async (): Promise<boolean> => {
		const existing = await run(`SELECT table_name FROM information_schema.tables WHERE table_schema = ${literal(db)} AND table_name = ${literal(GPC_LEDGER_TABLE)}`);
		return existing.ok && existing.value.length === 0;
	};
	return {
		ensure,
		async append(records) {
			if (records.length === 0) return { ok: true, value: [] };
			const prepared = await ensure();
			if (!prepared.ok) return prepared;
			dropSurfaced = false;
			// Known-ness is by id alone, across graphs, never filtered by this
			// call's graphs — an id stored under another graph is a collision for this graph, not a settled replay.
			const selectKnown = () => run(`SELECT id, graph_id FROM ${table} WHERE id IN (${records.map((record) => literal(record.id)).join(", ")})`);
			let stored = await selectKnown();
			if (!stored.ok) {
				// Do not auto-recreate on append: a probe-confirmed missing table means previously
				// written rows are gone (an operator DROP), and recreating empty would silently
				// re-append them as new. Surface it once; reset readiness so an explicit next
				// append/heads ensure may recreate, but this append fails instead of hiding the loss.
				if (await probeTableMissing()) {
					ready = false;
					hasSeq = null;
					lastSeqProbeAt = 0;
					dropSurfaced = true;
					return { ok: false, reason: missingReason("append refuses to silently recreate it") };
				}
				return stored;
			}
			const knownGraph = new Map(stored.value.map((row) => [String(row["id"]), String(row["graph_id"])]));
			const seen = new Set<string>();
			const fresh: GpcRecord[] = [];
			for (const record of records) {
				if (seen.has(record.id)) {
					if (fresh.some((r) => r.id === record.id && r.graph_id !== record.graph_id)) return { ok: false, reason: `ledger id ${record.id} appears under two graphs in one append` };
					continue;
				}
				seen.add(record.id);
				const owner = knownGraph.get(record.id);
				if (owner === undefined) fresh.push(record);
				else if (owner !== record.graph_id) return { ok: false, reason: `ledger id ${record.id} is already stored under graph ${owner}` };
			}
			for (const record of fresh) {
				// `seq` is required: `record.seq ?? 0` would mask a missing/NaN/Infinity seq as 0.
				if (!Number.isSafeInteger(record.node_seq) || !Number.isSafeInteger(record.seq)) return { ok: false, reason: `ledger record ${record.id} has a non-integer node_seq/seq` };
			}
			if (fresh.length === 0) return { ok: true, value: [] };
			const at = now().toISOString();
			// A legacy seq-less store (ALTER refused in ensure) has no seq column to name: omit it, as pre-seq appends did.
			const insertWithSeq = async (withSeq: boolean, toInsert: readonly GpcRecord[] = fresh) => {
				// literal() throws on a non-safe-integer; append must answer ok:false, never throw.
				try {
					const insertColumns = withSeq ? COLUMNS : COLUMNS.slice(0, -1);
					const tuples = toInsert.map((r) => {
						const values: Array<string | number | null> = [r.id, r.graph_id, r.node_id, r.node_seq, r.event, r.from_state, r.to_state, r.origin, r.evidence_ref, r.at, r.source_key, at];
						if (withSeq) values.push(r.seq);
						return `(${values.map(literal).join(", ")})`;
					});
					return await run(`INSERT INTO ${table} (${insertColumns.join(", ")}) VALUES ${tuples.join(", ")}`);
				} catch (error) {
					// Preserve the diagnostic (pre-check normally catches it first) instead of
					// hiding a caller bug as a transient `bad-response` store failure.
					return { ok: false as const, reason: error instanceof TypeError ? error.message : "bad-response" };
				}
			};
			const seqShape = await currentHasSeq();
			if (!seqShape.ok) return seqShape;
			let written = await insertWithSeq(seqShape.value);
			let retried: readonly GpcRecord[] | null = null;
			let retryFailure: GpcStoreAnswer<unknown> | null = null;
			// Any first failure reason retries seq-less once probe-confirmed: a stale cached `true` can
			// collapse a missing-column error to a concrete reason on some versions, not only bad-response.
			if (!written.ok && hasSeq !== false) {
				const firstFailure = written;
				// Seq-ness may be stale/unknown (e.g. the column is absent despite ensure): retry
				// seq-less after probing information_schema.columns and finding no seq, mirroring heads.
				// A retry probe failing bad-response is inconclusive (the same class that made
				// currentHasSeq assume with-seq when unknown): a probe-failing legacy store would
				// otherwise never reach the seq-less INSERT that would succeed, so the settled-guarded
				// seq-less attempt below also runs then — but caches no shape either way (a failed
				// attempt resets to unknown, a successful one is re-probed next call), and its failure
				// is not preferred over the original. The discovery is re-probed on the next call
				// (currentHasSeq), never cached forever; and if the seq-less retry itself fails (e.g.
				// seq exists NOT NULL despite a lagging probe returning empty) seq-ness is reset to
				// unknown so the next call retries with-seq.
				const probe = await probeHasSeq();
				if ((probe.ok && probe.value.length === 0) || (!probe.ok && probe.reason === "bad-response")) {
					// The with-seq INSERT may have landed despite its collapsed error (a disconnect after
					// commit): re-SELECT before the seq-less retry settles it instead of duplicating rows
					// on a plain table (heads dedup would mask, not undo, the second landing).
					// hasSeq=false is recorded only after a successful seq-less INSERT below, and
					// TTL-cached like any confirmed probe (a peer re-adding seq is picked up when
					// the TTL expires). Any failure return here clears the cache instead of
					// leaving a stale false.
					const settled = await selectKnown();
					if (!settled.ok) {
						hasSeq = null;
						lastSeqProbeAt = 0;
						// Apply the same missing-table diagnostic as the initial selectKnown:
						// a dropped table must not hide behind the original INSERT error.
						if (await probeTableMissing()) {
							ready = false;
							hasSeq = null;
							lastSeqProbeAt = 0;
							dropSurfaced = true;
							return { ok: false, reason: missingReason("append refuses to silently recreate it") };
						}
						return retryFailure ?? written;
					}
					const settledGraph = new Map(settled.value.map((row) => [String(row["id"]), String(row["graph_id"])]));
					for (const record of fresh) {
						const owner = settledGraph.get(record.id);
						if (owner !== undefined && owner !== record.graph_id) return { ok: false, reason: `ledger id ${record.id} is already stored under graph ${owner}` };
					}
					if (fresh.every((record) => settledGraph.has(record.id))) {
						hasSeq = null;
						lastSeqProbeAt = 0;
						return { ok: true, value: [] };
					}
					retried = fresh.filter((record) => !settledGraph.has(record.id));
					written = await insertWithSeq(false, retried);
					if (!written.ok) {
						hasSeq = null;
						lastSeqProbeAt = 0;
						// Only a probe-confirmed retry failure is the more specific diagnosis; an
						// inconclusive probe's seq-less failure is not — restore the original.
						if (probe.ok) retryFailure = written;
						else written = firstFailure;
					} else {
						hasSeq = false;
						lastSeqProbeAt = Date.now();
					}
				} else if (probe.ok) {
					hasSeq = true;
					lastSeqProbeAt = Date.now();
				}
			}
			if (written.ok) return { ok: true, value: (retried ?? fresh).map((record) => record.id) };
			// A peer publisher won the race and this INSERT was refused: settled only if every fresh id is now
			// stored under this record's own graph.
			const raced = await selectKnown();
			if (raced.ok && fresh.every((record) => raced.value.some((row) => String(row["id"]) === record.id && String(row["graph_id"]) === record.graph_id))) return { ok: true, value: [] };
			// Prefer the seq-less retry's failure over the original with-seq one: it is the more specific diagnosis.
			return retryFailure ?? written;
		},
		async heads(graphId, options) {
			if (options?.ensure !== false) {
				const prepared = await ensure();
				if (!prepared.ok) return prepared;
				dropSurfaced = false;
			}
			// Head by writer time, not the stored node_seq: an inserted transition renumbers the fold, so a shifted
			// tail row keeps its old node_seq while inserted records carry fresh ones — (at, node_seq, id) then favours
			// the inserted middle over the true tail when their `at` ties. (at, source_key, id) follows writer order
			// (transition time, then the transition, then its step in the id) without trusting the stale seq; count(*) is the true sequence length.
			// Dedup by id first, inside this graph (filter before grouping, as heads did before dedup existed):
			// on a store without UNIQUE KEY a raced duplicate under another graph must not suppress the row
			// stored under this graph. Each carried column is `arg_max(column, tuple(...))` over the *same*
			// single tuple key — the head ordering with to_state and node_id appended so a full ordering tie
			// is still deterministic — so every carried value is read off the winning row's key components:
			// node_id/to_state are the outputs, and seq/at/source_key are carried only because the outer
			// arg_max keys on them. graph_id is not carried or keyed on: the WHERE already restricts to this
			// graph, so it is constant within a group. (A multi-arg arg_max is not used: in Databend the
			// extra args are carried values returned as a tuple — the last arg is the key — so on a full tie
			// of the named keys it would not carry the column deterministically.) The outer arg_max likewise
			// keys on tuple(..., to_state), so its to_state is the max on a full tie.
			// A store whose table predates seq (and refuses the alter in ensure, leaving `hasSeq === false`)
			// has no seq column at all and is queried seq-less directly. When seq-ness is unknown (read-only
			// heads without ensure) the with-seq query may answer `bad-response`
			// for a missing column — but so does any transient failure, and the client exposes no finer
			// reason. So a `bad-response` is only retried seq-less after probing information_schema.columns
			// and finding no seq column; if seq exists (or the probe fails) the original failure propagates
			// instead of silently reordering by (at, source_key).
			// Cost note: the dedup GROUP BY id (with count(DISTINCT node_id) per id) scans this graph's
			// rows on every heads call — unavoidable for exact dedup/conflict detection on a plain
			// table with no usable index here; accepted for correctness over the previous single arg_max.
			const headSql = (withSeq: boolean): string => {
				const orderKeys = withSeq ? "seq, at, source_key, id" : "at, source_key, id";
				const carried = withSeq ? ["node_id", "to_state", "seq", "at", "source_key"] : ["node_id", "to_state", "at", "source_key"];
				// Conflict detection rides in this same statement (`_nodes` per id, max/arg_max in the
				// outer group): one snapshot, no separate round-trip whose transient failure could fail
				// a readable heads, and no window for a concurrent insert to slip a duplicate id under
				// a second node between a pre-check and the heads query. Duplicates of one id under
				// different nodes in this graph are a peer bug, not a tie to settle silently: dedup
				// would reassign the transition to the winning node and corrupt both node_seqs.
				const deduped = `SELECT id, ${carried.map((column) => `arg_max(${column}, tuple(${orderKeys}, node_id, to_state)) AS ${column}`).join(", ")}, count(DISTINCT node_id) AS _nodes FROM ${table} WHERE graph_id = ${literal(graphId)} GROUP BY id`;
				// Tie-break on id so the reported conflict id is deterministic when `_nodes` ties across ids.
				return `SELECT node_id, count(*) AS node_seq, arg_max(to_state, tuple(${orderKeys}, to_state)) AS state, max(_nodes) AS _conflict_nodes, arg_max(id, tuple(_nodes, id)) AS _conflict_id FROM (${deduped}) AS deduped GROUP BY node_id`;
			};
			const headsShape = await currentHasSeq();
			if (!headsShape.ok) return headsShape;
			let rows = await run(headSql(headsShape.value));
			if (!rows.ok && hasSeq !== false) {
				const probe = await probeHasSeq();
				if (probe.ok && probe.value.length > 0) {
					hasSeq = true;
					lastSeqProbeAt = Date.now();
				}
				if (probe.ok && probe.value.length === 0) {
					// Record hasSeq=false only after the seq-less retry succeeds, TTL-cached like
					// any confirmed probe; a failed retry resets to unknown (next heads re-probes).
					rows = await run(headSql(false));
					if (rows.ok) {
						hasSeq = false;
						lastSeqProbeAt = Date.now();
					} else {
						hasSeq = null;
						lastSeqProbeAt = 0;
					}
				}
			}
			if (!rows.ok && (await probeTableMissing())) {
				// Surface a confirmed DROP once before recreating empty (see dropSurfaced);
				// read-only heads never recreate and always surface the missing reason.
				ready = false;
				hasSeq = null;
				lastSeqProbeAt = 0;
				if (options?.ensure === false) {
					dropSurfaced = true;
					return { ok: false, reason: missingReason("read-only heads refuses to silently recreate it") };
				}
				if (!dropSurfaced) {
					dropSurfaced = true;
					return { ok: false, reason: missingReason("heads refuses to silently recreate it") };
				}
				dropSurfaced = false;
				const prepared = await ensure();
				if (!prepared.ok) return prepared;
				const shape = await currentHasSeq();
				if (!shape.ok) return shape;
				rows = await run(headSql(shape.value));
			}
			if (!rows.ok) return rows;
			// Report the globally greatest conflict (max _conflict_nodes, then max _conflict_id), not
			// the first conflicting row in Databend's return order — matching the per-group arg_max.
			let conflictRow: Record<string, unknown> | undefined;
			for (const row of rows.value) {
				const nodes = Number(row["_conflict_nodes"] ?? 1);
				if (nodes <= 1) continue;
				if (conflictRow === undefined || nodes > Number(conflictRow["_conflict_nodes"] ?? 1) || (nodes === Number(conflictRow["_conflict_nodes"] ?? 1) && String(row["_conflict_id"] ?? "") > String(conflictRow["_conflict_id"] ?? ""))) conflictRow = row;
			}
			if (conflictRow) return { ok: false, reason: `ledger id ${String(conflictRow["_conflict_id"] ?? "")} is stored under multiple nodes in graph ${graphId}` };
			return { ok: true, value: new Map(rows.value.map((row) => [String(row["node_id"]), { node_seq: Number(row["node_seq"]), state: String(row["state"]) }])) };
		},
	};
}
