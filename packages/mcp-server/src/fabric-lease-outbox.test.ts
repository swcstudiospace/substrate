/**
 * Lease changes and their fabric announcement (v117 phase 112, MF2).
 *
 * With an outbox injected, each lease change enqueues one `fabric.lease.*` message in the same transaction as its
 * UPDATE, so the announcement commits exactly when the change does. Without one, the lease statements and their order
 * are exactly what they were before the outbox existed; the baseline below pins that statement for statement.
 *
 * Every test runs against a recording fake connection that models transactions: BEGIN, COMMIT and ROLLBACK are
 * logged, and a rollback discards the outbox inserts made inside it. Limitation: the fake does not evaluate the
 * compare-and-swap predicates. A stale epoch or a lost race is scripted as an UPDATE that matches no row (and, for a
 * re-read, a node that another holder has taken). The predicates themselves are proven against Postgres in
 * `index-store.lease.test.ts`, which needs `SUBSTRATE_TEST_PG_URL`.
 */
import type { SQL } from "bun";
import { describe, expect, test } from "bun:test";
import { FabricOutbox, PostgresFabricStore } from "./fabric-outbox.ts";
import { IndexStore } from "./index-store.ts";

const GRAPH = "g-outbox";
const NODE = "n-build";
const OTHER = "n-review";
const HELD = `lse_${"1".repeat(32)}`;
const FRESH = `lse_${"2".repeat(32)}`;
const LIVE = "2099-01-01T00:00:00.000Z";
const PAST = "2026-01-01T00:00:00.000Z";

type Row = Record<string, unknown>;
type Kind = "BEGIN" | "COMMIT" | "ROLLBACK" | "select" | "update" | "insert";
interface Statement {
	kind: Kind;
	text: string;
	params: unknown[];
}
interface OutboxRow {
	id: number;
	dedupe_key: string;
	subject: string;
	payload: string;
}
interface Announcement {
	dedupe_key: string;
	subject: string;
	payload: Record<string, unknown>;
}
interface Script {
	/** Rows returned by successive `select * from graph_nodes` reads; the last one repeats. Empty: no read is expected. */
	reads: Array<Row | null>;
	/** Rows a lease UPDATE, or the reap CTE, returns. Throw to simulate a failed statement. */
	update: () => Row[];
	/** 1-based number of the outbox insert that throws, to simulate a failed enqueue. */
	failInsert?: number;
}
interface Scenario extends Script {
	name: string;
	act: (store: IndexStore) => Promise<unknown>;
	/** Statement kinds the outbox-enabled run executes, in order. */
	kinds?: Kind[];
	/** Outbox rows the outbox-enabled run commits, in order. */
	announced?: Announcement[];
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();
const LEASE_ID = /^lse_[0-9a-f]{32}$/;
const normalizeParam = (value: unknown): unknown => (typeof value === "string" && LEASE_ID.test(value) ? "lse_<id>" : value);
/** Makes two runs comparable: lease ids are random, and `expires_in_seconds` counts down from the wall clock, so two calls can straddle a second. */
const shape = (value: unknown): unknown => JSON.parse(JSON.stringify(value).replace(/lse_[0-9a-f]{32}/g, "lse_<id>").replace(/"expires_in_seconds":\d+/g, '"expires_in_seconds":0'));

function kindOf(text: string): Kind {
	if (text.startsWith("select")) return "select";
	if (text.startsWith("update graph_nodes") || text.startsWith("with expiring")) return "update";
	if (text.startsWith("insert into fabric_outbox")) return "insert";
	throw new Error(`fake connection: unexpected statement ${text}`);
}

/**
 * A recording connection. A tagged call is logged when it is awaited and answered from the script. `begin` runs its
 * work on a staged copy of the outbox table and commits that copy only when the work resolves, so a throw discards the
 * enqueues made inside the transaction, as Postgres would.
 */
function fakeConnection(script: Script) {
	const root: { db: { outbox: OutboxRow[]; nextId: number } } = { db: { outbox: [], nextId: 1 } };
	const log: Statement[] = [];
	let reads = 0;
	let inserts = 0;

	const record = (kind: Kind, text: string, params: unknown[] = []): void => {
		log.push({ kind, text, params });
	};

	const execute = (view: typeof root, statement: Statement): Row[] => {
		if (statement.kind === "select") {
			if (script.reads.length === 0) throw new Error("fake connection: a node read was not scripted");
			const row = script.reads[Math.min(reads, script.reads.length - 1)];
			reads++;
			return row ? [row] : [];
		}
		if (statement.kind === "update") return script.update();
		if (statement.kind === "insert") {
			inserts++;
			if (inserts === script.failInsert) throw new Error("outbox insert failed");
			const [dedupeKey, subject, payload] = statement.params as [string, string, string];
			if (view.db.outbox.some((row) => row.dedupe_key === dedupeKey)) return [];
			const id = view.db.nextId++;
			view.db.outbox.push({ id, dedupe_key: dedupeKey, subject, payload });
			return [{ id }];
		}
		throw new Error(`fake connection: cannot execute ${statement.kind}`);
	};

	const transaction = async <T>(view: typeof root, work: (tx: SQL) => Promise<T>): Promise<T> => {
		record("BEGIN", "BEGIN");
		const staged = { db: structuredClone(view.db) };
		try {
			const result = await work(connection(staged));
			view.db = staged.db;
			record("COMMIT", "COMMIT");
			return result;
		} catch (cause) {
			record("ROLLBACK", "ROLLBACK");
			throw cause;
		}
	};

	const connection = (view: typeof root): SQL => {
		const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
			if (!Array.isArray(strings) || !("raw" in strings)) throw new TypeError("fake connection: tagged templates only");
			const params: unknown[] = [];
			let text = strings[0] ?? "";
			values.forEach((value, index) => {
				text += `$${params.push(value)}${strings[index + 1] ?? ""}`;
			});
			const normalized = squash(text);
			const statement: Statement = { kind: kindOf(normalized), text: normalized, params: params.map(normalizeParam) };
			log.push(statement);
			return {
				// biome-ignore lint/suspicious/noThenProperty: deliberate thenable fake; the driver's queries run when awaited
				then(resolve: (rows: Row[]) => unknown, reject: (cause: unknown) => unknown): Promise<unknown> {
					const { promise, resolve: ok, reject: fail } = Promise.withResolvers<Row[]>();
					try {
						ok(execute(view, statement));
					} catch (cause) {
						fail(cause);
					}
					return promise.then(resolve, reject);
				},
			};
		};
		return Object.assign(sql, { begin: (work: (tx: SQL) => Promise<unknown>) => transaction(view, work) }) as unknown as SQL;
	};

