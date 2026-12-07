/**
 * The corpus backfill census (Phase 92, Wave 2): re-ingests the live `.planning` corpus with
 * provenance and publishes per-project counts (`verified`/`legacy`/`drifted`, counts only).
 *
 * Fixture-safe by construction: the only reader of real projects is the injected `CensusFileSystem`
 * (read-only directory walk + file reads), and the only writer is an inline scratch manifest + plane
 * (in-memory maps). It never touches the production index, the ledger or any real plane: there is no
 * SQL, no fetch and no emit-to-ledger here — events are captured in memory for the counts. No existing
 * ingest entry or script surface fits: ingest is reachable only via the service routes (`POST
 * /corpus/ingest`, the `corpus_ingest` tool) and tests, neither of which walks a live checkout or
 * reports counts-only tallies to stdout/a file, so this module is the entry surface.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { CORPUS_PROTOCOL, type CorpusDocument } from "@substrate/corpus";
import type { EventInput } from "../types.ts";
import type { BulkDocumentOutcome, BulkTextDocument, LightragBulkPlane, PlaneListing } from "../planes/lightrag-bulk.ts";
import {
	canonicalProjectionBody,
	driftedFilesFor,
	ingestCorpus,
	parseProjectionHeader,
	projectionDriftFindings,
	type CorpusIngestSettings,
} from "./ingest.ts";
import type { ActiveLeaves, ActiveRows, CorpusStatusSummary, CorpusStore, ManifestRow, MarkedProvenance, MarkedYield, RecordedDocument, RefreshedMetadata } from "./store.ts";

/** One live project the census reads: its repo id and its checkout directory. Read-only: the runner never writes under `dir`. */
export interface CensusProject {
	repo: string;
	dir: string;
}

/** Per-project file counts. `files` is every discovered markdown file; the three classes are exclusive and sum to it. Unreadable, oversize and refused files are never judged, so they count as `legacy`. */
export interface CensusProjectCounts {
	files: number;
	verified: number;
	legacy: number;
	drifted: number;
	/** True when the directory walk hit the file cap and later files went uncounted. */
	truncated?: boolean | undefined;
}

/** The census answer: per-project counts keyed by repo id, plus the summed totals. Counts only: no paths, no content, no hashes. */
export interface CensusReport {
	projects: Record<string, CensusProjectCounts>;
	totals: CensusProjectCounts;
}

/** The most markdown files one project contributes; the walk stops there and marks the project truncated. */
export const CENSUS_MAX_FILES_PER_PROJECT = 20_000;

/** Bodies over this size are not built into documents (the ingest would refuse them as `too-large`); they count as `legacy`. */
export const CENSUS_MAX_BODY_BYTES = 1_000_000;

/** The read-only surface the census needs over a live checkout. No writes exist, so a fake cannot leak into production by construction. */
export interface CensusFileSystem {
	/** Absolute markdown file paths under `dir`, recursive. */
	walkMarkdown(dir: string): Promise<string[]>;
	/** The UTF-8 text of one absolute path. */
	readFile(path: string): Promise<string>;
}

/** The default filesystem adapter: recursive walk, markdown files only, directory symlinks not followed. */
export function nodeCensusFileSystem(): CensusFileSystem {
	async function walk(dir: string, capped: string[]): Promise<string[]> {
		const entries = await readdir(dir, { withFileTypes: true });
		for (const entry of [...entries].sort((left, right) => (left.name < right.name ? -1 : 1))) {
			if (capped.length >= CENSUS_MAX_FILES_PER_PROJECT) return capped;
			const full = join(dir, entry.name);
			if (entry.isSymbolicLink()) continue;
			if (entry.isDirectory()) await walk(full, capped);
			else if (entry.isFile() && entry.name.endsWith(".md")) capped.push(full);
		}
		return capped;
	}
	return {
		walkMarkdown: (dir: string) => walk(dir, []),
		readFile: (path: string) => readFile(path, "utf8"),
	};
}

/** An in-memory manifest: the census's scratch store. No SQL, no pool, nothing production can read. */
class ScratchStore implements CorpusStore {
	private readonly rows = new Map<string, ManifestRow>();
	private seq = 0;

	private key(repo: string, path: string): string {
		return `${repo}\n${path}`;
	}

	async rowsForRepos(repos: readonly string[]): Promise<ManifestRow[]> {
		return [...this.rows.values()].filter((row) => repos.includes(row.repo));
	}

	async rowFor(repo: string, path: string): Promise<ManifestRow | null> {
		return this.rows.get(this.key(repo, path)) ?? null;
	}

	async recordIngested(row: RecordedDocument): Promise<void> {
		this.seq += 1;
		this.rows.set(this.key(row.repo, row.path), {
			...row,
			commit: row.commit ?? null,
			supersededBy: row.supersededBy ?? null,
			state: "active",
			manifestSeq: this.seq,
			ingestedAt: new Date(0).toISOString(),
			yieldState: null,
			yieldReason: null,
			yieldAuditedAt: null,
		});
	}

