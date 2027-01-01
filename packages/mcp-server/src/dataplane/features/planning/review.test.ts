import { describe, expect, test } from "bun:test";
import { makeGraph, makeNode } from "../../../graph-model/canonical.ts";
import { blockerHolds, planningBlockerRefusal } from "./blockers.ts";
import { changeSets } from "./changesets.ts";
import { divergenceCases } from "./divergence.ts";
import { graphDocuments } from "./documents.ts";
import { verdictFindings } from "./findings.ts";
import { planningReceiptRefusal, receiptPolicies } from "./policy.ts";
import { remoteCheckouts } from "./remote.ts";
import { planningSealRefusal, sectionSeals } from "./seals.ts";
import { templateRevisions } from "./templates.ts";
import { agent, operator, world } from "./testkit.ts";

const author = agent("claude-code");
const peer = agent("codex");
const scope = "repo:app";

const SET = "CF-PLANNING-06";
const changeSet = (text: string) => ({ scope, doc: "plan", changeSetId: "c1", edits: [{ section: "a", text, expectedVersion: 1 }] });

function sets() {
	const w = world([changeSets, sectionSeals]);
	w.writeSection(scope, "plan", "a", "a1", "omp");
	return w;
}

describe("CF-PLANNING-06 review", () => {
	test("An edit with a trailing newline is applied, not compensated.", async () => {
		const w = sets();
		const made = await w.h.create(author, SET, changeSet("a2\n"));
		if (!made.ok) throw new Error(made.error);
		expect((await w.h.features.get(SET, made.record.key))?.state).toBe("applied");
		expect(w.sectionText(scope, "plan", "a")).toBe("a2");
	});

	test("Another surface cannot read a change set by repeating its create.", async () => {
		const w = sets();
		await w.h.create(author, SET, changeSet("a2"));
		expect((await w.h.create(peer, SET, changeSet("a2"))).ok).toBe(false);
	});

	test("A change set id reused for other edits is refused.", async () => {
		const w = sets();
		await w.h.create(author, SET, changeSet("a2"));
		expect((await w.h.create(author, SET, changeSet("a3"))).ok).toBe(false);
	});
});

describe("CF-PLANNING-07 review", () => {
	test("A seal requested under another spelling of the scope still holds writes.", async () => {
		const w = sets();
		const made = await w.h.create(author, "CF-PLANNING-07", { scope: "repo: app", doc: "plan", section: "a", sealedVersion: 1 });
		if (!made.ok) throw new Error(made.error);
		await w.h.act(peer, "CF-PLANNING-07", made.record.key, "approve", {});
		const context = { deps: { substrate: w.substrate, now: w.now }, features: w.h.features, lock: w.h.lock } as unknown as Parameters<typeof planningSealRefusal>[0];
		expect(await planningSealRefusal(context, { scope, doc: "plan", section: "a" })).toContain(made.record.key);
	});
});

const FIND = "CF-PLANNING-13";

async function findings(claimedBy?: "codex") {
	const w = world([blockerHolds, verdictFindings, receiptPolicies]);
	w.setGraph("g", { nodes: { n: "started" }, ...(claimedBy === undefined ? {} : { claimedBy }) });
	const context = {
		deps: { substrate: w.substrate, config: { verdicts: false }, now: w.now, ledger: async () => [...w.ledger].reverse() },
		features: w.h.features,
		lock: w.h.lock,
	} as unknown as Parameters<typeof planningBlockerRefusal>[0];
	await w.h.create(author, FIND, { node_kind: "finding", ref: "F1", graph_id: "g", severity: "high", summary: "broken thing" });
	return { w, context };
}

describe("CF-PLANNING-12 to 14 review", () => {
	test("The author of a fix cannot re-review it.", async () => {
		const { w } = await findings();
		await w.h.create(peer, FIND, { node_kind: "fix", ref: "X1", fixes: ["F1"] });
		expect((await w.h.create(peer, FIND, { node_kind: "rereview", ref: "R1", of: ["F1"], outcome: "resolved" })).ok).toBe(false);
	});

	test("A claim holder can neither dismiss nor waive what blocks its landing.", async () => {
		const { w, context } = await findings("codex");
		expect((await w.h.create(peer, FIND, { node_kind: "rereview", ref: "R1", of: ["F1"], outcome: "dismissed" })).ok).toBe(false);
		expect(await planningBlockerRefusal(context, { graphId: "g", nodeId: "n" }, "enforce")).toContain("F1");
		expect((await w.h.act(peer, "CF-PLANNING-12", "g|n", "waive", { reason: "ship it" })).ok).toBe(false);
	});

	test("A verdict ref reused for another kind of record is refused.", async () => {
		const { w } = await findings();
		await w.h.create(author, FIND, { node_kind: "finding", ref: "F2", severity: "low", summary: "minor thing" });
		expect((await w.h.create(author, FIND, { node_kind: "fix", ref: "F1", fixes: ["F2"] })).ok).toBe(false);
	});

	test("A landing whose writer is unauthenticated has no independent receipt.", async () => {
		const { w, context } = await findings();
		const made = await w.h.create(author, "CF-PLANNING-14", { graphId: "g", acceptedActions: ["verification.passed"] });
		if (!made.ok) throw new Error(made.error);
		await w.h.act(peer, "CF-PLANNING-14", made.record.key, "approve");
		await w.h.act(operator("cursor"), "CF-PLANNING-14", made.record.key, "enforce");
		const receipt = w.record("verification.passed", { graph_id: "g", writer: "omp" });
		expect(await planningReceiptRefusal(context, { graphId: "g", nodeId: "n", evidenceRefs: [`event:${receipt.id}`], surface: null }, "enforce")).toContain("not authenticated");
	});
});

