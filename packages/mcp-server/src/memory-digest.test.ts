import { describe, expect, test } from "bun:test";
import { DEFAULT_ROW, entry } from "./memory-digest.test-support.ts";
import { DIGEST_MAX_ENTRIES, DIGEST_MAX_SUBSCRIPTIONS, DIGEST_WINDOW_MS, DigestBoard, digestSince, matchesSubscription, parseSubscription, parseSubscriptionSeed, selectDigest, type DigestSubscription } from "./memory-digest.ts";

const NOW = Date.parse("2026-12-19T12:00:00.000Z");
const SINCE = new Date(NOW - 3_600_000).toISOString();
const sub = (over: Partial<DigestSubscription> = {}): DigestSubscription => ({ scope: "repo:acme/app", kinds: [], subject_prefix: null, since: SINCE, ...over });

describe("parseSubscription", () => {
	test("a canonical scope, kinds and a prefix are accepted; kinds are deduplicated and sorted, the prefix lower-cased", () => {
		const parsed = parseSubscription({ scope: "repo:acme/app", kinds: ["warning", "decision", "warning"], subject_prefix: " Lease " }, SINCE);
		expect(parsed).toEqual({ ok: true, value: { scope: "repo:acme/app", kinds: ["decision", "warning"], subject_prefix: "lease", since: SINCE } });
	});
	test("a non-canonical or missing scope, an unknown kind and a blank prefix are refused", () => {
		expect(parseSubscription({ scope: "REPO:Acme/App" }, SINCE).ok).toBe(false);
		expect(parseSubscription({}, SINCE).ok).toBe(false);
		expect(parseSubscription({ scope: "global", kinds: ["gossip"] }, SINCE).ok).toBe(false);
		expect(parseSubscription({ scope: "global", subject_prefix: "  " }, SINCE).ok).toBe(false);
	});
});

describe("parseSubscriptionSeed", () => {
	test("unset is empty; a good seed is keyed by surface", () => {
		expect(parseSubscriptionSeed(undefined, SINCE)).toEqual({ ok: true, value: new Map() });
		const parsed = parseSubscriptionSeed(JSON.stringify({ omp: [{ scope: "repo:acme/app", kinds: ["decision"] }] }), SINCE);
		expect(parsed.ok && parsed.value.get("omp")?.[0]).toMatchObject({ scope: "repo:acme/app", kinds: ["decision"] });
	});
	test("every malformed shape is refused, never skipped", () => {
		for (const raw of ["{", "[]", JSON.stringify({ nobody: [] }), JSON.stringify({ omp: {} }), JSON.stringify({ omp: [{ scope: "repo:acme/app", extra: 1 }] }), JSON.stringify({ omp: [{ scope: "bad" }] })]) {
			expect(parseSubscriptionSeed(raw, SINCE).ok).toBe(false);
		}
	});
});

describe("DigestBoard", () => {
	test("a surface sees and removes only its own; re-subscribing the same topic replaces it; the cap holds", () => {
		const board = new DigestBoard();
		expect(board.subscribe("omp", sub())).toBe(true);
		expect(board.subscribe("omp", sub({ since: NOW.toString() }))).toBe(true);
		expect(board.list("omp")).toHaveLength(1);
		expect(board.list("muse")).toEqual([]);
		expect(board.unsubscribe("muse", "repo:acme/app")).toBe(0);
		expect(board.unsubscribe("omp", "repo:acme/app")).toBe(1);
		for (let i = 0; i < DIGEST_MAX_SUBSCRIPTIONS; i += 1) expect(board.subscribe("omp", sub({ subject_prefix: `p${i}` }))).toBe(true);
		expect(board.subscribe("omp", sub({ subject_prefix: "overflow" }))).toBe(false);
	});
	test("unsubscribe names a topic exactly, or clears the whole scope", () => {
		const board = new DigestBoard();
		board.subscribe("omp", sub({ kinds: ["decision"] }));
		board.subscribe("omp", sub({ subject_prefix: "lease" }));
		expect(board.unsubscribe("omp", "repo:acme/app", { kinds: ["decision"], subject_prefix: null })).toBe(1);
		expect(board.list("omp")).toHaveLength(1);
		expect(board.unsubscribe("omp", "repo:acme/app")).toBe(1);
	});
	test("the boot seed is loaded", () => {
		const board = new DigestBoard(new Map([["omp", [sub()]]]));
		expect(board.list("omp")).toHaveLength(1);
	});
});

describe("matching and selection", () => {
	const at = (ms: number) => new Date(ms).toISOString();
	test("scope, kind, subject prefix and the since window all decide", () => {
		const e = entry({ id: "a", scope: "repo:acme/app", kind: "decision", subject: "Lease fencing", created: at(NOW - 60_000) });
		expect(matchesSubscription(e, sub(), NOW)).toBe(true);
		expect(matchesSubscription(e, sub({ scope: "global" }), NOW)).toBe(false);
		expect(matchesSubscription(e, sub({ kinds: ["warning"] }), NOW)).toBe(false);
		expect(matchesSubscription(e, sub({ subject_prefix: "lease" }), NOW)).toBe(true);
		expect(matchesSubscription(e, sub({ subject_prefix: "retain" }), NOW)).toBe(false);
		expect(matchesSubscription(e, sub({ since: at(NOW) }), NOW)).toBe(false);
	});
	test("a digest never reaches back past 24 h, whatever `since` says", () => {
		const old = entry({ id: "old", created: at(NOW - DIGEST_WINDOW_MS - 1000) });
		expect(matchesSubscription(old, sub({ since: at(NOW - 10 * DIGEST_WINDOW_MS) }), NOW)).toBe(false);
		expect(digestSince([sub({ since: at(NOW - 10 * DIGEST_WINDOW_MS) })], NOW)).toBe(at(NOW - DIGEST_WINDOW_MS));
		expect(digestSince([sub(), sub({ since: at(NOW - 7_200_000) })], NOW)).toBe(at(NOW - 7_200_000));
	});
	test("newest first, one per id, capped, superseded and expired entries dropped", () => {
		const entries = [
			...Array.from({ length: 12 }, (_, i) => entry({ id: `e${i}`, created: at(NOW - (i + 1) * 1000) })),
			entry({ id: "e0", created: at(NOW - 1000) }),
			entry({ id: "gone", created: at(NOW - 500), superseded_by: "x" }),
			entry({ id: "stale", created: at(NOW - 400), expired: true }),
		];
		const picked = selectDigest(entries, [sub()], NOW);
		expect(picked).toHaveLength(DIGEST_MAX_ENTRIES);
		expect(picked.map((item) => item.id)).toEqual(Array.from({ length: DIGEST_MAX_ENTRIES }, (_, i) => `e${i}`));
		expect(DEFAULT_ROW.scope).toBe("repo:acme/app");
	});
});
