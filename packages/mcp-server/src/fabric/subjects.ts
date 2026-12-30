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
 * The lint gate is `scripts/fabric-subject-scan.ts` plus `subjects.test.ts`: every string or template literal in non-test
 * source that begins with `fabric.` must resolve to an entry here, or the test fails naming the literal and its file.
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
	{ subject: "fabric.alert.superset.fired", class: "derived", legacy: false, summary: "a fired Superset alert, numbers only" },
	{ subject: "fabric.ledger.anchor.sent", class: "derived", legacy: false, summary: "an hour was anchored on devnet; rebuildable from the anchor store" },
	{ subject: "fabric.ledger.anchor.failed", class: "derived", legacy: false, summary: "an hour's anchor attempt failed, with a closed reason" },
	{ subject: "fabric.anda.decision.ledgered", class: "derived", legacy: false, summary: "a decision was read back from devnet" },
	{ subject: "fabric.anda.decision.failed", class: "derived", legacy: false, summary: "a decision could not be confirmed on devnet, with a closed reason" },
	{ subject: "fabric.anda.docs.observe", class: "derived", legacy: false, summary: "a failed doc observation's dead letter, kept for redrive" },
	{ subject: "fabric.alert.anchor.gap", class: "derived", legacy: false, summary: "the ledger's anchor gap, counts only" },
	{ subject: "fabric.alert.audit.unwritten", class: "derived", legacy: false, summary: "an audit record could not be written: counts plus bounded, sanitised tool and surface names" },
	{ subject: "fabric.alert.consumer.lag", class: "derived", legacy: false, summary: "a JetStream consumer lag alert, counts only" },
	{ subject: "fabric.alert.consolidation.failed", class: "derived", legacy: false, summary: "a Hindsight consolidation terminal failure alert, counts only" },
	{ subject: "fabric.alert.anomaly", class: "derived", legacy: true, summary: "an EWMA anomaly alert, counts only" },
	{ subject: "fabric.alert.ledger", class: "derived", legacy: true, summary: "a ledger divergence alert, counts only" },
	{ subject: "fabric.alert.recall", class: "derived", legacy: true, summary: "a golden-recall canary alert, counts only" },
	{ subject: "fabric.alert.sequence.gap", class: "derived", legacy: false, summary: "a per-aggregate sequence gap, counts only" },
	{ subject: "fabric.steering.directive.queued", class: "derived", legacy: false, summary: "a steering directive was queued: ids and closed codes, never its text" },
	{ subject: "fabric.dlq.", class: "derived", legacy: false, summary: "a dead-lettered delivery, reason enum only" },
	{ subject: "fabric.gpc.transition.", class: "derived", legacy: false, summary: "a continuum phase edge, one subject per graph node; rebuilt from the event history" },
	{ subject: "fabric.view.", class: "derived", legacy: false, summary: "a subscriber's projection of ledger events; rebuilt from the ledger" },
];

/** The current static registry's version. Bump it with any change to {@link FABRIC_SUBJECTS}. */
export const FABRIC_SUBJECTS_VERSION = 5;

/** A token of a literal subject: no whitespace, no wildcard, not empty. */
function literalTokens(subject: string): boolean {
	if (!subject.startsWith(PREFIX)) return false;
	const tokens = subject.split(".");
	return tokens.length >= 2 && tokens.every((token) => token !== "" && !/[\s*>]/.test(token));
}

/**
 * The registry entry a literal subject resolves to, or null. A family matches only with at least one token after it.
 * Exact entries win over families, and the longest family prefix wins among families, so registry order never matters
 * when entries overlap (an exact entry under a family, or a shorter family before a longer one).
 */
