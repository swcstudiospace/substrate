/**
 * Audit chain custody (FR-24a): rotation is the audit log's own (SUBSTRATE_AUDIT_ROLLOVER_BYTES);
 * this script is the custody half — it anchors chain heads off-plane and enforces segment retention
 * behind those anchors.
 *
 * The file is never repaired. A break that has been reviewed (a torn line, or a record that does
 * not continue the chain) is listed in infra/vps/audit-known-breaks.json (`KnownBreak[]`; no file =
 * none) and every mode below then verifies past it. A content-hash mismatch is never excused, an
 * entry whose line or record is gone fails, and an entry `anchor` has recorded may not be removed.
 *
 * Modes:
 *   breaks   Print an entry for every torn line and broken link, to be reviewed, annotated and
 *            added to the list by hand. Writes nothing and asks no store.
 *   anchor   Verify the on-disk chain first (the same chain check `verify` runs), then record the chain
 *            head (the checkpoint's seq + hash) and every closed segment's tip (its last record's
 *            seq + hash) in Databend `substrate_audit.audit_anchors`. Custody no longer rests on the
 *            one mutable directory: a head or a tip can be checked against a store the audit writer
 *            cannot rewrite. A chain that does not verify, or a head or tip that differs from its
 *            existing anchor, is refused and nothing is anchored.
 *   verify   Verify the on-disk chain end to end (the audit package's own verdict, anchored to the
 *            checkpoint) and check the head and every closed segment's tip against their anchors.
 *            After a prune the chain opens past seq 1: its first record's `prev` must then equal
 *            the anchored tip of the record before it, which stands in for the genesis check.
 *   prune    Retention: keep the newest SUBSTRATE_AUDIT_RETENTION_SEGMENTS (default 8) closed
 *            segments. Prune verifies the chain first and writes no anchors: an older segment is
 *            deleted only after the next chain file is checked to open from its tip (seq tip+1,
 *            `prev` = the tip hash) and its tip matches the anchor an earlier `anchor` run recorded,
 *            so the anchored tip is the link the retained chain hangs from. A segment whose tip has
 *            no anchor, or a different one, is refused. `--dry-run` reports, never deletes.
 *
 * Environment: SUBSTRATE_AUDIT_PATH (default /var/lib/substrate/mcp-audit.jsonl),
 * DATABEND_URL (default http://127.0.0.1:18000), DATABEND_USER, DATABEND_PASSWORD.
 * Exit codes: 0 ok, 1 verification or custody failure, 2 usage.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type AuditReport, type BreakHooks, verifyAuditSegments } from "../packages/audit/src/log.ts";
import { type KnownBreak, knownBreakKey, sha256Hex } from "../packages/audit/src/record.ts";

/** The reviewed list of known breaks, beside the deploy files. */
export const KNOWN_BREAKS_PATH = join(import.meta.dir, "../infra/vps/audit-known-breaks.json");

export interface ChainTip {
	seq: number;
	hash: string;
}

export interface SegmentInfo {
	/** File name, e.g. `mcp-audit.jsonl.1-403269.jsonl`. */
	name: string;
	path: string;
	firstSeq: number;
	lastSeq: number;
}

