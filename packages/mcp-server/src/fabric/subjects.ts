/**
 * The fabric subject registry (v1.19 phase 129, XFD-04 and XFD-10).
 *
 * Every subject the fabric publishes is named here, once, with the class of data it carries. New subjects follow the
 * taxonomy `fabric.<domain>.<entity>.<verb>`. Subjects that shipped before the taxonomy (`fabric.lease.claim`,
 * `fabric.alert.anomaly`, …) keep their names, because renaming a subject breaks every durable consumer bound to it; they
 * are marked `legacy` so the registry says so instead of hiding it.
 *
 * Two kinds of entry:
 * - an exact subject (`fabric.lease.claim`);
 * - a family (`fabric.ledger.event.` and `fabric.dlq.`): a prefix ending in a dot, completed at run time by one or more
 *   literal tokens.
 *
 * The class drives shedding (`outbox-shed.ts`): `authoritative` subjects announce a change to state of record and are
 * never shed; `derived` subjects carry data that can be rebuilt (alerts, prefetch hints, feedback) and are shed first.
 *
 * The lint gate is `scanSubjectLiterals` plus `subjects.test.ts`: every string or template literal in non-test source that
 * begins with `fabric.` must resolve to an entry here, or the test fails naming the literal and its file.
 *
 * XFD-10: `SubjectRegistryCache` holds a versioned snapshot loaded through an injected port (for example a JetStream KV
 * bucket). A stale or unreachable snapshot never stops a publish: the static registry below applies and the status reads
 * `degraded`, never a guess of `ok`.
 *
 * Pure apart from the injected loader and clock.
 */

/** Every fabric subject starts with this prefix. Mirrors `FABRIC_SUBJECT_PREFIX` in `planes/nats.ts`. */
const PREFIX = "fabric.";

export type SubjectClass = "authoritative" | "derived";

export interface SubjectEntry {
	/** An exact subject, or a family prefix ending in `.`. */
	subject: string;
	class: SubjectClass;
	/** Shipped before the `fabric.<domain>.<entity>.<verb>` taxonomy; kept for its consumers. */
	legacy: boolean;
	/** What the subject announces, in a few words. */
	summary: string;
}

/** The static registry. Order is documentation order; lookups do not depend on it. */
export const FABRIC_SUBJECTS: readonly SubjectEntry[] = [
	{ subject: "fabric.lease.claim", class: "authoritative", legacy: true, summary: "a graph-node lease was claimed" },
	{ subject: "fabric.lease.heartbeat", class: "authoritative", legacy: true, summary: "a held lease was renewed" },
	{ subject: "fabric.lease.review", class: "authoritative", legacy: true, summary: "a lease moved to review" },
	{ subject: "fabric.lease.release", class: "authoritative", legacy: true, summary: "a lease was released" },
	{ subject: "fabric.lease.reap", class: "authoritative", legacy: true, summary: "a stale lease was reaped" },
	{ subject: "fabric.lease.expire", class: "authoritative", legacy: true, summary: "a lease expired" },
	{ subject: "fabric.ledger.event.", class: "authoritative", legacy: false, summary: "a ledger event, by kind" },
	{ subject: "fabric.learn.prefetch", class: "derived", legacy: true, summary: "a recall prefetch hint" },
	{ subject: "fabric.recall.feedback", class: "derived", legacy: true, summary: "recall feedback from a surface" },
	{ subject: "fabric.alert.anomaly", class: "derived", legacy: true, summary: "an EWMA anomaly alert, counts only" },
	{ subject: "fabric.alert.ledger", class: "derived", legacy: true, summary: "a ledger divergence alert, counts only" },
	{ subject: "fabric.alert.recall", class: "derived", legacy: true, summary: "a golden-recall canary alert, counts only" },
	{ subject: "fabric.alert.sequence.gap", class: "derived", legacy: false, summary: "a per-aggregate sequence gap, counts only" },
	{ subject: "fabric.dlq.", class: "derived", legacy: false, summary: "a dead-lettered delivery, reason enum only" },
];

/** The current static registry's version. Bump it with any change to {@link FABRIC_SUBJECTS}. */
export const FABRIC_SUBJECTS_VERSION = 1;

