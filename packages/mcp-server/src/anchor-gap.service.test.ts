/** XFD-67 at the service seam: a fabric status read shows the anchor gap and announces it once on a fake broker. */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "./config.ts";
import { gatherFabricFacts } from "./fabric/gather.ts";
import { buildFabricStatus } from "./fabric/status.ts";
import { createMcpServer } from "./mcp.ts";
import * as nats from "./planes/nats.ts";
import { Substrate } from "./service.ts";

const HOUR = 3_600_000;
const sent: { subject: string; payload: string; msgId: string }[] = [];
let broker: "ok" | "down" = "ok";
const port: nats.NatsPort = {
	publish: async (message) => {
		if (broker === "down") throw new Error("down");
		sent.push(message);
	},
	pull: async () => [],
	lastOnSubject: async () => null,
	probe: async () => {},
	close: async () => {},
};

async function substrateWith(lagHours: number | null, mode: "off" | "shadow"): Promise<Substrate> {
	const greptime = {
		anchorCoverage: async () => ({ newestAnchoredHour: lagHours === null ? null : new Date(Date.now() - lagHours * HOUR).toISOString(), lagHours, uncoveredHours: ["2026-12-21T01:00:00.000Z"], more: false, lastArchiveWindow: null }),
	};
	const env: Record<string, string> = mode === "off" ? {} : { SUBSTRATE_NATS: mode, SUBSTRATE_NATS_URL: "nats://127.0.0.1:4222" };
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: greptime as never, steering: { history: null, liveSessions: null } });
	const start = spyOn(nats, "startNatsPlane").mockImplementation(async (options) => (options.mode === "off" ? null : new nats.NatsPlane({ mode: options.mode, port })));
	await substrate.startFabricDataplane("nats://127.0.0.1:4222");
	start.mockRestore();
	return substrate;
}

const statusOf = async (substrate: Substrate) => buildFabricStatus(await gatherFabricFacts(substrate.fabricSources()));

afterEach(() => {
	sent.length = 0;
	broker = "ok";
});