/** The closed segments beside the active file, oldest first. The active file itself is never one. */
export function listSegments(auditPath: string): SegmentInfo[] {
	const dir = dirname(auditPath);
	const base = basename(auditPath);
	if (!existsSync(dir)) return [];
	const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.(\\d+)-(\\d+)\\.jsonl$`);
	const segments: SegmentInfo[] = [];
	for (const name of readdirSync(dir)) {
		const match = pattern.exec(name);
		if (match) segments.push({ name, path: join(dir, name), firstSeq: Number(match[1]), lastSeq: Number(match[2]) });
	}
	return segments.sort((a, b) => a.firstSeq - b.firstSeq);
}

/** A JSON text parsed as a record: its fields stay unknown and every caller narrows them before use. A non-object parses to an empty record, so a caller's field checks refuse it exactly as they refuse a missing field. */
function parseRecord(text: string): Record<string, unknown> {
	const value: unknown = JSON.parse(text);
	if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
	return value as Record<string, unknown>;
}

/** The first of `lines` that parses, or null. A torn line is the walker's finding to report, not a lookup's. */
function firstParsed(lines: readonly string[]): Record<string, unknown> | null {
	for (const line of lines) {
		if (line.trim().length === 0) continue;
		try {
			return parseRecord(line);
		} catch {
			// Torn; keep looking.
		}
	}
	return null;
}

/** The last complete record's (seq, hash) of a chain file, read from its tail. */
export function readTip(path: string): ChainTip {
	const size = statSync(path).size;
	const window = Math.min(size, 1 << 20);
	const fd = openSync(path, "r");
	try {
		const buffer = Buffer.alloc(window);
		readSync(fd, buffer, 0, window, size - window);
		const record = firstParsed(buffer.toString("utf8").split("\n").reverse());
		if (!record) throw new Error(`${path}: no record lines`);
		if (typeof record.seq !== "number" || typeof record.hash !== "string") throw new Error(`${path}: last record has no seq/hash`);
		return { seq: record.seq, hash: record.hash };
	} finally {
		closeSync(fd);
	}
}

/**
 * The first record's (seq, prev) of a chain file, read from its head; null when it does not parse as one.
 * `firstLine` also answers null when the file's first non-empty line is torn.
 */
function readOpening(path: string, firstLine = false): { seq: number; prev: string | null } | null {
	const size = statSync(path).size;
	const window = Math.min(size, 1 << 20);
	const fd = openSync(path, "r");
	try {
		const buffer = Buffer.alloc(window);
		readSync(fd, buffer, 0, window, 0);
		const lines = buffer.toString("utf8").split("\n");
		const record = firstParsed(firstLine ? lines.filter((line) => line.trim().length > 0).slice(0, 1) : lines);
		if (!record || typeof record.seq !== "number" || (record.prev !== null && typeof record.prev !== "string")) return null;
		return { seq: record.seq, prev: record.prev };
	} finally {
		closeSync(fd);
	}
}

/** The checkpoint's (seq, hash): the writer's own committed head. */
export function readCheckpoint(auditPath: string): ChainTip {
	const raw = parseRecord(readFileSync(`${auditPath}.checkpoint`, "utf8"));
	if (typeof raw.seq !== "number" || typeof raw.hash !== "string") throw new Error("checkpoint has no seq/hash");
	return { seq: raw.seq, hash: raw.hash };
}

/** Which segments retention prunes: all but the newest `keep`, oldest first. Pure; the caller guards each with its anchor. */
export function prunableSegments(segments: readonly SegmentInfo[], keep: number): SegmentInfo[] {
	if (segments.length <= keep) return [];
	return [...segments.slice(0, segments.length - keep)];
}

export interface AnchorStore {
	ensureSchema(): Promise<void>;
	/** The anchored hash for `seq`, or null when no anchor covers it. */
	anchorFor(seq: number): Promise<string | null>;
	/** The newest anchor at or below `seq` (the head moves between an anchor run and a verify run). */
	latestAnchorAtOrBefore(seq: number): Promise<ChainTip | null>;
	putAnchor(tip: ChainTip, segment: string): Promise<void>;
	/** Keys (`knownBreakKey`) of every known break an anchor run has verified past. */
	anchoredBreaks(): Promise<string[]>;
	putBreak(key: string): Promise<void>;
}

/** A Databend-backed anchor store (HTTP query API, basic auth), in its own database. */
export function databendAnchorStore(env: Record<string, string | undefined>): AnchorStore {
	const url = (env.DATABEND_URL ?? "http://127.0.0.1:18000").replace(/\/$/, "");
	const user = env.DATABEND_USER ?? "";
	const password = env.DATABEND_PASSWORD ?? "";
	const auth = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
	async function query(sql: string): Promise<unknown[][]> {
		const response = await fetch(`${url}/v1/query`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: auth },
			body: JSON.stringify({ sql }),
			signal: AbortSignal.timeout(30_000),
		});
		const body = (await response.json()) as { data?: unknown[][]; error?: { message?: string } | null };
		if (body.error) throw new Error(`databend: ${body.error.message ?? "query failed"}`);
		return body.data ?? [];
	}
	const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;
	return {
		async ensureSchema(): Promise<void> {
			await query("CREATE DATABASE IF NOT EXISTS substrate_audit");
			await query(
				"CREATE TABLE IF NOT EXISTS substrate_audit.audit_anchors (seq BIGINT, hash STRING, segment STRING, anchored_at TIMESTAMP)",
			);
			await query("CREATE TABLE IF NOT EXISTS substrate_audit.audit_breaks (key STRING, anchored_at TIMESTAMP)");
		},
		async anchorFor(seq: number): Promise<string | null> {
			const rows = await query(`SELECT hash FROM substrate_audit.audit_anchors WHERE seq = ${seq} ORDER BY anchored_at DESC LIMIT 1`);
			const first = rows[0]?.[0];
			return typeof first === "string" ? first : null;
		},
		async latestAnchorAtOrBefore(seq: number): Promise<ChainTip | null> {
			const rows = await query(`SELECT seq, hash FROM substrate_audit.audit_anchors WHERE seq <= ${seq} ORDER BY seq DESC LIMIT 1`);
			const row = rows[0];
			// Databend returns BIGINT as a JSON string; coerce rather than miss the anchor.
			const anchoredSeq = row ? Number(row[0]) : Number.NaN;
			return row && Number.isInteger(anchoredSeq) && typeof row[1] === "string" ? { seq: anchoredSeq, hash: row[1] } : null;
		},
		async putAnchor(tip: ChainTip, segment: string): Promise<void> {
			await query(
				`INSERT INTO substrate_audit.audit_anchors (seq, hash, segment, anchored_at) VALUES (${tip.seq}, ${quote(tip.hash)}, ${quote(segment)}, now())`,
			);
		},
		async anchoredBreaks(): Promise<string[]> {
			const rows = await query("SELECT DISTINCT key FROM substrate_audit.audit_breaks");
			return rows.map((row) => String(row[0]));
		},
		async putBreak(key: string): Promise<void> {
			await query(`INSERT INTO substrate_audit.audit_breaks (key, anchored_at) VALUES (${quote(key)}, now())`);
		},
	};
}

/** A closed segment's tip, after checking its first and last record seqs against the range its name claims. */
function segmentTip(segment: SegmentInfo): ChainTip {
	const tip = readTip(segment.path);
	if (tip.seq !== segment.lastSeq) throw new Error(`${segment.name}: tip seq ${tip.seq} != name last seq ${segment.lastSeq}`);
	const opening = readOpening(segment.path);
	if (opening?.seq !== segment.firstSeq) {
		throw new Error(`${segment.name}: first record seq ${opening?.seq ?? "unreadable"} != name first seq ${segment.firstSeq}`);
	}
	return tip;
}

/**
 * Anchor the head and every segment tip that is not already anchored, after the on-disk chain verifies.
 * A head or tip whose seq already has an anchor with another hash is refused: the store is the reference, never overwritten.
 */
export async function anchorChain(
	auditPath: string,
	store: AnchorStore,
	log: (line: string) => void,
	breaksPath = KNOWN_BREAKS_PATH,
): Promise<number> {
	await store.ensureSchema();
	const { failures, accepted, anchoredBreaks } = await chainFailures(auditPath, store, breaksPath);
	if (failures.length > 0) throw new Error(`refusing to anchor an unverified chain: ${failures.join("; ")}`);
	let written = 0;
	const head = readCheckpoint(auditPath);
	const headAnchor = await store.anchorFor(head.seq);
	if (headAnchor !== null && headAnchor !== head.hash) throw new Error(`head seq ${head.seq} differs from its existing anchor; refusing to anchor`);
	if (headAnchor === null) {
		await store.putAnchor(head, "active");
		written += 1;
		log(`anchored head seq ${head.seq}`);
	}
	for (const segment of listSegments(auditPath)) {
		const tip = segmentTip(segment);
		const anchored = await store.anchorFor(tip.seq);
		if (anchored !== null && anchored !== tip.hash) throw new Error(`${segment.name}: tip differs from its existing anchor; refusing to anchor`);
		if (anchored === null) {
			await store.putAnchor(tip, segment.name);
			written += 1;
			log(`anchored segment ${segment.name} tip seq ${tip.seq}`);
		}
	}
	for (const key of new Set(accepted)) {
		if (anchoredBreaks.has(key)) continue;
		await store.putBreak(key);
		log(`recorded known break ${key}`);
	}
	return written;
}

/** The record at `seq`, read from the one chain file whose seq range holds it; null when it is not there. */
export function readRecordAt(auditPath: string, seq: number): ChainTip | null {
	// A segment's name carries its seq range, so only the file that can hold `seq` is read; the active file holds the rest.
	const file = listSegments(auditPath).find((segment) => segment.firstSeq <= seq && seq <= segment.lastSeq)?.path ?? auditPath;
	if (!existsSync(file)) return null;
	// Records ascend by seq and the anchor is most often at or near the file's tail, so scan back from the
	// end window by window and stop at the first record below `seq`, rather than reading the whole file.
	const window = 1 << 20;
	const fd = openSync(file, "r");
	try {
		let end = statSync(file).size;
		let carry = Buffer.alloc(0);
		while (end > 0) {
			const start = Math.max(0, end - window);
			const chunk = Buffer.alloc(end - start);
			readSync(fd, chunk, 0, chunk.length, start);
			const bytes = Buffer.concat([chunk, carry]);
			// Split on the newline byte so a multi-byte character across a window boundary is never decoded in halves.
			const lines: Buffer[] = [];
			let lineEnd = bytes.length;
			for (let index = bytes.length - 1; index >= 0; index -= 1) {
				if (bytes[index] !== 0x0a) continue;
				lines.push(bytes.subarray(index + 1, lineEnd));
				lineEnd = index;
			}
			// The leading piece is a whole line only at the file's start; otherwise it continues into the next window back.
			if (start === 0) lines.push(bytes.subarray(0, lineEnd));
			carry = start === 0 ? Buffer.alloc(0) : Buffer.from(bytes.subarray(0, lineEnd));
			for (const line of lines) {
				const text = line.toString("utf8");
				if (!text.trim()) continue;
				try {
					const record = parseRecord(text);
					if (record.seq === seq && typeof record.hash === "string") return { seq, hash: record.hash };
					if (typeof record.seq === "number" && record.seq < seq) return null;
				} catch {
					// A torn line is the walker's finding to report, not this lookup's.
				}
			}
			end = start;
		}
		return null;
	} finally {
		closeSync(fd);
	}
}

/** The known-break list at `path`; no file is an empty list, anything malformed throws. */
export function loadKnownBreaks(path: string): KnownBreak[] {
	if (!existsSync(path)) return [];
	const value: unknown = JSON.parse(readFileSync(path, "utf8"));
	const valid = (entry: Partial<Record<string, unknown>> | null): boolean =>
		typeof entry?.after === "string" &&
		Number.isInteger(entry.seq) &&
		typeof entry.note === "string" &&
		((entry.kind === "torn" && typeof entry.sha256 === "string") || (entry.kind === "link" && typeof entry.hash === "string"));
	if (!Array.isArray(value) || !value.every(valid)) throw new Error(`${path}: not a list of known breaks`);
	return value as KnownBreak[];
}

/** The audit package's verdict over the files on disk, anchored to the checkpoint, and how the chain opens. */
async function walkChain(
	auditPath: string,
	breaks: () => BreakHooks,
): Promise<{ report: AuditReport; pruned: { seq: number; prev: string | null } | null }> {
	const oldest = listSegments(auditPath)[0]?.path ?? auditPath;
	const opening = existsSync(oldest) && statSync(oldest).size > 0 ? readOpening(oldest) : null;
	// Retention pruned the chain's start: the walker cannot require genesis, so the pruned tip's anchor is the link checked instead.
	const pruned = opening !== null && opening.seq > 1 ? opening : null;
	const report = await verifyAuditSegments(auditPath, `${auditPath}.checkpoint`, { genesis: pruned === null, breaks });
	return { report, pruned };
}

/** An entry, with an empty note for the reviewer, for every torn line and broken link on disk. Writes nothing. */
export async function candidateBreaks(auditPath: string): Promise<KnownBreak[]> {
	let found: KnownBreak[] = [];
	await walkChain(auditPath, () => {
		found = [];
		return {
			torn(after, seq, line) {
				found.push({ kind: "torn", after, sha256: sha256Hex(line), seq, note: "" });
				return true;
			},
			link(after, record) {
				found.push({ kind: "link", after, hash: record.hash, seq: record.seq, note: "" });
				return true;
			},
		};
	});
	return found;
}

/**
 * The on-disk chain's own failures: the audit package's verdict past the listed breaks, any listed
 * break that is no longer there or no longer listed, and, after a prune, the opening record's `prev`
 * against the pruned tip's anchor. No failures = the chain verifies.
 */
async function chainFailures(
	auditPath: string,
	store: AnchorStore,
	breaksPath: string,
): Promise<{ failures: string[]; accepted: string[]; anchoredBreaks: Set<string> }> {
	const failures: string[] = [];
	const known = loadKnownBreaks(breaksPath);
	let unused = new Map<string, KnownBreak[]>();
	let accepted: string[] = [];
	/** Use up one entry under `key`; each excuses a single break. */
	const consume = (key: string): boolean => {
		if (!unused.get(key)?.pop()) return false;
		accepted.push(key);
		return true;
	};
	const { report, pruned } = await walkChain(auditPath, () => {
		unused = Map.groupBy(known, knownBreakKey);
		accepted = [];
		return {
			torn: (after, seq, line) => consume(knownBreakKey({ kind: "torn", after, sha256: sha256Hex(line), seq, note: "" })),
			link: (after, record) => consume(knownBreakKey({ kind: "link", after, hash: record.hash, seq: record.seq, note: "" })),
		};
	});
	if (!report.ok) failures.push(`chain verdict not ok (${report.reason ?? "no reason given"}${report.brokenAt !== undefined ? `, broken at seq ${report.brokenAt}` : ""})`);
	for (const entry of [...unused.values()].flat()) {
		// An entry older than the first record on disk went with a pruned segment.
		if (report.firstSeq === null || entry.seq >= report.firstSeq) failures.push(`listed break not found: ${entry.kind} at seq ${entry.seq}`);
	}
	const listed = new Set(known.map(knownBreakKey));
	const anchoredBreaks = new Set(await store.anchoredBreaks());
	for (const key of anchoredBreaks) {
		if (!listed.has(key)) failures.push(`known break ${key} was anchored and is no longer listed in ${breaksPath}`);
	}
	if (pruned) {
		const link = await store.anchorFor(pruned.seq - 1);
		if (link === null) failures.push(`chain opens at seq ${pruned.seq} but the pruned tip at seq ${pruned.seq - 1} has no anchor`);
		else if (link !== pruned.prev) failures.push(`chain opens at seq ${pruned.seq} with a prev that differs from the pruned tip's anchor`);
	}
	return { failures, accepted, anchoredBreaks };
}

