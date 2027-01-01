import { describe, expect, test } from "bun:test";
import type { NexusPort, NexusResult, ObserveInput, ObserveReceipt } from "./anda/port.ts";
import { settleLaneOutcome, type LaneClaim } from "./anda-playbook.ts";

const notConfigured = <T>(): Promise<NexusResult<T>> => Promise.resolve({ ok: false, reason: "not-configured" });

/** A port that records observes and answers each with `answer`; every other method is unconfigured. */
function lanePort(answer: NexusResult<ObserveReceipt>): { port: NexusPort; observed: ObserveInput[] } {
	const observed: ObserveInput[] = [];
	const port: NexusPort = {
		configured: true,
		health: () => notConfigured(),
		executeKip: () => notConfigured(),
		observe: (input) => {
			observed.push(input);
			return Promise.resolve(answer);
		},
		recall: () => notConfigured(),
		revise: () => notConfigured(),
		forget: () => notConfigured(),
		probe: () => notConfigured(),
		attention: () => notConfigured(),
		maintain: () => notConfigured(),
		exportDigest: () => notConfigured(),
		exactRead: () => notConfigured(),
	};
	return { port, observed };
}

const accepted: NexusResult<ObserveReceipt> = { ok: true, value: { receiptId: "r-1", formed: 1 } };
const CLAIM: LaneClaim = { surface: "claude-code", graphId: "g-7", nodeId: "n-3" };

describe("settling a lane outcome (MF16)", () => {
	test("a done outcome is observed once in the surface's space under its lane outcome key", async () => {
		const { port, observed } = lanePort(accepted);

		expect(await settleLaneOutcome(port, CLAIM, "done", "attention ranking merged")).toEqual({ ok: true });

		expect(observed).toEqual([
			{
				space: "sub-claude-code",
				text: "graph g-7 node n-3 outcome done: attention ranking merged",
				actor: "claude-code",
				idempotencyKey: "lane:g-7:n-3:done",
			},
		]);
	});

	test("a refused observation resolves with the nexus's own reason", async () => {
		const { port } = lanePort({ ok: false, reason: "unavailable" });

		expect(await settleLaneOutcome(port, CLAIM, "failed", "tests red")).toEqual({ ok: false, reason: "unavailable" });
	});

	test("a throwing port fails open instead of rejecting", async () => {
		const { port } = lanePort(accepted);
		port.observe = () => {
			throw new Error("observe exploded");
		};

		expect(await settleLaneOutcome(port, CLAIM, "done", "merged")).toEqual({ ok: false, reason: "unavailable" });
	});

	test("a claim with no valid space settles nothing and names the refusal as input-refused", async () => {
		const { port, observed } = lanePort(accepted);

		expect(await settleLaneOutcome(port, { ...CLAIM, surface: "Not A Surface" }, "done", "x")).toEqual({ ok: false, reason: "input-refused" });
		expect(observed).toEqual([]);
	});

	test("a blocked outcome is observed, and is never a count", async () => {
		const { port, observed } = lanePort(accepted);

		expect(await settleLaneOutcome(port, CLAIM, "blocked", "waiting on review")).toEqual({ ok: true });
		expect(observed.map((input) => input.idempotencyKey)).toEqual(["lane:g-7:n-3:blocked"]);
	});
});
