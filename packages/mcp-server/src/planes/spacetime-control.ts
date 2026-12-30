/**
 * The server's side of the control-plane module's live steering layer (ADR 0030 amendment): publishes live directive
 * rows, liveness verdicts and tail entries, and, only when reads are opted into, reads steering command metadata and
 * session last-seen times. Nothing read here authorises anything.
 *
 * `SUBSTRATE_SPACETIME_CONTROL`: `off` (default) builds no plane; `write` publishes; `readwrite` also reads.
 * `SUBSTRATE_SPACETIME_CONTROL_DB` names the database, `SUBSTRATE_SPACETIME_CONTROL_TOKEN` is the live writer's token.
 */
import { PlaneConfigError, type PlaneCallAuditor, type PlaneCallObserver } from "./plane-kit.ts";
import { spacetimeRequest, SpacetimeWriter, type SpacetimeFetch, type SpacetimeTarget } from "./spacetime.ts";

export const SPACETIME_CONTROL_MODES = ["off", "write", "readwrite"] as const;
/** Larger than the board's: a fan-out publishes one row per live session at once. */
export const SPACETIME_CONTROL_MAX_PENDING = 2_000;

export interface SpacetimeControlSettings extends SpacetimeTarget {
	mode: "write" | "readwrite";
}

/** Null while the flag is off or unset. Throws {@link PlaneConfigError} naming the variable only. */
export function loadSpacetimeControlSettings(env: Record<string, string | undefined>): SpacetimeControlSettings | null {
	const mode = env.SUBSTRATE_SPACETIME_CONTROL?.trim().toLowerCase() ?? "";
	if (mode === "" || mode === "off") return null;
	if (mode !== "write" && mode !== "readwrite") throw new PlaneConfigError("SUBSTRATE_SPACETIME_CONTROL must be off, write or readwrite");
	const database = env.SUBSTRATE_SPACETIME_CONTROL_DB?.trim() ?? "";
	if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(database)) throw new PlaneConfigError("SUBSTRATE_SPACETIME_CONTROL_DB must name a SpacetimeDB database");
	const token = env.SUBSTRATE_SPACETIME_CONTROL_TOKEN?.trim() ?? "";
	if (token === "") throw new PlaneConfigError("SUBSTRATE_SPACETIME_CONTROL_TOKEN is required while SUBSTRATE_SPACETIME_CONTROL is not off");
	return { mode, database, token };
}

/** Ids this plane will put in a query; anything else is never found. */
const SQL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type SqlRow = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** The first statement's rows of an HTTP SQL reply, keyed by column name. Throws on any other shape. */
export function parseSqlRows(reply: unknown): SqlRow[] {
	const first: unknown = Array.isArray(reply) ? reply[0] : undefined;
	const schema = isObject(first) ? first["schema"] : undefined;
	const elements = isObject(schema) ? schema["elements"] : undefined;
	const rows = isObject(first) ? first["rows"] : undefined;
	if (!Array.isArray(elements) || !Array.isArray(rows)) throw new Error("spacetime sql: unexpected reply");
	const columns = elements.map((element: unknown): string => {
		const name = isObject(element) ? element["name"] : undefined;
		const value = isObject(name) ? name["some"] : name;
		if (typeof value !== "string") throw new Error("spacetime sql: unnamed column");
		return value;
	});
	return rows.map((row: unknown): SqlRow => {
		if (!Array.isArray(row)) throw new Error("spacetime sql: unexpected row");
		return Object.fromEntries(columns.map((column, index) => [column, row[index]]));
	});
}

/** One SQL query over the HTTP API, with the caller's own token deciding what its views show. */
export async function spacetimeSql(target: SpacetimeTarget, send: SpacetimeFetch, sql: string, deadlineMs: number): Promise<SqlRow[]> {
	const response = await spacetimeRequest(target, send, "/sql", sql, deadlineMs, "text/plain");
	return parseSqlRows(await response.json());
}

export interface ControlSteeringCommand {
	commandId: string;
	targetSessionId: string;
	kind: "pause" | "resume" | "redirect" | "note" | "kill";
	state: "queued" | "applied" | "expired" | "rejected";
	createdAtMs: number;
}

export interface BoardSession {
	state: string;
	lastSeenMs: number;
}

export interface LiveDirectivePublish {
	directiveId: string;
	sessionId: string;
	sequence: number;
	bodyHash: string;
	queuedAtMs: number;
	expiresAtMs: number;
}

