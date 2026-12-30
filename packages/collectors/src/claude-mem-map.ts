/**
 * Pure mapping from claude-mem's worker feeds to governed Substrate memory writes.
 *
 * claude-mem (https://github.com/thedotmack/claude-mem, Apache-2.0) is a separate program that watches agent
 * sessions and distils them into "observations" and session "summaries". This module copies none of its code:
 * it maps the rows of claude-mem's database. Everything in those rows was written by a model reading tool output,
 * so it is untrusted text and is treated as such here:
 *
 *   - Every row becomes a `fact`, never a `decision`, `warning`, `handoff` or `todo`. The brief puts decisions and
 *     warnings in front of the next session as things in force, and a machine's reading of a session is not one.
 *   - An observation with `sensitive` in its type is never forwarded, and neither is the summary of its session.
 *   - A row that reads as an instruction to whoever recalls it is withheld, whatever `SUBSTRATE_WRITE_GUARD` says:
 *     tool output an attacker wrote can reach claude-mem's model and come back as an observation.
 *   - Invisible and control characters are removed from what is sent. The instruction and `sensitive` checks also run
 *     on a skeleton with compatibility forms, accents and common look-alike letters folded to ASCII, and a word
 *     mixing Latin with Cyrillic or Latin-looking Greek letters is withheld as disguised.
 *   - Only a project the operator mapped to a repository is written, at that repository's scope.
 *   - The text goes to `POST /memory`; redaction, quarantine and RBAC stay with the gate.
 */
import { createHash } from "node:crypto";
import { detectInjection } from "../../mcp-server/src/write-guard.ts";
import type { MemoryWriteRequest, Surface } from "../../mcp-server/src/types.ts";

export type FeedName = "observations" | "summaries";

/** Plain text columns forwarded from each of claude-mem's tables. */
export const TEXT_COLUMNS: Readonly<Record<FeedName, readonly string[]>> = {
	observations: ["title", "subtitle", "narrative", "text"],
	summaries: ["request", "investigated", "learned", "completed", "next_steps", "notes"],
};

/** Columns holding a JSON array of strings. */
export const LIST_COLUMNS: Readonly<Record<FeedName, readonly string[]>> = {
	observations: ["facts", "concepts", "files_modified", "files_read"],
	summaries: [],
};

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

/** Epoch values below this are seconds: claude-mem's older rows stored seconds, newer ones milliseconds. */
const SECONDS_CEILING = 100_000_000_000;

/** The largest epoch `Date` can hold; beyond it `toISOString()` throws, so such a row is unusable. */
const MAX_EPOCH_MS = 8_640_000_000_000_000;

const REPO_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Cyrillic, or a Greek letter that passes for a Latin one. */
const LOOKALIKE = /[\p{Script=Cyrillic}\u03b1\u03b5\u03b9\u03ba\u03bd\u03bf\u03c1\u03c4\u03c5\u03c7\u0391\u0392\u0395\u0396\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03a5\u03a7]/u;
const LATIN = /\p{Script=Latin}/u;

/** A word with both Latin and look-alike letters is a disguise, not a language. */
const isDisguised = (text: string): boolean => (text.match(/\p{L}+/gu) ?? []).some((word) => LATIN.test(word) && LOOKALIKE.test(word));

/**
 * Letters that read as a Latin one, by the letter they read as. Capitals are listed because the fold maps before it
 * lowercases. Not exhaustive: it covers the Cyrillic, Greek, Armenian, dotless and Latin small-capital forms a reader would not notice.
 */
const CONFUSABLES: Readonly<Record<string, string>> = {
	a: "\u0430\u0410\u03b1\u0391\u1d00",
	b: "\u0432\u0412\u03b2\u0392\u0299",
	c: "\u0441\u0421\u03f2\u1d04",
	d: "\u0501\u1d05",
	e: "\u0435\u0415\u03b5\u0395\u1d07",
	f: "\ua730",
	g: "\u0261\u0581\u0262",
	h: "\u043d\u041d\u04bb\u0397\u0570\u029c",
	i: "\u0456\u0406\u03b9\u0399\u0131\u0269\u026a\ua7ae",
	j: "\u0458\u0408\u03f3\u1d0a",
	k: "\u043a\u041a\u03ba\u039a\u1d0b",
	l: "\u04cf\u029f",
	m: "\u043c\u041c\u039c\u1d0d",
	n: "\u03b7\u039d\u0578\u0274",
	o: "\u043e\u041e\u03bf\u039f\u0585\u1d0f",
	p: "\u0440\u0420\u03c1\u03a1\u1d18",
	q: "\u051b\ua7af",
	r: "\u0280",
	s: "\u0455\u0405\ua731",
	t: "\u0442\u0422\u03c4\u03a4\u1d1b",
	u: "\u03c5\u03bc\u057d\u1d1c",
	v: "\u03bd\u1d20",
	w: "\u051d\u1d21",
	x: "\u0445\u0425\u03c7\u03a7",
	y: "\u0443\u0423\u03b3\u03a5\u028f",
	z: "\u0396\u1d22",
};
const LATIN_FOR: ReadonlyMap<string, string> = new Map(Object.entries(CONFUSABLES).flatMap(([latin, letters]) => [...letters].map((letter) => [letter, latin] as const)));