export function resolveSubject(subject: string, registry: readonly SubjectEntry[] = FABRIC_SUBJECTS): SubjectEntry | null {
	if (!literalTokens(subject)) return null;
	let bestFamily: SubjectEntry | null = null;
	for (const entry of registry) {
		if (entry.subject.endsWith(".")) {
			if (subject.startsWith(entry.subject) && subject.length > entry.subject.length && (bestFamily === null || entry.subject.length > bestFamily.subject.length)) bestFamily = entry;
		} else if (entry.subject === subject) {
			return entry;
		}
	}
	return bestFamily;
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

/**
 * Whether a scanned literal is allowed. A literal ending in a dot must be a registered family — so a template truncated
 * at a placeholder (`fabric.${x}` reports `fabric.`, `fabric.ledger.event.${kind}` reports the family) is allowed only
 * for a registered family, and the bare prefix is not a registered family. The one wildcard exempted is the stream
 * pattern `fabric.>`: it names a JetStream stream's subjects, never a publish subject (which `resolveSubject` rejects).
 * Anything else must resolve to an entry.
 */
export function literalAllowed(literal: string, registry: readonly SubjectEntry[] = FABRIC_SUBJECTS): boolean {
	if (literal === "fabric.>") return true;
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
	const bySubject = new Map<string, SubjectEntry>();
	for (const entry of entries) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
		const { subject, class: cls, legacy, summary } = entry as Partial<SubjectEntry>;
		if (typeof subject !== "string" || !validEntrySubject(subject) || bySubject.has(subject)) return false;
		if (cls !== "authoritative" && cls !== "derived") return false;
		if (typeof legacy !== "boolean" || typeof summary !== "string") return false;
		bySubject.set(subject, entry as SubjectEntry);
	}
	// A snapshot that omits a static subject is truncated or wrong, not a deliberate removal: removals ship as a
	// static-registry change with a version bump, never as a remote snapshot silently downgrading lease subjects
	// to unregistered/authoritative-by-default for resolveSubject consumers. Presence alone is not enough: a
	// same/higher-version snapshot must not reclassify a static subject either — pin `class` and `legacy` for
	// every static entry, so e.g. `fabric.lease.claim`/`fabric.ledger.event.` can never become `derived` remotely.
	if (!FABRIC_SUBJECTS.every((entry) => {
		const remote = bySubject.get(entry.subject);
		return remote !== undefined && remote.class === entry.class && remote.legacy === entry.legacy;
	})) return false;
	// An extra exact or longer-family entry is preferred by resolveSubject over a static family, so it must not
	// reclassify subjects the static registry already classifies: probe a member of the extra entry under the
	// static registry and refuse when that class differs.
	const staticSubjects = new Set(FABRIC_SUBJECTS.map((entry) => entry.subject));
	for (const entry of bySubject.values()) {
		if (staticSubjects.has(entry.subject)) continue;
		const probe = entry.subject.endsWith(".") ? `${entry.subject}probe` : entry.subject;
		const resolved = resolveSubject(probe);
		if (resolved !== null && resolved.class !== entry.class) return false;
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
		// F-5: never downgrade. A snapshot older than the static registry or than the one already loaded is a stale
		// replica's answer: ignore it (keeping any good snapshot still served) instead of replacing newer entries.
		const minimumVersion = Math.max(FABRIC_SUBJECTS_VERSION, this.snapshot?.version ?? 0);
		if (loaded.version < minimumVersion) {
			if (this.snapshot === null) this.lastFailure = "invalid";
			return;
		}
		this.snapshot = Object.freeze({ version: loaded.version, entries: Object.freeze(loaded.entries.map((entry) => Object.freeze({ ...entry }))) });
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
		// A good snapshot still inside its TTL is served even after a transient reload failure: fail-open means
		// serve the last good snapshot while it is fresh, not degrade to static on the first failed refresh.
		if (this.snapshot !== null && this.loadedAt !== null && this.now() - this.loadedAt < this.options.ttlMs) return null;
		if (this.snapshot !== null && this.loadedAt !== null) return "stale";
		if (this.lastFailure !== null) return this.lastFailure;
		return "never-loaded";
	}
}
