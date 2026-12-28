/**
 * The Stack Release Train (FSM Program SB-6, SPE-45225): closeout-hash
 * intake in the format Ultrathink's UT-8 declares, the joint Merkle
 * construction that joins the projects' closeouts with the hourly root,
 * and the per-project inclusion proofs, served as citations.
 *
 * The format is the contributing project's, verbatim (`train-proof.ts`
 * in claude-ultrathink): a closeout record is `{ project, milestone,
 * treeHash, ciVerdictHash }` — field names exactly as UT-8 declares
 * them, never renamed to this repo's snake_case habits, because the
 * closeout hash is sha256 over the record's canonical JSON and a
 * renamed field is a different hash. Intake recomputes the hash and
 * refuses a presented hash that does not recompute.
 *
 * The joint tree is the TRAIN convention, not the ledger's: the
 * ledger's Merkle code (`@substrate/ledger`) is RFC 6962 with domain
 * prefixes, over event leaves; UT-8's citation verifier walks sha256
 * over the raw byte concatenation of hash pairs, by position parity,
 * with no prefixes. Citations served here must verify under UT-8's
 * `verifyInclusionProof`, so the joint tree is built with UT-8's
 * convention. Leaves are declared: the closeout hashes sorted by
 * (project, milestone) ascending, the hourly root last; odd levels
 * duplicate the last leaf (the convention under which the parity
 * walk verifies at every position); a one-leaf tree's root is the
 * leaf itself.
 *
 * A closeout is immutable once taken in: the same (project,
 * milestone) with the same hash is an idempotent re-intake; with a
 * different hash it is refused — a re-shipped milestone is filed
 * under a new milestone name, never a rewritten closeout. A run is
 * likewise a construction over a named closeout set: rebuilding is
 * a new run, never an edit.
 *
 * The submit leg stays gated: a run carries the anchor record that
 * WOULD be submitted via the existing anchor path (memo-only, roots
 * only) and `submitted: false`, always. Nothing here signs, submits,
 * or reads a key; the first real submit is the owner's authorization
 * (SPE-45268, filed as an HTIL item at this phase's close).
 *
 * Storage (ADR 0004, plain Postgres): two index tables created by
 * `index-migrations.ts` migration steps 61–62, Postgres + InMemory drivers
 * behind one facade on the SB-1 registry pattern, a redaction scan on
 * writes, and registration records through the injected emitter
 * (payload actions `loop.train.intake` / `loop.train.run` on the
 * existing `note` kind — a new concept is a new action value, never
 * a new kind). Intake and run-building are operator-run
 * (`train-run.ts`); the served surface is the `train_citation` read.
 */
import { SQL } from "bun";
import { createHash } from "node:crypto";
import { scanWorkbook } from "./loop-workbook-registry.ts";

/** The `payload.action` a train intake maps onto (kind `note`). No new event kind is added. */
export const TRAIN_INTAKE_ACTION = "loop.train.intake";
/** The `payload.action` a train run construction maps onto (kind `note`). */
export const TRAIN_RUN_ACTION = "loop.train.run";
/** Where a verifier reads the joint root and a citation: this surface, named in every citation. */
export const TRAIN_VERIFICATION_ENTRY_POINT = "train_citation";

const DIGEST_RE = /^[0-9a-f]{64}$/;
const TEXT_ENCODER = new TextEncoder();

