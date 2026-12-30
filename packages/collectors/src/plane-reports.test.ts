/** The reports of CF-COLLECTORS-03 and 15 to 17, from the collector over its own HTTP client into the real modules. */
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { grok, grokFixture, muse, type Setup, setup, toolLine } from "../../mcp-server/src/dataplane/features/collectors/testkit.ts";
import type { Actor, FeatureId } from "../../mcp-server/src/dataplane/engine/types.ts";
import { parseObject } from "../../projector/src/dataplane/client.ts";
import { guardedPass, planeDuties } from "./grok.ts";
import { emptyState, reportDeliveries } from "./muse.ts";
import { FORMAT_REPORT_MS, httpPlane } from "./plane.ts";

const restores: (() => void)[] = [];
afterEach(() => {
	for (const restore of restores.splice(0).reverse()) restore();
});

function env(values: Record<string, string>): void {
	for (const [name, value] of Object.entries(values)) {
		const before = process.env[name];
		process.env[name] = value;
		restores.push(() => {
			if (before === undefined) delete process.env[name];
			else process.env[name] = before;
		});
	}
}

/** The arguments a collector sends a `dataplane_*` tool. */
interface ToolArgs {
	readonly feature: FeatureId;
	readonly key: string;
	readonly action: string;
	readonly query: string;
	readonly input?: unknown;
	readonly state?: string;
	readonly key_prefix?: string;
}

/** The server's two doors over the harness, as `as`; returns the report events it was sent. */
function serve({ harness, event }: Setup, as: Actor): Record<string, unknown>[] {
	const reports: Record<string, unknown>[] = [];
	const before = globalThis.fetch;
	restores.push(() => {
		globalThis.fetch = before;
	});
	globalThis.fetch = (async (url: string, init: RequestInit) => {
		const body = parseObject(String(init.body)) as { payload?: Record<string, unknown>; params?: { name: string; arguments: ToolArgs } };
		if (!url.endsWith("/mcp")) {
			const payload = body.payload ?? {};
			const action = payload["action"];
			if (typeof action === "string" && action.startsWith("collector.")) {
				reports.push(payload);
				await harness.observe(event(as.surface, { payload }));
			}
			return new Response("{}", { status: 202 });
		}
		if (body.params === undefined) throw new Error("a tool call without params");
		const { name, arguments: args } = body.params;
		const outcome =
			name === "dataplane_get"
				? { ok: true, records: await harness.features.list(args.feature, { ...(args.state === undefined ? {} : { state: args.state }), ...(args.key_prefix === undefined ? {} : { keyPrefix: args.key_prefix }) }) }
				: name === "dataplane_query"
					? await harness.query(as, args.feature, args.query, args.input)
					: args.action === "create"
						? await harness.create(as, args.feature, args.input)
						: await harness.act(as, args.feature, args.key, args.action, args.input);
		return Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(outcome) }] } });
	}) as typeof fetch;
	return reports;
}

test("A Grok pass mirrors each checkpoint advance once and counts a drifted format once an hour.", async () => {
	const fixture = grokFixture([toolLine("a", { tool_name: 7 })]);
	restores.push(fixture.restore);
	env({ SUBSTRATE_DATAPLANE: "on", SUBSTRATE_HOST_ID: "h1" });
	const s = setup();
	const reports = serve(s, grok);
	const duties = planeDuties();
	if (duties === null) throw new Error("the data plane is off");
	const offsets: Record<string, number> = { [fixture.log]: 0 };
	await guardedPass(offsets, false, duties);
	const positions = async () => (await s.harness.features.get<{ positions: Record<string, string> }>("CF-COLLECTORS-03", "h1|grok"))?.data.positions;
	const first = (await positions())?.[fixture.log];
	expect(first).toBe(String(offsets[fixture.log]));
	expect(reports).toEqual([]);

	appendFileSync(fixture.log, `${toolLine("b", { tool_name: 8 })}\n`);
	await guardedPass(offsets, false, duties);
	await guardedPass(offsets, false, duties);
	expect((await positions())?.[fixture.log]).toBe(String(offsets[fixture.log]));
	expect(reports.map((report) => report["action"])).toEqual(["collector.checkpoint.report"]);

	await duties.drift.flush(duties.plane, Date.now() + FORMAT_REPORT_MS);
	const [drift] = await s.harness.features.list("CF-COLLECTORS-15");
	expect(await s.harness.query(grok, "CF-COLLECTORS-15", "occurrences", { key: drift?.key })).toEqual({ ok: true, result: { occurrences: 2 } });
	expect(reports.at(-1)).toEqual({ action: "collector.format.seen", collector: "grok", rawType: "tool_completed", problem: "field-type", occurrences: 1 });
});

test("The Muse collector reports a hook attestation and a brief only when they change.", async () => {
	const root = mkdtempSync(join(tmpdir(), "muse-reports-"));
	restores.push(() => rmSync(root, { recursive: true, force: true }));
	const repo = join(root, "app");
	mkdirSync(join(repo, ".substrate"), { recursive: true });
	for (const args of [["init", "-q"], ["remote", "add", "origin", "https://github.com/acme/app.git"]]) Bun.spawnSync(["git", "-C", repo, ...args]);
	writeFileSync(join(repo, ".substrate", "BRIEF.md"), "brief\n");
	const hook = join(root, "bundle", "hooks", "redact.ts");
	mkdirSync(join(hook, ".."), { recursive: true });
	writeFileSync(hook, "// Generated by the previous release\nexport const redact = (text) => text;\n");
	env({ SUBSTRATE_DATAPLANE: "on" });
	const s = setup();
	const reports = serve(s, muse);
	const plane = httpPlane("muse");
	if (plane === null) throw new Error("the data plane is off");
	const state = emptyState();
	const deliver = async (quality: "live" | "degraded") => {
		const now = s.time.now().toISOString();
		state.repos[repo] = { last_success: now, quality };
		await reportDeliveries(plane, [repo], state, now, { SUBSTRATE_HOST_ID: "h1", MUSE_PLUGIN_DIR: join(root, "bundle"), SUBSTRATE_CURSOR_ROOT: root });
		s.time.advance(30);
	};
	const hookState = async () => (await s.harness.features.list("CF-COLLECTORS-16"))[0]?.state;
	const briefState = async () => (await s.harness.features.get(`CF-COLLECTORS-17`, "h1|acme/app"))?.state;

	await deliver("live");
	await deliver("live");
	expect([await hookState(), await briefState()]).toEqual(["drifted", "fresh"]);
	expect(reports).toEqual([]);

	const release = readFileSync(join(import.meta.dir, "..", "..", "mcp-server", "src", "redact.ts"), "utf8");
	writeFileSync(hook, `// Generated by this release\n${release}`);
	await deliver("degraded");
	expect([await hookState(), await briefState()]).toEqual(["current", "degraded"]);
	expect(reports.map((report) => report["action"]).sort()).toEqual(["collector.brief.delivered", "collector.hook.attested"]);
	expect((await s.harness.features.list("CF-COLLECTORS-17")).length).toBe(1);
});
