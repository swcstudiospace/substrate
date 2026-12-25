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
	parseAnchorLine,
	parseBridgeState,
	shouldEmitSlot,
	soonSlotDedupeKey,
} from "./chain-bridge.ts";
import { buildHeaderBlock, endpointFromUrl, substrateNatsUrlFromEnvText } from "./chain-bridge-publisher.ts";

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
