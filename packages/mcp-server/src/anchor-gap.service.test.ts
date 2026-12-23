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
	test("a failed publish on a fabric_status read is surfaced, and the read still succeeds", async () => {
		const client = new Client({ name: "substrate-test", version: "0.0.0" });
		const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
		await Promise.all([createMcpServer(await substrateWith(561, "shadow"), { surface: "omp", isOperator: false }).connect(serverSide), client.connect(clientSide)]);
		broker = "down";
		const reply = (await client.callTool({ name: "fabric_status", arguments: {} })) as { content: { text?: string }[] };
		expect(JSON.parse(reply.content[0]?.text ?? "{}")).toMatchObject({ anchor: { gapHours: 561 }, anchor_alert: "not-published" });
		expect(sent).toEqual([]);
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
		const mk = (gap: number) => ({ ...base, anchor: { ...base.anchor!, gapHours: gap, newestAnchoredHour: new Date(Date.now() - gap * HOUR).toISOString() } });
		await Promise.all([substrate.announceAnchorGap(mk(10)), substrate.announceAnchorGap(mk(20))]);
		expect(sent.map((m) => JSON.parse(m.payload).gap_hours)).toEqual([20]);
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
