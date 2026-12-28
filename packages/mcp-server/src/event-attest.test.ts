import { describe, expect, test } from "bun:test";
import { attestationBody, ATTESTATION_TYPE, eventIntact, eventSignFromEnv, parseIds } from "./event-attest.ts";
import { normalizeEvent } from "./event.ts";
import { signHandoff, verifyHandoff } from "./handoff.ts";

const event = () => normalizeEvent({ surface: "omp", kind: "note", summary: "deployed", session_id: "s-one-0001", payload: { a: 1 } }, null);
const KEYS = new Map([["k1", "a-very-long-test-signing-key-0123456789"]]);

describe("attestation", () => {
	test("the body names the event, its hash, surface and place in the chain, and verifies with the handoff key", () => {
		const e = event();
		const body = attestationBody(e);
		expect(body).toMatchObject({ type: ATTESTATION_TYPE, event_id: e.id, hash: e.hash, surface: "omp", session_id: "s-one-0001", prev: null, signature: null });
		const signed = signHandoff(body, { key_id: "k1", key: KEYS.get("k1") as string }, new Date("2026-12-20T00:00:00.000Z"));
		expect(verifyHandoff(signed, KEYS)).toEqual({ ok: true, key_id: "k1" });
		expect(verifyHandoff({ ...signed, hash: "0".repeat(64) }, KEYS)).toMatchObject({ ok: false, reason: "bad-signature" });
		expect(verifyHandoff({ ...signed, surface: "muse" }, KEYS)).toMatchObject({ ok: false, reason: "bad-signature" });
	});

	test("an event whose content no longer matches its hash is not intact", () => {
		const e = event();
		expect(eventIntact(e)).toBe(true);
		expect(eventIntact({ ...e, summary: "tampered" })).toBe(false);
		expect(eventIntact({ ...e, payload: { a: 2 } })).toBe(false);
	});

	test("ids: 1 to 50 well-formed ids, deduplicated", () => {
		const id = `evt_${"a1".repeat(16)}`;
		expect(parseIds([id, id])).toEqual({ ok: true, ids: [id] });
		for (const bad of [[], "x", [7], ["evt_short"], Array.from({ length: 51 }, () => id)]) expect(parseIds(bad).ok).toBe(false);
	});

	test("on for 1, true, yes or on; off for anything else", () => {
		for (const on of ["on", "1", "true", "yes", " TRUE "]) expect(eventSignFromEnv(on)).toBe(true);
		for (const other of [undefined, "", "off", "0", "onn", "enabled", "2"]) expect(eventSignFromEnv(other)).toBe(false);
	});
});
