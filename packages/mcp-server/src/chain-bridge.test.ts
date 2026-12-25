import { describe, expect, test } from "bun:test";
import {
	SUBJECT_DEVNET_ANCHOR,
	SUBJECT_HEARTBEAT,
	SUBJECT_HEALTH,
	SUBJECT_SOON_SLOT,
	SoonHealthTracker,
	anchorDedupeKey,
	buildAnchorPayload,
	buildHealthPayload,
	buildHeartbeatPayload,
	buildSlotPayload,
	eventsAfterCursor,
	emptyBridgeState,
	journalScanSince,
	parseAnchorLine,
	parseBridgeState,
	shouldEmitSlot,
	soonSlotDedupeKey,
} from "./chain-bridge.ts";
import { createServer, type Server, type Socket } from "node:net";
import {
	type NatsEndpoint,
	buildHeaderBlock,
	endpointFromUrl,
	publishJetStream,
	resetCachedEndpoint,
	resolveEndpoint,
	substrateNatsUrlFromEnvText,
} from "./chain-bridge-publisher.ts";

const SIG = "Dmu9e2WcxogZ4VLUkdCs8vCLA1WuFNKZG4pvkhfHL4EnhhDbFXiHQE9GUCDxzbzp23W827GMEBgo8knQC66GawY";

describe("parseAnchorLine", () => {
	test("parses a real anchor line", () => {
		expect(parseAnchorLine(`[anchor] 2026-12-25T03:00:00.000Z anchored ${SIG}`)).toEqual({
			hour: "2026-12-25T03:00:00.000Z",
			signature: SIG,
		});
	});

	test("skips anchor-evm lines, the NATS notice, and non-anchor lines", () => {
		expect(parseAnchorLine(`[anchor-evm] 2026-12-25T03:00:00.000Z anchored ${SIG}`)).toBeNull();
		expect(parseAnchorLine("[anchor] NATS unreachable: anchoring without fabric events")).toBeNull();
		expect(parseAnchorLine("[anchor] nothing to anchor")).toBeNull();
		expect(parseAnchorLine("[substrate] embedding plane: dual plane active")).toBeNull();
		expect(parseAnchorLine("")).toBeNull();
	});
});

describe("subjects, dedupe keys and payloads", () => {
	test("subjects live under continuum.chain.*", () => {
		for (const subject of [SUBJECT_SOON_SLOT, SUBJECT_DEVNET_ANCHOR, SUBJECT_HEALTH, SUBJECT_HEARTBEAT]) {
			expect(subject.startsWith("continuum.chain.")).toBe(true);
		}
	});

	test("dedupe keys: slot key is per-slot, anchor key is the signature itself", () => {
		expect(soonSlotDedupeKey(32129)).toBe("soon:slot:32129");
		expect(anchorDedupeKey(SIG)).toBe(SIG);
	});

	test("payloads carry Z-form timestamps and per-chain fields only", () => {
		const slot = buildSlotPayload(32129, Date.parse("2026-12-25T03:00:00.000Z"));
		expect(slot).toEqual({ ts: "2026-12-25T03:00:00.000Z", type: "chain.soon.slot", chain: "soon", slot: 32129 });
		const anchor = buildAnchorPayload({ hour: "2026-12-25T03:00:00.000Z", signature: SIG }, Date.parse("2026-12-25T05:00:05.000Z"));
		expect(anchor.chain).toBe("solana-devnet");
		expect(anchor.signature).toBe(SIG);
		expect(anchor.hour).toBe("2026-12-25T03:00:00.000Z");
		expect(buildHealthPayload("down", "soon rpc unreachable", 0).reason).toBe("soon rpc unreachable");
		expect(buildHealthPayload("up", null, 0)).not.toHaveProperty("reason");
		expect(buildHeartbeatPayload(0).ts).toBe("1970-01-01T00:00:00.000Z");
	});

	test("slot emission is throttled to the minimum interval", () => {
		expect(shouldEmitSlot(null, 100_000)).toBe(true);
		expect(shouldEmitSlot(100_000, 129_999)).toBe(false);
		expect(shouldEmitSlot(100_000, 130_000)).toBe(true);
	});
});

