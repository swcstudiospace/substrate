/**
 * The collectors' side of the data plane surface CF-COLLECTORS-01 to 17. Every call is fail-open: an unreachable or
 * switched-off data plane leaves each collector doing what it did before, and nothing here ever throws into a pass
 * for a server that did not answer. Moves go through `dataplane_act`; reports that repeat (checkpoints, snapshots,
 * attestations, brief deliveries) are ledger events the server reads. Collectors pass every few seconds, so no call
 * is made per pass: it is made when it says something new, or as often as the server needs to hear that nothing
 * changed, and one the server does not take is retried after a doubling wait.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { callTool, dataplaneEnabled, parseObject, postEvent, serverUrl, type Env, type Link } from "../../projector/src/dataplane/client.ts";
import { resolveBearer } from "../../cli/src/token.ts";
import { redact } from "../../mcp-server/src/redact.ts";

export type Feature = `CF-COLLECTORS-${string}`;

export interface Rec {
	readonly key: string;
	readonly state: string;
	readonly data: Record<string, unknown>;
}

export type Reply = { readonly ok: true; readonly record: Rec; readonly replayed: boolean } | { readonly ok: false; readonly code: string; readonly error: string };

/** `null` everywhere means the data plane did not answer. */
export interface Plane {
	readonly surface: string;
	/** The last move was refused because the server serves no data plane here, as opposed to not answering. */
	off?(): boolean;
	create(feature: Feature, input: Record<string, unknown>): Promise<Reply | null>;
	act(feature: Feature, key: string, action: string, input?: Record<string, unknown>): Promise<Reply | null>;
	list(feature: Feature, filter?: { state?: string | string[]; keyPrefix?: string }): Promise<Rec[] | null>;
	query(feature: Feature, name: string, input: Record<string, unknown>): Promise<unknown>;
	/** A ledger report of this surface; `action` is the report's name. */
	report(action: string, payload: Record<string, unknown>): Promise<boolean>;
}

const REPORT_LIMIT = 500;
/** Replies that mean the server serves no data plane for this surface; retrying cannot succeed until it is configured. */
const SWITCHED_OFF: ReadonlySet<unknown> = new Set(["dataplane.disabled", "dataplane.unknown-feature"]);

export function httpPlane(surface: string, env: Env = process.env): Plane | null {
	if (!dataplaneEnabled(env)) return null;
	const link: Link = { surface, env, fetchImpl: (url, init) => fetch(url, init) };
	let off = false;
	// A switched-off or unavailable data plane did not take the call: the collector carries on as without one.
	const reply = (outcome: Record<string, unknown> | null): Reply | null => {
		off = SWITCHED_OFF.has(outcome?.["code"]);
		return outcome === null || off || outcome["code"] === "dataplane.unavailable" ? null : (outcome as Reply);
	};
	return {
		surface,
		off: () => off,
		create: async (feature, input) => reply(await callTool(link, "dataplane_act", { feature, action: "create", input })),
		act: async (feature, key, action, input = {}) => reply(await callTool(link, "dataplane_act", { feature, action, key, input })),
		async list(feature, filter = {}) {
			const outcome = await callTool(link, "dataplane_get", { feature, limit: REPORT_LIMIT, ...(filter.state === undefined ? {} : { state: filter.state }), ...(filter.keyPrefix === undefined ? {} : { key_prefix: filter.keyPrefix }) });
			return outcome?.["ok"] === true && Array.isArray(outcome["records"]) ? (outcome["records"] as Rec[]) : null;
		},
		async query(feature, name, input) {
			const outcome = await callTool(link, "dataplane_query", { feature, query: name, input });
			return outcome?.["ok"] === true ? outcome["result"] : null;
		},
		report: async (action, payload) => (await postEvent(link, { kind: "note", summary: action, payload: { ...payload, action } })).ok,
	};
}

export const collectorHost = (env: Env = process.env): string => (env.SUBSTRATE_HOST_ID?.trim() || hostname()).replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 128) || "host";

const sha256 = (text: string | Uint8Array): string => createHash("sha256").update(text).digest("hex");

const reported = new WeakMap<Plane, Map<string, unknown>>();