	return {
		sql: connection(root),
		log,
		outbox: () => root.db.outbox.map((row) => ({ dedupe_key: row.dedupe_key, subject: row.subject, payload: JSON.parse(row.payload) })),
	};
}

function harness(script: Script, outbox: boolean) {
	const conn = fakeConnection(script);
	const leaseOutbox = outbox ? new FabricOutbox(new PostgresFabricStore(conn.sql), { clock: () => 1_000 }) : null;
	const store = new IndexStore("postgres://unused", { sql: conn.sql, leaseOutbox });
	return { store, conn };
}

const FREE: Row = {
	graph_id: GRAPH,
	node_id: NODE,
	claimed_by: null,
	claim_session: null,
	claimed_at: null,
	lease_id: null,
	lease_expires_at: null,
	lease_heartbeat_at: null,
	lease_epoch: 0,
	linear_issue_id: null,
	linear_identifier: null,
	notion_page: null,
};
const held = (surface: string, epoch: number, lease: string = HELD): Row => ({
	...FREE,
	claimed_by: surface,
	claim_session: `sess-${surface}`,
	claimed_at: PAST,
	lease_id: lease,
	lease_expires_at: LIVE,
	lease_heartbeat_at: PAST,
	lease_epoch: epoch,
});
const released: Row = { ...FREE, lease_epoch: 2 };
const expired = (node: string): Row => ({
	graph_id: GRAPH,
	node_id: node,
	linear_issue_id: null,
	linear_identifier: null,
	notion_page: null,
	claimed_by: "claude-code",
	claim_session: "sess-claude-code",
	lease_id: HELD,
	lease_epoch: 2,
	lease_expires_at: PAST,
	lease_heartbeat_at: PAST,
});