/** A token of a literal subject: no whitespace, no wildcard, not empty. */
function literalTokens(subject: string): boolean {
	if (!subject.startsWith(PREFIX)) return false;
	const tokens = subject.split(".");
	return tokens.length >= 2 && tokens.every((token) => token !== "" && !/[\s*>]/.test(token));
}

/** The registry entry a literal subject resolves to, or null. A family matches only with at least one token after it. */
export function resolveSubject(subject: string, registry: readonly SubjectEntry[] = FABRIC_SUBJECTS): SubjectEntry | null {
	if (!literalTokens(subject)) return null;
	for (const entry of registry) {
		if (entry.subject.endsWith(".")) {
			if (subject.startsWith(entry.subject) && subject.length > entry.subject.length) return entry;
		} else if (entry.subject === subject) {
			return entry;
		}
	}
	return null;
}

/** True when `subject` is a literal subject the registry names. */
export function isRegisteredSubject(subject: string, registry: readonly SubjectEntry[] = FABRIC_SUBJECTS): boolean {
	return resolveSubject(subject, registry) !== null;
}

/** The class a subject carries. An unregistered subject is treated as authoritative, so it is never shed by mistake. */
export function subjectClass(subject: string, registry: readonly SubjectEntry[] = FABRIC_SUBJECTS): SubjectClass {
	return resolveSubject(subject, registry)?.class ?? "authoritative";
}

/** The subject a subject is counted under in reports: the family prefix for a family member, otherwise itself. */
export function subjectFamily(subject: string, registry: readonly SubjectEntry[] = FABRIC_SUBJECTS): string {
	const entry = resolveSubject(subject, registry);
	if (entry === null) return "unregistered";
	return entry.subject.endsWith(".") ? `${entry.subject}*` : entry.subject;
}

/** One literal found by the scanner, with its 1-based line. */
export interface SubjectLiteral {
	literal: string;
	line: number;
}

/** Removes comments while keeping line breaks, so line numbers still match. Strings are kept whole. */
function stripComments(text: string): string {
	let out = "";
	let i = 0;
	let quote: string | null = null;
	while (i < text.length) {
		const ch = text[i] as string;
		const next = text[i + 1];
		if (quote !== null) {
			out += ch;
			if (ch === "\\") {
				out += next ?? "";
				i += 2;
				continue;
			}
			if (ch === quote) quote = null;
			i += 1;
			continue;
		}
		if (ch === "/" && next === "/") {
			while (i < text.length && text[i] !== "\n") i += 1;
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
				if (text[i] === "\n") out += "\n";
				i += 1;
			}
			i += 2;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") quote = ch;
		out += ch;
		i += 1;
	}
	return out;
}

/**
 * Every string or template literal in `text` that begins with `fabric.`, outside comments. A template literal is reported up
 * to its first `${`, so `fabric.ledger.event.${kind}` reports the family prefix `fabric.ledger.event.`.
 */