/** Verify the on-disk chain and every anchor it should have. Returns the list of failures (empty = verified). */
export async function verifyChain(auditPath: string, store: AnchorStore, breaksPath = KNOWN_BREAKS_PATH): Promise<string[]> {
	await store.ensureSchema();
	const { failures } = await chainFailures(auditPath, store, breaksPath);
	const segments = listSegments(auditPath);
	const head = readCheckpoint(auditPath);
	const headAnchor = await store.latestAnchorAtOrBefore(head.seq);
	if (headAnchor === null) {
		failures.push(`no anchor at or below head seq ${head.seq}`);
	} else {
		const anchored = readRecordAt(auditPath, headAnchor.seq);
		if (anchored === null) failures.push(`anchored seq ${headAnchor.seq} is not on disk`);
		else if (anchored.hash !== headAnchor.hash) failures.push(`anchor at seq ${headAnchor.seq} differs from the on-disk record`);
	}
	for (const segment of segments) {
		const tip = readTip(segment.path);
		const anchor = await store.anchorFor(tip.seq);
		if (anchor === null) failures.push(`segment ${segment.name} tip seq ${tip.seq} has no anchor`);
		else if (anchor !== tip.hash) failures.push(`segment ${segment.name} tip anchor hash differs`);
	}
	return failures;
}

