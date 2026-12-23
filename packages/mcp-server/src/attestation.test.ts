import { describe, expect, test } from "bun:test";
import {
	RECEIPTS_WINDOW,
	buildAttestation,
	buildTrackRecord,
	signAttestation,
	summarizeIds,
	verifyAttestation,
	type IdentityAttestation,
} from "./attestation.ts";
import { loadConfig } from "./config.ts";
import { verifyHandoff } from "./handoff.ts";
import { Substrate } from "./service.ts";
import type { EventQuery } from "./greptime.ts";

const KEYS = new Map([["k1", "a-signing-key-from-substrate-env"]]);
const SIGNER = { key_id: "k1", key: "a-signing-key-from-substrate-env" };
const NOW = new Date("2026-12-18T00:00:00.000Z");

function attestation(overrides: Partial<Parameters<typeof buildAttestation>[0]> = {}): IdentityAttestation {
	return buildAttestation({
		surface: "grok-bot",
		track_record: buildTrackRecord({
			verdict_ids: ["verd-1", "verd-2"],
			action_ids: ["ord-1"],
			receipt_ids: ["evt_1", "evt_2", "evt_3"],
		}),
		degraded: false,
		key_id: "k1",
		now: NOW,
		...overrides,
	});
}

describe("the track record summary", () => {
	test("counts every id and names only the newest few, newest first", () => {
		const section = summarizeIds(["a", "b", "c", "d", "e", "f", "g"]);
		expect(section.count).toBe(7);
		expect(section.latest_ids).toEqual(["g", "f", "e", "d", "c"]);
	});

	test("an empty store is a zero count with no ids, not an omission", () => {
		expect(summarizeIds([])).toEqual({ count: 0, latest_ids: [] });
	});
});

describe("identity attestations", () => {
	test("sign → verify round-trips through the attestation verifier and through the handoff verifier itself", () => {
		// The round-trip through `verifyHandoff` is the F17 contract: the
		// attestation verifies through the existing verification machinery —
		// the same verifier `coord_handoff_verify` uses — with no adapter
		// in between.
		const signed = signAttestation(attestation(), SIGNER, NOW);
		expect(signed.key_id).toBe("k1");
		expect(signed.signature?.alg).toBe("hmac-sha256");
		expect(signed.signature?.key_id).toBe("k1");
		expect(verifyAttestation(signed, KEYS)).toEqual({ ok: true, key_id: "k1" });
		expect(verifyHandoff(signed, KEYS)).toEqual({ ok: true, key_id: "k1" });
	});

	test("a tampered track record fails verification", () => {
		const signed = signAttestation(attestation(), SIGNER, NOW);
		const tampered = {
			...signed,
			track_record: { ...signed.track_record, verdicts: { count: 99, latest_ids: ["verd-forged"] } },
		};
		expect(verifyAttestation(tampered, KEYS)).toEqual({ ok: false, reason: "bad-signature" });
		expect(verifyHandoff(tampered, KEYS).ok).toBe(false);
	});

	test("a tampered surface fails verification", () => {
		const signed = signAttestation(attestation(), SIGNER, NOW);
		expect(verifyAttestation({ ...signed, surface: "hermes" }, KEYS)).toEqual({ ok: false, reason: "bad-signature" });
	});

	test("an unsigned attestation is refused as unsigned", () => {
		const unsigned = signAttestation(attestation({ key_id: null }), null, NOW);
		expect(unsigned.signature).toBeNull();
		expect(verifyAttestation(unsigned, KEYS)).toEqual({ ok: false, reason: "unsigned" });
	});

	test("an attestation signed under an unknown key is refused", () => {
		const signed = signAttestation(attestation({ key_id: "k9" }), { key_id: "k9", key: "some-other-key" }, NOW);
		expect(verifyAttestation(signed, KEYS)).toEqual({ ok: false, reason: "unknown-key", detail: "k9" });
	});

	test("a body whose key_id disagrees with its signature header is malformed", () => {
		const signed = signAttestation(attestation(), SIGNER, NOW);
		expect(verifyAttestation({ ...signed, key_id: "k0" }, KEYS)).toEqual({ ok: false, reason: "malformed" });
	});

	test("shapes that are not attestations are refused as malformed", () => {
		expect(verifyAttestation(null, KEYS)).toEqual({ ok: false, reason: "malformed" });
		expect(verifyAttestation({ surface: "grok-bot" }, KEYS)).toEqual({ ok: false, reason: "malformed" });
		expect(verifyAttestation("attestation", KEYS)).toEqual({ ok: false, reason: "malformed" });
	});
});

