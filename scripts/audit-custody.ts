/**
 * Audit chain custody (FR-24a): rotation is the audit log's own (SUBSTRATE_AUDIT_ROLLOVER_BYTES);
 * this script is the custody half — it anchors chain heads off-plane and enforces segment retention
 * behind those anchors.
 *
 * Modes:
 *   anchor   Record the chain head (the checkpoint's seq + hash) and every closed segment's tip
 *            (its last record's seq + hash) in Databend `substrate_audit.audit_anchors`. Custody no
 *            longer rests on the one mutable directory: a head or a tip can be checked against a
 *            store the audit writer cannot rewrite.
 *   verify   Verify the on-disk chain end to end (the audit package's own verdict, anchored to the
 *            checkpoint) and check the head and every closed segment's tip against their anchors.
 *            Once prune has removed the oldest segments the retained chain opens mid-history: the
 *            genesis rule is then replaced by the pruned boundary — the oldest retained segment must
 *            open at its named first seq and chain `prev` to the anchored tip of the seq before it.
 *   prune    Retention: keep the newest SUBSTRATE_AUDIT_RETENTION_SEGMENTS (default 8) closed
 *            segments. An older segment is deleted only after its tip matches its name, the tip is
 *            anchored and the anchor read back, and the next segment's first record is confirmed to
 *            chain `prev` to that tip hash — the anchored tip is the link the retained chain hangs
 *            from, and verify checks exactly that link. `--dry-run` reports, never deletes.
 *
 * Environment: SUBSTRATE_AUDIT_PATH (default /var/lib/substrate/mcp-audit.jsonl),
 * DATABEND_URL (default http://127.0.0.1:18000), DATABEND_USER, DATABEND_PASSWORD.
 * Exit codes: 0 ok, 1 verification or custody failure, 2 usage.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type AuditRecord, ChainWalker } from "../packages/audit/src/record.ts";
import { verifyAuditSegments, walkAuditFiles } from "../packages/audit/src/log.ts";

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

/** The last complete record's (seq, hash) of a chain file, read from its tail. */
export function readTip(path: string): ChainTip {
	const size = statSync(path).size;
	const window = Math.min(size, 1 << 20);
	const fd = openSync(path, "r");
	try {
		const buffer = Buffer.alloc(window);
		readSync(fd, buffer, 0, window, size - window);
		const lines = buffer.toString("utf8").split("\n").filter((line) => line.trim().length > 0);
		const last = lines.at(-1);
		if (!last) throw new Error(`${path}: no record lines`);
		const record = parseRecord(last);
		if (typeof record.seq !== "number" || typeof record.hash !== "string") throw new Error(`${path}: last record has no seq/hash`);
		return { seq: record.seq, hash: record.hash };
	} finally {
		closeSync(fd);
	}
}

/** The first complete record's (seq, prev) of a chain file, read from its head. */
export function readHead(path: string): { seq: number; prev: string | null } {
	const size = statSync(path).size;
	const window = Math.min(size, 1 << 20);
	const fd = openSync(path, "r");
	try {
		const buffer = Buffer.alloc(window);
		readSync(fd, buffer, 0, window, 0);
		const first = buffer
			.toString("utf8")
			.split("\n")
			.find((line) => line.trim().length > 0);
		if (!first) throw new Error(`${path}: no record lines`);
		const record = parseRecord(first);
		if (typeof record.seq !== "number" || (record.prev !== null && typeof record.prev !== "string")) {
			throw new Error(`${path}: first record has no seq/prev`);
		}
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
	};
}

/** Anchor the head and every segment tip that is not already anchored with the same hash. */
export async function anchorChain(auditPath: string, store: AnchorStore, log: (line: string) => void): Promise<number> {
	await store.ensureSchema();
	let written = 0;
	const head = readCheckpoint(auditPath);
	if ((await store.anchorFor(head.seq)) !== head.hash) {
		await store.putAnchor(head, "active");
		written += 1;
		log(`anchored head seq ${head.seq}`);
	}
	for (const segment of listSegments(auditPath)) {
		const tip = readTip(segment.path);
		if (tip.seq !== segment.lastSeq) throw new Error(`${segment.name}: tip seq ${tip.seq} != name last seq ${segment.lastSeq}`);
		if ((await store.anchorFor(tip.seq)) !== tip.hash) {
			await store.putAnchor(tip, segment.name);
			written += 1;
			log(`anchored segment ${segment.name} tip seq ${tip.seq}`);
		}
	}
	return written;
}

/** The record at `seq`, read from the one chain file whose seq range holds it; null when none does. */
export function readRecordAt(auditPath: string, seq: number): ChainTip | null {
	const file = listSegments(auditPath).find((segment) => segment.firstSeq <= seq && seq <= segment.lastSeq)?.path ?? auditPath;
	if (!existsSync(file)) return null;
	for (const line of readFileSync(file, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			const record = parseRecord(line);
			if (record.seq === seq) return typeof record.hash === "string" ? { seq, hash: record.hash } : null;
		} catch {
			// A torn line is the walker's finding to report, not this lookup's.
		}
	}
	return null;
}

/**
 * The chain verdict once retention has pruned its prefix. The same walk as the audit package's, with
 * the genesis rule off because the retained chain opens at the oldest kept segment — and that rule
 * replaced by the boundary it stands for: the first retained record must be the oldest segment's
 * named first seq and chain `prev` to the anchored tip of the pruned seq before it.
 */