	async refreshMetadata(row: RefreshedMetadata): Promise<boolean> {
		const held = this.rows.get(this.key(row.repo, row.path));
		if (held === undefined || held.state !== "active" || held.sha256 !== row.sha256) return false;
		this.seq += 1;
		this.rows.set(this.key(row.repo, row.path), { ...held, kind: row.kind, tier: row.tier, source: row.source, commit: row.commit ?? null, supersededBy: row.supersededBy ?? null, manifestSeq: this.seq });
		return true;
	}

	async markTombstoned(repo: string, path: string): Promise<boolean> {
		const held = this.rows.get(this.key(repo, path));
		if (held === undefined || held.state !== "active") return false;
		this.seq += 1;
		this.rows.set(this.key(repo, path), { ...held, state: "tombstoned", manifestSeq: this.seq });
		return true;
	}
	// The census asserts on the drift graph and the request note, never on a sidecar: accept the mark
	// so the wiring's commit point runs, without storing anything a scratch reader could see.
	async markProvenance(_row: MarkedProvenance): Promise<boolean> {
		return true;
	}

	// The census never audits extraction either: accept the yield mark on the same terms.
	async markYield(_row: MarkedYield): Promise<boolean> {
		return true;
	}

	async activeReferences(documentId: string): Promise<number> {
		return [...this.rows.values()].filter((row) => row.state === "active" && row.documentId === documentId).length;
	}

	private active(): ManifestRow[] {
		return [...this.rows.values()]
			.filter((row) => row.state === "active")
			.sort((left, right) => (left.repo === right.repo ? (left.path < right.path ? -1 : 1) : left.repo < right.repo ? -1 : 1));
	}

	async activeRows(limit: number): Promise<ActiveRows> {
		const rows = this.active();
		return { rows: rows.slice(0, limit), truncated: rows.length > limit };
	}

	async activeLeaves(limit: number): Promise<ActiveLeaves> {
		const leaves = this.active().map(({ repo, path, sha256 }) => ({ repo, path, sha256 }));
		return { manifestVersion: this.seq, leaves: leaves.slice(0, limit), truncated: leaves.length > limit };
	}

	async status(): Promise<CorpusStatusSummary> {
		const rows = [...this.rows.values()];
		const active = rows.filter((row) => row.state === "active").length;
		return { total: rows.length, active, tombstoned: rows.length - active, quarantined: rows.filter((row) => row.state === "active" && row.yieldState === "quarantined").length, byRepo: [], byKind: [], byTier: [], lastIngestAt: null, newestChangeAt: null, manifestVersion: this.seq };
	}

	async newestIngestAt(): Promise<string | null> {
		return null;
	}

	async manifestVersion(): Promise<number> {
		return this.seq;
	}
}

/** An in-memory plane: keyed by document name, ids derived from the name hash. Nothing leaves the process. */
class ScratchPlane implements LightragBulkPlane {
	private readonly documents = new Map<string, { id: string; text: string }>();

	async insertBatch(docs: readonly BulkTextDocument[]): Promise<BulkDocumentOutcome[]> {
		return docs.map((doc): BulkDocumentOutcome => {
			const held = this.documents.get(doc.name);
			if (held !== undefined) return { name: doc.name, status: "failed", reason: "conflict" };
			const same = [...this.documents.values()].find((other) => other.text === doc.text);
			if (same !== undefined) {
				this.documents.set(doc.name, same);
				return { name: doc.name, status: "ingested", documentId: same.id, reason: "duplicate-content" };
			}
			const id = `census:${createHash("sha256").update(doc.name, "utf8").digest("hex").slice(0, 16)}`;
			this.documents.set(doc.name, { id, text: doc.text });
			return { name: doc.name, status: "ingested", documentId: id };
		});
	}

	async deleteDocuments(ids: readonly string[]): Promise<{ deleted: string[]; failed: Array<{ id: string; reason: string }> }> {
		const deleted: string[] = [];
		for (const id of ids) {
			for (const [name, held] of [...this.documents]) if (held.id === id) this.documents.delete(name);
			deleted.push(id);
		}
		return { deleted, failed: [] };
	}

	async listDocuments(): Promise<PlaneListing> {
		return { ok: true, documents: [...this.documents.entries()].map(([name, held]) => ({ id: held.id, name })), otherDocumentIds: [], truncated: false };
	}

	async lookupDocument(id: string): Promise<"present" | "absent" | "unknown"> {
		return [...this.documents.values()].some((held) => held.id === id) ? "present" : "absent";
	}
}

const CENSUS_SETTINGS: CorpusIngestSettings = { concurrency: 4, batchDocs: 50, batchBytes: 1_000_000 };

