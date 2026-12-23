import { describe, expect, test } from "bun:test";
import { resolveEvidence } from "./evidence.ts";
import { compareHead, worstAgreement } from "./reconcile.ts";

const events = [
	{ id: "evt-proof-0001", graph_id: "g1", action: null },
	{ id: "evt-other-0002", graph_id: "g2", action: null },
	{ id: "evt-move-00003", graph_id: "g1", action: "loop.transition" },
];
const lookup = async (ids: string[]) => events.filter((event) => ids.includes(event.id));

describe("resolveEvidence", () => {
	test("only a stored event of the same graph that is not a transition is a receipt", async () => {
		const refs = ["event:evt-proof-0001", "event:evt-other-0002", "event:evt-move-00003", "event:evt-never-0004", "audit://signoff", "not-a-ref"];
		expect([...(await resolveEvidence("g1", refs, lookup))]).toEqual(["event:evt-proof-0001"]);
	});

	test("with no event ref nothing is read", async () => {
		const resolved = await resolveEvidence("g1", ["audit://x"], async () => {
			throw new Error("read");
		});
		expect(resolved.size).toBe(0);
	});
});

describe("three records, one truth", () => {
	const history = { node_seq: 3, state: "active" };
	test("behind is lagging, ahead or different is diverged, silent is unavailable", () => {
		expect(compareHead(history, { node_seq: 3, state: "active" })).toBe("agreed");
		expect(compareHead(history, { node_seq: 2, state: "gated" })).toBe("lagging");
		expect(compareHead(history, null)).toBe("lagging");
		expect(compareHead(history, { node_seq: 4, state: "active" })).toBe("diverged");
		expect(compareHead(history, { node_seq: 3, state: "held" })).toBe("diverged");
		expect(compareHead(history, "unavailable")).toBe("unavailable");
		expect(compareHead({ node_seq: 0, state: "proposed" }, null)).toBe("agreed");
		expect(worstAgreement(["agreed", "unavailable", "lagging"])).toBe("lagging");
	});
});