/** Canonical JSON: object keys sorted at every depth (UT-8's discipline, as in the HTIL bus). */
export function canonicalJson(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
	if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
	const record = value as Record<string, unknown>;
	const keys = Object.keys(record).sort();
	return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

function sha256Hex(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function isHash(value: string): boolean {
	return DIGEST_RE.test(value);
}

/**
 * One project's closeout record, field for field as UT-8's
 * `CloseoutRecord` declares it. The hashed shape — never rename a field.
 */
export interface TrainCloseoutRecord {
	project: string;
	milestone: string;
	/** The git tree hash of the shipped state the closeout covers. */
	treeHash: string;
	/** Digest over the closeout's CI receipts (UT-8's `ciVerdictHashOf`). */
	ciVerdictHash: string;
}

/** The closeout hash of a record: sha256 over its canonical JSON (UT-8's `closeoutHashOf`). */
export function closeoutHashOf(record: TrainCloseoutRecord): string {
	return sha256Hex(canonicalJson(record));
}

/** A closeout as stored: the record, its recomputed hash, and when the intake took it in. */
export interface TrainCloseoutRow {
	project: string;
	milestone: string;
	tree_hash: string;
	ci_verdict_hash: string;
	closeout_hash: string;
	record: TrainCloseoutRecord;
	created_at: string;
}

/** One leaf of a train run: a project's closeout, or the hourly root that closes the leaf list. */
export interface TrainLeaf {
	kind: "closeout" | "hourly-root";
	project: string | null;
	milestone: string | null;
	hash: string;
}

/** The record that WOULD be anchored for a run via the existing memo + heads path: roots only, never content. */
export interface TrainAnchorRecord {
	run_id: string;
	joint_root: string;
	hourly_root: string;
	leaf_count: number;
	/** Always false in this phase: the first submit is the owner's authorization (SPE-45268). */
	submitted: false;
}

/** One constructed run: the declared leaves, their joint root, and the anchor record it produced. */
export interface TrainRunRow {
	run_id: string;
	hourly_root: string;
	joint_root: string;
	leaves: TrainLeaf[];
	anchor_record: TrainAnchorRecord;
	created_at: string;
}

/**
 * One project's citation in a joint root, in UT-8's `TrainCitation`
 * shape exactly (the consumer's verifier reads these field names).
 */
export interface TrainCitation {
	jointRoot: string;
	/** Zero-based leaf position of this project's closeout hash in the joint tree. */
	position: number;
	/** Sibling hashes from the leaf level up to just below the root, in walk order. */
	inclusionProof: string[];
	/** Where a verifier reads the joint root and this proof: this surface, named not fetched. */
	verificationEntryPoint: string;
}

/** The typed refusals a train operation can produce. Callers branch on `rule`, not prose. */
export type TrainRule = "bad_request" | "digest_mismatch" | "not_found" | "immutable" | "redaction_refused" | "io";

/** A train refusal. `rule` names what happened; the message says what to do. Never carries stored content. */
export class TrainError extends Error {
	readonly rule: TrainRule;
	constructor(rule: TrainRule, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "TrainError";
		this.rule = rule;
	}
}

function hashPair(left: string, right: string): string {
	const bytes = Buffer.concat([Buffer.from(left, "hex"), Buffer.from(right, "hex")]);
	return createHash("sha256").update(bytes).digest("hex");
}

/** One Merkle level up: adjacent pairs hashed, a trailing odd leaf paired with itself. */
function levelUp(level: string[]): string[] {
	const next: string[] = [];
	for (let i = 0; i < level.length; i += 2) {
		next.push(hashPair(level[i] as string, level[i + 1] ?? (level[i] as string)));
	}
	return next;
}

/**
 * The joint root over an ordered leaf list, in the train convention.
 * A one-leaf tree's root is the leaf itself (UT-8's verifier accepts
 * position 0 with an empty path against it).
 */
export function jointRootOf(leaves: readonly string[]): string {
	if (leaves.length === 0) throw new TrainError("bad_request", "a joint root needs at least one leaf");
	let level = [...leaves];
	while (level.length > 1) level = levelUp(level);
	return level[0] as string;
}

/** The inclusion path for one leaf position: sibling hashes from the leaf level up, in walk order. */
export function inclusionProofOf(leaves: readonly string[], position: number): string[] {
	if (!Number.isInteger(position) || position < 0 || position >= leaves.length) {
		throw new TrainError("bad_request", `position ${position} is outside the leaf list of ${leaves.length}`);
	}
	const proof: string[] = [];
	let level = [...leaves];
	let at = position;
	while (level.length > 1) {
		const sibling = at % 2 === 0 ? (level[at + 1] ?? (level[at] as string)) : (level[at - 1] as string);
		proof.push(sibling);
		level = levelUp(level);
		at = Math.floor(at / 2);
	}
	return proof;
}

export type TrainInclusionOutcome = { ok: true } | { ok: false; reason: string };

/**
 * Verify a citation the way UT-8's `verifyInclusionProof` does — the
 * same walk, the same refusal reasons — so a citation served here is
 * checked by the consumer's algorithm, not by trust in this module.
 */
export function verifyTrainCitation(closeoutHash: string, citation: TrainCitation): TrainInclusionOutcome {
	if (!isHash(closeoutHash)) return { ok: false, reason: "the closeout hash is not a sha256 hash" };
	if (!isHash(citation.jointRoot)) return { ok: false, reason: "the joint root is not a sha256 hash" };
	if (!Number.isInteger(citation.position) || citation.position < 0) {
		return { ok: false, reason: "the citation position is not a non-negative integer" };
	}
	let current = closeoutHash;
	let position = citation.position;
	for (const sibling of citation.inclusionProof) {
		if (!isHash(sibling)) return { ok: false, reason: "an inclusion proof step is not a sha256 hash" };
		current = position % 2 === 0 ? hashPair(current, sibling) : hashPair(sibling, current);
		position = Math.floor(position / 2);
	}
	if (current !== citation.jointRoot) {
		return {
			ok: false,
			reason: `the inclusion path from the closeout hash reaches ${current}, not the cited joint root ${citation.jointRoot}`,
		};
	}
	return { ok: true };
}

/**
 * What the train persists through. Inserts report whether they
 * inserted (`false` = the row already exists under its key); the
 * facade owns every rule above the storage. Drivers copy rows on
 * the way in and out so stored state cannot mutate underneath.
 */
export interface TrainDriver {
	insertCloseout(row: TrainCloseoutRow): Promise<boolean>;
	getCloseout(project: string, milestone: string): Promise<TrainCloseoutRow | null>;
	listCloseouts(): Promise<TrainCloseoutRow[]>;
	insertRun(row: TrainRunRow): Promise<boolean>;
	getRun(runId: string): Promise<TrainRunRow | null>;
	listRuns(): Promise<TrainRunRow[]>;
}

const cloneCloseout = (row: TrainCloseoutRow): TrainCloseoutRow => ({ ...row, record: { ...row.record } });
const cloneRun = (row: TrainRunRow): TrainRunRow => ({
	...row,
	leaves: row.leaves.map((leaf) => ({ ...leaf })),
	anchor_record: { ...row.anchor_record },
});

const closeoutKey = (project: string, milestone: string): string => `${project}\u0000${milestone}`;

/** The always-available in-memory driver: same contract, no database. */
export class InMemoryTrainDriver implements TrainDriver {
	readonly #closeouts = new Map<string, TrainCloseoutRow>();
	readonly #runs = new Map<string, TrainRunRow>();

	async insertCloseout(row: TrainCloseoutRow): Promise<boolean> {
		const key = closeoutKey(row.project, row.milestone);
		if (this.#closeouts.has(key)) return false;
		this.#closeouts.set(key, cloneCloseout(row));
		return true;
	}

	async getCloseout(project: string, milestone: string): Promise<TrainCloseoutRow | null> {
		const row = this.#closeouts.get(closeoutKey(project, milestone));
		return row === undefined ? null : cloneCloseout(row);
	}

	async listCloseouts(): Promise<TrainCloseoutRow[]> {
		return [...this.#closeouts.values()]
			.sort((a, b) => (a.project < b.project ? -1 : a.project > b.project ? 1 : a.milestone < b.milestone ? -1 : a.milestone > b.milestone ? 1 : 0))
			.map(cloneCloseout);
	}

	async insertRun(row: TrainRunRow): Promise<boolean> {
		if (this.#runs.has(row.run_id)) return false;
		this.#runs.set(row.run_id, cloneRun(row));
		return true;
	}

	async getRun(runId: string): Promise<TrainRunRow | null> {
		const row = this.#runs.get(runId);
		return row === undefined ? null : cloneRun(row);
	}

	async listRuns(): Promise<TrainRunRow[]> {
		return [...this.#runs.values()]
			.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.run_id < b.run_id ? -1 : 1))
			.map(cloneRun);
	}
}

type SqlRow = Record<string, unknown>;

/** A jsonb column's value: Bun SQL may hand it back as raw JSON text; parse it when it does. */
function jsonValue<T>(value: unknown): T {
	return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

function closeoutFromSql(row: SqlRow): TrainCloseoutRow {
	return {
		project: row.project as string,
		milestone: row.milestone as string,
		tree_hash: row.tree_hash as string,
		ci_verdict_hash: row.ci_verdict_hash as string,
		closeout_hash: row.closeout_hash as string,
		record: jsonValue<TrainCloseoutRecord>(row.record),
		created_at: row.created_at as string,
	};
}

function runFromSql(row: SqlRow): TrainRunRow {
	return {
		run_id: row.run_id as string,
		hourly_root: row.hourly_root as string,
		joint_root: row.joint_root as string,
		leaves: jsonValue<TrainLeaf[]>(row.leaves),
		anchor_record: jsonValue<TrainAnchorRecord>(row.anchor_record),
		created_at: row.created_at as string,
	};
}

const CLOSEOUT_COLUMNS = `project, milestone, tree_hash, ci_verdict_hash, closeout_hash, record,
	to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at`;
const RUN_COLUMNS = `run_id, hourly_root, joint_root, leaves, anchor_record,
	to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at`;

/** The production driver over Bun SQL (migration steps 61–62 own the tables). */
export class PostgresTrainDriver implements TrainDriver {
	readonly #sql: SQL;

	constructor(sql: SQL) {
		this.#sql = sql;
	}

	/** A driver over its own connection to `url` (scripts and one-off tooling). */
	static fromUrl(url: string): PostgresTrainDriver {
		return new PostgresTrainDriver(new SQL(url));
	}

	async #query<T>(label: string, run: () => Promise<SqlRow[]>): Promise<T[]> {
		try {
			return (await run()) as T[];
		} catch (error) {
			throw new TrainError("io", `train: could not ${label}`, { cause: error });
		}
	}

	async insertCloseout(row: TrainCloseoutRow): Promise<boolean> {
		const rows = await this.#query<{ project: string }>("insert a closeout", () =>
			this.#sql.unsafe(
				`INSERT INTO train_closeouts (project, milestone, tree_hash, ci_verdict_hash, closeout_hash, record, created_at)
				 VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7) ON CONFLICT (project, milestone) DO NOTHING RETURNING project`,
				[row.project, row.milestone, row.tree_hash, row.ci_verdict_hash, row.closeout_hash, JSON.stringify(row.record), row.created_at],
			),
		);
		return rows.length > 0;
	}

	async getCloseout(project: string, milestone: string): Promise<TrainCloseoutRow | null> {
		const rows = await this.#query<SqlRow>("read a closeout", () =>
			this.#sql.unsafe(`SELECT ${CLOSEOUT_COLUMNS} FROM train_closeouts WHERE project = $1 AND milestone = $2`, [project, milestone]),
		);
		return rows.length === 0 ? null : closeoutFromSql(rows[0] as SqlRow);
	}

	async listCloseouts(): Promise<TrainCloseoutRow[]> {
		const rows = await this.#query<SqlRow>("list closeouts", () =>
			this.#sql.unsafe(`SELECT ${CLOSEOUT_COLUMNS} FROM train_closeouts ORDER BY project, milestone`),
		);
		return rows.map(closeoutFromSql);
	}

	async insertRun(row: TrainRunRow): Promise<boolean> {
		const rows = await this.#query<{ run_id: string }>("insert a train run", () =>
			this.#sql.unsafe(
				`INSERT INTO train_runs (run_id, hourly_root, joint_root, leaves, anchor_record, created_at)
				 VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6) ON CONFLICT (run_id) DO NOTHING RETURNING run_id`,
				[row.run_id, row.hourly_root, row.joint_root, JSON.stringify(row.leaves), JSON.stringify(row.anchor_record), row.created_at],
			),
		);
		return rows.length > 0;
	}

	async getRun(runId: string): Promise<TrainRunRow | null> {
		const rows = await this.#query<SqlRow>("read a train run", () =>
			this.#sql.unsafe(`SELECT ${RUN_COLUMNS} FROM train_runs WHERE run_id = $1`, [runId]),
		);
		return rows.length === 0 ? null : runFromSql(rows[0] as SqlRow);
	}

	async listRuns(): Promise<TrainRunRow[]> {
		const rows = await this.#query<SqlRow>("list train runs", () =>
			this.#sql.unsafe(`SELECT ${RUN_COLUMNS} FROM train_runs ORDER BY created_at, run_id`),
		);
		return rows.map(runFromSql);
	}
}