describe("SoonHealthTracker (dead-man pattern)", () => {
	test("failure emits down once per episode, recovery emits up once", () => {
		const tracker = new SoonHealthTracker(120_000);
		expect(tracker.observeSlot(100, 0)).toBeNull();
		expect(tracker.observeFailure("soon rpc unreachable")).toEqual({ state: "down", reason: "soon rpc unreachable" });
		expect(tracker.observeFailure("soon rpc unreachable")).toBeNull();
		expect(tracker.observeSlot(101, 10_000)).toEqual({ state: "up", reason: null });
		expect(tracker.observeSlot(102, 20_000)).toBeNull();
	});

	test("a slot that stops advancing trips the stall transition after the window", () => {
		const tracker = new SoonHealthTracker(120_000);
		tracker.observeSlot(100, 0);
		expect(tracker.tick(120_000)).toBeNull();
		const transition = tracker.tick(120_001);
		expect(transition?.state).toBe("down");
		expect(tracker.tick(999_999)).toBeNull();
		// A genuinely new slot is a recovery; the same slot is not.
		expect(tracker.observeSlot(100, 1_000_000)).toBeNull();
		expect(tracker.observeSlot(101, 1_001_000)).toEqual({ state: "up", reason: null });
	});

	test("a failure episode ending on a stale unchanged slot transitions to a stall without an up flap", () => {
		const tracker = new SoonHealthTracker(120_000);
		tracker.observeSlot(100, 0);
		expect(tracker.observeFailure("soon rpc unreachable")?.state).toBe("down");
		// Successful read, but the slot has not advanced for >stallMs: no
		// spurious up (which tick() would immediately re-down in pollSoon).
		expect(tracker.observeSlot(100, 200_000)).toBeNull();
		expect(tracker.isDown).toBe(true);
		expect(tracker.tick(200_000)).toBeNull();
		expect(tracker.observeSlot(100, 210_000)).toBeNull();
		expect(tracker.observeSlot(101, 220_000)).toEqual({ state: "up", reason: null });
	});

	test("a failure episode ending on a fresh unchanged slot still emits up", () => {
		const tracker = new SoonHealthTracker(120_000);
		tracker.observeSlot(100, 0);
		tracker.observeFailure("soon rpc unreachable");
		expect(tracker.observeSlot(100, 10_000)).toEqual({ state: "up", reason: null });
	});
});

describe("bridge state", () => {
	test("round-trips and degrades tolerantly", () => {
		const state = emptyBridgeState();
		state.lastAnchorSignature = SIG;
		state.anchorsEmitted = 4;
		expect(parseBridgeState(JSON.stringify(state))).toEqual(state);
		expect(parseBridgeState("not json")).toEqual(emptyBridgeState());
		expect(parseBridgeState("{}")).toEqual(emptyBridgeState());
	});

	test("persisted health, pending health and failed anchor round-trip; garbage entries drop", () => {
		const state = emptyBridgeState();
		state.failedAnchor = { hour: "2026-12-25T23:00:00.000Z", signature: SIG };
		state.health = { state: "down", downKind: "failure", lastSlot: 100, lastAdvanceMs: 0 };
		state.pendingHealth = [{ state: "up", reason: null, dedupeKey: "chain-health:up:1" }];
		state.lastSlotEmitMs = 123;
		expect(parseBridgeState(JSON.stringify(state))).toEqual(state);
		const parsed = parseBridgeState(
			JSON.stringify({ pendingHealth: [{ state: "sideways", dedupeKey: "x" }, { state: "down", reason: "r", dedupeKey: "k" }] }),
		);
		expect(parsed.pendingHealth).toEqual([{ state: "down", reason: "r", dedupeKey: "k" }]);
		expect(parsed.failedAnchor).toBeNull();
	});
});

describe("persisted health tracker restore (restart under Restart=always)", () => {
	test("a restored down episode emits no duplicate down and recovers up on the first good slot", () => {
		const before = new SoonHealthTracker(120_000);
		before.observeSlot(100, 0);
		before.observeFailure("soon rpc unreachable");
		const after = new SoonHealthTracker(120_000);
		after.restore(before.snapshot());
		expect(after.isDown).toBe(true);
		expect(after.observeFailure("soon rpc unreachable")).toBeNull();
		expect(after.observeSlot(100, 10_000)).toEqual({ state: "up", reason: null });
	});

	test("restored last-advance tracking still trips the stall transition", () => {
		const before = new SoonHealthTracker(120_000);
		before.observeSlot(100, 0);
		const after = new SoonHealthTracker(120_000);
		after.restore(before.snapshot());
		expect(after.tick(120_001)?.state).toBe("down");
	});
});