/** What this process last told the server through `plane`; a restart says it all once more. */
function memory(plane: Plane): Map<string, unknown> {
	let known = reported.get(plane);
	if (known === undefined) {
		known = new Map();
		reported.set(plane, known);
	}
	return known;
}

/** An unchanged call is made again this often: drift counts, session snapshots, identity names. */
export const FORMAT_REPORT_MS = 3_600_000;
/** The first wait after a call the server refused or did not answer; it doubles up to {@link FORMAT_REPORT_MS}. */
export const RETRY_MS = 30_000;
/** How long the fetched rules and identity mappings are used before an operator's change is looked for. */
export const REFRESH_MS = 300_000;

interface Said {
	readonly says: string;
	readonly at: number;
	readonly wait: number;
	readonly taken: boolean;
}

/**
 * Makes `call`, which answers whether the server took it, unless the last one under `id` said the same and its wait
 * is not over: `resendMs` after a taken one, the doubling retry wait after another.
 */
async function once(plane: Plane, id: string, says: string, now: number, call: () => Promise<boolean>, resendMs: number = FORMAT_REPORT_MS): Promise<void> {
	const known = memory(plane);
	const last = known.get(id) as Said | undefined;
	const same = last !== undefined && last.says === says;
	if (same && now - last.at < last.wait) return;
	const taken = await call();
	const wait = taken ? resendMs : same && !last.taken ? Math.min(last.wait * 2, FORMAT_REPORT_MS) : RETRY_MS;
	known.set(id, { says, at: now, wait, taken });
}

/** The state of the record a create names, whether this call made it or replayed it. */
const recordOf = (reply: Reply | null): Rec | null => (reply?.ok === true ? reply.record : null);

// ── 04 source lease ──────────────────────────────────────────────────────────

export type LeaseState = "held" | "refused" | "unleased";

export class SourceLease {
	readonly instanceId = `${process.pid}-${crypto.randomUUID()}`;
	private key: string | null = null;
	private fence = 0;
	private lost = false;
	/** What the last call to the server settled, and until when it stands. */
	private settled: { readonly state: LeaseState; readonly until: number } | null = null;

	constructor(
		private readonly plane: Plane,
		readonly host: string,
		readonly collector: string,
		private readonly sourceRoot: string,
		private readonly ttlSeconds = 60,
	) {}

	/**
	 * Takes or renews the lease; call before each pass. `refused`: another instance holds the source, or this one
	 * was fenced, so nothing may be emitted. `unleased`: the server did not answer, so the pass runs as before.
	 * A held lease is renewed every third of its ttl, and a refused one asked for again once per ttl.
	 */
	async tick(now: number = Date.now()): Promise<LeaseState> {
		if (this.lost) return "refused";
		if (this.settled !== null && now < this.settled.until) return this.settled.state;
		const state = await this.renewOrAcquire();
		const ttl = this.ttlSeconds * 1000;
		const wait = state === "held" ? ttl / 3 : state === "refused" || this.plane.off?.() === true ? ttl : ttl / 6;
		this.settled = { state, until: now + wait };
		return state;
	}

	private async renewOrAcquire(): Promise<LeaseState> {
		if (this.fence > 0 && this.key !== null) {
			const renewed = await this.plane.act("CF-COLLECTORS-04", this.key, "renew", { instanceId: this.instanceId, fence: this.fence, ttlSeconds: this.ttlSeconds });
			if (renewed === null) return "unleased";
			if (renewed.ok) return "held";
			// Refused: taken over, or expired and possibly free again. A stalled holder stops for good when another took it.
			const current = recordOf(await this.plane.create("CF-COLLECTORS-04", this.input()));
			if (current !== null && current.data["instanceId"] !== this.instanceId) {
				this.lost = true;
				return "refused";
			}
		}
		return this.acquire();
	}

	async release(): Promise<void> {
		if (this.key !== null && this.fence > 0) await this.plane.act("CF-COLLECTORS-04", this.key, "release", { instanceId: this.instanceId });
		this.fence = 0;
		this.settled = null;
	}

	private input(): Record<string, unknown> {
		return { host: this.host, collector: this.collector, sourceRoot: this.sourceRoot };
	}

