import { describe, expect, test } from "bun:test";
import { CURSOR, list, OMP, OPERATOR, record, REPO, world } from "./corpus.testkit.ts";
import { adjustFeedback, demotedCopies, DISPUTE, disputeNeardupModules, NEARDUP, recordReport, type DisputeData } from "./dispute-neardup.ts";
import type { Substrate } from "../../../service.ts";
import type { ServerContext } from "../../engine/types.ts";

const neardup = { corpusNeardup: async () => ({ ok: true, status: 200, body: { pairs: [{ similarity: 0.97 }], model: "m" } }) } as unknown as Partial<Substrate>;

function serverContext(w: ReturnType<typeof world>): ServerContext {
	const host = w.corpus.host();
	return {
		features: w.h.features,
		lock: w.h.lock,
		deps: { substrate: { corpusHost: () => host } as unknown as ServerContext["deps"]["substrate"], config: {} as ServerContext["deps"]["config"], sql: null, ledger: async () => [], now: () => new Date() },
	};
}

describe("CF-CORPUS-08 disputes", () => {
	test("Given a document reported wrong, when a new version is ingested, then the old verdicts no longer lower its authority.", async () => {
		const w = world(disputeNeardupModules);
		w.corpus.put("docs/a.md", "v1");
		await recordReport(serverContext(w), { repo: REPO, path: "docs/a.md", verdict: "wrong", reporter: "omp" });
		w.corpus.put("docs/a.md", "v2");
		await w.h.sweep();
		expect((await list<DisputeData>(w.h, DISPUTE)).map((entry) => entry.state)).toEqual(["superseded"]);
		const counts = await adjustFeedback(serverContext(w), new Map([[`${REPO}:docs/a.md`, { helpful: 0, unhelpful: 0, stale: 0, wrong: 3, duplicate: 0 }]]));
		expect(counts.get(`${REPO}:docs/a.md`)?.wrong).toBe(0);
	});

	test("Given the only reporter rules on its own report, when submitted, then it is refused.", async () => {
		const w = world(disputeNeardupModules);
		w.corpus.put("docs/a.md", "v1");
		await recordReport(serverContext(w), { repo: REPO, path: "docs/a.md", verdict: "stale", reporter: "omp" });
		const [dispute] = await list<DisputeData>(w.h, DISPUTE);
		expect((await w.h.act(OMP, DISPUTE, dispute?.key ?? "", "uphold")).ok).toBe(false);
		expect((await w.h.act(CURSOR, DISPUTE, dispute?.key ?? "", "uphold")).ok).toBe(true);
	});
});

describe("CF-CORPUS-10 near duplicates", () => {
	const pair = (w: ReturnType<typeof world>) => {
		const a = w.corpus.put("docs/a.md", "text a");
		const b = w.corpus.put("docs/b.md", "text b");
		return { first: { repo: REPO, path: a.path, sha256: a.sha256 }, second: { repo: REPO, path: b.path, sha256: b.sha256 } };
	};

	test("Given a pair ruled distinct, when compared again at the same hashes, then it is not proposed again.", async () => {
		const w = world(disputeNeardupModules, { substrate: neardup });
		const input = pair(w);
		const created = record(await w.h.create(OMP, NEARDUP, input));
		await w.h.act(OPERATOR, NEARDUP, created.key, "markDistinct");
		const again = record(await w.h.create(OMP, NEARDUP, { first: input.second, second: input.first }));
		expect(again.state).toBe("distinct");
		expect(await list(w.h, NEARDUP)).toHaveLength(1);
	});

	test("Given the canonical copy is removed, when ranking next reads, then the other copy is no longer demoted.", async () => {
		const w = world(disputeNeardupModules, { substrate: neardup });
		const created = record(await w.h.create(OMP, NEARDUP, pair(w)));
		await w.h.act(OPERATOR, NEARDUP, created.key, "markDuplicate", { canonical: "a" });
		expect([...(await demotedCopies(serverContext(w)))]).toEqual([`${REPO}:docs/b.md`]);
		w.corpus.drop("docs/a.md");
		expect([...(await demotedCopies(serverContext(w)))]).toEqual([]);
	});
});