export interface LivenessPublish {
	sessionId: string;
	surface: string;
	repo: string;
	verdict: "live" | "quiet" | "lost" | "closed";
	observedAtMs: number;
	leaseExpiresAtMs: number;
	presenceSeenAtMs: number | null;
	missing: readonly string[];
}

export interface TailPublish {
	sessionId: string;
	receiptId: string;
	atMs: number;
	tool: string;
	outcome: string;
	argsKeys: readonly string[];
	summary: string | null;
}

const COMMAND_KINDS = ["pause", "resume", "redirect", "note", "kill"] as const;
const COMMAND_STATES = ["queued", "applied", "expired", "rejected"] as const;
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | null => values.find((candidate) => candidate === value) ?? null;

export class SpacetimeControlPlane extends SpacetimeWriter {
	private readonly reads: SpacetimeTarget | null;

	constructor(options: {
		settings: SpacetimeControlSettings | null;
		fetch?: SpacetimeFetch | undefined;
		deadlineMs?: number | undefined;
		observe?: PlaneCallObserver | undefined;
		audit?: PlaneCallAuditor | undefined;
	}) {
		const { settings, ...rest } = options;
		super({
			...rest,
			name: "spacetime-control",
			maxPending: SPACETIME_CONTROL_MAX_PENDING,
			settings: settings === null ? null : { database: settings.database, token: settings.token, mode: settings.mode === "readwrite" ? "enforce" : "shadow" },
		});
		this.reads = settings?.mode === "readwrite" ? settings : null;
	}

	publishDirective(row: LiveDirectivePublish): void {
		this.write("publish_live_directive", [row.directiveId, row.sessionId, row.sequence, row.bodyHash, row.queuedAtMs, row.expiresAtMs]);
	}

	advanceDirective(directiveId: string, state: "subscribed" | "delivered" | "retired"): void {
		this.write("advance_live_directive", [directiveId, state]);
	}

	/** Lets the client holding `identity` see this session's live directives. */
	bindSubscriber(identity: string, sessionId: string): void {
		this.write("bind_session_subscriber", [identity, sessionId]);
	}

	publishLiveness(row: LivenessPublish): void {
		this.write("publish_session_liveness", [
			row.sessionId,
			row.surface,
			row.repo,
			row.verdict,
			row.observedAtMs,
			row.leaseExpiresAtMs,
			row.presenceSeenAtMs ?? 0,
			row.missing.join(","),
		]);
	}

	appendTail(entry: TailPublish): void {
		this.write("append_session_tail", [entry.sessionId, entry.receiptId, entry.atMs, entry.tool, entry.outcome, entry.argsKeys.join(","), entry.summary ?? ""]);
	}

	closeTail(sessionId: string): void {
		this.write("close_session_tail", [sessionId]);
	}

	/** Null when the module holds no such command; undefined when reads are off or it cannot be read. */
	async steeringCommand(commandId: string): Promise<ControlSteeringCommand | null | undefined> {
		const rows = await this.select("live_steering_commands", "command_id", commandId);
		if (rows === undefined) return undefined;
		const row = rows[0];
		if (row === undefined) return null;
		const kind = oneOf(COMMAND_KINDS, row["kind"]);
		const state = oneOf(COMMAND_STATES, row["state"]);
		const target = row["target_session_id"];
		const createdAtMs = Number(row["created_at_ms"]);
		if (kind === null || state === null || typeof target !== "string" || !Number.isFinite(createdAtMs)) return undefined;
		return { commandId, targetSessionId: target, kind, state, createdAtMs };
	}

	/** Null when the board does not know the session; undefined when reads are off or it cannot be read. */
	async boardSession(sessionId: string): Promise<BoardSession | null | undefined> {
		const rows = await this.select("live_board_sessions", "session_id", sessionId);
		if (rows === undefined) return undefined;
		const row = rows[0];
		if (row === undefined) return null;
		const state = row["state"];
		const lastSeenMs = Number(row["last_seen_ms"]);
		return typeof state === "string" && Number.isFinite(lastSeenMs) ? { state, lastSeenMs } : undefined;
	}

	private async select(view: string, column: string, id: string): Promise<SqlRow[] | undefined> {
		const reads = this.reads;
		if (reads === null) return undefined;
		if (!SQL_ID.test(id)) return [];
		const result = await this.run(() => spacetimeSql(reads, this.send, `SELECT * FROM ${view} WHERE ${column} = '${id}'`, this.deadlineMs), this.deadlineMs, view);
		return result.ok ? result.value : undefined;
	}
}
