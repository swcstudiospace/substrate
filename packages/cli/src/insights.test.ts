import { describe, expect, test } from "bun:test";
import { runInsights } from "./insights.ts";

async function invoke(argv: string[], response: Response) {
	const paths: string[] = [];
	let out = "";
	let err = "";
	const code = await runInsights(argv, {
		get: async (path) => {
			paths.push(path);
			return response;
		},
		out: (text) => {
			out += text;
		},
		err: (text) => {
			err += text;
		},
	});
	return { code, out, err, paths };
}

describe("substrate insights", () => {
	test("renders an insight's rows without the server's control characters", async () => {
		const body = { ok: true, title: "Cost", state: "ok", columns: ["graph_id"], rows: [{ graph_id: "g\u001b[31m1" }], summary: "1 loop", truncated: false };
		const run = await invoke(["loop-cost", "--limit", "5"], Response.json(body));
		expect(run.paths).toEqual(["/insights/loop-cost?limit=5"]);
		expect(run.code).toBe(0);
		expect(run.out).toContain("g [31m1");
		expect(run.out).not.toContain("\u001b");
	});

	test("no bidirectional override reaches the terminal, as a table or as JSON", async () => {
		const body = { ok: true, title: "Cost", state: "ok", columns: ["graph_id"], rows: [{ graph_id: "g\u202e1\u009b" }], summary: "1 loop", truncated: false };
		const table = await invoke(["loop-cost"], Response.json(body));
		const json = await invoke(["loop-cost", "--json"], Response.json(body));
		for (const out of [table.out, json.out]) expect(out).not.toMatch(/[\u202e\u009b]/);
		expect(JSON.parse(json.out)).toEqual(body);
	});

	test("says the server has insights off on a bare 404", async () => {
		const run = await invoke([], Response.json({ error: "not found" }, { status: 404 }));
		expect(run.code).toBe(1);
		expect(run.err).toContain("SUBSTRATE_INSIGHTS");
	});
});