	private async acquire(): Promise<LeaseState> {
		const made = await this.plane.create("CF-COLLECTORS-04", this.input());
		if (made === null) return "unleased";
		if (!made.ok) return "refused";
		this.key = made.record.key;
		// A dead holder's lease is expired here when the sweep has not yet done it; refused while it is live.
		if (made.record.state === "held") await this.plane.act("CF-COLLECTORS-04", this.key, "expire");
		const taken = await this.plane.act("CF-COLLECTORS-04", this.key, "acquire", { instanceId: this.instanceId, ttlSeconds: this.ttlSeconds });
		if (taken === null) return "unleased";
		if (!taken.ok) return "refused";
		this.fence = Number(taken.record.data["fence"]);
		return "held";
	}
}

// ── 02 rescans ───────────────────────────────────────────────────────────────

export interface RescanRange {
	readonly sourceId: string;
	readonly fromOffset: number;
	readonly toOffset: number;
}

/** What re-sending a range did; a string says the source cannot give it. */
export type Resent = { readonly linesRead: number; readonly keys: readonly string[]; readonly refused: number } | "missing" | "truncated";

/** How often the collector looks for rescans an operator asked for. */
export const RESCAN_POLL_MS = 60_000;

/** Claims and serves this host's rescans. Offsets are never touched: `resend` only reads the range and posts it. */
export async function serveRescans(plane: Plane, lease: SourceLease, resend: (range: RescanRange) => Promise<Resent>, now: number = Date.now()): Promise<void> {
	const source = `${lease.host}|${lease.collector}|`;
	const serve = async (record: Rec): Promise<boolean> => {
		const { sourceId, fromOffset, toOffset } = record.data;
		if (typeof sourceId !== "string" || typeof fromOffset !== "number" || typeof toOffset !== "number") return false;
		if (record.state === "requested") {
			const claimed = await plane.act("CF-COLLECTORS-02", record.key, "claim", { instanceId: lease.instanceId });
			if (claimed?.ok !== true) return false;
		}
		const resent = await resend({ sourceId, fromOffset, toOffset });
		const answer =
			typeof resent === "string"
				? await plane.act("CF-COLLECTORS-02", record.key, "unavailable", { instanceId: lease.instanceId, problem: resent })
				: await plane.act("CF-COLLECTORS-02", record.key, "report", { instanceId: lease.instanceId, linesRead: resent.linesRead, keys: [...resent.keys], refused: resent.refused });
		return answer?.ok === true;
	};
	await once(
		plane,
		`rescans|${source}`,
		"",
		now,
		async () => {
			const open = await plane.list("CF-COLLECTORS-02", { keyPrefix: source, state: ["requested", "claimed"] });
			// A served rescan leaves these states, and an operator may ask for it again: only a refused one waits.
			for (const record of open ?? []) await once(plane, `rescan|${record.key}`, "", now, () => serve(record), 0);
			return open !== null;
		},
		RESCAN_POLL_MS,
	);
}

// ── 03 checkpoint mirror ─────────────────────────────────────────────────────

export type Positions = Record<string, string>;

/**
 * The positions a starting collector resumes from. With no local state the mirrored ones are fetched (the record
 * moves to regressed, then restoring); null means keep today's behaviour.
 */
export async function restoreCheckpoint(plane: Plane, lease: SourceLease, now: number = Date.now()): Promise<Positions | null> {
	const key = `${lease.host}|${lease.collector}`;
	let positions: Positions | null = null;
	await once(plane, `restore|${key}`, "", now, async () => {
		const found = await plane.list("CF-COLLECTORS-03", { keyPrefix: key });
		let record = found?.find((item) => item.key === key) ?? null;
		if (record === null || record.state === "retired") return found !== null;
		if (record.state === "current") record = recordOf(await plane.act("CF-COLLECTORS-03", key, "regress", { positions: {}, fresh: true })) ?? record;
		if (record.state === "regressed") record = recordOf(await plane.act("CF-COLLECTORS-03", key, "fetch", { instanceId: lease.instanceId })) ?? record;
		if (record.state !== "restoring") return false;
		positions = record.data["positions"] as Positions;
		return true;
	});
	return positions;
}

/** Below the server's payload bound (16000 bytes), past which an event loses its whole payload, action included. */
const REPORT_BYTES = 12_000;