describe("anchor gap on the fabric status", () => {
	test("a gap shows in hours, degrades the row and is announced once, with counts only", async () => {
		const substrate = await substrateWith(561, "shadow");
		const status = await statusOf(substrate);
		expect(status.anchor).toMatchObject({ resource: "anchor", state: "degraded", gapHours: 561, uncoveredHours: 1 });
		expect(await Promise.all([substrate.announceAnchorGap(status), substrate.announceAnchorGap(status)])).toEqual(["announced", "already"]);
		expect(sent.map((m) => [m.subject, JSON.parse(m.payload)])).toEqual([["fabric.alert.anchor.gap", { gap_hours: 561, uncovered_hours: 1, more: false }]]);
		expect(status.counts).toEqual((await statusOf(await substrateWith(1, "off"))).counts);
	});
	test("reading fabric_status is what announces the gap, once over two reads", async () => {
		const client = new Client({ name: "substrate-test", version: "0.0.0" });
		const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
		await Promise.all([createMcpServer(await substrateWith(561, "shadow"), { surface: "omp", isOperator: false }).connect(serverSide), client.connect(clientSide)]);
		for (let read = 0; read < 2; read += 1) {
			const reply = (await client.callTool({ name: "fabric_status", arguments: {} })) as { content: { text?: string }[] };
			expect(JSON.parse(reply.content[0]?.text ?? "{}")).toMatchObject({ anchor: { gapHours: 561 } });
		}
		expect(sent.map((m) => m.subject)).toEqual(["fabric.alert.anchor.gap"]);
		await client.close();
	});
	test("a concurrent caller is not told a failed publish was already announced", async () => {
		const substrate = await substrateWith(561, "shadow");
		const status = await statusOf(substrate);
		broker = "down";
		expect(await Promise.all([substrate.announceAnchorGap(status), substrate.announceAnchorGap(status)])).toEqual(["not-published", "not-published"]);
	});
	test("a newer concurrent read supersedes an older gap waiting on the in-flight publish", async () => {
		const substrate = await substrateWith(561, "shadow");
		const base = await statusOf(substrate);
		const row = base.anchor;
		if (row === undefined) throw new Error("the fixture has no anchor row");
		const mk = (gap: number) => ({ ...base, anchor: { ...row, gapHours: gap, newestAnchoredHour: new Date(Date.now() - gap * HOUR).toISOString() } });
		expect(await Promise.all([substrate.announceAnchorGap(mk(10)), substrate.announceAnchorGap(mk(20))])).toEqual(["not-published", "announced"]);
		expect(sent.map((m) => JSON.parse(m.payload).gap_hours)).toEqual([20]);
	});
	test("a newer gap arriving after other work is still published, and a clear lets the same gap announce again", async () => {
		const substrate = await substrateWith(561, "shadow");
		const base = await statusOf(substrate);
		const row = base.anchor;
		if (row === undefined) throw new Error("the fixture has no anchor row");
		const mk = (gap: number) => ({ ...base, anchor: { ...row, gapHours: gap, newestAnchoredHour: new Date(Date.now() - gap * HOUR).toISOString() } });
		const first = substrate.announceAnchorGap(mk(10));
		await Promise.resolve();
		const second = substrate.announceAnchorGap(mk(20));
		const outcomes = await Promise.all([first, second]);
		// The older call may publish before the newer arrives or be superseded by it; the newest gap must never be dropped.
		expect(outcomes[1]).toBe("announced");
		expect(sent.map((m) => JSON.parse(m.payload).gap_hours)).toContain(20);
		// The newest gap stands announced: re-asking it does not publish it again, whether or not the older gap reached the broker first.
		expect(await substrate.announceAnchorGap(mk(20))).toBe("already");
		expect(await substrate.announceAnchorGap({ checkedAt: base.checkedAt })).toBe("none");
		expect(await substrate.announceAnchorGap(mk(20))).toBe("announced");
		expect(sent.map((m) => JSON.parse(m.payload).gap_hours).at(-1)).toBe(20);
	});
	test("a stale clear superseded by a newer same-gap read does not wipe the dedupe key or republish", async () => {
		const substrate = await substrateWith(561, "shadow");
		const base = await statusOf(substrate);
		const row = base.anchor;
		if (row === undefined) throw new Error("the fixture has no anchor row");
		const mk = (gap: number) => ({ ...base, anchor: { ...row, gapHours: gap, newestAnchoredHour: new Date(Date.now() - gap * HOUR).toISOString() } });
		expect(await substrate.announceAnchorGap(mk(10))).toBe("announced");
		// Invoke all three synchronously: the gap-20 publish is in flight, then a clear, then a newer caller for the same gap supersedes the clear.
		const first = substrate.announceAnchorGap(mk(20));
		const staleClear = substrate.announceAnchorGap({ checkedAt: base.checkedAt });
		const newer = substrate.announceAnchorGap(mk(20));
		expect(await Promise.all([first, staleClear, newer])).toEqual(["announced", "none", "already"]);
		expect(sent.map((m) => JSON.parse(m.payload).gap_hours)).toEqual([10, 20]);
	});
	test("a broker that is down is tried again on the next read", async () => {
		const substrate = await substrateWith(561, "shadow");
		const status = await statusOf(substrate);
		broker = "down";
		expect(await substrate.announceAnchorGap(status)).toBe("not-published");
		broker = "ok";
		expect(await substrate.announceAnchorGap(status)).toBe("announced");
	});
	test("current anchors, a ledger never anchored and NATS off announce nothing", async () => {
		const current = await substrateWith(1, "shadow");
		expect((await statusOf(current)).anchor?.state).toBe("ok");
		expect(await current.announceAnchorGap(await statusOf(current))).toBe("none");
		const never = await substrateWith(null, "shadow");
		expect((await statusOf(never)).anchor).toMatchObject({ state: "unknown", gapHours: null });
		expect(await never.announceAnchorGap(await statusOf(never))).toBe("none");
		const off = await substrateWith(561, "off");
		expect(await off.announceAnchorGap(await statusOf(off))).toBe("not-published");
		expect(sent).toEqual([]);
	});
});
