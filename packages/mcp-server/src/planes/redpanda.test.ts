import { describe, expect, test } from "bun:test";
import { RedpandaArgumentError, RedpandaPlane, createFakeRedpandaPort, createRedpandaPort, parseRedpandaMode, startRedpandaPlane } from "./redpanda.ts";

const mk = (mode: "off" | "shadow" = "shadow") => {
	const port = createFakeRedpandaPort();
	return { port, plane: new RedpandaPlane({ mode, port, deadlineMs: 25, breaker: { failureThreshold: 3, openMs: 1000 } }) };
};
const rec = (key: string, n: number) => ({ key, value: `v${n}`, dedupeKey: `${key}-${n}` });

describe("RedpandaPlane", () => {
	test("off opens nothing", async () => {
		const { port, plane } = mk("off");
		expect(await plane.publish("fabric-cdc.lease", rec("a", 1))).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(await plane.poll("g", ["fabric-cdc.lease"], 10, 50)).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(await plane.consumeBatch("g", ["fabric-cdc.lease"], async () => {})).toEqual({ status: "skipped", handled: 0 });
		expect(port.calls).toBe(0);
	});
	test("argument errors reject before the mode check", async () => {
		const { plane } = mk("off");
		await expect(plane.publish("other.topic", rec("a", 1))).rejects.toBeInstanceOf(RedpandaArgumentError);
		await expect(plane.publish("fabric-x", { key: "", value: "v", dedupeKey: "d" })).rejects.toBeInstanceOf(RedpandaArgumentError);
		await expect(plane.poll("g", ["fabric-x"], 0, 10)).rejects.toBeInstanceOf(RedpandaArgumentError);
		await expect(plane.poll("g", ["fabric-x"], 1001, 10)).rejects.toBeInstanceOf(RedpandaArgumentError);
	});
	test("records with one key stay in produce order", async () => {
		const { plane } = mk();
		for (let i = 0; i < 5; i++) {
			await plane.publish("fabric-cdc.lease", rec("lease-1", i));
			await plane.publish("fabric-cdc.lease", rec(`other-${i}`, i));
		}
		const polled = await plane.poll("g", ["fabric-cdc.lease"], 100, 10);
		const mine = polled.ok ? polled.value.filter((r) => r.key === "lease-1").map((r) => r.value) : [];
		expect(mine).toEqual(["v0", "v1", "v2", "v3", "v4"]);
	});
	test("commit happens only after the handler succeeds; a throw redelivers the batch", async () => {
		const { plane } = mk();
		await plane.publish("fabric-cdc.lease", rec("a", 1));
		await plane.publish("fabric-cdc.lease", rec("a", 2));
		expect(await plane.consumeBatch("g", ["fabric-cdc.lease"], async () => { throw new Error("boom"); })).toEqual({ status: "handler-failed", handled: 0 });
		const seen: string[] = [];
		expect(await plane.consumeBatch("g", ["fabric-cdc.lease"], async (rs) => { seen.push(...rs.map((r) => r.value)); })).toEqual({ status: "committed", handled: 2 });
		expect(seen).toEqual(["v1", "v2"]);
		expect((await plane.consumeBatch("g", ["fabric-cdc.lease"], async () => {})).status).toBe("empty");
	});
	test("a failing commit leaves the records to be redelivered", async () => {
		const { port, plane } = mk();
		await plane.publish("fabric-cdc.lease", rec("a", 1));
		let calls = 0;
		const original = port.commit.bind(port);
		port.commit = async (g, o) => { calls += 1; if (calls === 1) throw new Error("x"); return original(g, o); };
		expect((await plane.consumeBatch("g", ["fabric-cdc.lease"], async () => {})).status).toBe("commit-failed");
		expect((await plane.consumeBatch("g", ["fabric-cdc.lease"], async () => {})).status).toBe("committed");
	});
	test("the fake refuses to commit an offset that was never polled", async () => {
		const { port, plane } = mk();
		await plane.publish("fabric-cdc.lease", rec("a", 1));
		const r = await plane.commit("g", [{ topic: "fabric-cdc.lease", partition: 0, offset: 0 }]);
		expect(r.ok).toBe(false);
		expect(port.committed.size).toBe(0);
	});
	test("a failed publish stays the last publish after a successful probe and poll", async () => {
		const { port, plane } = mk();
		expect(plane.lastPublish()).toBeNull();
		await plane.publish("fabric-x", rec("a", 1));
		expect(plane.lastPublish()).toBe("ok");
		port.failNext();
		await plane.publish("fabric-x", rec("a", 2));
		expect(plane.lastPublish()).toBe("failed");
		await plane.probe();
		await plane.poll("g", ["fabric-x"], 10, 10);
		expect(plane.snapshot().lastCall).toBe("ok");
		expect(plane.lastPublish()).toBe("failed");
	});
	test("hang is a timeout and a fault never rejects", async () => {
		const { port, plane } = mk();
		port.hangNext();
		expect(await plane.publish("fabric-x", rec("a", 1))).toEqual({ ok: false, outcome: "failed", reason: "timeout" });
		port.failNext();
		expect(await plane.publish("fabric-x", rec("a", 1))).toEqual({ ok: false, outcome: "failed", reason: "error" });
	});
});

describe("live adapter and start", () => {
	test("start returns null when off and refuses a plaintext remote URL", async () => {
		expect(await startRedpandaPlane({ mode: "off", proxyUrl: undefined })).toBeNull();
		await expect(startRedpandaPlane({ mode: "shadow", proxyUrl: "http://rp.example:8082" })).rejects.toThrow("SUBSTRATE_REDPANDA_PROXY_URL");
		expect(parseRedpandaMode(undefined)).toBe("off");
	});
	test("produce, consume and commit speak the pandaproxy routes", async () => {
		const seen: { url: string; method?: string | undefined; body?: unknown }[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			seen.push({ url, method: init?.method, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
			if (url.endsWith("/consumers/g")) return new Response(JSON.stringify({ instance_id: "i", base_uri: "http://127.0.0.1:8082/consumers/g/instances/i" }), { status: 200 });
			if (url.includes("/records")) return new Response(JSON.stringify([{ topic: "fabric-cdc.lease", partition: 1, offset: 7, key: "k", value: { dedupe_key: "d", body: "b" } }]), { status: 200 });
			return new Response("", { status: 200 });
		}) as unknown as typeof fetch;
		const port = createRedpandaPort("http://127.0.0.1:8082", fetchImpl);
		await port.produce("fabric-cdc.lease", [{ key: "k", value: "b", dedupeKey: "d" }]);
		expect(seen[0]?.body).toEqual({ records: [{ key: "k", value: { dedupe_key: "d", body: "b" } }] });
		const rows = await port.poll("g", ["fabric-cdc.lease"], 10, 100);
		expect(rows).toEqual([{ topic: "fabric-cdc.lease", partition: 1, offset: 7, key: "k", value: "b", dedupeKey: "d" }]);
		await port.commit("g", [{ topic: "fabric-cdc.lease", partition: 1, offset: 7 }]);
		const commit = seen.at(-1);
		expect(commit?.url.endsWith("/offsets")).toBe(true);
		expect(commit?.body).toEqual({ partitions: [{ topic: "fabric-cdc.lease", partition: 1, offset: 8 }] });
	});
	test("a non-2xx response is a port failure", async () => {
		const port = createRedpandaPort("http://127.0.0.1:8082", (async () => new Response("", { status: 500 })) as unknown as typeof fetch);
		await expect(port.probe()).rejects.toThrow();
	});
});
