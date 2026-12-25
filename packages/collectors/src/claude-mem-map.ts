/**
 * Pure mapping from claude-mem's worker feeds to governed Substrate memory writes.
 *
 * claude-mem (https://github.com/thedotmack/claude-mem, Apache-2.0) is a separate program that watches agent
 * sessions and distils them into "observations" and session "summaries". This module copies none of its code:
 * it reads the JSON its local worker serves. Everything in those rows was written by a model reading tool output,
 * so it is untrusted text and is treated as such here:
 *
 *   - Every row becomes a `fact`, never a `decision`, `warning`, `handoff` or `todo`. The brief puts decisions and
 *     warnings in front of the next session as things in force, and a machine's reading of a session is not one.
 *   - Its `sensitive` observations are never forwarded, and neither is the summary of a session that has one.
 *   - A row that reads as an instruction to whoever recalls it is withheld, whatever `SUBSTRATE_WRITE_GUARD` says:
 *     tool output an attacker wrote can reach claude-mem's model and come back as an observation.
 *   - Only a project the operator mapped to a repository is written, at that repository's scope.
 *   - The text goes to `POST /memory` unchanged; redaction, quarantine and RBAC stay with the gate.
 */
import { createHash } from "node:crypto";
import { detectInjection } from "../../mcp-server/src/write-guard.ts";
import type { MemoryWriteRequest, Surface } from "../../mcp-server/src/types.ts";

export type FeedName = "observations" | "summaries";

/** Feed path on the claude-mem worker, per feed. */
export const FEED_PATHS: Record<FeedName, string> = { observations: "/api/observations", summaries: "/api/summaries" };

/** A project mapped to this is never read, however a prefix of its name is mapped. */
export const EXCLUDED = "-";

/** claude-mem's `platform_source` to the Substrate surface that ran the session. A source not listed is not forwarded. */
export const PLATFORM_SURFACES: Readonly<Record<string, Surface>> = {
	claude: "claude-code",
	codex: "codex",
	cursor: "cursor",
	"grok-build": "grok-build",
	"grok-bot": "grok-bot",
	hermes: "hermes",
	muse: "muse",
	omp: "omp",
	opencode: "opencode",
	pi: "pi",
};

/** Observation types claude-mem marks as not for sharing. */
const WITHHELD_TYPES: ReadonlySet<string> = new Set(["sensitive"]);

/** Epoch values below this are seconds: claude-mem's older rows stored seconds, newer ones milliseconds. */
const SECONDS_CEILING = 100_000_000_000;

/** The largest epoch `Date` can hold; beyond it `toISOString()` throws, so such a row is unusable. */
const MAX_EPOCH_MS = 8_640_000_000_000_000;

/** How far past now a row's time may lie (clock skew on the worker's host), mirroring `REPLAY_MAX_FUTURE_MS`. */
export const MAX_FUTURE_MS = 24 * 60 * 60 * 1000;

const REPO_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface FeedRow {
	id: number;
	/** Epoch milliseconds. */
	at: number;
	project: string;
	mergedInto: string | null;
	platform: string;
	/** Observation type; `summary` for a session summary. */
	type: string;
	sessionId: string | null;
	branch: string | null;
	fields: Readonly<Record<string, string>>;
	lists: Readonly<Record<string, readonly string[]>>;
}

export type Mapping = { kind: "write"; surface: Surface; request: MemoryWriteRequest } | { kind: "skip"; reason: "unmapped-project" | "unknown-platform" | "withheld-type" | "instruction-like" | "empty" };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Largest single field kept from a worker row; longer text is cut before it can grow memory or a write. */
export const MAX_FIELD_CHARS = 100_000;

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim().slice(0, MAX_FIELD_CHARS) : "");

/** claude-mem stores `facts`, `concepts` and the file lists as JSON array text. Anything else is no list. */
function listOf(value: unknown): string[] {
	if (typeof value !== "string" || value.length === 0 || value.length > MAX_FIELD_CHARS) return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		return [];
	}
	return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()) : [];
}