async function verifyPrunedChain(auditPath: string, oldest: SegmentInfo, store: AnchorStore): Promise<string[]> {
	const failures: string[] = [];
	const checkpoint = readCheckpoint(auditPath);
	let walker = new ChainWalker({ genesis: false });
	let first = null as AuditRecord | null;
	let rewritten = false;
	const walked = await walkAuditFiles(auditPath, () => {
		walker = new ChainWalker({ genesis: false });
		first = null;
		rewritten = false;
		return {
			walker,
			onRecord: (record) => {
				first ??= record;
				if (record.seq === checkpoint.seq && record.hash !== checkpoint.hash) rewritten = true;
			},
		};
	});
	const verdict = walker.verdict();
	if (!verdict.ok) failures.push(`chain verdict not ok (${verdict.reason}${verdict.brokenAt >= 0 ? `, broken at seq ${verdict.brokenAt}` : ""})`);
	if (walked.unparseable > 0) failures.push(`${walked.unparseable} line(s) could not be parsed`);
	if ((walked.lastSeq ?? 0) < checkpoint.seq) failures.push(`missing history: checkpoint seq ${checkpoint.seq}, chain ends at seq ${walked.lastSeq ?? 0}`);
	if (rewritten) failures.push(`the record at checkpoint seq ${checkpoint.seq} is not the checkpointed one`);
	if (first === null || first.seq !== oldest.firstSeq) {
		failures.push(`retained chain does not open at ${oldest.name}'s first seq ${oldest.firstSeq}`);
	} else {
		const boundary = await store.anchorFor(first.seq - 1);
		if (boundary === null) failures.push(`pruned boundary: no anchor for seq ${first.seq - 1} before ${oldest.name}`);
		else if (first.prev !== boundary) failures.push(`pruned boundary: ${oldest.name} first prev differs from the anchored tip at seq ${first.seq - 1}`);
	}
	return failures;
}

/** Verify the on-disk chain and every anchor it should have. Returns the list of failures (empty = verified). */
export async function verifyChain(auditPath: string, store: AnchorStore): Promise<string[]> {
	const segments = listSegments(auditPath);
	const oldest = segments[0];
	const failures: string[] = [];
	if (oldest !== undefined && oldest.firstSeq > 1) {
		failures.push(...(await verifyPrunedChain(auditPath, oldest, store)));
	} else {
		const report = await verifyAuditSegments(auditPath);
		if (!report.ok) failures.push(`chain verdict not ok (${report.reason ?? "no reason given"}${report.brokenAt !== undefined ? `, broken at seq ${report.brokenAt}` : ""})`);
	}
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
 * Prune the segments retention leaves behind. Each is deleted only after its tip matches its name's
 * last seq, its tip anchor is present and reads back with that hash, and the next segment's first
 * record chains `prev` to it; anything else refuses and deletes nothing further.
 */
export async function pruneSegments(
	auditPath: string,
	store: AnchorStore,
	keep: number,
	dryRun: boolean,
	log: (line: string) => void,
): Promise<number> {
	const segments = listSegments(auditPath);
	const prunable = prunableSegments(segments, keep);
	let pruned = 0;
	for (const [index, segment] of prunable.entries()) {
		const tip = readTip(segment.path);
		if (tip.seq !== segment.lastSeq) throw new Error(`${segment.name}: tip seq ${tip.seq} != name last seq ${segment.lastSeq}; refusing to prune`);
		// Retention keeps at least one segment, so every prunable segment has a successor.
		const successor = segments[index + 1];
		if (successor === undefined) throw new Error(`${segment.name}: no successor segment; refusing to prune`);
		const head = readHead(successor.path);
		if (head.seq !== tip.seq + 1 || head.prev !== tip.hash) {
			throw new Error(`${segment.name}: ${successor.name} does not chain to its tip seq ${tip.seq}; refusing to prune`);
		}
		if ((await store.anchorFor(tip.seq)) !== tip.hash) {
			await store.putAnchor(tip, segment.name);
			if ((await store.anchorFor(tip.seq)) !== tip.hash) throw new Error(`${segment.name}: tip anchor did not read back; refusing to prune`);
			log(`anchored segment ${segment.name} tip seq ${tip.seq} before pruning`);
		}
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
	if (mode !== "anchor" && mode !== "verify" && mode !== "prune") {
		console.error("usage: audit-custody.ts anchor | verify | prune [--dry-run]");
		process.exit(2);
	}
	const auditPath = process.env.SUBSTRATE_AUDIT_PATH ?? "/var/lib/substrate/mcp-audit.jsonl";
	const retention = process.env.SUBSTRATE_AUDIT_RETENTION_SEGMENTS ?? "8";
	const keep = /^[1-9]\d*$/.test(retention) ? Number(retention) : Number.NaN;
	if (mode === "prune" && !Number.isSafeInteger(keep)) {
		console.error(`audit custody: SUBSTRATE_AUDIT_RETENTION_SEGMENTS must be a positive integer, got ${JSON.stringify(retention)}`);
		process.exit(2);
	}
	const store = databendAnchorStore(process.env);
	const log = (line: string): void => console.log(line);
	try {
		if (mode === "anchor") {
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
			const pruned = await pruneSegments(auditPath, store, keep, dryRun, log);
			console.log(`audit custody: ${dryRun ? "would prune" : "pruned"} ${pruned} segment(s)`);
		}
	} catch (error) {
		console.error(`audit custody failed: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	}
}
