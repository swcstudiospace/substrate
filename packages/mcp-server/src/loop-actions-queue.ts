/**
 * The Muse Code Actions work-order queue (Muse Code Actions
 * programme, design §7): the Session Lane's durable queue —
 * fix-shaped work orders emitted by the Spark lane's escalation triggers
 * or by a human summons, claimed and worked by a Muse session spending
 * the Power pool's Wonder.
 *
 * The pattern is the HTIL bus's (`loop-htil-bus.ts`): a small driver
 * interface (Postgres over Bun SQL + in-memory, same contract), a facade
 * with typed refusals, the single memory-governance redaction scan over
 * every text a write would store, and lifecycle records reported
 * through an injected emitter — this module stays store-pure; the MCP
 * layer owns the emit wiring. The index table (`actions_work_orders`,
 * `index-migrations.ts` migration step 63) is the queue's truth; the emitted
 * events are its routing mirror, folded client-side by a drainer that
 * discovers orders through `events_query` on the queue session.
 *
 * Envelope discipline (`docs/event-vocabulary.md`, FOUND-02): the four
 * lifecycle transitions map onto the existing `note` kind with
 * `payload.action` `actions.work_order.opened` / `.claimed` /
 * `.completed` / `.failed`. No new EVENT_KIND is added — the design's
 * proposed kind names land as actions, which is the codebase's one
 * naming pattern for new lifecycle concepts (the HTIL bus's
 * `loop.htil.*` and the conformance runner's `loop.conformance.*` are
 * the precedents; the deviation from the design's proposal is recorded in `docs/event-vocabulary.md`). All four actions are
 * reserved (`reserved-actions.ts`): a reader trusts a claim or a result
 * by its action alone, so only the queue's own server-side emits write
 * them (through the `actions_work_order_*` tools).
 *
 * Claim semantics are first-claim-wins on the stored record: the claim
 * is one conditional update that lands only while the order is `open`
 * (or its standing claim is stale — see {@link ACTIONS_CLAIM_STALE_MS}),
 * so two drainers racing one order cannot both hold it. Closing an
 * order is likewise conditional on the caller being the standing
 * claimant. The order shape is the design's (§7.3), transport-
 * independent: `id`, `engine`, `repo`, `ref`, `head_sha`, `task`,
 * `trigger`, `requester`, then the lifecycle fields.
 *
 * The wake path is event-driven, never polled: the Postgres driver
 * issues `pg_notify` on {@link ACTIONS_QUEUE_NOTIFY_CHANNEL} after every
 * landed lifecycle write, and `loop-actions-queue-watch.ts` LISTENs on
 * it, refreshing a wake-signal file a session's hook can test cheaply.
 * The NOTIFY is a hint, never the record — the table stays the truth, so
 * a lost wake degrades to the watcher's next refresh, never to a lost
 * order. The in-memory driver has no wake: in-process consumers read it
 * directly.
 */
import { randomUUID } from "node:crypto";
import { SQL } from "bun";
import { scanWorkbook } from "./loop-workbook-registry.ts";

/** The session the queue's lifecycle events are emitted under — the drainer's discovery key. */
export const ACTIONS_QUEUE_SESSION_ID = "muse-actions-queue";

/** The Postgres NOTIFY channel the queue's wake path rides: the Postgres driver notifies it after every landed lifecycle write, and the watcher (`loop-actions-queue-watch.ts`) LISTENs on it. The payload is a hint — `{"order_id", "action"}` — never the record. */
export const ACTIONS_QUEUE_NOTIFY_CHANNEL = "actions_work_orders";

/** The `payload.action` an order opening maps onto (kind `note`). No new event kind is added. */
export const ACTIONS_WORK_ORDER_OPENED_ACTION = "actions.work_order.opened";

/** The `payload.action` a claim maps onto (kind `note`). No new event kind is added. */
export const ACTIONS_WORK_ORDER_CLAIMED_ACTION = "actions.work_order.claimed";

/** The `payload.action` a completion maps onto (kind `note`). No new event kind is added. */
export const ACTIONS_WORK_ORDER_COMPLETED_ACTION = "actions.work_order.completed";

/** The `payload.action` a failure maps onto (kind `note`). No new event kind is added. */
export const ACTIONS_WORK_ORDER_FAILED_ACTION = "actions.work_order.failed";

/** The closed set of engines an order can name (design §7.3): the Spark lane, the session lane, or Spark-first-with-escalation. */
export const ACTIONS_ENGINES = ["spark", "wonder", "auto"] as const;
export type ActionsEngine = (typeof ACTIONS_ENGINES)[number];

