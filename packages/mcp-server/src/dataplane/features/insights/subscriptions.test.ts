import { expect, test } from "bun:test";
import type { DigestEntry } from "./ports.ts";
import { MINUTE } from "./shared.ts";
import { activeSubscriptions, seedSubscriptions } from "./subscriptions.ts";
import { event, kit, type Kit, omp } from "./testkit.ts";
import type { ServerContext } from "../../engine/types.ts";
import { digestBatchFor } from "./watermarks.ts";
import { loadConfig } from "../../../config.ts";

const context = (h: Kit): ServerContext => ({
	features: h.features,
	lock: h.lock,
	deps: {
		now: () => new Date(h.clock),
		config: loadConfig({}),
		substrate: { memoryScopeView: () => ({ registry: new Map(), grants: [] }) },
		ledger: async (filter: { session_id?: string; since?: string }) => h.ledger.filter((entry) => entry.session_id === filter.session_id && entry.ts >= (filter.since ?? "")).reverse(),
	} as unknown as ServerContext["deps"],
});

const subscribe = (h: Kit) => h.create(omp, "CF-INSIGHTS-09", { scope: "global" });

function entries(h: Kit, count: number): void {
	const all: DigestEntry[] = Array.from({ length: count }, (_, index) => ({ id: `m${String(index).padStart(2, "0")}`, createdAt: new Date(h.clock + index + 1).toISOString(), kind: "fact", subject: null, text: "t", writer: "codex", scope: "global" }));
	h.ports.digestEntries = async (_deps, _surface, _filter, after, limit) => all.filter((entry) => entry.createdAt > after.at || (entry.createdAt === after.at && entry.id > after.id)).slice(0, limit);
}

test("Given a subscription, when the server restarts, then the next brief still carries its digest.", async () => {
	const h = kit();
	await subscribe(h);
	entries(h, 2);
	// Nothing about the subscription lives outside the store: a fresh reader finds it and serves its digest.
	expect(await activeSubscriptions(context(h), "omp")).toHaveLength(1);
	const batch = await digestBatchFor(context(h), "omp", "s1", h.ports);
	expect(batch.entries.map((entry) => entry.id)).toEqual(["m00", "m01"]);
});

test("Given an operator boot seed and a surface that cancelled that subscription, when the server restarts, then it stays cancelled.", async () => {
	const h = kit();
	const seed = new Map([["omp", [{ scope: "global", kinds: [], subject_prefix: null }]]]);
	const door = { create: (actor: typeof omp, id: "CF-INSIGHTS-09", input: unknown) => h.create(actor, id, input) };
	await seedSubscriptions(door, seed);
	const [record] = await h.features.list("CF-INSIGHTS-09");
	await h.act(omp, "CF-INSIGHTS-09", record?.key ?? "", "cancel");
	await seedSubscriptions(door, seed);
	expect((await h.features.list("CF-INSIGHTS-09")).map((entry) => entry.state)).toEqual(["cancelled"]);
});

test("Given 20 unseen entries, when three acknowledged briefs are composed, then each entry is delivered once.", async () => {
	const h = kit();
	await subscribe(h);
	entries(h, 20);
	const delivered: string[] = [];
	for (let brief = 0; brief < 3; brief += 1) {
		h.advance(MINUTE);
		delivered.push(...(await digestBatchFor(context(h), "omp", "s1", h.ports)).entries.map((entry) => entry.id));
		h.ledger.push(event(h.clock + 1, { session_id: "s1" }));
	}
	expect(delivered).toHaveLength(20);
	expect(new Set(delivered).size).toBe(20);
});

test("Given a brief that never reached its session, when the window lapses, then the same entries are offered again.", async () => {
	const h = kit();
	await subscribe(h);
	entries(h, 3);
	const first = await digestBatchFor(context(h), "omp", "s1", h.ports);
	h.advance(16 * MINUTE);
	const again = await digestBatchFor(context(h), "omp", "s2", h.ports);
	expect(again.entries.map((entry) => entry.id)).toEqual(first.entries.map((entry) => entry.id));
});