const SCENARIOS: Scenario[] = [
	{
		name: "claim a free node",
		reads: [FREE],
		update: () => [held("cursor", 1, FRESH)],
		act: (s) => s.claimNode(GRAPH, NODE, "cursor", "sess-cursor", "cursor"),
		kinds: ["select", "BEGIN", "update", "insert", "COMMIT"],
		announced: [{ dedupe_key: `lease:${GRAPH}:${NODE}:1:claim`, subject: "fabric.lease.claim", payload: { graph_id: GRAPH, node_id: NODE, epoch: 1, holder: "cursor" } }],
	},
	{
		name: "renew a held lease",
		reads: [held("claude-code", 2)],
		update: () => [held("claude-code", 2)],
		act: (s) => s.claimNode(GRAPH, NODE, "claude-code", "sess-claude-code", "claude-code"),
		kinds: ["select", "BEGIN", "update", "insert", "COMMIT"],
		announced: [{ dedupe_key: `lease:${GRAPH}:${NODE}:2:claim`, subject: "fabric.lease.claim", payload: { graph_id: GRAPH, node_id: NODE, epoch: 2, holder: "claude-code" } }],
	},
	{
		name: "heartbeat a held lease",
		reads: [held("claude-code", 2)],
		update: () => [held("claude-code", 2)],
		act: (s) => s.heartbeatNode(GRAPH, NODE, HELD, "claude-code", 600),
		kinds: ["select", "BEGIN", "update", "insert", "COMMIT"],
		announced: [{ dedupe_key: `lease:${GRAPH}:${NODE}:2:heartbeat`, subject: "fabric.lease.heartbeat", payload: { graph_id: GRAPH, node_id: NODE, epoch: 2, holder: "claude-code" } }],
	},
	{
		name: "release a held lease",
		reads: [held("claude-code", 2)],
		update: () => [released],
		act: (s) => s.releaseNode(GRAPH, NODE, { lease_id: HELD }, "claude-code"),
		kinds: ["select", "BEGIN", "update", "insert", "COMMIT"],
		announced: [{ dedupe_key: `lease:${GRAPH}:${NODE}:2:release`, subject: "fabric.lease.release", payload: { graph_id: GRAPH, node_id: NODE, epoch: 2, holder: "claude-code" } }],
	},
	{
		name: "reap two expired leases",
		reads: [],
		update: () => [expired(NODE), expired(OTHER)],
		act: (s) => s.reapExpiredLeases(null),
		kinds: ["BEGIN", "update", "insert", "insert", "COMMIT"],
		announced: [
			{ dedupe_key: `lease:${GRAPH}:${NODE}:2:reap`, subject: "fabric.lease.reap", payload: { graph_id: GRAPH, node_id: NODE, epoch: 2, holder: "claude-code" } },
			{ dedupe_key: `lease:${GRAPH}:${OTHER}:2:reap`, subject: "fabric.lease.reap", payload: { graph_id: GRAPH, node_id: OTHER, epoch: 2, holder: "claude-code" } },
		],
	},
	{
		name: "claim with a stale epoch",
		reads: [FREE, held("cursor", 1, FRESH)],
		update: () => [],
		act: (s) => s.claimNode(GRAPH, NODE, "claude-code", "sess-claude-code", "claude-code"),
	},
	{
		name: "release with a stale epoch",
		reads: [held("claude-code", 2), held("cursor", 3, FRESH)],
		update: () => [],
		act: (s) => s.releaseNode(GRAPH, NODE, { lease_id: HELD }, "claude-code"),
	},
	{
		name: "heartbeat with a stale epoch",
		reads: [held("claude-code", 2), held("cursor", 3, FRESH)],
		update: () => [],
		act: (s) => s.heartbeatNode(GRAPH, NODE, HELD, "claude-code", 600),
	},
	{
		name: "mark a held node under review",
		reads: [held("claude-code", 2)],
		update: () => [held("claude-code", 2)],
		act: (s) => s.reviewNode(GRAPH, NODE, HELD, "claude-code", 600),
		kinds: ["select", "BEGIN", "update", "insert", "COMMIT"],
		announced: [{ dedupe_key: `lease:${GRAPH}:${NODE}:2:review`, subject: "fabric.lease.review", payload: { graph_id: GRAPH, node_id: NODE, epoch: 2, holder: "claude-code" } }],
	},
	{
		name: "review with a stale lease",
		reads: [held("claude-code", 2), held("cursor", 3, FRESH)],
		update: () => [],
		act: (s) => s.reviewNode(GRAPH, NODE, HELD, "claude-code", 600),
	},
	{
		name: "expire a held lease",
		reads: [held("claude-code", 2)],
		update: () => [],
		act: (s) => s.expireLease(GRAPH, NODE),
		kinds: ["BEGIN", "select", "update", "insert", "COMMIT"],
		announced: [{ dedupe_key: `lease:${GRAPH}:${NODE}:2:expire`, subject: "fabric.lease.expire", payload: { graph_id: GRAPH, node_id: NODE, epoch: 2, holder: "claude-code" } }],
	},
	{
		name: "expire a free node",
		reads: [null],
		update: () => [],
		act: (s) => s.expireLease(GRAPH, NODE),
		kinds: ["BEGIN", "select", "update", "COMMIT"],
		announced: [],
	},
];

