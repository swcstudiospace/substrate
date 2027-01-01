import { describe, expect, test } from "bun:test";
import { DIGEST_PATH } from "@substrate/corpus";
import { list, OMP, CURSOR, read, REPO, record, world } from "./corpus.testkit.ts";
import { DIGEST, digestGapModules, GAP, type DigestData, type GapData } from "./digest-gap.ts";

const planning = (w: ReturnType<typeof world>, text: string) => w.corpus.put(".planning/STATE.md", text, { kind: "planning-state" });
const digestRow = (w: ReturnType<typeof world>, text: string) => w.corpus.put(DIGEST_PATH, text, { kind: "digest" });

describe("CF-CORPUS-06 digest obligations", () => {
	test("Given a sync records a changed STATE file, when the watcher polls, then it builds and posts that repository digest once.", async () => {
		const w = world(digestGapModules);
		digestRow(w, "old digest");
		planning(w, "state v2");
		await w.h.sweep();
		const [due] = await list<DigestData>(w.h, DIGEST);
		expect(due?.state).toBe("owed");
		expect(record(await w.h.act(OMP, DIGEST, due?.key ?? "", "claim", { claimant: "host-a" })).state).toBe("building");
		digestRow(w, "new digest");
		await w.h.sweep();
		await w.h.sweep();
		expect((await list<DigestData>(w.h, DIGEST)).map((entry) => entry.state)).toEqual(["current"]);
	});

	test("Given two hosts claim one obligation, when both try, then only one claim moves and an older checkout cannot close a newer obligation.", async () => {
		const w = world(digestGapModules);
		planning(w, "state v1");
		await w.h.sweep();
		const [first] = await list<DigestData>(w.h, DIGEST);
		const claims = await Promise.all([w.h.act(OMP, DIGEST, first?.key ?? "", "claim", { claimant: "a" }), w.h.act(CURSOR, DIGEST, first?.key ?? "", "claim", { claimant: "b" })]);
		expect(claims.filter((claim) => claim.ok)).toHaveLength(1);
		planning(w, "state v2");
		await w.h.sweep();
		digestRow(w, "digest built from v1");
		await w.h.sweep();
		const states = (await list<DigestData>(w.h, DIGEST)).sort((a, b) => a.data.manifestSeq - b.data.manifestSeq).map((entry) => entry.state);
		expect(states).toEqual(["current", "owed"]);
	});
});

test("a digest that lands unclaimed closes the obligation", async () => {
	const w = world(digestGapModules);
	planning(w, "state");
	await w.h.sweep();
	digestRow(w, "digest");
	await w.h.sweep();
	expect((await list<DigestData>(w.h, DIGEST)).map((entry) => entry.state)).toEqual(["current"]);
});

describe("CF-CORPUS-07 documentation gaps", () => {
	const gapRow = { queryHash: "h1", text: "how to deploy", searches: 4, lastSeen: "2026-01-01T00:00:00.000Z", best: 0.1 };

	test("Given a claimed gap, when the named document is ingested and the query now cites it above the gap score, then the gap closes with that score.", async () => {
		const w = world(digestGapModules);
		w.corpus.gapRows = [gapRow];
		await w.h.sweep();
		await w.h.act(OMP, GAP, "h1", "claim", { claimant: "omp" });
		w.corpus.put("docs/deploy.md", "deploy steps");
		w.corpus.cited = [{ key: `${REPO}:docs/deploy.md`, score: 0.9 }];
		await w.h.act(OMP, GAP, "h1", "submit", { repo: REPO, path: "docs/deploy.md" });
		const gap = await read<GapData>(w.h, GAP, "h1");
		expect(gap.state).toBe("closed");
		expect(gap.data.resolution?.verifiedScore).toBe(0.9);
	});

	test("Given retrieval rows have been swept, when the gap is read, then it is still open with its last counts.", async () => {
		const w = world(digestGapModules);
		w.corpus.gapRows = [gapRow];
		await w.h.sweep();
		w.corpus.gapRows = [];
		await w.h.sweep();
		expect(await read<GapData>(w.h, GAP, "h1")).toMatchObject({ state: "open", data: { searches: 4, best: 0.1 } });
	});
});