function parts(positions: Positions): Positions[] {
	const made: Positions[] = [];
	let part: Positions = {};
	let bytes = 0;
	for (const [source, position] of Object.entries(positions)) {
		const size = Buffer.byteLength(source) + position.length + 8;
		if (bytes > 0 && bytes + size > REPORT_BYTES) {
			made.push(part);
			part = {};
			bytes = 0;
		}
		part[source] = position;
		bytes += size;
	}
	made.push(part);
	return made;
}

export async function mirrorCheckpoint(plane: Plane, lease: SourceLease, positions: Positions, now: number = Date.now()): Promise<void> {
	const known = memory(plane);
	const id = `checkpoint|${lease.host}|${lease.collector}`;
	const last = known.get(id) as Positions | undefined;
	const moved = last === undefined ? positions : Object.fromEntries(Object.entries(positions).filter(([source, position]) => last[source] !== position));
	if (last !== undefined && Object.keys(moved).length === 0) return;
	const send = async (): Promise<boolean> => {
		if (last === undefined) {
			const made = await plane.create("CF-COLLECTORS-03", { host: lease.host, collector: lease.collector, instanceId: lease.instanceId, generation: 1, positions });
			if (made?.ok !== true) return false;
			// The first positions are the record itself; the report carries every later one.
			if (!made.replayed) {
				known.set(id, { ...positions });
				return true;
			}
		}
		// All of it when it fits one event, so a restoring record sees every source; else what moved, in parts.
		const all = parts(positions);
		for (const part of all.length === 1 ? all : parts(moved)) {
			if (!(await plane.report("collector.checkpoint.report", { host: lease.host, collector: lease.collector, instanceId: lease.instanceId, positions: part }))) return false;
		}
		known.set(id, { ...positions });
		return true;
	};
	// A refused create waits whatever has moved since; a report that was not taken is sent at once when more has.
	await once(plane, `${id}|send`, last === undefined ? "create" : JSON.stringify(moved), now, send, 0);
}

// ── 05 open sessions ─────────────────────────────────────────────────────────

/** The server closes a session only once this many snapshots in a row omit it. */
const SNAPSHOTS_PER_CHANGE = 3;

/**
 * Registers every listed session and sends the snapshot the server compares them against: on as many passes as the
 * server needs to close a session when the list changes, then as a reminder.
 */
export async function reportSessions(plane: Plane, lease: SourceLease, sessions: readonly string[], known: Set<string>, now: number = Date.now()): Promise<void> {
	for (const sessionId of sessions) {
		if (known.has(sessionId)) continue;
		await once(plane, `session|${sessionId}`, "", now, async () => {
			const made = await plane.create("CF-COLLECTORS-05", { host: lease.host, collector: lease.collector, instanceId: lease.instanceId, sessionId });
			if (made?.ok !== true) return false;
			known.add(sessionId);
			return true;
		});
	}
	const sent = memory(plane);
	const id = `snapshot|${lease.host}|${lease.collector}`;
	const listed = [...sessions].sort().join("\n");
	const last = sent.get(id) as { listed: string; more: number } | undefined;
	const current = last?.listed === listed ? last : { listed, more: SNAPSHOTS_PER_CHANGE - 1 };
	sent.set(id, current);
	await once(plane, `${id}|send`, `${current.more}|${listed}`, now, async () => {
		const taken = await plane.report("collector.session.snapshot", { host: lease.host, collector: lease.collector, instanceId: lease.instanceId, sessions });
		if (taken && current.more > 0) current.more -= 1;
		return taken;
	});
}

// ── 14 harness identities ────────────────────────────────────────────────────

export type IdentitySource = "herdr-agent" | "claude-mem-platform";

/** Reports names that have no mapping and returns the approved mappings, raw name to surface; null before the first answer. */
export async function syncIdentities(plane: Plane, source: IdentitySource, unmapped: ReadonlyMap<string, number>, now: number = Date.now()): Promise<Map<string, string> | null> {
	for (const [rawName, seenCount] of unmapped) {
		await once(plane, `identity|${source}|${rawName}`, "", now, async () => (await plane.create("CF-COLLECTORS-14", { source, rawName, seenCount }))?.ok === true);
	}
	const known = memory(plane);
	const id = `mappings|${source}`;
	await once(
		plane,
		id,
		"",
		now,
		async () => {
			const records = await plane.list("CF-COLLECTORS-14", { keyPrefix: `${source}|`, state: ["approved", "applied"] });
			if (records === null) return false;
			known.set(`${id}|map`, new Map(records.map((record) => [String(record.data["rawName"]), String(record.data["surface"])])));
			return true;
		},
		REFRESH_MS,
	);
	return (known.get(`${id}|map`) as Map<string, string> | undefined) ?? null;
}

