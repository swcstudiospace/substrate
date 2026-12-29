import { describe, expect, test } from "bun:test";
import { list, OPERATOR, read, REPO, sha256Hex, world } from "./corpus.testkit.ts";
import { recordRefusal, REFUSAL, refusalRescanModules, RESCAN, type RefusalData, type RescanData, type Ruleset } from "./refusal-rescan.ts";
import { creation, feature, type ServerContext } from "../../engine/types.ts";
import { z } from "zod";

let version = 0;
const rules: string[] = [];
const ruleset: Ruleset = {
	findingRules: (text) => rules.filter((rule) => text.includes(rule)),
	digest: () => sha256Hex(`rules ${version} ${rules.join()}`),
};

function serverContext(w: ReturnType<typeof world>): ServerContext {
	const host = w.corpus.host();
	return {
		features: w.h.features,
		lock: w.h.lock,
		deps: { substrate: { corpusHost: () => host } as unknown as ServerContext["deps"]["substrate"], config: {} as ServerContext["deps"]["config"], sql: null, ledger: async () => [], now: () => new Date() },
	};
}

describe("CF-CORPUS-04 refused documents", () => {
	test("Given a changed document is refused for secret findings, when listed, then the path, rule names and the hash still being served are shown.", async () => {
		const w = world(refusalRescanModules(ruleset));
		const served = w.corpus.put("docs/a.md", "old");
		await recordRefusal(serverContext(w), { repo: REPO, path: "docs/a.md", contentSha256: sha256Hex("new"), reason: "secret-findings", rules: ["github-token"] });
		const [entry] = await list<RefusalData>(w.h, REFUSAL);
		expect(entry?.data).toMatchObject({ path: "docs/a.md", rules: ["github-token"], servedSha256: served.sha256 });
	});

	test("Given an operator withdraws the served version while a fixed one is ingested, when both finish, then the fixed version stays active.", async () => {
		const w = world(refusalRescanModules(ruleset));
		w.corpus.put("docs/a.md", "old");
		await recordRefusal(serverContext(w), { repo: REPO, path: "docs/a.md", contentSha256: sha256Hex("bad"), reason: "secret-findings", rules: ["x"] });
		const [entry] = await list<RefusalData>(w.h, REFUSAL);
		const fixed = w.corpus.put("docs/a.md", "fixed");
		expect((await w.h.act(OPERATOR, REFUSAL, entry?.key ?? "", "withdraw")).ok).toBe(false);
		await w.h.sweep();
		expect(w.corpus.row("docs/a.md")).toMatchObject({ state: "active", sha256: fixed.sha256 });
		expect((await read(w.h, REFUSAL, entry?.key ?? "")).state).toBe("resolved");
	});
});

describe("CF-CORPUS-05 retroactive rescan", () => {
	test("Given an indexed document matches a newly added rule, when the rescan reaches it, then it is listed with the rule name and no matched text.", async () => {
		rules.length = 0;
		version += 1;
		const w = world(refusalRescanModules(ruleset));
		w.corpus.put("docs/a.md", "the zzsecret value");
		rules.push("zzsecret");
		await w.h.sweep();
		const [scan] = (await list<RescanData>(w.h, RESCAN)).filter((entry) => entry.state === "findings");
		expect(scan?.data.matches).toMatchObject([{ path: "docs/a.md", rules: ["zzsecret"] }]);
		expect(JSON.stringify(scan?.data)).not.toContain("the zzsecret value");
	});

	test("Given a matched document is withdrawn but a sync re-sends the same bytes, when gated, then it is refused and the rescan does not mark it remediated early.", async () => {
		rules.length = 0;
		rules.push("zzsecret");
		version += 1;
		const w = world(refusalRescanModules(ruleset));
		const row = w.corpus.put("docs/a.md", "the zzsecret value");
		await w.h.sweep();
		expect(ruleset.findingRules("the zzsecret value")).toEqual(["zzsecret"]);
		// The row is withdrawn but the plane still holds the document, as a re-send in flight would leave it.
		w.corpus.drop("docs/a.md");
		await w.h.sweep();
		const scan = (await list<RescanData>(w.h, RESCAN)).find((entry) => entry.state !== "pending");
		expect(scan?.state).toBe("findings");
		w.corpus.present.delete(row.documentId ?? "");
		await w.h.sweep();
		expect((await read(w.h, RESCAN, scan?.key ?? "")).state).toBe("remediated");
	});

	test("a rule added at run time starts a new rescan, and its matches stay under the record cap", async () => {
		rules.length = 0;
		rules.push("zzsecret");
		version += 1;
		const runtime = feature<{ pattern: string; replacement: string }>({
			id: "CF-IDENTITY-15",
			create: creation<{ pattern: string; replacement: string }, { pattern: string; replacement: string }>({
				role: "server",
				input: z.object({ pattern: z.string(), replacement: z.string() }),
				key: (input) => input.pattern,
				state: "active",
				data: ({ input }) => input,
			}),
			actions: {},
		});
		const w = world([...refusalRescanModules(ruleset), runtime]);
		for (let i = 0; i < 600; i++) w.corpus.put(`${"d".repeat(300)}/${i}.md`, `zzsecret ${i}`);
		await w.h.sweep();
		await w.h.features.create("CF-IDENTITY-15", { pattern: "zz-internal", replacement: "x" });
		await w.h.sweep();
		const scans = await list<RescanData>(w.h, RESCAN);
		expect(scans.map((scan) => [scan.state, scan.data.matched])).toEqual([
			["findings", 600],
			["findings", 600],
		]);
		expect(scans.every((scan) => scan.data.matches.length > 0 && scan.data.matches.length < 600)).toBe(true);
	});

	test("a backend that cannot read stored text never reports clean", async () => {
		rules.length = 0;
		version += 1;
		const w = world(refusalRescanModules(ruleset));
		const row = w.corpus.put("docs/a.md", "text");
		w.corpus.present.delete(row.documentId ?? "");
		await w.h.sweep();
		expect((await list(w.h, RESCAN)).map((entry) => entry.state)).toEqual(["scanning"]);
		expect(await w.h.query(OPERATOR, RESCAN, "progress")).toMatchObject({ ok: true, result: { lastPass: { unreadable: 1 } } });
	});
});
