/** Acceptance of CF-COLLECTORS-11 to 14. */
import type { SQL } from "bun";
import { expect, test } from "bun:test";
import { setApprovedPlatforms } from "../../../../../collectors/src/claude-mem-map.ts";
import { backfillProjects, flagWithheld } from "../../../../../collectors/src/claude-mem-plane.ts";
import type { ClaudeMemDb, RowHead } from "../../../../../collectors/src/claude-mem-db.ts";
import { setApprovedAgents, surfaceForHerdrAgent } from "../../../../../collectors/src/herdr-map.ts";
import { emptyHerdrState, reconcile } from "../../../../../collectors/src/herdr-state.ts";
import { flagSensitive, reportGone, syncIdentities, trackForwarded } from "../../../../../collectors/src/plane.ts";
import type { Surface } from "../../../types.ts";
import { recallHold } from "./index.ts";
import { claude, omp, operator, planeOf, setup, type Setup } from "./testkit.ts";

interface Entry {
	id: string;
	writer: string;
	repo: string | null;
	session_id: string | null;
	source_event: string | null;
	idempotency_key: string;
	superseded_by: string | null;
}

/** The memory index's rows with the two reads the feature makes, and a governed forget over them. */
function memory() {
	const entries: Entry[] = [];
	const sql = (async (strings: TemplateStringsArray, value: string) => {
		const bySource = strings.join("").includes("where source_event =");
		return entries.filter((entry) => (bySource ? entry.source_event === value : entry.session_id === value && entry.source_event?.startsWith("claude-mem:summaries:"))).reverse();
	}) as unknown as SQL;
	const add = (id: string, source: string, fields: Partial<Entry> = {}) => entries.push({ id, writer: "claude-code", repo: "acme/app", session_id: "c1", source_event: source, idempotency_key: `body-${id.slice(1)}`, superseded_by: null, ...fields });
	const s = setup({
		sql,
		substrate: {
			memoryForget: async (request) => {
				for (const entry of entries) if (request.entry_ids.includes(entry.id)) entry.superseded_by = `forgotten:fg_${"0".repeat(26)}`;
				return {} as never;
			},
		},
	});
	const inForce = () => entries.filter((entry) => entry.superseded_by === null).map((entry) => entry.id);
	return { s, entries, add, inForce };
}

const SOURCE = "claude-mem:summaries:1";
const write = (revision: string) => ({ database: "db1", sourceEvent: SOURCE, revision, bodyDigest: `body-${revision}`, repo: "acme/app" });
const rowState = async (s: Setup) => (await s.harness.features.get("CF-COLLECTORS-11", `db1|${SOURCE}`))?.state;

test("Given a summary grows twice, when both passes run, then one current entry remains and the earlier ones are superseded.", async () => {
	const { s, add, inForce } = memory();
	const plane = planeOf(s, claude);
	for (const revision of ["1", "2", "3"]) {
		add(`m${revision}`, SOURCE);
		await trackForwarded(plane, write(revision));
	}
	expect(inForce()).toEqual(["m3"]);
	expect(await rowState(s)).toBe("superseded");
});

test("Given the database is reinstalled, when the collector reports, then no row is treated as deleted.", async () => {
	const { s, add, inForce } = memory();
	const plane = planeOf(s, claude);
	add("m1", SOURCE);
	await trackForwarded(plane, write("1"));
	await reportGone(plane, "db2", () => new Map());
	expect(await rowState(s)).toBe("current");
	expect(inForce()).toEqual(["m1"]);
});

const returned = async (s: Setup, entries: readonly Entry[]) => {
	const held = await recallHold(s.harness.features);
	return entries.filter((entry) => entry.superseded_by === null && !held(entry)).map((entry) => entry.id);
};

test("Given a summary already stored, when a sensitive observation appears for its session, then recall stops returning it.", async () => {
	const { s, entries, add } = memory();
	add("m1", SOURCE);
	expect(await returned(s, entries)).toEqual(["m1"]);
	expect(await flagSensitive(planeOf(s, claude), "db1", "c1", 7)).toBe(true);
	expect(await returned(s, entries)).toEqual([]);
});

test("Given a flag races the summary's first write, when the write lands after the flag, then the sweep still quarantines it.", async () => {
	const { s, entries, add } = memory();
	await flagSensitive(planeOf(s, claude), "db1", "c1", 7);
	add("m1", SOURCE);
	expect(await returned(s, entries)).toEqual([]);
	await s.harness.sweep();
	const record = await s.harness.features.get<{ entryIds: string[] }>("CF-COLLECTORS-12", "db1|c1");
	expect(record?.state).toBe("quarantined");
	expect(record?.data.entryIds).toEqual(["m1"]);
});

/** Two projects' observations, served one row a batch. */
function claudeMemDb(): ClaudeMemDb {
	const heads: RowHead[] = ["alpha", "beta", "alpha"].map((project, index) => ({ id: index + 1, rev: "1", record: { id: index + 1, project, platform_source: "claude", type: "discovery", created_at_epoch: 1_760_000_000_000, content_session_id: "c1" } }));
	return {
		snapshot: <T>(read: () => T) => read(),
		maxId: (feed: string) => (feed === "observations" ? heads.length : 0),
		headsAfter: (feed: string, after: number) => (feed === "observations" ? heads.filter((head) => head.id > after).slice(0, 1) : []),
		content: (_feed: string, ids: readonly number[]) => new Map(ids.map((id) => [id, { title: `row ${id}` }])),
		hasSensitive: () => false,
	} as unknown as ClaudeMemDb;
}