/** The statements the unmodified code executed with no outbox, one list per scenario. Captured before the outbox wiring existed. */
const BASELINE: Record<string, Array<{ text: string; params: unknown[] }>> = {
	"claim a free node": [
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "update graph_nodes set lease_id = $1, lease_epoch = $2, lease_heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => $3), claimed_by = $4, claim_session = $5, claimed_at = now() where graph_id = $6 and node_id = $7 and lease_epoch = $8 and ( claimed_by is null or coalesce(lease_expires_at, claimed_at + make_interval(secs => $9)) <= now() ) returning *", params: ["lse_<id>",1,900,"cursor","sess-cursor","g-outbox","n-build",0,900] },
	],
	"renew a held lease": [
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "update graph_nodes set lease_heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => $1), claimed_at = coalesce(claimed_at, now()) where graph_id = $2 and node_id = $3 and lease_id = $4 and coalesce(lease_expires_at, claimed_at + make_interval(secs => $5)) > now() returning *", params: [900,"g-outbox","n-build","lse_<id>",900] },
	],
	"heartbeat a held lease": [
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "update graph_nodes set lease_heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => $1) where graph_id = $2 and node_id = $3 and lease_id = $4 and coalesce(lease_expires_at, claimed_at + make_interval(secs => $5)) > now() returning *", params: [600,"g-outbox","n-build","lse_<id>",900] },
	],
	"release a held lease": [
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "update graph_nodes set claimed_by = null, claimed_at = null, claim_session = null, lease_id = null, lease_expires_at = null, lease_heartbeat_at = null, state = coalesce($1, state) where graph_id = $2 and node_id = $3 and lease_epoch = $4 and ($5::text is null or lease_id = $6) returning *", params: [null,"g-outbox","n-build",2,"lse_<id>","lse_<id>"] },
	],
	"reap two expired leases": [
		{ text: "with expiring as ( select graph_id, node_id, linear_issue_id, linear_identifier, notion_page, claimed_by, claim_session, lease_id, lease_epoch, lease_expires_at, lease_heartbeat_at from graph_nodes where claimed_by is not null and coalesce(lease_expires_at, claimed_at + make_interval(secs => $1)) <= now() and ($2::text is null or graph_id in (select graph_id from graph_index where repo = $3)) ), cleared as ( update graph_nodes n set claimed_by = null, claimed_at = null, claim_session = null, lease_id = null, lease_expires_at = null, lease_heartbeat_at = null from expiring e where n.graph_id = e.graph_id and n.node_id = e.node_id and n.lease_id is not distinct from e.lease_id and n.claimed_by is not distinct from e.claimed_by and n.lease_expires_at is not distinct from e.lease_expires_at and n.lease_heartbeat_at is not distinct from e.lease_heartbeat_at returning n.graph_id, n.node_id ) select e.* from expiring e join cleared c on c.graph_id = e.graph_id and c.node_id = e.node_id", params: [900,null,null] },
	],
	"claim with a stale epoch": [
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "update graph_nodes set lease_id = $1, lease_epoch = $2, lease_heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => $3), claimed_by = $4, claim_session = $5, claimed_at = now() where graph_id = $6 and node_id = $7 and lease_epoch = $8 and ( claimed_by is null or coalesce(lease_expires_at, claimed_at + make_interval(secs => $9)) <= now() ) returning *", params: ["lse_<id>",1,900,"claude-code","sess-claude-code","g-outbox","n-build",0,900] },
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
	],
	"release with a stale epoch": [
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "update graph_nodes set claimed_by = null, claimed_at = null, claim_session = null, lease_id = null, lease_expires_at = null, lease_heartbeat_at = null, state = coalesce($1, state) where graph_id = $2 and node_id = $3 and lease_epoch = $4 and ($5::text is null or lease_id = $6) returning *", params: [null,"g-outbox","n-build",2,"lse_<id>","lse_<id>"] },
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
	],
	"heartbeat with a stale epoch": [
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "update graph_nodes set lease_heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => $1) where graph_id = $2 and node_id = $3 and lease_id = $4 and coalesce(lease_expires_at, claimed_at + make_interval(secs => $5)) > now() returning *", params: [600,"g-outbox","n-build","lse_<id>",900] },
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
	],
	"mark a held node under review": [
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "update graph_nodes set state = 'started_review', lease_heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => $1) where graph_id = $2 and node_id = $3 and lease_id = $4 and coalesce(lease_expires_at, claimed_at + make_interval(secs => $5)) > now() returning *", params: [600,"g-outbox","n-build","lse_<id>",900] },
	],
	"review with a stale lease": [
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
		{ text: "update graph_nodes set state = 'started_review', lease_heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => $1) where graph_id = $2 and node_id = $3 and lease_id = $4 and coalesce(lease_expires_at, claimed_at + make_interval(secs => $5)) > now() returning *", params: [600,"g-outbox","n-build","lse_<id>",900] },
		{ text: "select * from graph_nodes where graph_id = $1 and node_id = $2", params: ["g-outbox","n-build"] },
	],
	"expire a held lease": [
		{ text: "update graph_nodes set lease_expires_at = now() where graph_id = $1 and node_id = $2 and claimed_by is not null", params: ["g-outbox","n-build"] },
	],
	"expire a free node": [
		{ text: "update graph_nodes set lease_expires_at = now() where graph_id = $1 and node_id = $2 and claimed_by is not null", params: ["g-outbox","n-build"] },
	],
};