/** The closed set of reference kinds an order can point at. */
export const ACTIONS_REF_KINDS = ["pull_request", "issue"] as const;
export type ActionsRefKind = (typeof ACTIONS_REF_KINDS)[number];

/**
 * The closed set of emission triggers (design §7.2): the automatic escalations plus a human summons. `silent_round` is
 * the review host's "no review verdict arrived"; `non_converge` is two or more rounds below 5/5. The table's check
 * constraint holds the same set (migration step 72): adding a kind takes a new step.
 */
export const ACTIONS_TRIGGER_KINDS = ["converge_stop", "cycling", "workflow_files", "summons", "silent_round", "non_converge"] as const;
export type ActionsTriggerKind = (typeof ACTIONS_TRIGGER_KINDS)[number];

/** The closed set of lifecycle states an order can be in. */
export const ACTIONS_WORK_ORDER_STATUSES = ["open", "claimed", "done", "failed"] as const;
export type ActionsWorkOrderStatus = (typeof ACTIONS_WORK_ORDER_STATUSES)[number];

/**
 * A claim with no completion or failure inside this window is stale and
 * may be reclaimed (design §7.4): the drainer that held it is gone, and
 * the order returns to circulation rather than dying claimed.
 */
export const ACTIONS_CLAIM_STALE_MS = 4 * 60 * 60 * 1000;

/** The typed refusals a queue operation can produce. Callers branch on `rule`, not prose. */
export type ActionsQueueRule = "bad_request" | "not_found" | "not_open" | "not_claimant" | "redaction_refused" | "io";

/** A queue refusal. `rule` names what happened; the message says what to do. Never carries stored content. */
export class ActionsQueueError extends Error {
	readonly rule: ActionsQueueRule;
	constructor(rule: ActionsQueueRule, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "ActionsQueueError";
		this.rule = rule;
	}
}

/** What closed an order, as the closer reports it: a one-line summary, the links that prove it, and the gate verdict where one applies. */
export interface ActionsWorkOrderResult {
	summary: string;
	urls: string[];
	verdict?: string | undefined;
}

/**
 * One work order as an emitter opens it (design §7.3). `order_id` is the
 * emitter's own id when supplied; when absent the queue generates one
 * (`wo-<yyyymmdd>-<short random>`). `engine` defaults to `auto`.
 * `head_sha` is the PR head at emission where one exists; issue orders
 * may omit it. `opened_at` is an ISO 8601 instant; when absent the
 * facade's clock supplies it.
 */
export interface ActionsWorkOrderInput {
	order_id?: string | undefined;
	engine?: ActionsEngine | undefined;
	repo: string;
	ref: { kind: ActionsRefKind; number: number };
	head_sha?: string | undefined;
	task: string;
	trigger: { kind: ActionsTriggerKind; evidence?: Record<string, unknown> | undefined };
	requester: string;
	opened_at?: string | undefined;
}

/** One stored work order. Timestamps are ISO 8601 strings, as the registry's rows carry them. */
export interface ActionsWorkOrderRow {
	order_id: string;
	engine: ActionsEngine;
	repo: string;
	ref_kind: ActionsRefKind;
	ref_number: number;
	head_sha: string | null;
	task: string;
	trigger_kind: ActionsTriggerKind;
	trigger_evidence: Record<string, unknown>;
	requester: string;
	status: ActionsWorkOrderStatus;
	claimed_by: string | null;
	claimed_at: string | null;
	result: ActionsWorkOrderResult | null;
	opened_at: string;
	closed_at: string | null;
	created_at: string;
	updated_at: string;
}

/** Input for {@link ActionsQueue.claim}. `stale_after_ms` overrides the reclaim window for this claim. */
export interface ActionsClaimInput {
	order_id: string;
	claimed_by: string;
	claimed_at?: string | undefined;
	stale_after_ms?: number | undefined;
}

/** Input for {@link ActionsQueue.complete} and {@link ActionsQueue.fail}: the standing claimant closes its own order. */
export interface ActionsCloseInput {
	order_id: string;
	actor: string;
	result: ActionsWorkOrderResult;
	closed_at?: string | undefined;
}

/**
 * One queue lifecycle record, as reported to the emitter. `payload` is
 * the event payload the MCP layer stores: `action` plus the order's
 * identity and the transition's own fields — the full order on
 * `opened`, the claim on `claimed`, the result on `completed` /
 * `failed` — because the drainer folds these events client-side to
 * reconstruct queue state (design §7.4, discovery).
 */