describe("journalScanSince (failed-anchor retry across UTC midnight)", () => {
	test("a pre-midnight failed anchor keeps its day as the scan bound after midnight", () => {
		const afterMidnight = Date.parse("2026-12-26T01:00:00.000Z");
		expect(journalScanSince(afterMidnight, "2026-12-25T23:00:00.000Z")).toBe("2026-12-25 00:00:00 UTC");
		expect(journalScanSince(afterMidnight, null)).toBe("2026-12-26 00:00:00 UTC");
		expect(journalScanSince(afterMidnight, "not-a-timestamp")).toBe("2026-12-26 00:00:00 UTC");
	});
});

describe("publisher framing", () => {
	test("the HPUB header block carries the dedupe key as Nats-Msg-Id", () => {
		expect(buildHeaderBlock("soon:slot:32129")).toBe("NATS/1.0\r\nNats-Msg-Id: soon:slot:32129\r\n\r\n");
	});

	test("endpoint parsing takes the token form and refuses non-nats URLs", () => {
		const endpoint = endpointFromUrl("nats://tok123@127.0.0.1:4422");
		expect(endpoint?.host).toBe("127.0.0.1");
		expect(endpoint?.port).toBe(4422);
		expect(endpoint?.token).toBe("tok123");
		expect(endpointFromUrl("http://127.0.0.1:4422")).toBeNull();
	});

	test("substrate env text yields only the NATS URL line", () => {
		const text = "GREPTIME_URL=https://example.invalid\nSUBSTRATE_NATS_URL=nats://tok123@127.0.0.1:4422\nSUBSTRATE_NATS=on\n";
		expect(substrateNatsUrlFromEnvText(text)).toBe("nats://tok123@127.0.0.1:4422");
		expect(substrateNatsUrlFromEnvText("GREPTIME_URL=https://example.invalid\n")).toBeNull();
	});
});

describe("eventsAfterCursor (restart guard beyond the dedupe window)", () => {
	const events = [
		{ hour: "2026-12-25T00:00:00.000Z", signature: "sigA" },
		{ hour: "2026-12-25T01:00:00.000Z", signature: "sigB" },
		{ hour: "2026-12-25T02:00:00.000Z", signature: "sigC" },
	];
	test("returns only events after the recorded signature", () => {
		expect(eventsAfterCursor(events, "sigB").map((e) => e.signature)).toEqual(["sigC"]);
		expect(eventsAfterCursor(events, "sigC")).toEqual([]);
	});
	test("no cursor or an unknown cursor returns everything", () => {
		expect(eventsAfterCursor(events, null)).toEqual(events);
		expect(eventsAfterCursor(events, "sigUnknown")).toEqual(events);
	});
});

// --- scripted-socket publisher tests ---------------------------------------

type FakeMode = "ack" | "hmsg" | "err" | "never";

interface FakeNats {
	endpoint: NatsEndpoint;
	lines: string[];
	close(): Promise<void>;
}