/**
 * One train record, as reported to the emitter. `payload` is the note
 * payload the service layer stores: `action` plus the artefact's
 * identity and digests only, never content.
 */
export interface TrainRecord {
	kind: "intake" | "run";
	/** A human reference, e.g. `agent-substrate@FSM Program — Loop Contract` or the run id. */
	ref: string;
	digest?: string;
	payload: Record<string, unknown>;
}

/** The sink train records are reported to. The service layer wires it to the event ingest; tests capture records. */
export type TrainEmitter = (record: TrainRecord) => Promise<void> | void;

/** Options for {@link LoopTrain}. */
export interface LoopTrainOptions {
	/** Record sink; absent means records are not reported (dry runs). */
	emit?: TrainEmitter;
	/** Clock for row timestamps; defaults to the wall clock. */
	now?: () => Date;
}

/** Input for {@link LoopTrain.buildRun}: the run's name, the closeouts it joins, and the hourly root it joins them with. */
export interface BuildTrainRunInput {
	run_id: string;
	closeouts: Array<{ project: string; milestone: string }>;
	hourly_root: string;
}

function requireText(value: string, field: string): string {
	const trimmed = typeof value === "string" ? value.trim() : "";
	if (trimmed === "") throw new TrainError("bad_request", `train record needs a ${field}`);
	return trimmed;
}

