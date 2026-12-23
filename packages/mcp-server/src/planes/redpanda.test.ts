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
	/** A proxy with one partition that behaves as Redpanda's does: control calls need the control media type, an instance never re-reads what it fetched, and a new one starts at 0. */
	function proxy(size: number) {
		let instances = 0;
		let committed = 0;
		const position = new Map<string, number>();
		const state = { failRecords: false, failCommit: false, instances: () => instances, committed: () => committed };
		const fetchImpl = (async (url: string, init: RequestInit = {}) => {
			const type = (init.headers as Record<string, string> | undefined)?.["content-type"];
			if (url.includes("/consumers/") && init.method !== undefined && type !== "application/vnd.kafka.v2+json") return new Response("", { status: 415 });
			if (url.endsWith("/consumers/g")) {
				instances += 1;
				return Response.json({ base_uri: `http://127.0.0.1:8082/consumers/g/instances/i${instances}` });
			}
			const instance = /instances\/(i\d+)/.exec(url)?.[1] ?? "";
			if (url.endsWith("/offsets") && state.failCommit) return new Response("", { status: 404 });
			if (url.endsWith("/offsets")) committed = (JSON.parse(String(init.body)) as { partitions: { offset: number }[] }).partitions[0]?.offset ?? committed;
			if (!url.includes("/records")) return new Response(null, { status: 204 });
			if (state.failRecords) return new Response("", { status: 404 });
			const from = position.get(instance) ?? 0;
			position.set(instance, size);
			return Response.json(Array.from({ length: size - from }, (_, i) => ({ topic: "fabric-x", partition: 0, offset: from + i, key: "k", value: { dedupe_key: `d${from + i}`, body: "b" } })));
		}) as unknown as typeof fetch;
		return { state, plane: new RedpandaPlane({ mode: "shadow", port: createRedpandaPort("http://127.0.0.1:8082", fetchImpl) }) };
	}
	const drain = async (plane: RedpandaPlane, max: number, fail = false) => {
		const offsets: number[] = [];
		const { status } = await plane.consumeBatch("g", ["fabric-x"], async (records) => {
			offsets.push(...records.map((r) => r.offset));
			if (fail) throw new Error("sink down");
		}, { max });
		return { status, offsets };
	};
	test("a batch whose handler failed is redelivered, never skipped by a later commit", async () => {
		const { state, plane } = proxy(2);
		expect(await drain(plane, 10, true)).toEqual({ status: "handler-failed", offsets: [0, 1] });
		expect(state.committed()).toBe(0);
		expect(await drain(plane, 10)).toEqual({ status: "committed", offsets: [0, 1] });
		expect([state.committed(), state.instances()]).toEqual([2, 1]);
		expect((await drain(plane, 10)).status).toBe("empty");
	});
	test("records fetched past the batch size are kept for the next poll, not lost", async () => {
		const { state, plane } = proxy(5);
		expect([await drain(plane, 2), await drain(plane, 2), await drain(plane, 2)].map((b) => b.offsets)).toEqual([[0, 1], [2, 3], [4]]);
		expect(state.committed()).toBe(5);
	});
	test("a poll tops up a partial held batch instead of serving only the remainder", async () => {
		const batches = [[0, 1], [2, 3]];
		let fetchCount = 0;
		const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string) => {
			if (url.endsWith("/consumers/g")) return Response.json({ base_uri: "http://127.0.0.1:8082/consumers/g/instances/i1" });
			if (!url.includes("/records")) return new Response(null, { status: 204 });
			const batch = batches[fetchCount++] ?? [];
			return Response.json(batch.map((offset) => ({ topic: "fabric-x", partition: 0, offset, key: "k", value: { dedupe_key: `d${offset}`, body: "b" } })));
		}) as unknown as typeof fetch);
		expect((await port.poll("g", ["fabric-x"], 4, 100)).map((r) => r.offset)).toEqual([0, 1]);
		expect((await port.poll("g", ["fabric-x"], 4, 100)).map((r) => r.offset)).toEqual([0, 1, 2, 3]);
		expect(fetchCount).toBe(2);
	});
	test("an instance the proxy forgot is replaced on the next poll", async () => {
		const { state, plane } = proxy(1);
		state.failRecords = true;
		expect((await drain(plane, 10)).status).toBe("poll-failed");
		state.failRecords = false;
		state.failCommit = true;
		expect(await drain(plane, 10)).toEqual({ status: "commit-failed", offsets: [0] });
		state.failCommit = false;
		expect(await drain(plane, 10)).toEqual({ status: "committed", offsets: [0] });
		expect(state.instances()).toBe(3);
	});
	test("held records are carried across a commit-404 replacement, not only replayed", async () => {
		let creates = 0;
		const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string, init: RequestInit = {}) => {
			if (url.endsWith("/consumers/g")) { creates += 1; return Response.json({ base_uri: `http://127.0.0.1:8082/consumers/g/instances/i${creates}` }); }
			if (url.endsWith("/offsets")) return new Response("", { status: 404 });
			if (url.includes("/records")) return Response.json(creates === 1 ? [0, 1, 2].map((offset) => ({ topic: "fabric-x", partition: 0, offset, key: "k", value: { dedupe_key: `d${offset}`, body: `b${offset}` } })) : []);
			return new Response(null, { status: 204 });
		}) as unknown as typeof fetch);
		expect((await port.poll("g", ["fabric-x"], 2, 100)).map((r) => r.offset)).toEqual([0, 1]);
		await expect(port.commit("g", [{ topic: "fabric-x", partition: 0, offset: 1 }])).rejects.toThrow("redpanda http 404");
		// The replacement instance replays nothing here, so serving 0,1,2 proves the held batch was carried over.
		expect((await port.poll("g", ["fabric-x"], 10, 100)).map((r) => r.offset)).toEqual([0, 1, 2]);
		expect(creates).toBe(2);
	});
	test("held records survive a failed subscription on the replacement instance", async () => {
		let creates = 0;
		let subs = 0;
		const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string, init: RequestInit = {}) => {
			if (url.endsWith("/consumers/g")) { creates += 1; return Response.json({ base_uri: `http://127.0.0.1:8082/consumers/g/instances/i${creates}` }); }
			if (url.includes("/subscription")) { subs += 1; return subs === 2 ? new Response("", { status: 500 }) : new Response(null, { status: 204 }); }
			if (url.endsWith("/offsets")) return new Response("", { status: 404 });
			if (url.includes("/records")) return Response.json(creates === 1 ? [0, 1, 2].map((offset) => ({ topic: "fabric-x", partition: 0, offset, key: "k", value: { dedupe_key: `d${offset}`, body: `b${offset}` } })) : []);
			return new Response(null, { status: 204 });
		}) as unknown as typeof fetch);
		expect((await port.poll("g", ["fabric-x"], 2, 100)).map((r) => r.offset)).toEqual([0, 1]);
		await expect(port.commit("g", [{ topic: "fabric-x", partition: 0, offset: 1 }])).rejects.toThrow("redpanda http 404");
		await expect(port.poll("g", ["fabric-x"], 10, 100)).rejects.toThrow("redpanda http 500");
		expect((await port.poll("g", ["fabric-x"], 10, 100)).map((r) => r.offset)).toEqual([0, 1, 2]);
		expect(creates).toBe(3);
	});
	test("a transient commit failure keeps the instance instead of replaying from the oldest record", async () => {
		let creates = 0, failCommit = true;
		const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string, init: RequestInit = {}) => {
			if (url.endsWith("/consumers/g")) { creates += 1; return Response.json({ base_uri: `http://127.0.0.1:8082/consumers/g/instances/i${creates}` }); }
			if (url.endsWith("/offsets")) return failCommit ? new Response("", { status: 500 }) : new Response(null, { status: 204 });
			if (url.includes("/records")) return Response.json([{ topic: "fabric-x", partition: 0, offset: 3, key: "k", value: { dedupe_key: "d3", body: "b" } }]);
			return new Response(null, { status: 204 });
		}) as unknown as typeof fetch);
		const rows = await port.poll("g", ["fabric-x"], 10, 100);
		await expect(port.commit("g", [{ topic: "fabric-x", partition: 0, offset: 3 }])).rejects.toThrow("redpanda http 500");
		failCommit = false;
		await port.commit("g", [{ topic: "fabric-x", partition: 0, offset: 3 }]);
		expect(creates).toBe(1);
		expect(rows.map((r) => r.offset)).toEqual([3]);
		await expect(port.poll("g", ["fabric-x"], 0, 100)).rejects.toBeInstanceOf(RedpandaArgumentError);
	});
	test("a record without the envelope, or with no value, is handed on empty instead of failing every poll", async () => {
		const rows = [{ a: 1 }, null].map((value, offset) => ({ topic: "fabric-x", partition: 0, offset, key: "k", value }));
		const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string) => (url.includes("/records") ? Response.json(rows) : Response.json({ base_uri: "http://127.0.0.1:8082/i" }))) as unknown as typeof fetch);
		expect((await port.poll("g", ["fabric-x"], 10, 100)).map((r) => [r.value, r.dedupeKey])).toEqual([["", "fabric-x/0/0"], ["", "fabric-x/0/1"]]);
	});
	test("a malformed row in a 200 array is skipped, not a poison poll", async () => {
		let creates = 0;
		const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string) => {
			if (url.endsWith("/consumers/g")) { creates += 1; return Response.json({ base_uri: "http://127.0.0.1:8082/consumers/g/instances/i1" }); }
			if (url.includes("/records")) return Response.json([null, 42, "x", { topic: "fabric-x", partition: 0, offset: 3, key: "k", value: { dedupe_key: "d3", body: "b" } }]);
			return new Response(null, { status: 204 });
		}) as unknown as typeof fetch);
		expect((await port.poll("g", ["fabric-x"], 10, 100)).map((r) => r.offset)).toEqual([3]);
		expect(creates).toBe(1);
	});
	test("a record refused inside a 200 reply is a failed produce", async () => {
		const port = createRedpandaPort("http://127.0.0.1:8082", (async () => Response.json({ offsets: [{ partition: 0, error_code: 3, offset: -1 }] })) as unknown as typeof fetch);
		await expect(port.produce("fabric-x", [{ key: "k", value: "b", dedupeKey: "d" }])).rejects.toThrow("kafka error 3");
	});
	test("a failed subscription does not strand the instance: it is deleted and the next poll recreates it", async () => {
		let creates = 0;
		let subs = 0;
		const deletes: string[] = [];
		const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string, init?: RequestInit) => {
			if (init?.method === "DELETE") deletes.push(url);
			if (url.endsWith("/consumers/g")) { creates += 1; return Response.json({ base_uri: `http://127.0.0.1:8082/consumers/g/instances/i${creates}` }); }
			if (url.includes("/subscription")) { subs += 1; return subs === 1 ? new Response("", { status: 500 }) : new Response(null, { status: 204 }); }
			if (url.includes("/records")) return Response.json([]);
			return new Response(null, { status: 204 });
		}) as unknown as typeof fetch);
		await expect(port.poll("g", ["fabric-x"], 10, 100)).rejects.toThrow("redpanda http 500");
		expect(deletes).toEqual(["http://127.0.0.1:8082/consumers/g/instances/i1"]);
		expect(await port.poll("g", ["fabric-x"], 10, 100)).toEqual([]);
		expect(creates).toBe(2);
	});
	test("a non-JSON 200 or a fetch TypeError on poll replaces the instance", async () => {
		for (const failRecords of [() => new Response("not json", { status: 200 }), () => { throw new TypeError("fetch failed"); }, () => { throw new TypeError("NetworkError when attempting to fetch resource."); }, () => { throw new SyntaxError("Unexpected token < in JSON at position 0"); }, () => Response.json({ error: "unknown consumer instance" })]) {
			let creates = 0, failed = false;
			const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string) => {
				if (url.endsWith("/consumers/g")) { creates += 1; return Response.json({ base_uri: `http://127.0.0.1:8082/consumers/g/instances/i${creates}` }); }
				if (url.includes("/records")) { if (!failed) { failed = true; return failRecords(); } return Response.json([]); }
				return new Response(null, { status: 204 });
			}) as unknown as typeof fetch);
			await expect(port.poll("g", ["fabric-x"], 10, 100)).rejects.toThrow();
			expect(await port.poll("g", ["fabric-x"], 10, 100)).toEqual([]);
			expect(creates).toBe(2);
		}
	});
	test("a non-fetch TypeError on poll does not replace the instance", async () => {
		let creates = 0, failed = false;
		const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string) => {
			if (url.endsWith("/consumers/g")) { creates += 1; return Response.json({ base_uri: `http://127.0.0.1:8082/consumers/g/instances/i${creates}` }); }
			if (url.includes("/records")) { if (!failed) { failed = true; throw new TypeError("rows is not iterable"); } return Response.json([]); }
			return new Response(null, { status: 204 });
		}) as unknown as typeof fetch);
		await expect(port.poll("g", ["fabric-x"], 10, 100)).rejects.toThrow("rows is not iterable");
		expect(await port.poll("g", ["fabric-x"], 10, 100)).toEqual([]);
		expect(creates).toBe(1);
	});
	test("committing a later offset alone does not discard an earlier delivered record behind a gap", async () => {
		let fetched = false;
		const port = createRedpandaPort("http://127.0.0.1:8082", (async (url: string) => {
			if (url.endsWith("/consumers/g")) return Response.json({ base_uri: "http://127.0.0.1:8082/consumers/g/instances/i1" });
			if (url.includes("/records")) { if (fetched) return Response.json([]); fetched = true; return Response.json([5, 7].map((offset) => ({ topic: "fabric-x", partition: 0, offset, key: "k", value: { dedupe_key: `d${offset}`, body: `b${offset}` } }))); }
			return new Response(null, { status: 204 });
		}) as unknown as typeof fetch);
		expect((await port.poll("g", ["fabric-x"], 10, 100)).map((r) => r.offset)).toEqual([5, 7]);
		await port.commit("g", [{ topic: "fabric-x", partition: 0, offset: 7 }]);
		expect((await port.poll("g", ["fabric-x"], 10, 100)).map((r) => r.offset)).toEqual([5]);
	});
	test("a non-2xx response is a port failure", async () => {
		const port = createRedpandaPort("http://127.0.0.1:8082", (async () => new Response("", { status: 500 })) as unknown as typeof fetch);
		await expect(port.probe()).rejects.toThrow();
	});
});