// ── 15 format drift ──────────────────────────────────────────────────────────

export type DriftProblem = "unknown-type" | "field-type" | "unparsable";
export interface FormatRule {
	readonly rawType: string;
	readonly rule: { readonly action: "map" | "drop"; readonly kind?: string } | null;
	readonly ruleVersion: number;
	readonly key: string;
	readonly state: string;
	readonly expectedFields: readonly string[];
}

/** Counts what a pass could not read as expected, and applies the operator's rules. Field names only, never values. */
export class FormatDrift {
	private readonly seen = new Map<string, { rawType: string; problem: DriftProblem; fieldNames: Set<string>; occurrences: number }>();
	/** The formats the server holds a record of; further lines are counted as reports. */
	private readonly recorded = new Set<string>();
	private readonly handled = new Map<string, { rule: FormatRule; lines: number; fields: Set<string> }>();
	private rules = new Map<string, FormatRule>();
	/** Lines a drop rule removed, over the life of the process. */
	dropped = 0;

	constructor(private readonly collector: string) {}

	note(rawType: string, problem: DriftProblem, fieldNames: readonly string[]): void {
		const id = `${problem}|${rawType}`;
		const entry = this.seen.get(id) ?? { rawType, problem, fieldNames: new Set<string>(), occurrences: 0 };
		for (const name of fieldNames.slice(0, 50)) entry.fieldNames.add(name);
		entry.occurrences += 1;
		this.seen.set(id, entry);
	}

	/** The operator's rule for a line of `rawType`, counting the line as handled under it; null keeps the built-in mapping. */
	ruleFor(rawType: string, fieldNames: readonly string[]): FormatRule["rule"] {
		const found = this.rules.get(rawType);
		if (found === undefined || found.rule === null) return null;
		const entry = this.handled.get(rawType) ?? { rule: found, lines: 0, fields: new Set(fieldNames) };
		entry.lines += 1;
		for (const name of found.expectedFields) if (!fieldNames.includes(name)) entry.fields = new Set(fieldNames);
		this.handled.set(rawType, entry);
		if (found.rule.action === "drop") this.dropped += 1;
		return found.rule;
	}

	/** Sends the counts and fetches the current rules. Best effort: it never holds back a pass. */
	async flush(plane: Plane, now: number = Date.now()): Promise<void> {
		for (const [id, entry] of this.seen) {
			await once(plane, `format|${this.collector}|${id}`, "", now, async () => {
				const counted = { collector: this.collector, rawType: entry.rawType.slice(0, 100), problem: entry.problem, occurrences: entry.occurrences };
				if (this.recorded.has(id)) {
					if (!(await plane.report("collector.format.seen", counted))) return false;
				} else {
					const made = await plane.create("CF-COLLECTORS-15", { ...counted, fieldNames: [...entry.fieldNames].slice(0, 100) });
					if (made?.ok !== true) return false;
					// The record holds the first count; a record that was already there gets it as a report.
					if (made.replayed && !(await plane.report("collector.format.seen", counted))) return false;
					this.recorded.add(id);
				}
				this.seen.delete(id);
				return true;
			});
		}
		const rulesId = `rules|${this.collector}`;
		for (const [rawType, { rule, lines, fields }] of this.handled) {
			const failed = rule.expectedFields.some((name) => !fields.has(name));
			const move = async (action: string, input: Record<string, unknown>): Promise<boolean> => {
				const taken = (await plane.act("CF-COLLECTORS-15", rule.key, action, input))?.ok === true;
				// The move changed the rule's state, so the cached rules are stale.
				if (taken) memory(plane).delete(rulesId);
				return taken;
			};
			if (rule.state === "ruled") await once(plane, `applied|${rule.key}`, String(rule.ruleVersion), now, () => move("applied", { ruleVersion: rule.ruleVersion, lines }));
			if (failed) await once(plane, `redetect|${rule.key}`, String(rule.ruleVersion), now, () => move("redetect", { ruleVersion: rule.ruleVersion, fieldNames: [...fields].slice(0, 100) }));
			this.handled.delete(rawType);
		}
		await once(
			plane,
			rulesId,
			"",
			now,
			async () => {
				const rules = (await plane.query("CF-COLLECTORS-15", "rules", { collector: this.collector })) as FormatRule[] | null | undefined;
				if (!Array.isArray(rules)) return false;
				this.rules = new Map(rules.map((rule) => [rule.rawType, rule]));
				return true;
			},
			REFRESH_MS,
		);
	}
}