/** The Stack Release Train facade: intake, run construction, and citation serving over a {@link TrainDriver}. */
export class LoopTrain {
	readonly #driver: TrainDriver;
	readonly #emit: TrainEmitter | undefined;
	readonly #now: () => Date;

	constructor(driver: TrainDriver, options: LoopTrainOptions = {}) {
		this.#driver = driver;
		this.#emit = options.emit;
		this.#now = options.now ?? (() => new Date());
	}

	#scan(text: string, what: string): void {
		const scan = scanWorkbook(TEXT_ENCODER.encode(text));
		if (!scan.ok) {
			throw new TrainError("redaction_refused", `train: the ${what} trips the redaction scan (${scan.rules.join(", ")}); refusing before anything is stored`);
		}
	}

	async #report(record: TrainRecord): Promise<void> {
		if (this.#emit === undefined) return;
		await this.#emit(record);
	}

	/**
	 * Take one project's closeout in. The record is validated in UT-8's
	 * terms, its hash recomputed here; a presented hash that does not
	 * recompute is refused (`digest_mismatch`). Re-intake of the same
	 * closeout is idempotent; the same (project, milestone) under a
	 * different hash is refused (`immutable`).
	 */
	async intake(record: TrainCloseoutRecord, presentedHash?: string): Promise<TrainCloseoutRow> {
		const clean: TrainCloseoutRecord = {
			project: requireText(record?.project, "project"),
			milestone: requireText(record?.milestone, "milestone"),
			treeHash: requireText(record?.treeHash, "tree hash"),
			ciVerdictHash: requireText(record?.ciVerdictHash, "CI verdict hash"),
		};
		if (!isHash(clean.ciVerdictHash)) {
			throw new TrainError("digest_mismatch", `train: the CI verdict hash for ${clean.project}/${clean.milestone} is not a sha256 hash`);
		}
		const closeoutHash = closeoutHashOf(clean);
		if (presentedHash !== undefined && presentedHash !== closeoutHash) {
			throw new TrainError(
				"digest_mismatch",
				`train: the presented closeout hash for ${clean.project}/${clean.milestone} does not recompute from the record (expected ${closeoutHash})`,
			);
		}
		this.#scan(canonicalJson(clean), "closeout record");
		const existing = await this.#driver.getCloseout(clean.project, clean.milestone);
		if (existing !== null) {
			if (existing.closeout_hash !== closeoutHash) {
				throw new TrainError(
					"immutable",
					`train: ${clean.project}/${clean.milestone} is already taken in under a different closeout hash; a re-shipped milestone is filed under a new milestone name`,
				);
			}
			return existing;
		}
		const row: TrainCloseoutRow = {
			project: clean.project,
			milestone: clean.milestone,
			tree_hash: clean.treeHash,
			ci_verdict_hash: clean.ciVerdictHash,
			closeout_hash: closeoutHash,
			record: clean,
			created_at: this.#now().toISOString(),
		};
		const inserted = await this.#driver.insertCloseout(row);
		if (!inserted) {
			// A concurrent intake won the key; the stored row is the truth.
			const winner = await this.#driver.getCloseout(clean.project, clean.milestone);
			if (winner !== null && winner.closeout_hash === closeoutHash) return winner;
			throw new TrainError("immutable", `train: ${clean.project}/${clean.milestone} is already taken in under a different closeout hash`);
		}
		await this.#report({
			kind: "intake",
			ref: `${clean.project}@${clean.milestone}`,
			digest: closeoutHash,
			payload: { action: TRAIN_INTAKE_ACTION, project: clean.project, milestone: clean.milestone, closeout_hash: closeoutHash },
		});
		return row;
	}

	async getCloseout(project: string, milestone: string): Promise<TrainCloseoutRow | null> {
		return this.#driver.getCloseout(project, milestone);
	}

	async listCloseouts(): Promise<TrainCloseoutRow[]> {
		return this.#driver.listCloseouts();
	}

	/**
	 * Build one run over named closeouts plus the hourly root: leaves
	 * in the declared order, the joint root over them, the anchor
	 * record that would be submitted (`submitted: false` — the first
	 * submit is gated, SPE-45268). A run id reused with different
	 * content is refused (`immutable`); with the same content it is
	 * the same run.
	 */
	async buildRun(input: BuildTrainRunInput): Promise<TrainRunRow> {
		const runId = requireText(input?.run_id, "run id");
		if (!Array.isArray(input.closeouts) || input.closeouts.length === 0) {
			throw new TrainError("bad_request", "train: a run joins at least one closeout");
		}
		const hourlyRoot = requireText(input.hourly_root, "hourly root");
		if (!isHash(hourlyRoot)) throw new TrainError("bad_request", "train: the hourly root is not a sha256 hash");
		this.#scan(runId, "run id");
		const seen = new Set<string>();
		const resolved: TrainCloseoutRow[] = [];
		for (const ref of input.closeouts) {
			const project = requireText(ref?.project, "project");
			const milestone = requireText(ref?.milestone, "milestone");
			const key = closeoutKey(project, milestone);
			if (seen.has(key)) throw new TrainError("bad_request", `train: the run names ${project}/${milestone} twice`);
			seen.add(key);
			const row = await this.#driver.getCloseout(project, milestone);
			if (row === null) throw new TrainError("not_found", `train: no closeout taken in for ${project}/${milestone}; intake it first`);
			resolved.push(row);
		}
		resolved.sort((a, b) => (a.project < b.project ? -1 : a.project > b.project ? 1 : a.milestone < b.milestone ? -1 : a.milestone > b.milestone ? 1 : 0));
		const leaves: TrainLeaf[] = [
			...resolved.map((row) => ({ kind: "closeout" as const, project: row.project, milestone: row.milestone, hash: row.closeout_hash })),
			{ kind: "hourly-root" as const, project: null, milestone: null, hash: hourlyRoot },
		];
		const jointRoot = jointRootOf(leaves.map((leaf) => leaf.hash));
		const existing = await this.#driver.getRun(runId);
		if (existing !== null) {
			if (existing.joint_root !== jointRoot) {
				throw new TrainError("immutable", `train: run ${runId} already exists over a different leaf set; rebuilding is a new run under a new id`);
			}
			return existing;
		}
		const row: TrainRunRow = {
			run_id: runId,
			hourly_root: hourlyRoot,
			joint_root: jointRoot,
			leaves,
			anchor_record: { run_id: runId, joint_root: jointRoot, hourly_root: hourlyRoot, leaf_count: leaves.length, submitted: false },
			created_at: this.#now().toISOString(),
		};
		const inserted = await this.#driver.insertRun(row);
		if (!inserted) {
			const winner = await this.#driver.getRun(runId);
			if (winner !== null && winner.joint_root === jointRoot) return winner;
			throw new TrainError("immutable", `train: run ${runId} already exists over a different leaf set`);
		}
		await this.#report({
			kind: "run",
			ref: runId,
			digest: jointRoot,
			payload: { action: TRAIN_RUN_ACTION, run_id: runId, joint_root: jointRoot, leaf_count: leaves.length, submitted: false },
		});
		return row;
	}

	async getRun(runId: string): Promise<TrainRunRow | null> {
		return this.#driver.getRun(runId);
	}

	async listRuns(): Promise<TrainRunRow[]> {
		return this.#driver.listRuns();
	}

	/**
	 * The citation for one closeout: the latest run that joined it,
	 * the closeout's position in that run, and the inclusion path —
	 * in UT-8's shape, verified here before it is served (a citation
	 * this module cannot verify is a bug, refused as `io`, never
	 * served). A closeout no run has joined is the named refusal.
	 */
	async citation(project: string, milestone: string): Promise<{ citation: TrainCitation; run: TrainRunRow; closeout: TrainCloseoutRow }> {
		const cleanProject = requireText(project, "project");
		const cleanMilestone = requireText(milestone, "milestone");
		const closeout = await this.#driver.getCloseout(cleanProject, cleanMilestone);
		if (closeout === null) throw new TrainError("not_found", `train: no closeout taken in for ${cleanProject}/${cleanMilestone}`);
		const runs = await this.#driver.listRuns();
		for (let i = runs.length - 1; i >= 0; i--) {
			const run = runs[i] as TrainRunRow;
			const position = run.leaves.findIndex((leaf) => leaf.kind === "closeout" && leaf.hash === closeout.closeout_hash);
			if (position === -1) continue;
			const citation: TrainCitation = {
				jointRoot: run.joint_root,
				position,
				inclusionProof: inclusionProofOf(
					run.leaves.map((leaf) => leaf.hash),
					position,
				),
				verificationEntryPoint: TRAIN_VERIFICATION_ENTRY_POINT,
			};
			const check = verifyTrainCitation(closeout.closeout_hash, citation);
			if (!check.ok) throw new TrainError("io", `train: the citation for ${cleanProject}/${cleanMilestone} does not verify: ${check.reason}`);
			return { citation, run, closeout };
		}
		throw new TrainError("not_found", `train: no run has joined ${cleanProject}/${cleanMilestone} yet; the citation exists once a run does`);
	}
}
