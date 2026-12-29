import { expect, test } from "bun:test";
import { loadConfig } from "../../../config.ts";
import type { ServerContext } from "../../engine/types.ts";
import { composeFindingNotices } from "./notices.ts";
import { answer, kit, type Kit, omp } from "./testkit.ts";

const row = { graph_id: "g1", node_id: "a", age_s: 5 };

async function found(h: Kit): Promise<void> {
	await h.create(omp, "CF-INSIGHTS-01", { insightId: "stale-leases", args: { repo: "acme/app" }, everySeconds: 60 });
	h.ports.run = async () => answer([row]);
	await h.sweep();
}

const context = (h: Kit, repoScope = loadConfig({}).repoScope): ServerContext => ({
	features: h.features,
	lock: h.lock,
	deps: { now: () => new Date(h.clock), config: { ...loadConfig({}), repoScope } } as unknown as ServerContext["deps"],
});
const target = { surface: "omp" as const, sessionId: "s1", repo: "acme/app" };

test("Given an open finding on the session's repository, when the brief is composed, then one bounded line with its finding key is included.", async () => {
	const h = kit();
	await found(h);
	const [finding] = await h.features.list("CF-INSIGHTS-02");
	const section = await composeFindingNotices(context(h), target, h.ports);
	expect(section.lines).toHaveLength(1);
	expect(section.lines[0]).toContain(finding?.key ?? "missing");
	expect(section.lines[0]?.length).toBeLessThanOrEqual(240);
});

test("Given the grant was revoked after the finding was stored, when the brief is composed, then no line appears.", async () => {
	const h = kit();
	await found(h);
	const section = await composeFindingNotices(context(h, { ...loadConfig({}).repoScope, enforced: true }), target, h.ports);
	expect(section.lines).toEqual([]);
});
