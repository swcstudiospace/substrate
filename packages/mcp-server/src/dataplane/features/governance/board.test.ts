import { expect, test } from "bun:test";
import { CLOSED_SUBJECT } from "../../../blackboard.ts";
import type { MemoryScopeRegistration } from "../../../memory-scope.ts";
import { TODO_REPORT_ACTION, type CloseoutData } from "./board.ts";
import { claude, codex, ledgerEvent, node, omp, stateOf, START, world } from "./testkit.ts";

const C = "CF-GOVERNANCE-07";
const T = "CF-GOVERNANCE-08";
const BOARD = "graph:prog";
const CKEY = `${BOARD}|${new Date(START).toISOString()}`;
const registration = (scope: string): [string, MemoryScopeRegistration] => [scope, { scope, kind: "programme", owner: "omp", bank: null }];
const programme = (states: readonly ("completed" | "started")[] = ["completed", "started"]) => {
	const grants = [codex, claude].map((who) => ({ scope: BOARD, grantee: who.surface, access: "write" as const, granted_by: "cursor", granted_at: "" }));
	const w = world({ config: { memoryScope: { registry: new Map([registration(BOARD), registration("graph:next")]), grants } } });
	w.setGraph("prog", states.map((state, index) => node("prog", `n${index}`, { state })));
	w.setGraph("next", [node("next", "n0")]);
	return w;
};
const copies = (w: ReturnType<typeof world>, id: string) => w.memory.filter((entry) => entry.scope === "repo:app" && entry.text.includes(`entry ${id},`));

test("Given a board with decisions and one open node, when the owner closes out, then each decision exists at the destination once.", async () => {
	const w = programme();
	const ids = ["one", "two"].map((text) => w.write({ scope: BOARD, kind: "decision", text }).id);
	await w.harness.sweep();
	await w.harness.act(omp, C, CKEY, "promote", { destination: "repo:app" });
	await w.harness.sweep();
	expect(await stateOf(w, C, CKEY)).toBe("closed");
	for (const id of ids) expect(copies(w, id)).toHaveLength(1);
});

test("Given a post lands between planning and the closed marker, then the close-out returns to due and promotes it too.", async () => {
	const w = programme();
	const first = w.write({ scope: BOARD, kind: "decision", text: "one" }).id;
	let late = "";
	w.hooks.onWrite = (scope) => {
		if (scope === "repo:app" && late === "") late = w.write({ scope: BOARD, kind: "decision", text: "late" }).id;
	};
	await w.harness.sweep();
	await w.harness.act(omp, C, CKEY, "promote", { destination: "repo:app" });
	expect(await stateOf(w, C, CKEY)).toBe("due");
	await w.harness.act(omp, C, CKEY, "promote", { destination: "repo:app" });
	expect(await stateOf(w, C, CKEY)).toBe("closed");
	for (const id of [first, late]) expect(copies(w, id)).toHaveLength(1);
});

test("Given the graph went terminal first, when swept, then the board is recorded missed with the count of hidden entries.", async () => {
	const w = programme(["completed"]);
	w.write({ scope: BOARD, kind: "decision", text: "one" });
	await w.harness.sweep();
	const record = await w.harness.features.get<CloseoutData>(C, CKEY);
	expect(record?.state).toBe("missed");
	expect(record?.data.hidden).toBe(1);
});

test("a board the owner already closed closes its obligation instead of reading missed, and another writer's marker does not", async () => {
	const forged = programme(["completed"]);
	forged.write({ scope: BOARD, kind: "decision", text: "one" });
	forged.write({ scope: BOARD, subject: CLOSED_SUBJECT, text: "closed", writer: "codex" });
	await forged.harness.sweep();
	expect(await stateOf(forged, C, CKEY)).toBe("missed");

	const w = programme(["completed"]);
	w.write({ scope: BOARD, kind: "decision", text: "one" });
	w.write({ scope: BOARD, subject: CLOSED_SUBJECT, text: "closed", writer: "omp" });
	await w.harness.sweep();
	expect(await stateOf(w, C, CKEY)).toBe("closed");
});

async function todoBoard() {
	const w = programme();
	const entry = w.write({ scope: BOARD, kind: "todo", text: "write the docs" });
	await w.harness.create(omp, T, { board: BOARD, entryId: entry.id });
	return { w, entry, key: `${BOARD}|${entry.id}` };
}

test("Given two agents claim one todo, then exactly one claim succeeds.", async () => {
	const { w, key } = await todoBoard();
	const results = await Promise.all([w.harness.act(codex, T, key, "claim", {}), w.harness.act(claude, T, key, "claim", {})]);
	expect(results.filter((result) => result.ok)).toHaveLength(1);
});

test("Given an unfinished todo at close-out, when the owner carries it, then the destination board has one copy linked to its source.", async () => {
	const { w, entry, key } = await todoBoard();
	await w.harness.act(omp, T, key, "carry", { destinationGraphId: "next" });
	await w.harness.act(omp, T, key, "carry", { destinationGraphId: "next" });
	const there = w.memory.filter((item) => item.scope === "graph:next");
	expect(there).toHaveLength(1);
	expect(there[0]?.text).toContain(`entry ${entry.id}]`);
});

test("Given a claim lapses, when the old claimant reports done, or a live claimant confirms its own report, then it is refused.", async () => {
	const { w, entry, key } = await todoBoard();
	await w.harness.act(codex, T, key, "claim", {});
	w.ledger.push(ledgerEvent({ writer: "codex", payload: { action: TODO_REPORT_ACTION, board: BOARD, entry_id: entry.id } }));
	expect((await w.harness.act(codex, T, key, "done", {})).ok).toBe(false);
	w.advance(7200);
	expect((await w.harness.act(claude, T, key, "done", {})).ok).toBe(false);
	expect(await stateOf(w, T, key)).toBe("claimed");
});