// ── 07 commit manifests ──────────────────────────────────────────────────────

export interface ManifestCommit {
	readonly repo: string;
	readonly sha: string;
	readonly branch: string;
	readonly committedAt: string;
	readonly subject: string;
	readonly files: readonly string[];
	readonly filesTruncated: boolean;
}

/** Parses `git log --format=%x00%H%x00%cI%x00%s --name-only`. */
export function parseManifest(log: string, repo: string, branch: string): ManifestCommit[] {
	const parts = log.split("\0");
	const commits: ManifestCommit[] = [];
	for (let at = 1; at + 2 < parts.length; at += 3) {
		const [sha = "", committedAt = "", rest = ""] = parts.slice(at, at + 3);
		const [subject = "", ...files] = rest.split("\n").filter(Boolean);
		commits.push({ repo, sha, branch, committedAt, subject: redact(subject).slice(0, 400), files: files.slice(0, 50), filesTruncated: files.length > 50 });
	}
	return commits;
}

export async function submitManifest(plane: Plane, commits: readonly ManifestCommit[], sent: Set<string>): Promise<void> {
	for (const commit of commits) {
		if (sent.has(commit.sha)) continue;
		const made = await plane.create("CF-COLLECTORS-07", { ...commit });
		if (made !== null) sent.add(commit.sha);
		// No data plane here: the next commit would be refused the same way.
		else if (plane.off?.() === true) return;
	}
}

// ── 09 transcript custody ────────────────────────────────────────────────────

const CHUNK_BYTES = 131_072;

/** Cuts redacted text into UTF-8 chunks of at most {@link CHUNK_BYTES} bytes, on character boundaries. */
export function chunksOf(text: string): string[] {
	const bytes = Buffer.from(text);
	const chunks: string[] = [];
	for (let from = 0; from < bytes.length; ) {
		let to = Math.min(from + CHUNK_BYTES, bytes.length);
		while (to < bytes.length && ((bytes[to] as number) & 0xc0) === 0x80) to -= 1;
		chunks.push(bytes.toString("utf8", from, to));
		from = to;
	}
	return chunks.length === 0 ? [""] : chunks;
}

/**
 * Uploads a redacted transcript until the server holds it; returns its reference (the record key), or null with the
 * local copy unchanged so a later stop retries. Stops at `deadline`.
 */
export async function uploadTranscript(plane: Plane, copy: { conversationId: string; host: string; repo?: string | undefined; text: string }, deadline: number): Promise<string | null> {
	const bytes = Buffer.from(copy.text);
	const chunks = chunksOf(copy.text);
	const offered = await plane.create("CF-COLLECTORS-09", { conversationId: copy.conversationId, host: copy.host, ...(copy.repo === undefined ? {} : { repo: copy.repo }), sha256: sha256(bytes), bytes: bytes.length, chunks: chunks.length });
	if (offered?.ok !== true) return null;
	const { key } = offered.record;
	if (offered.record.state === "held") return key;
	for (const [index, text] of chunks.entries()) {
		if (Date.now() >= deadline) return null;
		const sent = await plane.act("CF-COLLECTORS-09", key, "upload", { index, text });
		if (sent === null) return null;
		if (sent.ok) return key;
	}
	return null;
}

// ── 16 installed hooks ───────────────────────────────────────────────────────

export type InstalledHook = "git-post-commit" | "muse-post-tool-use" | "muse-redactor" | "cursor-stop";