describe("the service's attestation issuance", () => {
	const SIGNING_ENV = { SUBSTRATE_HANDOFF_KEY: "test-signing-key", SUBSTRATE_HANDOFF_KEY_ID: "k1" };

	/** One stored ledger row, as Greptime hands it back (see the queryEvents tests in service.test.ts). */
	function row(over: Record<string, unknown> = {}) {
		return {
			ts: 1790186361859,
			id: "evt_1",
			surface: "grok-bot",
			session_id: "sess-1",
			graph_id: "ut-1",
			node_id: null,
			linear_identifier: null,
			step: null,
			repo: "swcstudiospace/x",
			branch: "main",
			actor: "agent",
			kind: "shell",
			summary: "did work",
			hash: "h1",
			prev: null,
			...over,
		};
	}

	function substrateWithStores() {
		const index = {
			sessionRegistry: () => ({
				snapshot: async () => ({ nodes: [], bindings: [], worktrees: [] }),
			}),
			conformance: () => ({
				submissions: async () => [
					{ submission_id: "sub-a", submitted_by: "grok-bot" },
					{ submission_id: "sub-b", submitted_by: "hermes" },
					{ submission_id: "sub-c", submitted_by: "grok-bot" },
				],
				verdicts: async (filter: { submission_id?: string }) =>
					filter.submission_id === "sub-a"
						? [
								{ verdict_id: "verd-1", evaluated_at: "2026-12-01T00:00:00.000Z" },
								{ verdict_id: "verd-2", evaluated_at: "2026-12-03T00:00:00.000Z" },
							]
						: filter.submission_id === "sub-c"
							? [{ verdict_id: "verd-3", evaluated_at: "2026-12-02T00:00:00.000Z" }]
							: [{ verdict_id: "verd-other", evaluated_at: "2026-12-04T00:00:00.000Z" }],
			}),
			actionsQueue: () => ({
				queue: async () => ({
					counts: { open: 1, claimed: 2, done: 1, failed: 0, total: 4 },
					orders: [
						{ order_id: "ord-1", claimed_by: "grok-bot", opened_at: "2026-12-01T00:00:00.000Z" },
						{ order_id: "ord-2", claimed_by: "hermes", opened_at: "2026-12-02T00:00:00.000Z" },
						{ order_id: "ord-3", claimed_by: "grok-bot", opened_at: "2026-12-05T00:00:00.000Z" },
						{ order_id: "ord-4", claimed_by: null, opened_at: "2026-12-06T00:00:00.000Z" },
					],
				}),
			}),
		};
		const greptime = {
			// The fake honours the query's order, as Greptime does: the rows are
			// stored oldest first, and a `desc` read hands them back newest first.
			queryEvents: async (query: EventQuery) => {
				const rows = [row({ id: "evt_1" }), row({ id: "evt_2" }), row({ id: "evt_3" })];
				return query.order === "desc" ? rows.reverse() : rows;
			},
		};
		return new Substrate(loadConfig(SIGNING_ENV), { index: index as never, greptime: greptime as never, steering: { history: null, liveSessions: null } });
	}

	test("session_registry with a surface attests counts computed from the stores, not from any caller input", async () => {
		// The tool's only inputs are `repo` and `surface`: there is no channel
		// for a caller to supply a count, so what comes back is what the
		// stores hold — verdicts on grok-bot's submissions only (verd-other
		// belongs to hermes), orders grok-bot claimed only, grok-bot's ledger
		// events only.
		const substrate = substrateWithStores();
		const outcome = await substrate.sessionRegistrySnapshot({ repo: null, surface: "grok-bot" });
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) return;
		const att = outcome.attestation;
		expect(att).toBeDefined();
		if (!att) return;
		expect(att.surface).toBe("grok-bot");
		expect(att.degraded).toBe(false);
		expect(att.track_record.verdicts).toEqual({ count: 3, latest_ids: ["verd-2", "verd-3", "verd-1"] });
		expect(att.track_record.actions).toEqual({ count: 2, latest_ids: ["ord-3", "ord-1"] });
		expect(att.track_record.receipts).toEqual({ count: 3, latest_ids: ["evt_3", "evt_2", "evt_1"] });
		expect(att.key_id).toBe("k1");
		// And the issued attestation verifies both ways.
		expect(substrate.verifyAttestationObject(att)).toEqual({ ok: true, key_id: "k1" });
		expect(substrate.verifyHandoffPacket(att)).toEqual({ ok: true, key_id: "k1" });
		const tampered = { ...att, track_record: { ...att.track_record, actions: { count: 42, latest_ids: [] } } };
		expect(substrate.verifyAttestationObject(tampered).ok).toBe(false);
	});

	test("without a surface the registry answer carries no attestation", async () => {
		const substrate = substrateWithStores();
		const outcome = await substrate.sessionRegistrySnapshot({ repo: null });
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) return;
		expect(outcome.attestation).toBeUndefined();
	});

	test("with no index and no ledger the attestation is degraded and unsigned counts are zero", async () => {
		const substrate = new Substrate(loadConfig(SIGNING_ENV), { index: null, greptime: null });
		const att = await substrate.identityAttestation("grok-bot");
		expect(att.degraded).toBe(true);
		expect(att.track_record.verdicts.count).toBe(0);
		expect(att.track_record.actions.count).toBe(0);
		expect(att.track_record.receipts.count).toBe(0);
		expect(RECEIPTS_WINDOW).toBe(500);
	});
});