/**
 * Prune the segments retention leaves behind. The chain must verify first, and each segment is deleted
 * only after the next chain file is checked to open from its tip and its tip equals the anchor an earlier
 * `anchor` run recorded. Prune never writes an anchor, so a tip that is not already anchored is refused
 * along with one that differs; any refusal deletes nothing further.
 */
export async function pruneSegments(
	auditPath: string,
	store: AnchorStore,
	keep: number,
	dryRun: boolean,
	log: (line: string) => void,
	breaksPath = KNOWN_BREAKS_PATH,
): Promise<number> {
	await store.ensureSchema();
	const { failures } = await chainFailures(auditPath, store, breaksPath);
	if (failures.length > 0) throw new Error(`refusing to prune an unverified chain: ${failures.join("; ")}`);
	const segments = listSegments(auditPath);
	const prunable = prunableSegments(segments, keep);
	let pruned = 0;
	for (const [index, segment] of prunable.entries()) {
		const tip = segmentTip(segment);
		// The retained chain must hang from this tip: the next file continues the seq and chains `prev` to the tip hash.
		// On its first line: once this segment is gone, nothing can excuse a torn line before that record.
		const opening = readOpening(segments[index + 1]?.path ?? auditPath, true);
		if (opening?.seq !== tip.seq + 1 || opening.prev !== tip.hash) {
			throw new Error(`${segment.name}: the next chain file does not open from this segment's tip; refusing to prune`);
		}
		const anchored = await store.anchorFor(tip.seq);
		if (anchored === null) throw new Error(`${segment.name}: tip seq ${tip.seq} has no anchor; run \`anchor\` first; refusing to prune`);
		if (anchored !== tip.hash) throw new Error(`${segment.name}: tip differs from its existing anchor; refusing to prune`);
		if (dryRun) {
			log(`dry run: ${segment.name} would be pruned (tip seq ${tip.seq} anchored)`);
			continue;
		}
		unlinkSync(segment.path);
		pruned += 1;
		log(`pruned ${segment.name}`);
	}
	return pruned;
}

