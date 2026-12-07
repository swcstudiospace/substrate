/**
 * The recall suites, tested at their contract: the suite data is complete and well-formed, the
 * scorer passes a context that carries the ground truth, and the sabotage cases hold — an empty
 * corpus fails every suite, and a blanked (sentinel) extraction fails every probe it touches.
 * A suite that could pass over nothing would prove nothing.
 */
import { describe, expect, test } from "bun:test";
import type { FetchLike } from "../planes/lightrag.ts";
import { RECALL_SUITES, runRecallSuite, scoreRecallContext } from "./recall-suites.ts";

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A plane whose context for each question is built from that probe's own ground-truth terms: a healthy corpus. */
function healthyPlane(): FetchLike {
	return async (_input, init) => {
		const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
		const probe = RECALL_SUITES.flatMap((suite) => suite.probes).find((candidate) => candidate.question === body.query);
		if (probe === undefined) return json({ response: "unrelated context" });
		return json({ response: `Retrieved context: the answer discusses ${probe.mustContain.join(", ")} in full.` });
	};
}

/** A plane that answers every question with the same context text. */
function fixedPlane(contextText: string): FetchLike {
	return async () => json({ response: contextText });
}

describe("the suite data", () => {
	test("covers exactly the six programme projects, with unique probe ids and non-empty ground truth", () => {
		expect(RECALL_SUITES.map((suite) => suite.project)).toEqual(["ultrathink", "substrate", "swarm", "realm", "token-optimisation", "ompos"]);
		const ids = RECALL_SUITES.flatMap((suite) => suite.probes.map((probe) => probe.id));
		expect(new Set(ids).size).toBe(ids.length);
		for (const suite of RECALL_SUITES) {
			expect(suite.probes.length).toBeGreaterThan(0);
			for (const probe of suite.probes) {
				expect(probe.mustContain.length).toBeGreaterThan(0);
				expect(probe.question.length).toBeGreaterThan(0);
			}
		}
	});
});

describe("scoreRecallContext", () => {
	const substrateSuite = RECALL_SUITES[1];
	if (substrateSuite === undefined) throw new Error("recall suites are missing the suite at index 1");
	const probe = substrateSuite.probes[0];
	if (probe === undefined) throw new Error("the recall suite at index 1 has no probes");

	test("passes a context carrying the ground truth, case-insensitively", () => {
		expect(scoreRecallContext(probe, "ADR 0004 assigns GREPTIME the ledger and Timescale the index.")).toMatchObject({ pass: true, failures: [] });
	});

	test("fails a context missing a required term, naming the term", () => {
		const scored = scoreRecallContext(probe, "Only GreptimeDB is mentioned here.");
		expect(scored.pass).toBe(false);
		expect(scored.failures).toEqual(["missing-terms"]);
		expect(scored.missing).toEqual(["timescale"]);
	});

	test("fails an empty context as empty, and a sentinel context as degraded", () => {
		expect(scoreRecallContext(probe, "  ")).toMatchObject({ pass: false, failures: ["empty-context"] });
		expect(scoreRecallContext(probe, 'entity description: "<|COMPLETE|>"')).toMatchObject({ pass: false, failures: ["degraded-extraction"] });
	});
});

describe("runRecallSuite (sabotage-tested)", () => {
	test("a healthy corpus passes every suite", async () => {
		for (const [index, suite] of RECALL_SUITES.entries()) {
			const result = await runRecallSuite({ url: `http://recall-healthy-${index}.test` }, suite, healthyPlane());
			expect(result.pass).toBe(true);
		}
	});

	test("SABOTAGE: an empty corpus fails every suite", async () => {
		for (const [index, suite] of RECALL_SUITES.entries()) {
			const result = await runRecallSuite({ url: `http://recall-empty-${index}.test` }, suite, fixedPlane("No relevant documents found."));
			expect(result.pass).toBe(false);
			expect(result.probes.every((probe) => !probe.pass)).toBe(true);
		}
	});

	test("SABOTAGE: a blanked extraction fails every suite as degraded", async () => {
		for (const [index, suite] of RECALL_SUITES.entries()) {
			const result = await runRecallSuite({ url: `http://recall-degraded-${index}.test` }, suite, fixedPlane('{"entity": "X", "description": "<|COMPLETE|>"}'));
			expect(result.pass).toBe(false);
			expect(result.probes.every((probe) => probe.failures.includes("degraded-extraction"))).toBe(true);
		}
	});

	test("SABOTAGE: a plane that errors fails every suite as probe-error", async () => {
		const failing: FetchLike = async () => json({ detail: "boom" }, 500);
		for (const [index, suite] of RECALL_SUITES.entries()) {
			const result = await runRecallSuite({ url: `http://recall-down-${index}.test` }, suite, failing);
			expect(result.pass).toBe(false);
			expect(result.probes.every((probe) => probe.failures.includes("probe-error"))).toBe(true);
		}
	});
});