export interface ActionsQueueRecord {
	action:
		| typeof ACTIONS_WORK_ORDER_OPENED_ACTION
		| typeof ACTIONS_WORK_ORDER_CLAIMED_ACTION
		| typeof ACTIONS_WORK_ORDER_COMPLETED_ACTION
		| typeof ACTIONS_WORK_ORDER_FAILED_ACTION;
	kind: "note";
	order_id: string;
	repo: string;
	ref_kind: ActionsRefKind;
	ref_number: number;
	engine: ActionsEngine;
	payload: Record<string, unknown>;
}

/** The sink queue records are reported to. The MCP layer wires it to the event ingest; tests capture records. */
export type ActionsQueueEmitter = (record: ActionsQueueRecord) => Promise<void> | void;

/** Options for {@link ActionsQueue}. */
export interface ActionsQueueOptions {
	/** Lifecycle sink; absent means records are not reported (dry runs). */
	emit?: ActionsQueueEmitter;
	/** Clock for row timestamps; defaults to the wall clock. */
	now?: () => Date;
}

/**
 * What the queue persists through. Inserts report whether they inserted
 * (`false` = an order with that id already exists). The claim and close
 * are conditional writes: each lands only while its precondition holds
 * in the stored record, and reports the row it produced or null when
 * the precondition failed — that conditionality, not a read-then-write
 * in the facade, is what makes the claim first-claim-wins. Drivers copy
 * rows on the way in and out so stored state cannot mutate underneath
 * the queue.
 */
export interface ActionsQueueDriver {
	insertOrder(row: ActionsWorkOrderRow): Promise<boolean>;
	getOrder(orderId: string): Promise<ActionsWorkOrderRow | null>;
	listOrders(): Promise<ActionsWorkOrderRow[]>;
	claimOrder(orderId: string, claimedBy: string, claimedAt: string, staleCutoff: string): Promise<ActionsWorkOrderRow | null>;
	closeOrder(row: ActionsWorkOrderRow): Promise<boolean>;
}

const cloneRow = (row: ActionsWorkOrderRow): ActionsWorkOrderRow => structuredClone(row);

/** The always-available in-memory driver: same contract, no database. */
export class InMemoryActionsQueueDriver implements ActionsQueueDriver {
	readonly #rows = new Map<string, ActionsWorkOrderRow>();