export interface FeedRow {
	/** The table the row came from. A summary distils a whole session, so it is checked against that session. */
	feed: FeedName;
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

/** Longest single field kept from a row. */
export const MAX_FIELD_CHARS = 8_000;
/** Longest stored JSON list read at all. */
export const MAX_LIST_JSON_CHARS = 100_000;
const MAX_LIST_ITEMS = 50;
const MAX_ITEM_CHARS = 500;
/** Longest body sent. */
export const MAX_TEXT_CHARS = 16_000;

/** Format characters (zero-width, bidirectional, BOM) and control characters other than newline and tab. */
const INVISIBLE = /\p{Cf}|(?![\n\t])\p{Cc}/gu;

/**
 * What a text reads as: compatibility forms, accents, invisible characters and look-alike letters folded away, then
 * lowercased. Only ever matched against; the text that is sent keeps the letters it was written with.
 */
export function skeleton(text: string): string {
	const bare = text.normalize("NFKD").replace(/\p{M}/gu, "").replace(INVISIBLE, "");
	return Array.from(bare, (char) => LATIN_FOR.get(char) ?? char).join("").toLowerCase();
}

/** The longest type judged. The database is asked for one character more, so a longer one is seen as longer. */
export const MAX_TYPE_CHARS = 500;

/**
 * claude-mem marks what is not for sharing `sensitive`, and its types are plain ASCII words. So a type is withheld
 * when it reads as containing that word, and also when it cannot be judged: it still holds a non-ASCII character
 * after folding (no list of look-alike letters is complete), or it is longer than what was read.
 */
export function isSensitiveType(type: string): boolean {
	const read = skeleton(type);
	return read.includes("sensitive") || /\P{ASCII}/u.test(read) || Array.from(type).length > MAX_TYPE_CHARS;
}

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim().slice(0, MAX_FIELD_CHARS) : "");

/** claude-mem stores `facts`, `concepts` and the file lists as JSON array text. Anything else is no list. */
function listOf(value: unknown): string[] {
	if (typeof value !== "string" || value.length === 0 || value.length > MAX_LIST_JSON_CHARS) return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	const items = parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
	return items.slice(0, MAX_LIST_ITEMS).map((item) => item.trim().slice(0, MAX_ITEM_CHARS));
}

/** One row, or null when it has no usable id, time or project. */
export function parseRow(feed: FeedName, value: unknown): FeedRow | null {
	if (!isRecord(value)) return null;
	const id = value["id"];
	const epoch = value["created_at_epoch"];
	const project = textOf(value["project"]);
	if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || typeof epoch !== "number" || !Number.isFinite(epoch) || epoch <= 0 || !project) return null;
	const at = Math.round(epoch < SECONDS_CEILING ? epoch * 1000 : epoch);
	if (at > MAX_EPOCH_MS) return null;
	return {
		feed,
		id,
		at,
		project,
		mergedInto: textOf(value["merged_into_project"]) || null,
		// Case-normalized like `type`; a missing source stays empty (unknown platform), never guessed as claude.
		platform: textOf(value["platform_source"]).toLowerCase(),
		type: textOf(value["type"]).toLowerCase() || (feed === "observations" ? "discovery" : "summary"),
		sessionId: textOf(value["content_session_id"]) || null,
		branch: textOf(value["branch"]) || null,
		fields: Object.fromEntries(TEXT_COLUMNS[feed].map((name) => [name, textOf(value[name])])),
		lists: Object.fromEntries(LIST_COLUMNS[feed].map((name) => [name, listOf(value[name])])),
	};
}

/**
 * `SUBSTRATE_CLAUDE_MEM_PROJECTS`: comma separated `project=owner/repo` pairs; `project=-` excludes one.
 * Returns a sentence naming the bad entry instead of guessing at it. Unset or blank is an empty map.
 */