/** The installed file as the release wrote it: the per-host substitutions and generated header undone. */
export function installedContent(hook: InstalledHook, content: string): string {
	if (hook === "muse-redactor") return content.startsWith("// Generated by ") ? content.slice(content.indexOf("\n") + 1) : content;
	if (hook !== "git-post-commit") return content;
	const baked = /SUBSTRATE_COLLECTORS_SRC="\$\{SUBSTRATE_COLLECTORS_SRC:-([^}]*)\}"/.exec(content)?.[1];
	return baked === undefined || baked === "" ? content : content.replaceAll(baked, "__SUBSTRATE_COLLECTORS_SRC__");
}

/** An unchanged hook is attested again this often; the server calls one unheard for a day silent. */
export const HOOK_HEARTBEAT_MS = 6 * 3_600_000;

/** Attests each installed hook file that exists; the server computes what it should be. */
export async function attestHooks(plane: Plane, host: string, installs: readonly { hook: InstalledHook; target: string }[], now: number = Date.now()): Promise<void> {
	const known = memory(plane);
	for (const { hook, target } of installs) {
		let content: string;
		try {
			content = readFileSync(target, "utf8");
		} catch {
			continue;
		}
		const attestation = { host, hook, target, installedSha256: sha256(installedContent(hook, content)) };
		const id = `hook|${host}|${hook}|${target}`;
		await once(
			plane,
			id,
			attestation.installedSha256,
			now,
			async () => {
				if (!known.has(`${id}|recorded`)) {
					const made = await plane.create("CF-COLLECTORS-16", attestation);
					if (made?.ok !== true) return false;
					known.set(`${id}|recorded`, true);
					if (!made.replayed) return true;
				}
				return plane.report("collector.hook.attested", attestation);
			},
			HOOK_HEARTBEAT_MS,
		);
	}
}

// ── 17 brief delivery ────────────────────────────────────────────────────────

export interface BriefOutcome {
	readonly host: string;
	readonly repo: string;
	readonly etag: string | null;
	readonly quality: "live" | "degraded" | "snapshot";
	readonly writtenAt: string;
	readonly failure: string | null;
	readonly missing?: boolean;
}

/** An unchanged brief is reported again this often; the server calls one older than an hour stale. */
export const BRIEF_HEARTBEAT_MS = 900_000;

export async function reportBrief(plane: Plane, outcome: BriefOutcome): Promise<void> {
	const { missing, ...input } = outcome;
	const known = memory(plane);
	const id = `brief|${outcome.host}|${outcome.repo}`;
	const last = known.get(id) as { says: string; at: number; recorded: boolean } | undefined;
	const says = JSON.stringify([outcome.etag, outcome.quality, outcome.failure, missing === true]);
	const at = Date.parse(outcome.writtenAt);
	if (last !== undefined && last.says === says && at - last.at < BRIEF_HEARTBEAT_MS) return;
	let recorded = last?.recorded === true;
	if (!recorded && outcome.failure === null && missing !== true) {
		const made = await plane.create("CF-COLLECTORS-17", input);
		if (made?.ok === true) {
			recorded = true;
			if (!made.replayed) {
				known.set(id, { says, at, recorded });
				return;
			}
		} else if (made !== null) {
			// Refused: asked again when the brief says something new, or at the next heartbeat.
			known.set(id, { says, at, recorded });
			return;
		}
	}
	if (await plane.report("collector.brief.delivered", { ...outcome })) known.set(id, { says, at, recorded });
}

// ── 11, 12, 13 claude-mem ────────────────────────────────────────────────────

/** What the collector wrote for one claude-mem row. */
export interface ForwardedWrite {
	readonly database: string;
	readonly sourceEvent: string;
	readonly revision: string;
	readonly bodyDigest: string;
	readonly repo: string;
}

/** Follows a written row; a row already followed at another revision is reported as revised and superseded. */
export async function trackForwarded(plane: Plane, write: ForwardedWrite): Promise<void> {
	const made = await plane.create("CF-COLLECTORS-11", { ...write });
	if (made?.ok !== true || !made.replayed || made.record.data["revision"] === write.revision || made.record.data["bodyDigest"] === write.bodyDigest) return;
	const reported = await plane.act("CF-COLLECTORS-11", made.record.key, "report", { revision: write.revision, bodyDigest: write.bodyDigest, change: "revised" });
	if (reported?.ok === true) await plane.act("CF-COLLECTORS-11", made.record.key, "supersede");
}