/** One feed item, or null when it has no usable id, time or project. */
export function parseRow(feed: FeedName, value: unknown): FeedRow | null {
	if (!isRecord(value)) return null;
	const id = value["id"];
	const epoch = value["created_at_epoch"];
	const project = textOf(value["project"]);
	if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof epoch !== "number" || !Number.isFinite(epoch) || epoch <= 0 || !project) return null;
	const at = Math.round(epoch < SECONDS_CEILING ? epoch * 1000 : epoch);
	// A far-future time is a spoofed or broken stamp, not a row from ahead of the clock: accepting it would
	// poison the collector's high-water mark and suppress every legitimate row after it.
	if (at > MAX_EPOCH_MS || at > Date.now() + MAX_FUTURE_MS) return null;
	const names = feed === "observations" ? ["title", "subtitle", "narrative", "text"] : ["request", "investigated", "learned", "completed", "next_steps", "notes"];
	const lists = feed === "observations" ? ["facts", "concepts", "files_modified", "files_read"] : [];
	return {
		id,
		at,
		project,
		mergedInto: textOf(value["merged_into_project"]) || null,
		// Case-normalized like `type`; a missing source stays empty (unknown platform), never guessed as claude.
		platform: textOf(value["platform_source"]).toLowerCase(),
		type: textOf(value["type"]).toLowerCase() || (feed === "observations" ? "discovery" : "summary"),
		sessionId: textOf(value[feed === "observations" ? "content_session_id" : "session_id"]) || null,
		branch: textOf(value["branch"]) || null,
		fields: Object.fromEntries(names.map((name) => [name, textOf(value[name])])),
		lists: Object.fromEntries(lists.map((name) => [name, listOf(value[name])])),
	};
}

/**
 * `SUBSTRATE_CLAUDE_MEM_PROJECTS`: comma separated `project=owner/repo` pairs; `project=-` excludes one.
 * Returns a sentence naming the bad entry instead of guessing at it. Unset or blank is an empty map.
 */
export function parseProjectMap(raw: string | undefined): ReadonlyMap<string, string> | string {
	const map = new Map<string, string>();
	for (const entry of (raw ?? "").split(",").map((part) => part.trim())) {
		if (!entry) continue;
		const split = entry.lastIndexOf("=");
		const project = entry.slice(0, split).trim();
		const repo = entry.slice(split + 1).trim();
		if (split < 1 || !project || (repo !== EXCLUDED && !REPO_SLUG.test(repo))) return `"${entry}" is not project=owner/repo or project=-`;
		const known = map.get(project.toLowerCase());
		if (known !== undefined && known !== repo) return `project "${project}" is mapped twice`;
		map.set(project.toLowerCase(), repo);
	}
	return map;
}

/** The longest-prefix entry for a project, exclusion included, or undefined when none matches. */
function projectValueFor(project: string, map: ReadonlyMap<string, string>): string | undefined {
	const key = project.toLowerCase();
	let found: string | undefined;
	let longest = -1;
	for (const [name, repo] of map) {
		const prefix = name.toLowerCase();
		if ((key === prefix || key.startsWith(`${prefix}/`)) && prefix.length > longest) {
			found = repo;
			longest = prefix.length;
		}
	}
	return found;
}

/**
 * The repository a claude-mem project belongs to, or null. claude-mem names a worktree `<repo>/<worktree>`, so a
 * name with no entry of its own takes the longest mapped prefix of its name: an intermediate entry, exclusion
 * included, wins over a shorter one. Its project names compare case-insensitively.
 */
export function repoFor(project: string, map: ReadonlyMap<string, string>): string | null {
	const found = projectValueFor(project, map);
	return found === undefined || found === EXCLUDED ? null : found;
}

const HEADINGS: Readonly<Record<string, string>> = {
	request: "Request",
	investigated: "Investigated",
	learned: "Learned",
	completed: "Completed",
	next_steps: "Next steps",
	notes: "Notes",
};