	async insertOrder(row: ActionsWorkOrderRow): Promise<boolean> {
		if (this.#rows.has(row.order_id)) return false;
		this.#rows.set(row.order_id, cloneRow(row));
		return true;
	}

	async getOrder(orderId: string): Promise<ActionsWorkOrderRow | null> {
		const row = this.#rows.get(orderId);
		return row === undefined ? null : cloneRow(row);
	}

	async listOrders(): Promise<ActionsWorkOrderRow[]> {
		return [...this.#rows.values()]
			.sort((a, b) => a.opened_at.localeCompare(b.opened_at) || a.order_id.localeCompare(b.order_id))
			.map(cloneRow);
	}

	async claimOrder(orderId: string, claimedBy: string, claimedAt: string, staleCutoff: string): Promise<ActionsWorkOrderRow | null> {
		const row = this.#rows.get(orderId);
		if (row === undefined) return null;
		const claimable = row.status === "open" || (row.status === "claimed" && row.claimed_at !== null && row.claimed_at <= staleCutoff);
		if (!claimable) return null;
		const next: ActionsWorkOrderRow = { ...cloneRow(row), status: "claimed", claimed_by: claimedBy, claimed_at: claimedAt, updated_at: claimedAt };
		this.#rows.set(orderId, next);
		return cloneRow(next);
	}

	async closeOrder(row: ActionsWorkOrderRow): Promise<boolean> {
		const current = this.#rows.get(row.order_id);
		if (current === undefined || current.status !== "claimed" || current.claimed_by !== row.claimed_by) return false;
		this.#rows.set(row.order_id, cloneRow(row));
		return true;
	}
}

type SqlRow = Record<string, unknown>;

/** Bun SQL hands jsonb back as a string over `unsafe` queries; accept either form. */
function parseJsonb(value: unknown): unknown {
	if (typeof value === "string") {
		try {
			return JSON.parse(value) as unknown;
		} catch {
			return undefined;
		}
	}
	return value;
}

function evidenceFromJsonb(value: unknown): Record<string, unknown> {
	const parsed = parseJsonb(value);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
	return parsed as Record<string, unknown>;
}

function resultFromJsonb(value: unknown): ActionsWorkOrderResult | null {
	const parsed = parseJsonb(value);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
	const record = parsed as Record<string, unknown>;
	const urls: string[] = [];
	if (Array.isArray(record["urls"])) {
		for (const url of record["urls"]) if (typeof url === "string") urls.push(url);
	}
	return {
		summary: typeof record["summary"] === "string" ? record["summary"] : "",
		urls,
		...(typeof record["verdict"] === "string" ? { verdict: record["verdict"] } : {}),
	};
}

const rowFromSql = (row: SqlRow): ActionsWorkOrderRow => ({
	order_id: row["order_id"] as string,
	engine: row["engine"] as ActionsEngine,
	repo: row["repo"] as string,
	ref_kind: row["ref_kind"] as ActionsRefKind,
	ref_number: Number(row["ref_number"]),
	head_sha: (row["head_sha"] as string | null) ?? null,
	task: row["task"] as string,
	trigger_kind: row["trigger_kind"] as ActionsTriggerKind,
	trigger_evidence: evidenceFromJsonb(row["trigger_evidence"]),
	requester: row["requester"] as string,
	status: row["status"] as ActionsWorkOrderStatus,
	claimed_by: (row["claimed_by"] as string | null) ?? null,
	claimed_at: (row["claimed_at"] as string | null) ?? null,
	result: resultFromJsonb(row["result"]),
	opened_at: row["opened_at"] as string,
	closed_at: (row["closed_at"] as string | null) ?? null,
	created_at: row["created_at"] as string,
	updated_at: row["updated_at"] as string,
});

const ORDER_SELECT = `order_id, engine, repo, ref_kind, ref_number, head_sha, task, trigger_kind, trigger_evidence, requester,
	status, claimed_by,
	to_char(claimed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS claimed_at,
	result,
	to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS opened_at,
	to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS closed_at,
	to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
	to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at`;

/**
 * The production driver over the `actions_work_orders` table created by
 * `index-migrations.ts` migration step 63 (plain Postgres, no hypertable —
 * ADR 0004). Accepts a Bun `SQL` handle — borrowed from the index
 * store's pool in production (`IndexStore.actionsQueue()`), or one
 * built from a URL by {@link PostgresActionsQueueDriver.fromUrl}. A
 * borrowed handle is never closed by this driver.
 */
export class PostgresActionsQueueDriver implements ActionsQueueDriver {
	readonly #sql: SQL;

	constructor(sql: SQL) {
		this.#sql = sql;
	}

	/** A driver over its own connection to `url` (scripts and one-off tooling). */
	static fromUrl(url: string): PostgresActionsQueueDriver {
		return new PostgresActionsQueueDriver(new SQL(url));
	}

	async #query<T>(label: string, run: () => Promise<SqlRow[]>): Promise<T[]> {
		try {
			return (await run()) as T[];
		} catch (error) {
			throw new ActionsQueueError("io", `actions queue: could not ${label}`, { cause: error });
		}
	}

	async insertOrder(row: ActionsWorkOrderRow): Promise<boolean> {
		const rows = await this.#query<{ order_id: string }>("insert an order", () =>
			this.#sql.unsafe(
				`INSERT INTO actions_work_orders (order_id, engine, repo, ref_kind, ref_number, head_sha, task, trigger_kind,
					trigger_evidence, requester, status, claimed_by, claimed_at, result, opened_at, closed_at, created_at, updated_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
				 ON CONFLICT (order_id) DO NOTHING RETURNING order_id`,
				[
					row.order_id,
					row.engine,
					row.repo,
					row.ref_kind,
					row.ref_number,
					row.head_sha,
					row.task,
					row.trigger_kind,
					JSON.stringify(row.trigger_evidence),
					row.requester,
					row.status,
					row.claimed_by,
					row.claimed_at,
					row.result === null ? null : JSON.stringify(row.result),
					row.opened_at,
					row.closed_at,
					row.created_at,
					row.updated_at,
				],
			),
		);
		const inserted = rows.length > 0;
		if (inserted) await this.#notify(row.order_id, ACTIONS_WORK_ORDER_OPENED_ACTION);
		return inserted;
	}

	async getOrder(orderId: string): Promise<ActionsWorkOrderRow | null> {
		const rows = await this.#query<SqlRow>("read an order", () =>
			this.#sql.unsafe(`SELECT ${ORDER_SELECT} FROM actions_work_orders WHERE order_id = $1`, [orderId]),
		);
		return rows.length === 0 ? null : rowFromSql(rows[0] as SqlRow);
	}

	async listOrders(): Promise<ActionsWorkOrderRow[]> {
		const rows = await this.#query<SqlRow>("list orders", () =>
			this.#sql.unsafe(`SELECT ${ORDER_SELECT} FROM actions_work_orders ORDER BY opened_at, order_id`),
		);
		return rows.map(rowFromSql);
	}

	async claimOrder(orderId: string, claimedBy: string, claimedAt: string, staleCutoff: string): Promise<ActionsWorkOrderRow | null> {
		const rows = await this.#query<SqlRow>("claim an order", () =>
			this.#sql.unsafe(
				`UPDATE actions_work_orders
				    SET status = 'claimed', claimed_by = $2, claimed_at = $3, updated_at = $3
				  WHERE order_id = $1
				    AND (status = 'open' OR (status = 'claimed' AND claimed_at <= $4))
				  RETURNING ${ORDER_SELECT}`,
				[orderId, claimedBy, claimedAt, staleCutoff],
			),
		);
		const claimed = rows.length === 0 ? null : rowFromSql(rows[0] as SqlRow);
		if (claimed !== null) await this.#notify(orderId, ACTIONS_WORK_ORDER_CLAIMED_ACTION);
		return claimed;
	}

	async closeOrder(row: ActionsWorkOrderRow): Promise<boolean> {
		const rows = await this.#query<{ order_id: string }>("close an order", () =>
			this.#sql.unsafe(
				`UPDATE actions_work_orders
				    SET status = $2, result = $3, closed_at = $4, updated_at = $5
				  WHERE order_id = $1 AND status = 'claimed' AND claimed_by = $6
				  RETURNING order_id`,
				[row.order_id, row.status, row.result === null ? null : JSON.stringify(row.result), row.closed_at, row.updated_at, row.claimed_by],
			),
		);
		const closed = rows.length > 0;
		if (closed) await this.#notify(row.order_id, row.status === "done" ? ACTIONS_WORK_ORDER_COMPLETED_ACTION : ACTIONS_WORK_ORDER_FAILED_ACTION);
		return closed;
	}

	/**
	 * The wake hint: `pg_notify` on {@link ACTIONS_QUEUE_NOTIFY_CHANNEL} with the order id and the
	 * lifecycle action that just landed. Best-effort by design — the write it follows has already
	 * committed and the table stays the truth, so a failed NOTIFY is swallowed here rather than
	 * failing a write that succeeded; the wake degrades to the watcher's next refresh.
	 */
	async #notify(orderId: string, action: string): Promise<void> {
		try {
			await this.#sql.unsafe("select pg_notify($1, $2)", [ACTIONS_QUEUE_NOTIFY_CHANNEL, JSON.stringify({ order_id: orderId, action })]);
		} catch {
			// Swallowed deliberately: see the doc above. The record landed; only the hint was lost.
		}
	}
}

