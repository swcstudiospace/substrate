import { describe, expect, test } from "bun:test";
import { ObservationLog, parseShadowGrant, parseShadowGrantSeed, SHADOW_DEFAULT_LIMIT, SHADOW_OBSERVED_COALESCE_MS, SHADOW_SUMMARY_MAX, shadowAllowed, shadowLimit, shadowPage, type ShadowGrant } from "./session-shadow.ts";

const AT = "2026-12-19T00:00:00.000Z";
const grant = (over: Partial<ShadowGrant> = {}): ShadowGrant => ({ target_surface: "omp", grantee: "muse", repo: "acme/app", granted_by: "claude-code", granted_at: AT, ...over });

describe("grants", () => {
	test("a record needs surfaces, a canonical repository and who/when", () => {
		expect(parseShadowGrant({ target_surface: "omp", grantee: "muse", repo: "Acme/App", granted_by: "op", granted_at: AT })).toEqual({ ok: true, value: grant({ repo: "acme/app", granted_by: "op" }) });
		for (const bad of [{ grantee: "muse" }, { target_surface: "omp", grantee: "nobody", repo: "acme/app" }, { target_surface: "omp", grantee: "muse", repo: "no-slash" }, { target_surface: "omp", grantee: "muse", repo: "a/b", granted_by: "", granted_at: AT }, { target_surface: "omp", grantee: "muse", repo: "a/b", granted_by: "op", granted_at: "never" }]) {
			expect(parseShadowGrant(bad).ok).toBe(false);
		}
	});
	test("the seed: unset is empty, a good array parses, every malformed shape is refused", () => {
		expect(parseShadowGrantSeed(undefined)).toEqual({ ok: true, value: [] });
		expect(parseShadowGrantSeed(JSON.stringify([grant()]))).toEqual({ ok: true, value: [grant()] });
		for (const raw of ["{", "{}", "[1]", JSON.stringify([{ ...grant(), repo: "bad" }])]) expect(parseShadowGrantSeed(raw).ok).toBe(false);
	});
	test("closed until granted: the grantee, the target surface and the repository must all match; a surface may read its own", () => {
		const grants = [grant()];
		expect(shadowAllowed(grants, "muse", "omp", "acme/app")).toBe(true);
		expect(shadowAllowed(grants, "muse", "omp", "ACME/app")).toBe(true);
		expect(shadowAllowed([], "muse", "omp", "acme/app")).toBe(false);
		expect(shadowAllowed(grants, "hermes", "omp", "acme/app")).toBe(false);
		expect(shadowAllowed(grants, "muse", "hermes", "acme/app")).toBe(false);
		expect(shadowAllowed(grants, "muse", "omp", "acme/other")).toBe(false);
		expect(shadowAllowed([], "omp", "omp", "acme/app")).toBe(true);
	});
});

describe("shadowPage", () => {
	const events = Array.from({ length: 5 }, (_, i) => ({ id: `e${i}`, ts: `2026-12-19T00:00:0${i}.000Z`, kind: "note", summary: `step ${i}`, step: i }));
	const same = (text: string): string => text;
	test("pages in order from the cursor, and hands back the last id as the next cursor", () => {
		const first = shadowPage(events, undefined, 2, same);
		expect(first.events.map((event) => event.id)).toEqual(["e0", "e1"]);
		expect(first.next).toBe("e1");
		const second = shadowPage(events, first.next ?? undefined, 10, same);
		expect(second.events.map((event) => event.id)).toEqual(["e2", "e3", "e4"]);
		expect(second.cursorReset).toBe(false);
	});
	test("nothing new keeps the cursor; an unknown cursor restarts from the oldest and says so", () => {
		expect(shadowPage(events, "e4", 10, same)).toMatchObject({ events: [], next: "e4", cursorReset: false });
		expect(shadowPage(events, "gone", 2, same)).toMatchObject({ cursorReset: true, next: "e1" });
	});
	test("summaries are redacted, folded to one line and bounded; no payload field is ever projected", () => {
		const page = shadowPage([{ id: "x", ts: AT, kind: "note", summary: `a\nsecret\n${"z".repeat(500)}` }], undefined, 5, (text) => text.replace("secret", "[redacted]"));
		expect(page.events[0]?.summary).not.toContain("secret");
		expect(page.events[0]?.summary).not.toContain("\n");
		expect(page.events[0]?.summary.length).toBeLessThanOrEqual(SHADOW_SUMMARY_MAX);
		expect(Object.keys(page.events[0] ?? {}).sort()).toEqual(["id", "kind", "step", "summary", "ts"]);
	});
	test("limit is clamped to 1..100 with a default", () => {
		expect(shadowLimit(undefined)).toBe(SHADOW_DEFAULT_LIMIT);
		expect(shadowLimit(0)).toBe(1);
		expect(shadowLimit(1000)).toBe(100);
		expect(shadowLimit(7.9)).toBe(7);
	});
});

describe("ObservationLog", () => {
	test("one note per observer and target per window, retried after a failed note, and per pair", () => {
		let now = 0;
		const log = new ObservationLog(() => now);
		expect(log.shouldNote("muse", "s1")).toBe(true);
		expect(log.shouldNote("muse", "s1")).toBe(false);
		expect(log.shouldNote("muse", "s2")).toBe(true);
		expect(log.shouldNote("hermes", "s1")).toBe(true);
		log.forget("muse", "s1");
		expect(log.shouldNote("muse", "s1")).toBe(true);
		now += SHADOW_OBSERVED_COALESCE_MS;
		expect(log.shouldNote("muse", "s1")).toBe(true);
	});
});