/** The memory body. The first line says where it came from, so a reader never takes it for a checked claim. */
export function renderText(row: FeedRow, surface: Surface): string {
	const lines: string[] = [];
	if (row.type === "summary") {
		for (const [name, value] of Object.entries(row.fields)) if (value) lines.push(`${HEADINGS[name] ?? name}: ${value}`);
	} else {
		const { title = "", subtitle = "", narrative = "", text = "" } = row.fields;
		if (title) lines.push(title);
		if (subtitle) lines.push(subtitle);
		const facts = row.lists["facts"] ?? [];
		if (facts.length > 0) lines.push("Facts:", ...facts.map((fact) => `- ${fact}`));
		if (narrative || text) lines.push(narrative || text);
		for (const [name, heading] of [["files_modified", "Files modified"], ["files_read", "Files read"], ["concepts", "Concepts"]] as const) {
			const items = row.lists[name] ?? [];
			if (items.length > 0) lines.push(`${heading}: ${items.join(", ")}`);
		}
	}
	if (lines.length === 0) return "";
	const when = new Date(row.at).toISOString();
	const where = row.branch ? ` on branch ${row.branch}` : "";
	return [`claude-mem ${row.type} from a ${surface} session${where} at ${when} (machine-distilled, unchecked).`, ...lines].join("\n");
}

/**
 * Content-derived, so a re-read writes nothing and a reinstalled claude-mem (whose row ids restart at 1) cannot
 * collide with an earlier row.
 */
export function idempotencyKeyFor(row: FeedRow, repo: string): string {
	// Everything the sent text is built from, so one key never stands for two different bodies.
	const body = JSON.stringify([repo, row.platform, row.sessionId, row.branch, row.at, row.type, row.fields, row.lists]);
	return `cmem1:${createHash("sha256").update(body).digest("hex")}`;
}

export function mapRow(row: FeedRow, projects: ReadonlyMap<string, string>, withheldSessions?: ReadonlySet<string>): Mapping {
	if (WITHHELD_TYPES.has(row.type.toLowerCase())) return { kind: "skip", reason: "withheld-type" };
	// A summary of a session that produced a sensitive observation distils that content, so it is withheld too.
	// A summary with no session linkage cannot be checked at all, so it is withheld the same way (fail closed).
	if (withheldSessions !== undefined && "request" in row.fields && (row.sessionId === null || withheldSessions.has(row.sessionId))) return { kind: "skip", reason: "withheld-type" };
	// Only a mapped origin is written, however claude-mem has since labelled it: an unmapped (not merely excluded)
	// origin merged into a mapped project must not leak its content at the mapped project's repository.
	if (repoFor(row.project, projects) === null) return { kind: "skip", reason: "unmapped-project" };
	// The symmetric case: a merge into an excluded project is excluded, not written at the origin's repo.
	if (row.mergedInto !== null && projectValueFor(row.mergedInto, projects) === EXCLUDED) return { kind: "skip", reason: "unmapped-project" };
	const repo = (row.mergedInto ? repoFor(row.mergedInto, projects) : null) ?? repoFor(row.project, projects);
	if (repo === null) return { kind: "skip", reason: "unmapped-project" };
	const platform = row.platform.trim().toLowerCase();
	const surface = Object.hasOwn(PLATFORM_SURFACES, platform) ? PLATFORM_SURFACES[platform] : undefined;
	if (surface === undefined) return { kind: "skip", reason: "unknown-platform" };
	const text = renderText(row, surface);
	if (!text) return { kind: "skip", reason: "empty" };
	if (detectInjection(text).flagged) return { kind: "skip", reason: "instruction-like" };
	return {
		kind: "write",
		surface,
		request: {
			scope: `repo:${repo}`,
			kind: "fact",
			text,
			writer: surface,
			repo,
			// Said outright: a model's reading of a session has not been confirmed by anyone.
			trust: "agent-claimed",
			...(row.sessionId ? { session_id: row.sessionId } : {}),
			idempotency_key: idempotencyKeyFor(row, repo),
		},
	};
}