const TEXT_ENCODER = new TextEncoder();

function badRequest(message: string): ActionsQueueError {
	return new ActionsQueueError("bad_request", message);
}

function requireName(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim() === "") throw badRequest(`actions queue: ${field} must be a non-empty string`);
	return value;
}

function optionalName(value: unknown, field: string): string | null {
	if (value === undefined || value === null) return null;
	return requireName(value, field);
}

/** Refuse text the memory-governance redaction scan would alter, naming the firing rules — never the values. */
function assertCleanText(text: string, what: string): void {
	const scan = scanWorkbook(TEXT_ENCODER.encode(text));
	if (!scan.ok) {
		throw new ActionsQueueError(
			"redaction_refused",
			`actions queue: ${what} refused by the memory-governance redaction scan (${scan.rules.join(", ")}); supply already-clean content`,
		);
	}
}

function parseInstant(value: unknown, field: string): number {
	if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
		throw badRequest(`actions queue: ${field} must be an ISO 8601 datetime`);
	}
	return Date.parse(value);
}

const ORDER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const HEAD_SHA_PATTERN = /^[0-9a-fA-F]{40}$/;

/** One queue read: the orders (open first, then claimed, then terminal, FIFO inside a state) and the counts. */
export interface ActionsQueueModel {
	orders: ActionsWorkOrderRow[];
	counts: { open: number; claimed: number; done: number; failed: number; total: number };
}

const STATUS_ORDER: Record<ActionsWorkOrderStatus, number> = { open: 0, claimed: 1, done: 2, failed: 3 };

/**
 * The work-order queue facade: order intake with the design's payload
 * validation, first-claim-wins claims with stale-claim reclaim,
 * claimant-only closes, and the drainer's queue read. Every refusal is
 * a typed {@link ActionsQueueError}; every successful lifecycle change
 * reports a record to the emitter (when one is wired).
 */
export class ActionsQueue {
	readonly #driver: ActionsQueueDriver;
	readonly #emit: ActionsQueueEmitter | undefined;
	readonly #now: () => Date;

	constructor(driver: ActionsQueueDriver, options: ActionsQueueOptions = {}) {
		this.#driver = driver;
		this.#emit = options.emit;
		this.#now = options.now ?? (() => new Date());
	}

