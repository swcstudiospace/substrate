import { describe, expect, test } from "bun:test";
import {
	type AnchorEvent,
	type BridgeState,
	ChainBridgeCore,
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
	infoEntitlesCredential,
	isWireSafe,
	publishJetStream,
	resetCachedEndpoint,
	resolveEndpoint,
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

	test("endpoint parsing accepts the tls:// form the registry documents, user/pass, IPv6 and encoded passwords", () => {
		const tls = endpointFromUrl("tls://127.0.0.1:4222");
		expect(tls?.secure).toBe(true);
		const userPass = endpointFromUrl("nats+tls://user:p%40ss@[::1]:4222");
		expect(userPass?.secure).toBe(true);
		expect(userPass?.host).toBe("::1");
		expect(userPass?.user).toBe("user");
		expect(userPass?.password).toBe("p@ss");
	});

	test("wire safety refuses CR/LF and control characters in subjects and dedupe keys (F-8)", () => {
		expect(isWireSafe("soon:slot:32129")).toBe(true);
		expect(isWireSafe("bad\r\nkey")).toBe(false);
		expect(isWireSafe("bad key")).toBe(false);
		expect(isWireSafe("")).toBe(false);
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

	test("an unknown cursor WITH a recorded hour returns only events after that hour (F-14)", () => {
		// The day-boundary case: the cursor is yesterday's last anchor,
		// absent from today's window. Events at/before its hour were
		// already emitted and must not re-emit past the dedupe window.
		expect(eventsAfterCursor(events, "sigUnknown", "2026-12-25T01:00:00.000Z").map((e) => e.signature)).toEqual(["sigC"]);
		expect(eventsAfterCursor(events, "sigUnknown", "2026-12-25T02:00:00.000Z")).toEqual([]);
	});
});

// --- scripted-socket publisher tests ---------------------------------------

type FakeMode = "ack" | "hmsg" | "err" | "never" | "dup" | "frag";

interface ParsedHpub {
	subject: string;
	inbox: string;
	headerBytes: number;
	totalBytes: number;
	headers: string;
	payload: string;
}

interface FakeNats {
	endpoint: NatsEndpoint;
	lines: string[];
	hpubs: ParsedHpub[];
	framingErrors: string[];
	close(): Promise<void>;
}

/**
 * A minimal scripted NATS server: INFO, then PONG (or -ERR), then a
 * PUBACK per mode. HPUB framing is parsed for real (F-4): the
 * declared header/total byte counts delimit the header block and
 * payload that follow, the trailing CRLF and the `NATS/1.0` header
 * block are validated, and a PUBACK is sent only for a valid frame —
 * a framing bug desyncs or times out here exactly as on a broker.
 */
async function startFakeNats(mode: FakeMode): Promise<FakeNats> {
	const lines: string[] = [];
	const hpubs: ParsedHpub[] = [];
	const framingErrors: string[] = [];
	const sockets = new Set<Socket>();
	let inbox = "";
	let sid = "1";
	const server: Server = createServer((socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
		// In "frag" mode every server write is dribbled out in 5-byte
		// chunks, so protocol lines and frames arrive split across
		// TCP chunks exactly as a loaded broker would send them (F-24).
		const writeFramed = (text: string): void => {
			if (mode !== "frag") {
				socket.write(text);
				return;
			}
			let offset = 0;
			const step = (): void => {
				if (offset >= text.length) return;
				socket.write(text.slice(offset, offset + 5));
				offset += 5;
				setImmediate(step);
			};
			step();
		};
		writeFramed(`INFO {"server_id":"fake","server_name":"fake-nats","version":"2.10.0","host":"127.0.0.1","port":4222,"auth_required":true,"headers":true,"max_payload":1048576}\r\n`);
		let buffer: Buffer = Buffer.alloc(0);
		let pending: { subject: string; replyTo: string; headerBytes: number; totalBytes: number } | null = null;
		const ackNow = (toInbox: string, toSid: string): void => {
			const json = JSON.stringify(
				mode === "dup" ? { stream: "CONTINUUM_MACHINES", seq: 42, duplicate: true } : { stream: "CONTINUUM_MACHINES", seq: 42 },
			);
			if (mode === "ack" || mode === "dup" || mode === "frag") {
				writeFramed(`MSG ${toInbox} ${toSid} ${Buffer.byteLength(json)}\r\n${json}\r\n`);
			} else if (mode === "hmsg") {
				const header = "NATS/1.0\r\nStatus: 200 OK\r\n\r\n";
				const body = `${header}${json}`;
				socket.write(`HMSG ${toInbox} ${toSid} ${Buffer.byteLength(header)} ${Buffer.byteLength(body)}\r\n${body}\r\n`);
			}
			// mode "never": stay silent so the client's ack timer fires.
		};
		socket.on("data", (chunk: Buffer) => {
			buffer = Buffer.concat([buffer, chunk]);
			for (;;) {
				if (pending !== null) {
					if (buffer.length < pending.totalBytes + 2) return;
					const body = buffer.subarray(0, pending.totalBytes);
					const trailer = buffer.subarray(pending.totalBytes, pending.totalBytes + 2).toString("utf8");
					const headers = body.subarray(0, pending.headerBytes).toString("utf8");
					const payload = body.subarray(pending.headerBytes, pending.totalBytes).toString("utf8");
					buffer = buffer.subarray(pending.totalBytes + 2);
					const frame = pending;
					pending = null;
					hpubs.push({ subject: frame.subject, inbox: frame.replyTo, headerBytes: frame.headerBytes, totalBytes: frame.totalBytes, headers, payload });
					let valid = true;
					if (trailer !== "\r\n") {
						framingErrors.push(`HPUB ${frame.subject}: bad trailing bytes ${JSON.stringify(trailer)} after ${frame.totalBytes} declared bytes`);
						valid = false;
					}
					if (!headers.startsWith("NATS/1.0\r\n") || !headers.endsWith("\r\n\r\n")) {
						framingErrors.push(`HPUB ${frame.subject}: header block is not a NATS/1.0 block: ${JSON.stringify(headers)}`);
						valid = false;
					}
					if (valid) ackNow(frame.replyTo, sid);
					continue;
				}
				const idx = buffer.indexOf("\r\n");
				if (idx < 0) return;
				const line = buffer.subarray(0, idx).toString("utf8");
				buffer = buffer.subarray(idx + 2);
				lines.push(line);
				if (line.startsWith("CONNECT")) {
					if (mode === "err") {
						socket.write("-ERR 'Auth Violation'\r\n");
						continue;
					}
				} else if (line === "PING") {
					writeFramed("PONG\r\n");
				} else if (line.startsWith("SUB ")) {
					const parts = line.split(" ");
					inbox = parts[1] ?? inbox;
					sid = parts[2] ?? sid;
				} else if (line.startsWith("HPUB ")) {
					const parts = line.split(" ");
					const headerBytes = Number(parts[3]);
					const totalBytes = Number(parts[4]);
					if (parts.length !== 5 || !Number.isInteger(headerBytes) || !Number.isInteger(totalBytes) || headerBytes < 0 || totalBytes < headerBytes) {
						framingErrors.push(`malformed HPUB line: ${line}`);
						continue;
					}
					pending = { subject: parts[1] ?? "", replyTo: parts[2] ?? inbox, headerBytes, totalBytes };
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
		hpubs,
		framingErrors,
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
			// Declared counts must delimit exactly the header block and payload.
			expect(fake.framingErrors).toEqual([]);
			expect(fake.hpubs).toHaveLength(1);
			const parsed = fake.hpubs[0] as ParsedHpub;
			const expectedHeader = buildHeaderBlock("soon:slot:1");
			expect(parsed.subject).toBe("continuum.chain.soon.slot");
			expect(parsed.headers).toBe(expectedHeader);
			expect(parsed.payload).toBe('{"slot":1}');
			expect(parsed.headerBytes).toBe(Buffer.byteLength(expectedHeader));
			expect(parsed.totalBytes).toBe(Buffer.byteLength(expectedHeader) + Buffer.byteLength('{"slot":1}'));
		} finally {
			await fake.close();
		}
	});

	test("a header-framed (HMSG) PUBACK is parsed past its header block", async () => {
		const fake = await startFakeNats("hmsg");
		try {
			const ack = await publishJetStream("continuum.chain.soon.slot", '{"slot":2}', "soon:slot:2", fake.endpoint);
			expect(ack).toEqual({ stream: "CONTINUUM_MACHINES", seq: 42 });
			expect(fake.framingErrors).toEqual([]);
			expect(fake.hpubs).toHaveLength(1);
			expect((fake.hpubs[0] as ParsedHpub).headers).toBe(buildHeaderBlock("soon:slot:2"));
			expect((fake.hpubs[0] as ParsedHpub).payload).toBe('{"slot":2}');
		} finally {
			await fake.close();
		}
	});

	test("a duplicate PUBACK resolves with the duplicate flag set (F-24)", async () => {
		const fake = await startFakeNats("dup");
		try {
			const ack = await publishJetStream("continuum.chain.soon.slot", "{}", "k", fake.endpoint);
			expect(ack?.stream).toBe("CONTINUUM_MACHINES");
			expect(ack?.duplicate).toBe(true);
		} finally {
			await fake.close();
		}
	});

	test("fragmented protocol delivery still resolves with the PUBACK (F-24)", async () => {
		const fake = await startFakeNats("frag");
		try {
			const ack = await publishJetStream("continuum.chain.soon.slot", "{}", "k", fake.endpoint);
			expect(ack?.seq).toBe(42);
			expect(fake.framingErrors).toEqual([]);
		} finally {
			await fake.close();
		}
	});

	test("a wire-unsafe dedupe key resolves null without any frame reaching the broker (F-8)", async () => {
		const fake = await startFakeNats("ack");
		try {
			expect(await publishJetStream("continuum.chain.soon.slot", "{}", "bad\r\nkey", fake.endpoint)).toBeNull();
			expect(fake.hpubs).toEqual([]);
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
	test("an unparseable CHAIN_BRIDGE_NATS_URL falls through to SUBSTRATE_NATS_URL (F-7)", async () => {
		resetCachedEndpoint();
		try {
			const endpoint = await resolveEndpoint({ CHAIN_BRIDGE_NATS_URL: "http://127.0.0.1:4422", SUBSTRATE_NATS_URL: "nats://tok123@127.0.0.1:4422" });
			expect(endpoint?.port).toBe(4422);
			expect(endpoint?.token).toBe("tok123");
		} finally {
			resetCachedEndpoint();
		}
	});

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

// --- ChainBridgeCore orchestration (formerly untested run.ts top level) ---

interface PublishedRow {
	subject: string;
	payload: Record<string, unknown>;
	dedupeKey: string;
}

const sigOf = (ch: string): string => ch.repeat(44);
const anchorEvent = (ch: string): AnchorEvent => ({ hour: "2026-12-25T03:00:00.000Z", signature: sigOf(ch) });
const journalLine = (ch: string): string => `[anchor] 2026-12-25T03:00:00.000Z anchored ${sigOf(ch)}`;
const settle = async (): Promise<void> => {
	await new Promise((resolve) => setTimeout(resolve, 10));
};

function makeCore(opts: {
	state?: BridgeState;
	shouldPublish?: (subject: string, payload: Record<string, unknown>) => boolean;
	fetchSlot?: () => Promise<number | null>;
	now?: () => number;
}): { core: ChainBridgeCore; published: PublishedRow[]; logs: string[] } {
	const published: PublishedRow[] = [];
	const logs: string[] = [];
	const core = new ChainBridgeCore(opts.state ?? emptyBridgeState(), {
		publish: async (subject, payload, dedupeKey) => {
			published.push({ subject, payload, dedupeKey });
			return opts.shouldPublish ? opts.shouldPublish(subject, payload) : true;
		},
		saveState: () => undefined,
		log: (message) => logs.push(message),
		fetchSlot: opts.fetchSlot,
		now: opts.now,
	});
	return { core, published, logs };
}

const anchorAttempts = (published: PublishedRow[]): string[] =>
	published.filter((row) => row.subject === SUBJECT_DEVNET_ANCHOR).map((row) => String(row.payload.signature));

describe("ChainBridgeCore anchor ordering (F-1)", () => {
	test("a follow event during an in-flight scan publishes after the whole scan batch, in journal order", async () => {
		const { core, published } = makeCore({});
		const scanPromise = core.scanJournal(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			return `${journalLine("B")}\n${journalLine("C")}\n`;
		});
		const followPromise = core.emitAnchor(anchorEvent("D"));
		await scanPromise;
		expect(await followPromise).toBe(true);
		await settle();
		expect(anchorAttempts(published)).toEqual([sigOf("B"), sigOf("C"), sigOf("D")]);
		expect(core.state.lastAnchorSignature).toBe(sigOf("D"));
	});

	test("concurrent emits of one signature publish once", async () => {
		const { core, published } = makeCore({});
		const [first, second] = await Promise.all([core.emitAnchor(anchorEvent("E")), core.emitAnchor(anchorEvent("E"))]);
		expect(first).toBe(true);
		expect(second).toBe(true);
		expect(anchorAttempts(published)).toEqual([sigOf("E")]);
	});
});

describe("ChainBridgeCore scan cursor, break and held anchors", () => {
	test("scan skips up to the cursor, stops publishing at the first failure, holds later anchors, then flushes them on direct retry", async () => {
		const state = emptyBridgeState();
		state.lastAnchorSignature = sigOf("A");
		let failB = true;
		const { core, published, logs } = makeCore({
			state,
			shouldPublish: (_subject, payload) => !(failB && payload.signature === sigOf("B")),
		});
		await core.scanJournal(async () => `${journalLine("A")}\n${journalLine("B")}\n${journalLine("C")}\n`);
		await settle();
		expect(anchorAttempts(published)).toEqual([sigOf("B")]);
		expect(core.state.failedAnchor?.signature).toBe(sigOf("B"));
		expect(core.state.lastAnchorSignature).toBe(sigOf("A"));
		expect(logs.some((line) => line.includes("blocked behind failed anchor"))).toBe(true);
		failB = false;
		expect(await core.retryFailedAnchor()).toBe(true);
		await settle();
		expect(anchorAttempts(published)).toEqual([sigOf("B"), sigOf("B"), sigOf("C")]);
		expect(core.state.failedAnchor).toBeNull();
		expect(core.state.lastAnchorSignature).toBe(sigOf("C"));
	});
});

describe("ChainBridgeCore failed-anchor direct retry and escape (F-2)", () => {
	test("a scan with an empty/rotated journal still retries the persisted failed anchor at the cursor", async () => {
		const state = emptyBridgeState();
		state.failedAnchor = anchorEvent("X");
		state.lastAnchorSignature = sigOf("X");
		const { core, published } = makeCore({ state });
		await core.scanJournal(async () => "");
		await settle();
		expect(anchorAttempts(published)).toEqual([sigOf("X")]);
		expect(core.state.failedAnchor).toBeNull();
	});

	test("skipFailedAnchor is the logged escape: held anchors proceed and the block clears", async () => {
		const { core, published, logs } = makeCore({
			shouldPublish: (_subject, payload) => payload.signature !== sigOf("X"),
		});
		expect(await core.emitAnchor(anchorEvent("X"))).toBe(false);
		expect(await core.emitAnchor(anchorEvent("Y"))).toBe(false);
		expect(logs.some((line) => line.includes("blocked behind failed anchor"))).toBe(true);
		expect(core.skipFailedAnchor("test escape")).toBe(true);
		await settle();
		expect(anchorAttempts(published)).toContain(sigOf("Y"));
		expect(core.state.failedAnchor).toBeNull();
		expect(core.state.lastAnchorSignature).toBe(sigOf("Y"));
		expect(logs.some((line) => line.includes("SKIPPING failed anchor"))).toBe(true);
	});
});

describe("ChainBridgeCore pollSoon/health integration", () => {
	test("a failed health PUBACK stays pending (persisted, original dedupe key) and flushes on the next poll before the recovery up", async () => {
		let nowMs = 1_000_000;
		let slotValue: number | null = null;
		let healthOk = false;
		const { core, published } = makeCore({
			shouldPublish: (subject) => subject !== SUBJECT_HEALTH || healthOk,
			fetchSlot: async () => slotValue,
			now: () => nowMs,
		});
		await core.pollSoon();
		expect(core.pendingHealth).toHaveLength(1);
		expect(core.pendingHealth[0]?.state).toBe("down");
		expect(core.state.pendingHealth).toEqual(core.pendingHealth);
		const downDedupeKey = core.pendingHealth[0]?.dedupeKey;
		await core.flushHealth();
		expect(core.pendingHealth).toHaveLength(1);
		healthOk = true;
		slotValue = 100;
		nowMs += 10_000;
		await core.pollSoon();
		expect(core.pendingHealth).toEqual([]);
		const healthRows = published.filter((row) => row.subject === SUBJECT_HEALTH);
		expect(healthRows.map((row) => row.payload.state)).toEqual(["down", "down", "down", "up"]);
		expect(healthRows[2]?.dedupeKey).toBe(downDedupeKey);
		expect(published.some((row) => row.subject === SUBJECT_SOON_SLOT)).toBe(true);
	});
});

describe("ChainBridgeCore day-boundary scan (F-14)", () => {
	test("a restart after UTC midnight does not re-emit yesterday's anchors when the cursor signature is absent from today's window", async () => {
		const state = emptyBridgeState();
		state.lastAnchorSignature = sigOf("Y");
		state.lastAnchorHour = "2026-12-25T23:00:00.000Z";
		const { core, published } = makeCore({ state });
		const line = (iso: string, ch: string): string => `[anchor] ${iso} anchored ${sigOf(ch)}`;
		await core.scanJournal(async () =>
			[
				line("2026-12-25T22:00:00.000Z", "W"),
				line("2026-12-25T23:00:00.000Z", "X"),
				line("2026-12-26T01:00:00.000Z", "Z"),
			].join("\n"),
		);
		// Only the post-cursor-hour event is new; the at/before-hour
		// events were emitted by the previous process and the broker's
		// 120s dedupe window no longer covers them.
		expect(anchorAttempts(published)).toEqual([sigOf("Z")]);
	});
});

describe("bridge state sanity bounds (F-19)", () => {
	test("corrupt counters, slots and future timestamps degrade instead of poisoning the bridge", () => {
		const now = Date.parse("2026-12-25T00:00:00.000Z");
		const parsed = parseBridgeState(
			JSON.stringify({
				anchorsEmitted: -3,
				lastSoonSlotEmitted: 1.5,
				lastSlotEmitMs: 9_999_999_999_999,
				health: { state: "up", downKind: null, lastSlot: 100, lastAdvanceMs: 9_999_999_999_999 },
			}),
			now,
		);
		expect(parsed.anchorsEmitted).toBe(0);
		expect(parsed.lastSoonSlotEmitted).toBeNull();
		expect(parsed.lastSlotEmitMs).toBeNull();
		expect(parsed.health.lastAdvanceMs).toBeNull();
		expect(parsed.health.lastSlot).toBe(100);
	});
});

describe("ChainBridgeCore held anchors survive a restart (F-28)", () => {
	test("held anchors persist in state and flush after the failed anchor succeeds in a new process", async () => {
		const state = emptyBridgeState();
		const first = makeCore({
			state,
			shouldPublish: (_subject, payload) => payload.signature !== sigOf("A"),
		});
		await first.core.scanJournal(async () => [journalLine("A"), journalLine("B")].join("\n"));
		await settle();
		expect(first.core.firstFailedAnchor?.signature).toBe(sigOf("A"));
		expect(state.heldAnchors?.map((event) => event.signature)).toEqual([sigOf("B")]);
		// A new core over the same persisted state (the restart):
		// the failed anchor retries, then the restored hold flushes.
		const second = makeCore({ state });
		expect(await second.core.retryFailedAnchor()).toBe(true);
		await settle();
		expect(anchorAttempts(second.published)).toEqual([sigOf("A"), sigOf("B")]);
		expect(state.heldAnchors).toEqual([]);
	});
});

describe("ChainBridgeCore health payload timing and slot gating (F-16/F-17)", () => {
	test("a retried health transition keeps its transition-time payload stamp", async () => {
		let nowMs = 1_000_000;
		let healthOk = false;
		const { core, published } = makeCore({
			shouldPublish: (subject) => subject !== SUBJECT_HEALTH || healthOk,
			fetchSlot: async () => null,
			now: () => nowMs,
		});
		await core.pollSoon();
		expect(core.pendingHealth).toHaveLength(1);
		nowMs += 300_000;
		healthOk = true;
		await core.flushHealth();
		const healthRows = published.filter((row) => row.subject === SUBJECT_HEALTH);
		expect(healthRows[healthRows.length - 1]?.payload.ts).toBe(new Date(1_000_000).toISOString());
	});

	test("slot emission waits while a health transition is still unacked", async () => {
		let nowMs = 5_000_000;
		let slotValue: number | null = null;
		let healthOk = false;
		const { core, published } = makeCore({
			shouldPublish: (subject) => subject !== SUBJECT_HEALTH || healthOk,
			fetchSlot: async () => slotValue,
			now: () => nowMs,
		});
		await core.pollSoon();
		expect(core.pendingHealth.map((pending) => pending.state)).toEqual(["down"]);
		slotValue = 100;
		nowMs += 10_000;
		await core.pollSoon();
		// The recovery up is queued behind the unacked down; no slot
		// may be observed ahead of the health record (F-17).
		expect(core.pendingHealth.map((pending) => pending.state)).toEqual(["down", "up"]);
		expect(published.some((row) => row.subject === SUBJECT_SOON_SLOT)).toBe(false);
		healthOk = true;
		nowMs += 10_000;
		await core.pollSoon();
		expect(core.pendingHealth).toEqual([]);
		expect(published.some((row) => row.subject === SUBJECT_SOON_SLOT)).toBe(true);
	});
});

describe("round-3 state validation (F-52/F-53)", () => {
	test("a persisted pendingHealth entry whose dedupeKey is not wire-safe is dropped on restore", () => {
		const raw = JSON.stringify({
			pendingHealth: [
				{ state: "down", reason: "soon rpc unreachable", dedupeKey: "chain-health:down:1:1\r\nINJECT", transitionMs: 1000 },
				{ state: "up", reason: null, dedupeKey: "chain-health:up:2:2", transitionMs: 2000 },
			],
		});
		const state = parseBridgeState(raw, 10_000);
		// The poisoned entry would fail every publish forever while
		// slot gating (F-17) held slots behind it; it is dropped, the
		// well-formed entry survives.
		expect(state.pendingHealth.map((entry) => entry.dedupeKey)).toEqual(["chain-health:up:2:2"]);
	});

	test("persisted signatures that are not base58 anchor signatures are dropped on restore", () => {
		const raw = JSON.stringify({
			lastAnchorSignature: "not-a-signature\r\n",
			failedAnchor: { hour: "2026-12-25T00:00:00.000Z", signature: "short" },
			heldAnchors: [
				{ hour: "2026-12-25T01:00:00.000Z", signature: "has spaces in it" },
				{ hour: "2026-12-25T02:00:00.000Z", signature: SIG },
			],
		});
		const state = parseBridgeState(raw, 10_000);
		expect(state.lastAnchorSignature).toBeNull();
		expect(state.failedAnchor).toBeNull();
		expect(state.heldAnchors).toEqual([{ hour: "2026-12-25T02:00:00.000Z", signature: SIG }]);
	});
});

describe("round-3 slot plausibility (F-39/F-62)", () => {
	test("an implausible slot jump does not move the tracker, and a regressed slot is never emitted", async () => {
		const tracker = new SoonHealthTracker();
		expect(tracker.observeSlot(100, 0)).toBeNull();
		// A spoofed read near MAX_SAFE_INTEGER: not an advance.
		expect(tracker.observeSlot(Number.MAX_SAFE_INTEGER, 10_000)).toBeNull();
		expect(tracker.snapshot().lastSlot).toBe(100);
		// The next honest slot still advances normally.
		expect(tracker.observeSlot(101, 20_000)).toBeNull();
		expect(tracker.snapshot().lastSlot).toBe(101);

		let slotValue: number | null = 500;
		const { core, published } = makeCore({ fetchSlot: async () => slotValue, now: () => 5_000_000 });
		await core.pollSoon();
		const emitted = published.filter((row) => row.subject === SUBJECT_SOON_SLOT);
		expect(emitted).toHaveLength(1);
		slotValue = 400; // regression: the RPC (or an impostor) runs backwards
		await core.pollSoon();
		expect(published.filter((row) => row.subject === SUBJECT_SOON_SLOT)).toHaveLength(1);
	});
});

describe("round-3 publisher hardening (F-46/F-54/F-63)", () => {
	test("endpointFromUrl with an empty username keeps only the password", () => {
		const endpoint = endpointFromUrl("nats://:secret@127.0.0.1:4422");
		expect(endpoint?.password).toBe("secret");
		expect(endpoint?.user).toBeUndefined();
	});

	test("infoEntitlesCredential requires auth_required + server identity on plaintext", () => {
		const endpoint: NatsEndpoint = { host: "127.0.0.1", port: 4422, token: "tok", secure: false };
		expect(infoEntitlesCredential('INFO {"server_id":"x","server_name":"nats","auth_required":true}', endpoint)).toBe(true);
		expect(infoEntitlesCredential('INFO {"server_id":"x","server_name":"nats"}', endpoint)).toBe(false);
		expect(infoEntitlesCredential('INFO {"auth_required":true}', endpoint)).toBe(false);
		expect(infoEntitlesCredential("INFO {}", { ...endpoint, secure: true })).toBe(true);
		expect(infoEntitlesCredential("INFO {}", { host: "127.0.0.1", port: 4422, secure: false })).toBe(true);
	});

	test("the pending health queue is capped, keeping the latest transitions (F-54)", async () => {
		const { core } = makeCore({ shouldPublish: () => false });
		for (let i = 0; i < 40; i++) {
			await core.emitHealth(i % 2 === 0 ? "down" : "up", "flap");
		}
		expect(core.pendingHealth.length).toBeLessThanOrEqual(32);
		expect(core.pendingHealth[core.pendingHealth.length - 1]?.state).toBe("up");
		expect(core.state.pendingHealth).toEqual(core.pendingHealth);
	});
});