describe("CF-PLANNING-10 review", () => {
	test("Withdrawing the active revision does not let another surface take the name.", async () => {
		const TEMPLATE = "CF-PLANNING-10";
		const w = world([templateRevisions]);
		const publish = async (actor: typeof author, graphId: string, nodes: readonly string[]) => {
			w.setGraph(graphId, { nodes: Object.fromEntries(nodes.map((node) => [`${graphId}/${node}`, "completed" as const])) });
			for (const [index, node] of nodes.entries()) {
				const node_id = `${graphId}/${node}`;
				w.record("loop.transition", { graph_id: graphId, node_id, payload: { schema_version: "1", correlation_id: "run-1", idempotency_key: `${node_id.replace("/", ":")}:merged`, graph_id: graphId, node_id, phase: "execute", from_state: "PHASE_IN_REVIEW", to_state: "PHASE_MERGED", actor: "claude-code", evidence_refs: [], wall_ts: w.now().toISOString(), seq: index + 1 } });
			}
			const reply = await w.h.query(actor, TEMPLATE, "digest", { sourceGraph: graphId });
			const made = await w.h.create(actor, TEMPLATE, { name: "review", sourceGraph: graphId, repo: null, digest: (reply.ok ? (reply.result as { digest: string }) : { digest: "" }).digest });
			if (!made.ok) throw new Error(made.error);
			return made.record.key;
		};
		const first = await publish(author, "src", ["a"]);
		expect((await w.h.act(author, TEMPLATE, first, "withdraw", {})).ok).toBe(true);
		const taken = await publish(peer, "other", ["a", "b"]);
		await w.h.sweep();
		expect((await w.h.features.get(TEMPLATE, taken))?.state).toBe("proposed");
	});
});

describe("CF-PLANNING-17 review", () => {
	test("A document of a repository's graph must be filed under that repository.", async () => {
		const w = world([graphDocuments]);
		w.setGraph("g", { repo: "o/r", nodes: { n: "started" } });
		const document = makeGraph({ graphId: "g", producer: { name: "test", version: "1" }, nodes: [makeNode({ kind: "root", payload: { goal: "ship" } })], edges: [] });
		expect((await w.h.create(author, "CF-PLANNING-17", { graphId: "g", document })).ok).toBe(false);
		const made = await w.h.create(author, "CF-PLANNING-17", { graphId: "g", repo: "o/r", document });
		expect(made.ok && made.record.repo).toBe("o/r");
	});
});

describe("CF-PLANNING-15 review", () => {
	test("A resolved node that diverges again reopens its case.", async () => {
		const w = world([divergenceCases]);
		w.setGraph("g", { nodes: { n: "started" } });
		const report = async (ledger: string) => {
			w.state.continuum.set("g", [{ node_id: "n", state: "active", node_seq: 1, ledger }]);
			await w.h.observe(w.record("continuum.diverged", { graph_id: "g", writer: "server" }));
			return (await w.h.features.get("CF-PLANNING-15", "g|n"))?.state;
		};
		expect(await report("diverged")).toBe("detected");
		expect(await report("agreed")).toBe("resolved");
		expect(await report("diverged")).toBe("detected");
	});
});

describe("CF-PLANNING-03 review", () => {
	const REMOTE = "CF-PLANNING-03";
	const register = { kind: "register", checkoutKey: "lap", repo: "o/r", branch: "main", hostId: "h1" };
	const report = (scanSeq: number) => ({ kind: "report", checkoutKey: "lap", repo: "o/r", scanSeq, touched: [], documents: [], truncated: false });

	test("A configured checkout cannot be registered, and another surface's registration is not replayed.", async () => {
		const w = world([remoteCheckouts]);
		w.config.planningCheckouts.push({ key: "server-co", root: "/srv/co" });
		expect((await w.h.create(author, REMOTE, { ...register, checkoutKey: "server-co" })).ok).toBe(false);
		await w.h.create(author, REMOTE, register);
		expect((await w.h.create(peer, REMOTE, register)).ok).toBe(false);
	});

	test("A retired checkout resumes when its owner reports again.", async () => {
		const w = world([remoteCheckouts]);
		await w.h.create(author, REMOTE, register);
		await w.h.create(author, REMOTE, report(1));
		w.advance(3600);
		await w.h.sweep();
		w.advance(8 * 86_400);
		await w.h.sweep();
		expect((await w.h.features.get(REMOTE, "lap"))?.state).toBe("retired");
		expect((await w.h.create(author, REMOTE, report(2))).ok).toBe(true);
		expect((await w.h.features.get(REMOTE, "lap"))?.state).toBe("reporting");
	});
});