if (import.meta.main) {
	const [mode, ...rest] = process.argv.slice(2);
	const dryRun = rest.includes("--dry-run");
	if (mode !== "anchor" && mode !== "verify" && mode !== "prune" && mode !== "breaks") {
		console.error("usage: audit-custody.ts anchor | verify | prune [--dry-run] | breaks");
		process.exit(2);
	}
	const auditPath = process.env.SUBSTRATE_AUDIT_PATH ?? "/var/lib/substrate/mcp-audit.jsonl";
	const rawKeep = process.env.SUBSTRATE_AUDIT_RETENTION_SEGMENTS?.trim() ?? "";
	// A plain positive integer only, as documented: `Number` would also take `0x10` or `1e1`.
	const keep = rawKeep === "" ? 8 : /^[1-9]\d*$/.test(rawKeep) ? Number(rawKeep) : Number.NaN;
	const store = databendAnchorStore(process.env);
	const log = (line: string): void => console.log(line);
	try {
		if (mode === "breaks") {
			console.log(JSON.stringify(await candidateBreaks(auditPath), null, "\t"));
		} else if (mode === "anchor") {
			const written = await anchorChain(auditPath, store, log);
			console.log(`audit custody: anchored ${written} new head(s)/tip(s)`);
		} else if (mode === "verify") {
			const failures = await verifyChain(auditPath, store);
			if (failures.length > 0) {
				for (const failure of failures) console.error(`audit custody: ${failure}`);
				process.exit(1);
			}
			console.log("audit custody: chain verified against its off-plane anchors");
		} else {
			if (!Number.isInteger(keep) || keep <= 0) {
				console.error(`audit custody: SUBSTRATE_AUDIT_RETENTION_SEGMENTS must be a positive integer, got ${JSON.stringify(rawKeep)}; refusing to prune`);
				process.exit(2);
			}
			const pruned = await pruneSegments(auditPath, store, keep, dryRun, log);
			console.log(`audit custody: ${dryRun ? "would prune" : "pruned"} ${pruned} segment(s)`);
		}
	} catch (error) {
		console.error(`audit custody failed: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	}
}
