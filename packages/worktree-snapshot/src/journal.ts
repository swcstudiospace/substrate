/**
 * The restore journal: one JSON file, written atomically (temp file, fsync, rename) before the
 * first change and removed when the restore ends. It holds paths and object ids only, never file
 * contents. A journal that outlives its process marks a crashed restore for `recoverRestore`.
 */

import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { SnapshotPolicyError } from "./errors.ts";
import { isObjectId, isValidId } from "./paths.ts";
import { parseSkipped } from "./plan.ts";
import { resolvePolicy } from "./policy.ts";
import type { RepoContext } from "./runner.ts";
import type { ResolvedPolicy, SkippedPath } from "./types.ts";

export const JOURNAL_FILE = "restore-journal.json";

export type JournalState = "applying" | "rolling-back";

export type Journal = {
	version: 1;
	id: string;
	state: JournalState;
	startedAt: string;
	targetTree: string;
	safetyTree: string;
	safetyRef: string;
	targetRef: string;
	policy: ResolvedPolicy;
	/** What the target snapshot skipped: left alone by the forward restore and by its recovery. Absent in old journals. */
	targetSkipped: SkippedPath[];
	/** What the safety snapshot skipped: left alone by the rollback. Absent in old journals. */
	safetySkipped: SkippedPath[];
	/** The planned operations (kind and path only), for audit; recovery recomputes from the trees. */
	operations: { op: string; path: string }[];
};

/** A journal as read from disk, once checked: the policy, operations and skip lists are still to be normalised. */
type StoredJournal = Omit<Journal, "policy" | "operations" | "targetSkipped" | "safetySkipped"> & {
	policy: object;
	operations: unknown[];
	targetSkipped?: unknown;
	safetySkipped?: unknown;
};

function isStoredJournal(value: unknown): value is StoredJournal {
	return (
		typeof value === "object" &&
		value !== null &&
		"version" in value &&
		value.version === 1 &&
		"state" in value &&
		(value.state === "applying" || value.state === "rolling-back") &&
		"id" in value &&
		typeof value.id === "string" &&
		isValidId(value.id) &&
		"startedAt" in value &&
		typeof value.startedAt === "string" &&
		"targetTree" in value &&
		isObjectId(value.targetTree) &&
		"safetyTree" in value &&
		isObjectId(value.safetyTree) &&
		"safetyRef" in value &&
		typeof value.safetyRef === "string" &&
		"targetRef" in value &&
		typeof value.targetRef === "string" &&
		"policy" in value &&
		typeof value.policy === "object" &&
		value.policy !== null &&
		"operations" in value &&
		Array.isArray(value.operations)
	);
}

function isInside(parent: string, child: string): boolean {
	return child === parent || child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
}

/**
 * The journal directory: `<git dir>/substrate-restore` unless one is given. A directory inside the
 * working tree (other than the git directory) is refused: the journal would show up in snapshots.
 */
export function resolveJournalDir(ctx: RepoContext, journalDir?: string): string {
	if (journalDir === undefined) return join(ctx.gitDir, "substrate-restore");
	const dir = resolve(journalDir);
	if (isInside(ctx.root, dir) && !isInside(ctx.gitDir, dir)) {
		throw new SnapshotPolicyError("journalDir must not be inside the working tree");
	}
	return dir;
}

export function writeJournal(dir: string, journal: Journal): void {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const path = join(dir, JOURNAL_FILE);
	const temporary = `${path}.tmp`;
	const fd = openSync(temporary, "w", 0o600);
	try {
		writeSync(fd, JSON.stringify(journal));
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
	renameSync(temporary, path);
}

export function removeJournal(dir: string): void {
	rmSync(join(dir, JOURNAL_FILE), { force: true });
	rmSync(join(dir, `${JOURNAL_FILE}.tmp`), { force: true });
}

export function journalExists(dir: string): boolean {
	try {
		readFileSync(join(dir, JOURNAL_FILE));
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
}

/** Read and validate the journal; null when there is none. A malformed journal is an error. */
export function readJournal(dir: string): Journal | null {
	let text: string;
	try {
		text = readFileSync(join(dir, JOURNAL_FILE), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (cause) {
		throw new SnapshotPolicyError("the restore journal is not valid JSON", { cause });
	}
	if (!isStoredJournal(value)) {
		throw new SnapshotPolicyError("the restore journal is malformed");
	}
	const stored = value.policy as Partial<ResolvedPolicy>;
	const policy = resolvePolicy({
		// `resolvePolicy` falls back to its defaults for an absent key, so a key the
		// journal never stored is left out rather than passed as `undefined`.
		...(stored.maxFileBytes === undefined ? {} : { maxFileBytes: stored.maxFileBytes }),
		...(stored.secretPatterns === undefined ? {} : { extraSecretPatterns: stored.secretPatterns }),
		...(stored.excludeDirs === undefined ? {} : { extraExcludeDirs: stored.excludeDirs }),
		...(stored.excludeGlobs === undefined ? {} : { extraExcludeGlobs: stored.excludeGlobs }),
		...(stored.ignoredAllowlist === undefined ? {} : { ignoredAllowlist: stored.ignoredAllowlist }),
	});
	const operations: { op: string; path: string }[] = [];
	for (const operation of value.operations) {
		if (
			typeof operation === "object" &&
			operation !== null &&
			"op" in operation &&
			"path" in operation &&
			typeof operation.op === "string" &&
			typeof operation.path === "string"
		) {
			operations.push({ op: operation.op, path: operation.path });
		}
	}
	return {
		...value,
		policy,
		operations,
		targetSkipped: parseSkipped(value.targetSkipped),
		safetySkipped: parseSkipped(value.safetySkipped),
	};
}