describe("lease changes without an outbox", () => {
	for (const scenario of SCENARIOS) {
		test(`${scenario.name}: the executed SQL is the baseline, statement for statement`, async () => {
			const { store, conn } = harness(scenario, false);
			await scenario.act(store);
			expect(conn.log.map(({ text, params }) => ({ text, params }))).toEqual(BASELINE[scenario.name] ?? []);
			expect(conn.log.some((entry) => entry.kind === "BEGIN")).toBe(false);
		});
	}
});

describe("lease changes with an outbox", () => {
	for (const scenario of SCENARIOS.filter((s) => s.announced)) {
		test(`${scenario.name}: the lease write and its announcement commit in one transaction`, async () => {
			const { store, conn } = harness(scenario, true);
			await scenario.act(store);
			expect(conn.log.map((entry) => entry.kind)).toEqual(scenario.kinds ?? []);
			expect(conn.outbox()).toEqual(scenario.announced ?? []);
		});
	}

	test("a CAS-rejected lease write announces nothing", async () => {
		const scenario = SCENARIOS.find((s) => s.name === "release with a stale epoch") as Scenario;
		const { store, conn } = harness(scenario, true);
		await scenario.act(store);
		expect(conn.log.map((entry) => entry.kind)).toEqual(["select", "BEGIN", "update", "COMMIT", "select"]);
		expect(conn.outbox()).toEqual([]);
	});

	test("a failed lease write rolls back with nothing enqueued", async () => {
		const scenario: Scenario = {
			name: "release with a failed UPDATE",
			reads: [held("claude-code", 2)],
			update: () => {
				throw new Error("connection reset");
			},
			act: (s) => s.releaseNode(GRAPH, NODE, { lease_id: HELD }, "claude-code"),
		};
		const { store, conn } = harness(scenario, true);
		await expect(scenario.act(store)).rejects.toThrow("connection reset");
		expect(conn.log.map((entry) => entry.kind)).toEqual(["select", "BEGIN", "update", "ROLLBACK"]);
		expect(conn.outbox()).toEqual([]);
	});

	test("a failed enqueue rolls back the announcement already written and the lease change with it", async () => {
		const scenario: Scenario = { ...(SCENARIOS.find((s) => s.name === "reap two expired leases") as Scenario), failInsert: 2 };
		const { store, conn } = harness(scenario, true);
		await expect(scenario.act(store)).rejects.toThrow("outbox insert failed");
		expect(conn.log.map((entry) => entry.kind)).toEqual(["BEGIN", "update", "insert", "insert", "ROLLBACK"]);
		expect(conn.outbox()).toEqual([]);
	});
});

describe("a stale epoch fails the same way with the outbox on and off", () => {
	for (const scenario of SCENARIOS.filter((s) => s.name.includes("stale"))) {
		test(`${scenario.name}`, async () => {
			const off = harness(scenario, false);
			const on = harness(scenario, true);
			const offResult = await scenario.act(off.store);
			const onResult = await scenario.act(on.store);
			expect(shape(onResult)).toEqual(shape(offResult));
			expect(on.conn.outbox()).toEqual([]);
			expect(on.conn.log.some((entry) => entry.kind === "insert")).toBe(false);
		});
	}

	test("the release refusal is the stale-lease failure", async () => {
		const scenario = SCENARIOS.find((s) => s.name === "release with a stale epoch") as Scenario;
		const { store } = harness(scenario, true);
		const result = (await scenario.act(store)) as { released: boolean; decision: { ok: boolean; reason: string } };
		expect(result.released).toBe(false);
		expect(result.decision).toMatchObject({ ok: false, reason: "stale-lease" });
	});
});