	/**
	 * Report a landed lifecycle change to the emitter. The table is the truth and the write has
	 * already committed (and NOTIFY'd), so an emit failure never throws over it: the failure is
	 * returned and surfaces on the operation's result as `emit_error`, where the caller sees the
	 * mirror lagged instead of mistaking a landed write for a failed one and retrying into a
	 * refusal. Returns undefined when the record was reported (or no emitter is wired).
	 */
	async #report(record: Omit<ActionsQueueRecord, "payload">, payloadExtra: Record<string, unknown>): Promise<string | undefined> {
		if (this.#emit === undefined) return undefined;
		const payload: Record<string, unknown> = {
			action: record.action,
			order_id: record.order_id,
			engine: record.engine,
			repo: record.repo,
			ref: { kind: record.ref_kind, number: record.ref_number },
		};
		for (const [key, value] of Object.entries(payloadExtra)) payload[key] = value;
		try {
			await this.#emit({ ...record, payload });
			return undefined;
		} catch (error) {
			return error instanceof Error ? error.message : String(error);
		}
	}

	/**
	 * Open a work order. A caller-supplied `order_id` that already names
	 * an order is refused (`bad_request`): ids are unique per order, and
	 * a repeat emission is a new order, not an attach — the queue has no
	 * dedup, because two escalations of the same PR at different heads
	 * are two jobs.
	 */
	async open(input: ActionsWorkOrderInput): Promise<{ order: ActionsWorkOrderRow; emit_error?: string }> {
		const repo = requireName(input?.repo, "repo");
		if (!REPO_PATTERN.test(repo)) throw badRequest(`actions queue: repo must be an owner/name pair, got ${JSON.stringify(repo)}`);
		const task = requireName(input?.task, "task");
		const requester = requireName(input?.requester, "requester");
		const engine: ActionsEngine = input?.engine ?? "auto";
		if (!(ACTIONS_ENGINES as readonly string[]).includes(engine)) {
			throw badRequest(`actions queue: engine must be one of ${ACTIONS_ENGINES.join(", ")}`);
		}
		const refKind = input?.ref?.kind;
		if (refKind === undefined || !(ACTIONS_REF_KINDS as readonly string[]).includes(refKind)) {
			throw badRequest(`actions queue: ref.kind must be one of ${ACTIONS_REF_KINDS.join(", ")}`);
		}
		const refNumber = input?.ref?.number;
		if (typeof refNumber !== "number" || !Number.isInteger(refNumber) || refNumber < 1) {
			throw badRequest("actions queue: ref.number must be a positive integer");
		}
		const headSha = optionalName(input?.head_sha, "head_sha");
		if (headSha !== null && !HEAD_SHA_PATTERN.test(headSha)) {
			throw badRequest("actions queue: head_sha must be a 40-character hex commit sha");
		}
		const triggerKind = input?.trigger?.kind;
		if (triggerKind === undefined || !(ACTIONS_TRIGGER_KINDS as readonly string[]).includes(triggerKind)) {
			throw badRequest(`actions queue: trigger.kind must be one of ${ACTIONS_TRIGGER_KINDS.join(", ")}`);
		}
		const evidence = input?.trigger?.evidence ?? {};
		if (typeof evidence !== "object" || evidence === null || Array.isArray(evidence)) {
			throw badRequest("actions queue: trigger.evidence must be an object");
		}
		const callerId = optionalName(input?.order_id, "order_id");
		if (callerId !== null && !ORDER_ID_PATTERN.test(callerId)) {
			throw badRequest("actions queue: order_id must be 1-128 characters of [A-Za-z0-9._:-] starting alphanumeric");
		}
		const openedAtMs = input?.opened_at !== undefined ? parseInstant(input.opened_at, "opened_at") : this.#now().getTime();
		const openedAt = new Date(openedAtMs).toISOString();

		assertCleanText(task, "the task text");
		assertCleanText(JSON.stringify(evidence), "the trigger evidence");
		assertCleanText(requester, "the requester");

		if (callerId !== null) {
			const existing = await this.#driver.getOrder(callerId);
			if (existing !== null) throw badRequest(`actions queue: order_id ${callerId} already names an order; ids are unique per order`);
		}
		const nowIso = this.#now().toISOString();
		const base = {
			engine,
			repo,
			ref_kind: refKind,
			ref_number: refNumber,
			head_sha: headSha,
			task,
			trigger_kind: triggerKind,
			trigger_evidence: evidence,
			requester,
			status: "open" as const,
			claimed_by: null as null,
			claimed_at: null as null,
			result: null as null,
			opened_at: openedAt,
			closed_at: null as null,
			created_at: nowIso,
			updated_at: nowIso,
		};
		if (callerId !== null) {
			const row: ActionsWorkOrderRow = { ...base, order_id: callerId };
			const inserted = await this.#driver.insertOrder(row);
			if (!inserted) throw badRequest(`actions queue: order_id ${callerId} already names an order; ids are unique per order`);
			const emitError = await this.#report(
				{ action: ACTIONS_WORK_ORDER_OPENED_ACTION, kind: "note", order_id: callerId, repo, ref_kind: refKind, ref_number: refNumber, engine },
				{
					head_sha: headSha,
					task,
					trigger: { kind: triggerKind, evidence },
					requester,
					opened_at: openedAt,
				},
			);
			return { order: row, ...(emitError !== undefined ? { emit_error: emitError } : {}) };
		}
		for (let attempt = 0; attempt < 5; attempt++) {
			const orderId = this.#generateId(openedAtMs);
			const row: ActionsWorkOrderRow = { ...base, order_id: orderId };
			const inserted = await this.#driver.insertOrder(row);
			if (!inserted) continue;
			const emitError = await this.#report(
				{ action: ACTIONS_WORK_ORDER_OPENED_ACTION, kind: "note", order_id: orderId, repo, ref_kind: refKind, ref_number: refNumber, engine },
				{
					head_sha: headSha,
					task,
					trigger: { kind: triggerKind, evidence },
					requester,
					opened_at: openedAt,
				},
			);
			return { order: row, ...(emitError !== undefined ? { emit_error: emitError } : {}) };
		}
		throw new ActionsQueueError("io", "actions queue: could not allocate an order id; retry the open");
	}

	#generateId(openedAtMs: number): string {
		const day = new Date(openedAtMs).toISOString().slice(0, 10).replaceAll("-", "");
		return `wo-${day}-${randomUUID().slice(0, 8)}`;
	}

	/**
	 * Claim an open order — first claim wins. A standing claim younger
	 * than the stale window refuses (`not_open`, naming the claimant);
	 * an older one is reclaimed, and the record names the previous
	 * claimant. Terminal orders refuse `not_open` with their state.
	 */
	async claim(input: ActionsClaimInput): Promise<{ order: ActionsWorkOrderRow; reclaimed: boolean; previous_claimed_by: string | null; emit_error?: string }> {
		const orderId = requireName(input?.order_id, "order_id");
		const claimedBy = requireName(input?.claimed_by, "claimed_by");
		const staleAfterMs = input?.stale_after_ms ?? ACTIONS_CLAIM_STALE_MS;
		if (typeof staleAfterMs !== "number" || !Number.isFinite(staleAfterMs) || staleAfterMs < ACTIONS_CLAIM_STALE_MS) {
			throw badRequest("actions queue: stale_after_ms must be at least the 4h stale window");
		}
		const claimedAtMs = input?.claimed_at !== undefined ? parseInstant(input.claimed_at, "claimed_at") : this.#now().getTime();
		const claimedAt = new Date(claimedAtMs).toISOString();
		const staleCutoff = new Date(claimedAtMs - staleAfterMs).toISOString();
		assertCleanText(claimedBy, "the claimant");

		const before = await this.#driver.getOrder(orderId);
		if (before === null) throw new ActionsQueueError("not_found", `actions queue: no order named ${orderId}`);
		const row = await this.#driver.claimOrder(orderId, claimedBy, claimedAt, staleCutoff);
		if (row === null) {
			const current = await this.#driver.getOrder(orderId);
			if (current === null) throw new ActionsQueueError("not_found", `actions queue: no order named ${orderId}`);
			if (current.status === "claimed") {
				throw new ActionsQueueError(
					"not_open",
					`actions queue: order ${orderId} is already claimed by ${current.claimed_by ?? "another drainer"} since ${current.claimed_at ?? "an unknown instant"}; the first claim wins until it goes stale`,
				);
			}
			if (current.status === "open") throw new ActionsQueueError("io", `actions queue: order ${orderId} reads open but the claim did not land`);
			throw new ActionsQueueError("not_open", `actions queue: order ${orderId} is ${current.status}; only an open order can be claimed`);
		}
		const reclaimed = before.status === "claimed";
		const previousClaimedBy = reclaimed ? before.claimed_by : null;
		const emitError = await this.#report(
			{
				action: ACTIONS_WORK_ORDER_CLAIMED_ACTION,
				kind: "note",
				order_id: orderId,
				repo: row.repo,
				ref_kind: row.ref_kind,
				ref_number: row.ref_number,
				engine: row.engine,
			},
			{ claimed_by: claimedBy, claimed_at: claimedAt, reclaimed, ...(previousClaimedBy !== null ? { previous_claimed_by: previousClaimedBy } : {}) },
		);
		return { order: row, reclaimed, previous_claimed_by: previousClaimedBy, ...(emitError !== undefined ? { emit_error: emitError } : {}) };
	}

	/** Complete a claimed order. Only the standing claimant may close it. */
	async complete(input: ActionsCloseInput): Promise<{ order: ActionsWorkOrderRow; emit_error?: string }> {
		return this.#close(input, "done", ACTIONS_WORK_ORDER_COMPLETED_ACTION);
	}

	/** Fail a claimed order, with the diagnosis as the result. Only the standing claimant may close it. */
	async fail(input: ActionsCloseInput): Promise<{ order: ActionsWorkOrderRow; emit_error?: string }> {
		return this.#close(input, "failed", ACTIONS_WORK_ORDER_FAILED_ACTION);
	}

	async #close(
		input: ActionsCloseInput,
		status: "done" | "failed",
		action: typeof ACTIONS_WORK_ORDER_COMPLETED_ACTION | typeof ACTIONS_WORK_ORDER_FAILED_ACTION,
	): Promise<{ order: ActionsWorkOrderRow; emit_error?: string }> {
		const orderId = requireName(input?.order_id, "order_id");
		const actor = requireName(input?.actor, "actor");
		const summary = requireName(input?.result?.summary, "result.summary");
		const rawUrls = input?.result?.urls ?? [];
		if (!Array.isArray(rawUrls)) throw badRequest("actions queue: result.urls must be an array of strings");
		const urls: string[] = [];
		for (const url of rawUrls) {
			urls.push(requireName(url, "result.urls[]"));
		}
		const verdict = optionalName(input?.result?.verdict, "result.verdict");
		const closedAtMs = input?.closed_at !== undefined ? parseInstant(input.closed_at, "closed_at") : this.#now().getTime();
		const closedAt = new Date(closedAtMs).toISOString();
		assertCleanText(actor, "the closing actor");
		assertCleanText(summary, "the result summary");
		for (const url of urls) assertCleanText(url, "the result url");
		if (verdict !== null) assertCleanText(verdict, "the result verdict");

		const current = await this.#driver.getOrder(orderId);
		if (current === null) throw new ActionsQueueError("not_found", `actions queue: no order named ${orderId}`);
		if (current.status !== "claimed") {
			throw new ActionsQueueError("not_open", `actions queue: order ${orderId} is ${current.status}; only a claimed order can be closed`);
		}
		if (current.claimed_by !== actor) {
			throw new ActionsQueueError(
				"not_claimant",
				`actions queue: order ${orderId} is claimed by ${current.claimed_by ?? "another drainer"}; only the standing claimant can close it`,
			);
		}
		const result: ActionsWorkOrderResult = { summary, urls, ...(verdict !== null ? { verdict } : {}) };
		const next: ActionsWorkOrderRow = { ...current, status, result, closed_at: closedAt, updated_at: closedAt };
		const closed = await this.#driver.closeOrder(next);
		if (!closed) {
			throw new ActionsQueueError("io", `actions queue: order ${orderId} changed under the close; re-read it and retry`);
		}
		const emitError = await this.#report(
			{ action, kind: "note", order_id: orderId, repo: next.repo, ref_kind: next.ref_kind, ref_number: next.ref_number, engine: next.engine },
			{ result, closed_at: closedAt, closed_by: actor },
		);
		return { order: next, ...(emitError !== undefined ? { emit_error: emitError } : {}) };
	}

	/** One order by id, or null — the drainer's validate read (design §7.4 step 3). */
	async get(orderId: string): Promise<ActionsWorkOrderRow | null> {
		return this.#driver.getOrder(requireName(orderId, "order_id"));
	}

	/**
	 * The drainer's queue read: every order, open first (the work),
	 * then claimed (in flight), then terminal — FIFO inside a state —
	 * with the counts. `status` and `repo` narrow the listing; the
	 * counts always describe the whole queue.
	 */
	async queue(filter: { status?: ActionsWorkOrderStatus | undefined; repo?: string | undefined } = {}): Promise<ActionsQueueModel> {
		const all = await this.#driver.listOrders();
		const counts = { open: 0, claimed: 0, done: 0, failed: 0, total: all.length };
		for (const order of all) counts[order.status] += 1;
		const orders = all
			.filter((order) => (filter.status === undefined || order.status === filter.status) && (filter.repo === undefined || order.repo === filter.repo))
			.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.opened_at.localeCompare(b.opened_at) || a.order_id.localeCompare(b.order_id));
		return { orders, counts };
	}
}