/** Reports followed rows the readable database no longer holds, or that now belong to another repository. */
export async function reportGone(plane: Plane, database: string, rows: (sourceEvents: readonly string[]) => ReadonlyMap<string, { repo: string | null }>): Promise<void> {
	const tracked = (await plane.query("CF-COLLECTORS-11", "tracked", { database })) as { sourceEvent: string; state: string; revision: string; bodyDigest: string; repo: string }[] | null | undefined;
	if (!Array.isArray(tracked)) return;
	const followed = tracked.filter((row) => row.state === "current" || row.state === "superseded");
	const present = rows(followed.map((row) => row.sourceEvent));
	for (const row of followed) {
		const found = present.get(row.sourceEvent);
		if (found !== undefined && (found.repo === null || found.repo === row.repo)) continue;
		const change = found === undefined ? { change: "deleted" } : { change: "remapped", newRepo: found.repo };
		await plane.act("CF-COLLECTORS-11", `${database}|${row.sourceEvent}`, "report", { revision: row.revision, bodyDigest: row.bodyDigest, ...change });
	}
}

/** Flags a session with sensitive observations. False: not recorded, so the caller retries on the next pass. */
export async function flagSensitive(plane: Plane, database: string, contentSessionId: string, observations: number): Promise<boolean> {
	const made = await plane.create("CF-COLLECTORS-12", { database, contentSessionId, observations });
	// With no data plane there is no hold to record, so the row is not kept waiting for one.
	if (made === null) return plane.off?.() === true;
	if (!made.ok) return false;
	if (made.record.state === "released" && observations > Number(made.record.data["observations"])) {
		return (await plane.act("CF-COLLECTORS-12", made.record.key, "reflag", { observations }))?.ok === true;
	}
	return true;
}

export interface Backfill {
	readonly key: string;
	readonly project: string;
	readonly repo: string;
	readonly state: string;
}

/** Proposes the skipped project names (never their text) and returns the mappings an operator approved. */
export async function syncMappings(plane: Plane, skipped: ReadonlySet<string>): Promise<Backfill[] | null> {
	for (const project of skipped) await plane.create("CF-COLLECTORS-13", { project: project.slice(0, 200), repo: "-" });
	const records = await plane.list("CF-COLLECTORS-13", { state: ["approved", "backfilling", "complete"] });
	return records?.map((record) => ({ key: record.key, state: record.state, project: String(record.data["project"]), repo: String(record.data["repo"]) })) ?? null;
}

/** Whether a backfill may send its next batch: false once an operator revoked it, or when the server cannot say. */
export async function backfillOpen(plane: Plane, key: string): Promise<boolean> {
	const records = await plane.list("CF-COLLECTORS-13", { keyPrefix: key });
	return records?.some((record) => record.key === key && record.state === "backfilling") === true;
}

// ── 01 refused events ────────────────────────────────────────────────────────

/** Holds the redacted body of a refused event on the server. False keeps only today's refused-emits line. */
export async function holdRefused(plane: Plane, refusal: { host: string; collector: string; status: number; error: string; body: string }): Promise<boolean> {
	const body = parseObject(refusal.body);
	const key = body?.["idempotency_key"];
	if (body === null || typeof key !== "string") return false;
	const { idempotency_key: _key, ...rest } = body;
	const held = await plane.create("CF-COLLECTORS-01", { host: refusal.host, collector: refusal.collector.replace(/[^A-Za-z0-9._-]/g, "-"), idempotencyKey: key, status: refusal.status, error: redact(refusal.error).slice(0, 400), body: rest });
	return held?.ok === true;
}

/** Posts one event with its idempotency key, for a rescan. */
export async function postKeyed(surface: string, body: string, env: Env = process.env): Promise<boolean> {
	const token = resolveBearer(surface, env);
	try {
		const response = await fetch(`${serverUrl(env)}/events`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-substrate-replay": "1", ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
			body,
			signal: AbortSignal.timeout(3000),
		});
		return response.status === 202;
	} catch {
		return false;
	}
}