/** A minimal scripted NATS server: INFO, then PONG (or -ERR), then a PUBACK per mode. */
async function startFakeNats(mode: FakeMode): Promise<FakeNats> {
	const lines: string[] = [];
	const sockets = new Set<Socket>();
	let inbox = "";
	let sid = "1";
	const server: Server = createServer((socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
		socket.write(`INFO {"server_id":"fake","version":"2.10.0","host":"127.0.0.1","port":4222,"auth_required":true,"headers":true,"max_payload":1048576}\r\n`);
		let buffer = "";
		socket.on("data", (chunk: Buffer) => {
			buffer += chunk.toString("utf8");
			for (;;) {
				const idx = buffer.indexOf("\r\n");
				if (idx < 0) return;
				const line = buffer.slice(0, idx);
				buffer = buffer.slice(idx + 2);
				lines.push(line);
				if (line.startsWith("CONNECT")) {
					if (mode === "err") {
						socket.write("-ERR 'Auth Violation'\r\n");
						continue;
					}
				} else if (line === "PING") {
					socket.write("PONG\r\n");
				} else if (line.startsWith("SUB ")) {
					const parts = line.split(" ");
					inbox = parts[1] ?? inbox;
					sid = parts[2] ?? sid;
				} else if (line.startsWith("HPUB ")) {
					const json = JSON.stringify({ stream: "CONTINUUM_MACHINES", seq: 42 });
					if (mode === "ack") {
						socket.write(`MSG ${inbox} ${sid} ${Buffer.byteLength(json)}\r\n${json}\r\n`);
					} else if (mode === "hmsg") {
						const header = "NATS/1.0\r\nStatus: 200 OK\r\n\r\n";
						const body = `${header}${json}`;
						socket.write(`HMSG ${inbox} ${sid} ${Buffer.byteLength(header)} ${Buffer.byteLength(body)}\r\n${body}\r\n`);
					}
					// mode "never": stay silent so the client's ack timer fires.
				}
			}
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	const port = typeof address === "object" && address !== null ? address.port : 0;
	return {
		endpoint: { host: "127.0.0.1", port, token: "tok123", secure: false },
		lines,
		close: () =>
			new Promise<void>((resolve) => {
				for (const socket of sockets) socket.destroy();
				server.close(() => resolve());
			}),
	};
}

describe("publishJetStream over a scripted socket", () => {
	test("INFO/CONNECT/PONG/SUB/HPUB resolves with the PUBACK", async () => {
		const fake = await startFakeNats("ack");
		try {
			const ack = await publishJetStream("continuum.chain.soon.slot", '{"slot":1}', "soon:slot:1", fake.endpoint);
			expect(ack).toEqual({ stream: "CONTINUUM_MACHINES", seq: 42 });
			const connect = fake.lines.find((line) => line.startsWith("CONNECT"));
			expect(connect).toContain('"headers": true');
			expect(connect).toContain('"auth_token": "tok123"');
			const hpub = fake.lines.find((line) => line.startsWith("HPUB "));
			expect(hpub).toContain("continuum.chain.soon.slot ");
			expect(hpub).toContain(`_INBOX.chainbridge.`);
		} finally {
			await fake.close();
		}
	});

	test("a header-framed (HMSG) PUBACK is parsed past its header block", async () => {
		const fake = await startFakeNats("hmsg");
		try {
			const ack = await publishJetStream("continuum.chain.soon.slot", '{"slot":2}', "soon:slot:2", fake.endpoint);
			expect(ack).toEqual({ stream: "CONTINUUM_MACHINES", seq: 42 });
		} finally {
			await fake.close();
		}
	});

	test("a broker -ERR resolves null instead of hanging", async () => {
		const fake = await startFakeNats("err");
		try {
			expect(await publishJetStream("continuum.chain.soon.slot", "{}", "k", fake.endpoint)).toBeNull();
		} finally {
			await fake.close();
		}
	});

	test(
		"a missing PUBACK resolves null on the ack timeout",
		async () => {
			const fake = await startFakeNats("never");
			try {
				expect(await publishJetStream("continuum.chain.soon.slot", "{}", "k", fake.endpoint)).toBeNull();
			} finally {
				await fake.close();
			}
		},
		15_000,
	);
});

describe("resolveEndpoint caching", () => {
	test("a failed parse is not cached; the next call retries", async () => {
		resetCachedEndpoint();
		try {
			expect(await resolveEndpoint({ CHAIN_BRIDGE_NATS_URL: "http://127.0.0.1:4422" })).toBeNull();
			const endpoint = await resolveEndpoint({ CHAIN_BRIDGE_NATS_URL: "nats://tok123@127.0.0.1:4422" });
			expect(endpoint?.host).toBe("127.0.0.1");
			expect(endpoint?.port).toBe(4422);
			// A successful resolution IS cached for the rest of the process.
			const again = await resolveEndpoint({ CHAIN_BRIDGE_NATS_URL: "nats://other@127.0.0.1:9999" });
			expect(again?.port).toBe(4422);
		} finally {
			resetCachedEndpoint();
		}
	});
});