/**
 * Re-ingests the live projects with provenance and tallies per-project classes. Each project runs one
 * ingest request against scratch stores; per-file classes come from the same pure decision the wiring
 * uses (`parseProjectionHeader` + `projectionDriftFindings` with no prior version, so only the checksum
 * dimension judges). Read-only against live checkouts; writes land only in the scratch stores.
 */
export async function runCorpusCensus(projects: readonly CensusProject[], fs: CensusFileSystem = nodeCensusFileSystem()): Promise<CensusReport> {
	const report: CensusReport = { projects: {}, totals: { files: 0, verified: 0, legacy: 0, drifted: 0 } };
	for (const project of projects) {
		report.projects[project.repo] = await censusProject(project, fs);
	}
	for (const counts of Object.values(report.projects)) {
		report.totals.files += counts.files;
		report.totals.verified += counts.verified;
		report.totals.legacy += counts.legacy;
		report.totals.drifted += counts.drifted;
		if (counts.truncated === true) report.totals.truncated = true;
	}
	return report;
}

async function censusProject(project: CensusProject, fs: CensusFileSystem): Promise<CensusProjectCounts> {
	const counts: CensusProjectCounts = { files: 0, verified: 0, legacy: 0, drifted: 0 };
	let paths: string[];
	try {
		paths = await fs.walkMarkdown(project.dir);
	} catch {
		return counts;
	}
	if (paths.length > CENSUS_MAX_FILES_PER_PROJECT) {
		paths = paths.slice(0, CENSUS_MAX_FILES_PER_PROJECT);
		counts.truncated = true;
	}
	const documents: CorpusDocument[] = [];
	const classes = new Map<string, "verified" | "legacy" | "drifted">();
	for (const full of paths) {
		const rel = relative(project.dir, full).split(sep).join("/");
		let body: string;
		try {
			body = await fs.readFile(full);
		} catch {
			// Unreadable is never judged: it counts as legacy, so every discovered file lands in exactly one class.
			counts.files += 1;
			counts.legacy += 1;
			continue;
		}
		counts.files += 1;
		if (body.trim().length === 0 || Buffer.byteLength(body, "utf8") > CENSUS_MAX_BODY_BYTES) {
			// Never judged (empty or oversize): legacy by definition, never sent.
			counts.legacy += 1;
			continue;
		}
		const provenance = parseProjectionHeader(body);
		const findings = projectionDriftFindings({
			repo: project.repo,
			path: rel,
			canonical: canonicalProjectionBody(body),
			claim: provenance.checksum,
			observedSeq: provenance.seq,
			priorSeq: null,
		});
		const klass = findings.length > 0 ? "drifted" : provenance.verdict === "verified" ? "verified" : "legacy";
		counts[klass] += 1;
		classes.set(`${project.repo}\n${rel}`, klass);
		documents.push({
			repo: project.repo,
			path: rel,
			kind: "doc",
			tier: 1,
			sha256: createHash("sha256").update(body, "utf8").digest("hex"),
			bytes: Buffer.byteLength(body, "utf8"),
			source: "fs",
			body,
		});
	}
	// The true re-ingest: the same documents through the wiring, against scratch stores only. Its drift
	// graph must agree with the pure tally above; a mismatch is a wiring bug, never a census adjustment.
	const events: EventInput[] = [];
	await ingestCorpus(
		{ store: new ScratchStore(), plane: new ScratchPlane(), settings: CENSUS_SETTINGS, surface: "claude-code", sessionId: "census", emit: async (event) => void events.push(event) },
		{ protocol: CORPUS_PROTOCOL, documents, tombstones: [] },
	);
	const drifted = driftedFilesFor(documents.map((document) => ({ repo: document.repo, path: document.path })));
	const driftedKeys = new Set(drifted.map((entry) => `${entry.ids.repo}\n${entry.ids.path}`));
	for (const [key, klass] of classes) {
		const graphed = driftedKeys.has(key);
		if ((klass === "drifted") !== graphed) throw new Error(`census drift disagreement for ${key}`);
	}
	const note = events.find((event) => event.kind === "note");
	if (note !== undefined) {
		const payload = note.payload as { drifted?: unknown };
		if (payload.drifted !== drifted.length) throw new Error("census drift note disagreement");
	}
	return counts;
}

/**
 * Renders the report as counts-only lines, one per project plus the total. No paths, no content, no
 * hashes: safe to print to stdout or to store beside the SUMMARY.
 */
export function formatCensusSummary(report: CensusReport): string {
	const lines = Object.entries(report.projects)
		.sort(([left], [right]) => (left < right ? -1 : 1))
		.map(([repo, counts]) => `${repo} files=${counts.files} verified=${counts.verified} legacy=${counts.legacy} drifted=${counts.drifted}${counts.truncated === true ? " truncated=yes" : ""}`);
	lines.push(`TOTAL files=${report.totals.files} verified=${report.totals.verified} legacy=${report.totals.legacy} drifted=${report.totals.drifted}`);
	return `${lines.join("\n")}\n`;
}
