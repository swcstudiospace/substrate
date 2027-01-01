import { describe, expect, test } from "bun:test";
import { dragonflyStreamBackend, EVENT_STREAM_KEY, eventStreamFromEnv, parseCount, parsePosition, parseRange, positionBefore, type StreamRedisClient } from "./event-stream.ts";

class FakeRedis implements StreamRedisClient {
	sent: Array<{ command: string; args: string[] }> = [];
	reply: unknown = [];
	failNext: string | null = null;
	closed = 0;
	connects = 0;
	async connect() {
		this.connects += 1;
	}
	async send(command: string, args: string[]) {
		this.sent.push({ command, args });
		if (this.failNext !== null) {
			const message = this.failNext;
			this.failNext = null;
			throw new Error(message);
		}
		return this.reply;
	}
	close() {
		this.closed += 1;
	}
}

describe("settings and inputs", () => {
	test("on for 1, true, yes or on; the ring length defaults to 10,000 and is clamped", () => {
		expect(eventStreamFromEnv({})).toEqual({ enabled: false, maxLen: 10_000 });
		expect(eventStreamFromEnv({ SUBSTRATE_EVENT_STREAM: " ON " }).enabled).toBe(true);
		for (const on of ["1", "true", "yes"]) expect(eventStreamFromEnv({ SUBSTRATE_EVENT_STREAM: on }).enabled).toBe(true);
		for (const off of ["onn", "enabled", "2", "", "off", "0"]) expect(eventStreamFromEnv({ SUBSTRATE_EVENT_STREAM: off }).enabled).toBe(false);
		expect(eventStreamFromEnv({ SUBSTRATE_EVENT_STREAM_MAXLEN: "5" }).maxLen).toBe(100);
		expect(eventStreamFromEnv({ SUBSTRATE_EVENT_STREAM_MAXLEN: "99999999" }).maxLen).toBe(1_000_000);
		expect(eventStreamFromEnv({ SUBSTRATE_EVENT_STREAM_MAXLEN: "x" }).maxLen).toBe(10_000);
	});

	test("a position is exactly a stream id; anything else never reaches a command", () => {
		expect(parsePosition(undefined)).toEqual({ ok: true, position: null });
		expect(parsePosition("1700000000000-3")).toEqual({ ok: true, position: "1700000000000-3" });
		for (const bad of ["$", "+", "-", "(1-1", "1-1 COUNT 9", "1700000000000", 5, {}]) expect(parsePosition(bad).ok).toBe(false);
	});

	test("count is a whole number from 1 to 100, default 50", () => {
		expect(parseCount(undefined)).toEqual({ ok: true, count: 50 });
		for (const bad of [0, 101, 1.5, "5"]) expect(parseCount(bad).ok).toBe(false);
	});

	test("positions order by milliseconds then sequence, numerically", () => {
		expect(positionBefore("9-0", "10-0")).toBe(true);
		expect(positionBefore("10-2", "10-10")).toBe(true);
		expect(positionBefore("10-1", "10-1")).toBe(false);
	});
});

describe("parseRange", () => {
	test("reads flat and map field replies, and skips entries that are not ours", () => {
		const entries = parseRange([
			["1-0", ["id", "evt_a", "kind", "note", "ts", "2026-12-20T00:00:00.000Z"]],
			["2-0", { id: "evt_b", kind: "warning", ts: "2026-12-20T00:00:01.000Z" }],
			["3-0", ["unrelated", "x"]],
			["not-a-position", ["id", "evt_c", "kind", "note", "ts", "t"]],
			"junk",
		]);
		expect(entries).toEqual([
			{ position: "1-0", id: "evt_a", kind: "note", ts: "2026-12-20T00:00:00.000Z" },
			{ position: "2-0", id: "evt_b", kind: "warning", ts: "2026-12-20T00:00:01.000Z" },
		]);
		expect(() => parseRange("nope")).toThrow("event stream XRANGE failed");
	});
});

describe("the Dragonfly backend", () => {
	test("append is one XADD with an approximate MAXLEN carrying id, kind and time and nothing else", async () => {
		const redis = new FakeRedis();
		const backend = dragonflyStreamBackend("redis://x", 100, () => redis);
		await backend.append({ id: "evt_a", kind: "note", ts: "2026-12-20T00:00:00.000Z" }, 500);
		expect(redis.sent).toEqual([{ command: "XADD", args: [EVENT_STREAM_KEY, "MAXLEN", "~", "500", "*", "id", "evt_a", "kind", "note", "ts", "2026-12-20T00:00:00.000Z"] }]);
	});

	test("read is an exclusive XRANGE after the position, or from the start, with a COUNT", async () => {
		const redis = new FakeRedis();
		redis.reply = [["5-0", ["id", "evt_a", "kind", "note", "ts", "t"]]];
		const backend = dragonflyStreamBackend("redis://x", 100, () => redis);
		expect(await backend.read("4-0", 10)).toEqual([{ position: "5-0", id: "evt_a", kind: "note", ts: "t" }]);
		await backend.read(null, 3);
		expect(redis.sent.map((s) => s.args.slice(1))).toEqual([["(4-0", "+", "COUNT", "10"], ["-", "+", "COUNT", "3"]]);
		redis.reply = [];
		expect(await backend.oldest()).toBeNull();
	});

	test("only XADD and XRANGE are ever sent, and a failed command discards the connection so the next call reconnects, with the URL redacted", async () => {
		const clients: FakeRedis[] = [];
		const backend = dragonflyStreamBackend("redis://secret-host:6379", 100, () => {
			const next = new FakeRedis();
			clients.push(next);
			return next;
		});
		await backend.append({ id: "a", kind: "note", ts: "t" }, 100);
		const first = clients[0];
		if (first === undefined) throw new Error("no client was opened");
		first.failNext = "connect to redis://user:pw@secret-host:6379 refused";
		const failure = await backend.read(null, 1).then(() => "", (cause: Error) => cause.message);
		expect(failure).toContain("event stream XRANGE failed");
		expect(failure).not.toContain("pw@");
		expect(failure).not.toContain("secret-host");
		await backend.read(null, 1);
		expect(clients).toHaveLength(2);
		expect(clients[0]?.closed).toBe(1);
		expect([...new Set(clients.flatMap((client) => client.sent.map((sent) => sent.command)))].sort()).toEqual(["XADD", "XRANGE"]);
	});
});