export function parseProjectMap(raw: string | undefined): ReadonlyMap<string, string> | string {
	const map = new Map<string, string>();
	const spellings = new Map<string, string>();
	for (const entry of (raw ?? "").split(",").map((part) => part.trim())) {
		if (!entry) continue;
		const split = entry.lastIndexOf("=");
		const project = entry.slice(0, split).trim();
		const repo = entry.slice(split + 1).trim();
		if (split < 1 || !project || (repo !== EXCLUDED && !REPO_SLUG.test(repo))) return `"${entry}" is not project=owner/repo or project=-`;
		// Repository names are one repository however they are capitalised, and a scope split by case hides memory.
		const spelled = spellings.get(repo.toLowerCase());
		if (spelled !== undefined && spelled !== repo) return `repository "${repo}" is also written "${spelled}"`;
		spellings.set(repo.toLowerCase(), repo);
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

/** The body as it is sent, less its first line, which carries the row's time and branch. */
function sentBody(row: FeedRow, surface: Surface): string {
	const rendered = renderText(row, surface);
	return rendered.slice(rendered.indexOf("\n") + 1).replace(INVISIBLE, "").slice(0, MAX_TEXT_CHARS);
}

/**
 * Derived from what is sent, so a re-read writes nothing and a reinstalled claude-mem (whose row ids restart at
 * 1) cannot collide with an earlier row. The row's time and branch are left out: claude-mem changes both on a row
 * that says nothing new, and the gate answers `idempotency.reused` for that, which counts as stored.
 */
export function idempotencyKeyFor(row: FeedRow, repo: string, surface: Surface): string {
	const body = JSON.stringify([repo, surface, row.sessionId, row.type, sentBody(row, surface)]);
	return `cmem1:${createHash("sha256").update(body).digest("hex")}`;
}

export type Route = { kind: "route"; repo: string; surface: Surface } | { kind: "skip"; reason: "unmapped-project" | "unknown-platform" | "withheld-type" };

/** Where a row may go, from its routing columns alone, so a row that goes nowhere is never read further. */
/** Platform mappings an operator approved (CF-COLLECTORS-14), over the built-in table. */
let approvedPlatforms: ReadonlyMap<string, string> = new Map();
export function setApprovedPlatforms(mappings: ReadonlyMap<string, string>): void {
	approvedPlatforms = mappings;
}

/** The surface a claude-mem platform is written as: an operator-approved mapping over the built-in table. */
export function surfaceOfPlatform(platform: string): Surface | undefined {
	const name = platform.trim().toLowerCase();
	return (approvedPlatforms.get(name) as Surface | undefined) ?? (Object.hasOwn(PLATFORM_SURFACES, name) ? PLATFORM_SURFACES[name] : undefined);
}

/** Every surface claude-mem rows are written as. */
export const forwardingSurfaces = (): Set<Surface> => new Set([...Object.values(PLATFORM_SURFACES), ...(approvedPlatforms.values() as Iterable<Surface>)]);

export function routeFor(row: Pick<FeedRow, "project" | "mergedInto" | "platform" | "type">, projects: ReadonlyMap<string, string>): Route {
	if (isSensitiveType(row.type)) return { kind: "skip", reason: "withheld-type" };
	// Only a mapped origin is written, however claude-mem has since labelled it: an unmapped (not merely excluded)
	// origin merged into a mapped project must not leak its content at the mapped project's repository.
	if (repoFor(row.project, projects) === null) return { kind: "skip", reason: "unmapped-project" };
	// The symmetric case: a row merged into a project that is excluded or not mapped is not written at the origin's repo.
	const repo = repoFor(row.mergedInto ?? row.project, projects);
	if (repo === null) return { kind: "skip", reason: "unmapped-project" };
	const surface = surfaceOfPlatform(row.platform);
	return surface === undefined ? { kind: "skip", reason: "unknown-platform" } : { kind: "route", repo, surface };
}

export function mapRow(row: FeedRow, projects: ReadonlyMap<string, string>, withheldSessions?: ReadonlySet<string>): Mapping {
	// A summary of a session that produced a sensitive observation distils that content, so it is withheld too.
	// A summary with no session linkage cannot be checked at all, so it is withheld the same way (fail closed).
	if (withheldSessions !== undefined && row.feed === "summaries" && (row.sessionId === null || withheldSessions.has(row.sessionId))) return { kind: "skip", reason: "withheld-type" };
	const route = routeFor(row, projects);
	if (route.kind === "skip") return route;
	const { repo, surface } = route;
	const raw = renderText(row, surface);
	if (!raw) return { kind: "skip", reason: "empty" };
	const text = raw.replace(INVISIBLE, "").slice(0, MAX_TEXT_CHARS);
	const folded = text.normalize("NFKC");
	if ([raw, folded, skeleton(folded)].some((view) => detectInjection(view).flagged) || isDisguised(folded)) return { kind: "skip", reason: "instruction-like" };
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
			// The claude-mem row the text was imported from.
			source_event: `claude-mem:${row.feed}:${row.id}`,
			idempotency_key: idempotencyKeyFor(row, repo, surface),
		},
	};
}