async function approved(s: Setup): Promise<string> {
	s.ledger.push(s.event("omp", { repo: "acme/app" }));
	const made = await s.harness.create(claude, "CF-COLLECTORS-13", { project: "alpha", repo: "acme/app" });
	if (!made.ok) throw new Error(made.error);
	const moved = await s.harness.act(operator, "CF-COLLECTORS-13", made.record.key, "approve");
	if (!moved.ok) throw new Error(moved.error);
	return made.record.key;
}

test("Given an unmapped project with history, when it is approved, then only that project's rows are forwarded and other cursors do not move.", async () => {
	const { s, add } = memory();
	const key = await approved(s);
	const sent: string[] = [];
	await backfillProjects(() => planeOf(s, claude), "claude-code", claudeMemDb(), "db1", async (_surface, request) => {
		sent.push(request.source_event ?? "");
		add(`m${sent.length}`, request.source_event ?? "");
		return true;
	});
	expect(sent).toEqual(["claude-mem:observations:1", "claude-mem:observations:3"]);
	expect((await s.harness.features.get("CF-COLLECTORS-13", key))?.state).toBe("complete");
});

test("Given the mapping is revoked mid backfill, when the next batch is read, then no further row of the project is sent.", async () => {
	const { s } = memory();
	const key = await approved(s);
	const sent: string[] = [];
	await backfillProjects(() => planeOf(s, claude), "claude-code", claudeMemDb(), "db1", async (_surface, request) => {
		sent.push(request.source_event ?? "");
		await s.harness.act(operator, "CF-COLLECTORS-13", key, "revoke", { reason: "wrong repo" });
		return true;
	});
	expect(sent).toEqual(["claude-mem:observations:1"]);
});

async function mapped(s: Setup, rawName: string): Promise<string> {
	await syncIdentities(planeOf(s, omp), "herdr-agent", new Map([[rawName, 1]]));
	const [record] = await s.harness.features.list("CF-COLLECTORS-14");
	if (record === undefined) throw new Error("not reported");
	await s.harness.act(operator, "CF-COLLECTORS-14", record.key, "approve", { surface: "codex" });
	return record.key;
}

test("Given herdr detects an unmapped agent, when an operator maps it, then its next pane emits a session.start without a release.", async () => {
	const s = setup();
	const key = await mapped(s, "kimi");
	setApprovedAgents((await syncIdentities(planeOf(s, omp), "herdr-agent", new Map())) ?? new Map());
	try {
		expect(surfaceForHerdrAgent("kimi")).toBe("codex");
		const next = reconcile(emptyHerdrState(), [{ pane_id: "p1", terminal_id: "t1", agent: "kimi" }], { now: s.time.now().toISOString() });
		const start = next.transitions[0]?.event;
		expect(start?.kind).toBe("session.start");
		await s.harness.observe(s.event("codex", { kind: "session.start", payload: start?.payload ?? {} }));
		await s.harness.sweep();
		expect((await s.harness.features.get("CF-COLLECTORS-14", key))?.state).toBe("applied");
	} finally {
		setApprovedAgents(new Map());
	}
});

test("Given a mapping to a surface with no token on the host, when emit is refused, then it does not become applied.", async () => {
	const s = setup();
	const key = await mapped(s, "qwen");
	// The emit was refused, so the ledger holds nothing from the collector.
	await s.harness.sweep();
	expect((await s.harness.features.get("CF-COLLECTORS-14", key))?.state).toBe("approved");
});

test("a row that grows in one database forgets nothing another database wrote under the same row id", async () => {
	const { s, add, inForce } = memory();
	const plane = planeOf(s, claude);
	add("m-other", SOURCE, { repo: "acme/other", session_id: "c2", idempotency_key: "body-other" });
	add("m1", SOURCE);
	await trackForwarded(plane, write("1"));
	add("m2", SOURCE);
	await trackForwarded(plane, write("2"));
	expect(inForce()).toEqual(["m-other", "m2"]);
});

test("a revoked mapping can be approved again, and only the claude-mem collector claims it", async () => {
	const { s } = memory();
	const key = await approved(s);
	expect((await s.harness.act(omp, "CF-COLLECTORS-13", key, "claim", { database: "db1", fromRow: 0, toRow: 0 })).ok).toBe(false);
	await s.harness.act(operator, "CF-COLLECTORS-13", key, "revoke", { reason: "wrong" });
	const again = await s.harness.act(operator, "CF-COLLECTORS-13", key, "approve");
	expect(again.ok && again.record.state).toBe("approved");
});

test("a withheld observation of an operator-approved platform flags its session under the mapped surface", async () => {
	const { s } = memory();
	const flagged: string[] = [];
	setApprovedPlatforms(new Map([["kimi", "codex"]]));
	try {
		const head = { id: 3, rev: "1", record: { platform_source: "Kimi", content_session_id: "c9" } } as unknown as RowHead;
		const planes = (surface: Surface) => {
			flagged.push(surface);
			return planeOf(s, claude);
		};
		expect(await flagWithheld(planes, "db1", head)).toBe(true);
	} finally {
		setApprovedPlatforms(new Map());
	}
	expect(flagged).toEqual(["codex"]);
});