export function scanSubjectLiterals(text: string): SubjectLiteral[] {
	const code = stripComments(text);
	const found: SubjectLiteral[] = [];
	const pattern = /(["'`])(fabric\.[^"'`\n]*?)(\1|\$\{)/g;
	for (const match of code.matchAll(pattern)) {
		const literal = match[2] as string;
		const isTemplate = match[3] === "${";
		// A plain bare `fabric.` is the prefix guard (a startsWith check or a prefix constant), not a subject: skip it
		// unless it is completed dynamically — a template placeholder or a `+` concatenation — in which case it is
		// reported and `literalAllowed` rejects it.
		if (literal === PREFIX && !isTemplate) {
			const rest = code.slice(match.index + match[0].length);
			if (!/^\s*\+/.test(rest)) continue;
		}
		const line = code.slice(0, match.index).split("\n").length;
		found.push({ literal, line });
	}
	return found;
}

/**
 * Whether a scanned literal is allowed. A literal ending in a dot must be a registered family — so a template truncated
 * at a placeholder (`fabric.${x}` reports `fabric.`, `fabric.ledger.event.${kind}` reports the family) is allowed only
 * for a registered family, and the bare prefix is not a registered family. The one wildcard exempted is the stream
 * pattern `fabric.>`: it names a JetStream stream's subjects, never a publish subject (which `resolveSubject` rejects).
 * Anything else must resolve to an entry.
 */
export function literalAllowed(literal: string, registry: readonly SubjectEntry[] = FABRIC_SUBJECTS): boolean {
	if (literal === `${PREFIX}>`) return true;
	if (literal.endsWith(".")) return registry.some((entry) => entry.subject === literal);
	return isRegisteredSubject(literal, registry);
}

/** A versioned registry snapshot, as a loader hands it back. */
export interface SubjectRegistrySnapshot {
	version: number;
	entries: readonly SubjectEntry[];
}

export type RegistryStatus = "ok" | "degraded";

/** Why the static registry is in use: no snapshot yet, the loader failed, the snapshot aged out, or it was malformed. */
export type RegistryFallback = "never-loaded" | "unreachable" | "stale" | "invalid";

export interface RegistryView {
	entries: readonly SubjectEntry[];
	version: number;
	source: "snapshot" | "static";
	status: RegistryStatus;
	fallback: RegistryFallback | null;
}

export interface SubjectRegistryCacheOptions {
	/** Loads the current snapshot. Rejecting means unreachable. */
	load: () => Promise<SubjectRegistrySnapshot>;
	/** How long a loaded snapshot stays fresh. */
	ttlMs: number;
	now?: () => number;
}

/** A syntactically valid entry subject: literal tokens under `fabric.`, or a family prefix (one trailing dot) over them. */
function validEntrySubject(subject: string): boolean {
	return subject.endsWith(".") ? literalTokens(subject.slice(0, -1)) : literalTokens(subject);
}

function validSnapshot(snapshot: unknown): boolean {
	if (typeof snapshot !== "object" || snapshot === null || Array.isArray(snapshot)) return false;
	const { version, entries } = snapshot as { version?: unknown; entries?: unknown };
	if (!Number.isInteger(version) || (version as number) < 1 || !Array.isArray(entries) || entries.length === 0) return false;
	const subjects = new Set<string>();
	for (const entry of entries) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
		const { subject, class: cls, legacy, summary } = entry as Partial<SubjectEntry>;
		if (typeof subject !== "string" || !validEntrySubject(subject) || subjects.has(subject)) return false;
		if (cls !== "authoritative" && cls !== "derived") return false;
		if (typeof legacy !== "boolean" || typeof summary !== "string") return false;
		subjects.add(subject);
	}
	return true;
}

/**
 * A fail-open cache over a remote registry snapshot. `refresh` never rejects; `view` never blocks. While the snapshot is
 * missing, stale, invalid or its last load failed, `view` returns the static registry with status `degraded`.
 */
export class SubjectRegistryCache {
	private readonly options: SubjectRegistryCacheOptions;
	private readonly now: () => number;
	private snapshot: SubjectRegistrySnapshot | null = null;
	private loadedAt: number | null = null;
	private lastFailure: "unreachable" | "invalid" | null = null;

	constructor(options: SubjectRegistryCacheOptions) {
		if (!(options.ttlMs > 0)) throw new RangeError("subject registry ttl must be a positive number of milliseconds");
		this.options = options;
		this.now = options.now ?? Date.now;
	}

	/** Loads once. A rejection or a malformed snapshot keeps any earlier snapshot and records why. */
	async refresh(): Promise<void> {
		let loaded: SubjectRegistrySnapshot;
		try {
			loaded = await this.options.load();
		} catch {
			this.lastFailure = "unreachable";
			return;
		}
		if (!validSnapshot(loaded)) {
			this.lastFailure = "invalid";
			return;
		}
		this.snapshot = loaded;
		this.loadedAt = this.now();
		this.lastFailure = null;
	}

	view(): RegistryView {
		const fallback = this.fallback();
		if (fallback === null && this.snapshot !== null) {
			return { entries: this.snapshot.entries, version: this.snapshot.version, source: "snapshot", status: "ok", fallback: null };
		}
		return { entries: FABRIC_SUBJECTS, version: FABRIC_SUBJECTS_VERSION, source: "static", status: "degraded", fallback };
	}

	private fallback(): RegistryFallback | null {
		if (this.lastFailure !== null) return this.lastFailure;
		if (this.snapshot === null || this.loadedAt === null) return "never-loaded";
		if (this.now() - this.loadedAt >= this.options.ttlMs) return "stale";
		return null;
	}
}
