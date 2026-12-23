/**
 * The fabric subject registry (v1.19 phase 129, XFD-04 lint gate and XFD-10 fail-open snapshot cache).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	FABRIC_SUBJECTS,
	FABRIC_SUBJECTS_VERSION,
	SubjectRegistryCache,
	type SubjectRegistrySnapshot,
	isRegisteredSubject,
	literalAllowed,
	resolveSubject,
	subjectClass,
	subjectFamily,
} from "./subjects.ts";
import { scanSubjectLiterals } from "../../../../scripts/fabric-subject-scan.ts";

const ROOT = join(import.meta.dir, "..", "..", "..", "..");

/** Non-test TypeScript under packages/*\/src and scripts, as the flag-registry scan scopes it. */
function sourceFiles(): string[] {
	const files: string[] = [];
	for (const pattern of ["packages/*/src/**/*.ts", "scripts/**/*.ts"]) {
		for (const path of new Bun.Glob(pattern).scanSync({ cwd: ROOT })) {
			if (/\.test\.ts$|testkit|test-support|fixtures?\//.test(path) || path.includes("node_modules")) continue;
			files.push(path);
		}
	}
	return files.sort();
}

describe("registry contents", () => {
	test("subjects are unique and all sit under fabric.", () => {
		const subjects = FABRIC_SUBJECTS.map((entry) => entry.subject);
		expect(new Set(subjects).size).toBe(subjects.length);
		for (const subject of subjects) expect(subject.startsWith("fabric.")).toBe(true);
	});

	test("non-legacy exact subjects follow fabric.<domain>.<entity>.<verb>", () => {
		for (const entry of FABRIC_SUBJECTS) {
			if (entry.legacy || entry.subject.endsWith(".")) continue;
			expect(entry.subject.split(".").length).toBe(4);
		}
	});

	test("the version is a positive integer", () => {
		expect(Number.isInteger(FABRIC_SUBJECTS_VERSION) && FABRIC_SUBJECTS_VERSION >= 1).toBe(true);
	});
});

describe("resolveSubject", () => {
	test("exact subjects and family members resolve; the bare family and strangers do not", () => {
		expect(resolveSubject("fabric.lease.claim")?.class).toBe("authoritative");
		expect(resolveSubject("fabric.ledger.event.tool.call")?.subject).toBe("fabric.ledger.event.");
		expect(resolveSubject("fabric.dlq.lease.claim")?.class).toBe("derived");
		expect(resolveSubject("fabric.ledger.event.")).toBeNull();
		expect(resolveSubject("fabric.unknown.thing")).toBeNull();
		expect(resolveSubject("fabric.lease.claim.extra")).toBeNull();
	});

	test("exact entries beat families and the longest family wins, whatever the registry order", () => {
		const overlapping = [
			{ subject: "fabric.ops.", class: "derived" as const, legacy: false, summary: "short family" },
			{ subject: "fabric.ops.flag.flipped", class: "authoritative" as const, legacy: false, summary: "exact" },
			{ subject: "fabric.ops.flag.", class: "derived" as const, legacy: false, summary: "long family" },
		];
		expect(resolveSubject("fabric.ops.flag.flipped", overlapping)?.summary).toBe("exact");
		expect(resolveSubject("fabric.ops.flag.other", overlapping)?.summary).toBe("long family");
		expect(subjectClass("fabric.ops.flag.other", overlapping)).toBe("derived");
	});

	test("wildcards, blanks and foreign prefixes never resolve", () => {
		for (const subject of ["fabric.>", "fabric.lease.*", "fabric..lease", "fabric.lease claim", "other.lease.claim", "fabric"]) {
			expect(isRegisteredSubject(subject)).toBe(false);
		}
	});

	test("an unregistered subject is classed authoritative, so shedding never drops it", () => {
		expect(subjectClass("fabric.unknown.thing")).toBe("authoritative");
		expect(subjectClass("fabric.alert.anomaly")).toBe("derived");
	});

	test("reports count a family under one name", () => {
		expect(subjectFamily("fabric.ledger.event.warning")).toBe("fabric.ledger.event.*");
		expect(subjectFamily("fabric.lease.claim")).toBe("fabric.lease.claim");
		expect(subjectFamily("fabric.nope.nope")).toBe("unregistered");
	});
});

describe("scanSubjectLiterals (the lint gate's reader)", () => {
	test("finds string and template literals, stops a template at its first placeholder, and skips comments", () => {
		const text = [
			'const a = "fabric.lease.claim";',
			"// publish('fabric.commented.out')",
			"/* `fabric.block.comment` */",
			"const b = `fabric.ledger.event.${kind}`;",
			"const c = 'fabric.alert.anomaly';",
			'const d = "not.fabric.here";',
		].join("\n");
		expect(scanSubjectLiterals(text)).toEqual([
			{ literal: "fabric.lease.claim", line: 1 },
			{ literal: "fabric.ledger.event.", line: 4 },
			{ literal: "fabric.alert.anomaly", line: 5 },
		]);
	});

	test("regular expressions holding quotes and comments holding template examples are never read as literals", () => {
		const text = [
			"const re = /([\"'`])(fabric\\.[^\"'`]*)/g;",
			"/** e.g. `fabric.${x}` reports `fabric.` */",
			"const ok = 'fabric.lease.claim';",
			"const n = a / b; const s = `x${'fabric.alert.anomaly'}y`;",
		].join("\n");
		expect(scanSubjectLiterals(text)).toEqual([
			{ literal: "fabric.lease.claim", line: 3 },
			{ literal: "fabric.alert.anomaly", line: 4 },
		]);
	});

	test("a planted unregistered subject is caught", () => {
		const planted = scanSubjectLiterals('await plane.publish("fabric.rogue.subject", {}, { dedupeKey: "k" });');
		expect(planted.map((hit) => literalAllowed(hit.literal))).toEqual([false]);
	});

	test("registered families and the stream wildcard are allowed; the bare prefix and unregistered families are not", () => {
		expect(literalAllowed("fabric.")).toBe(false);
		expect(literalAllowed("fabric.>")).toBe(true);
		expect(literalAllowed("fabric.ledger.event.")).toBe(true);
		expect(literalAllowed("fabric.rogue.")).toBe(false);
	});

	test("a fabric. template or concatenation is flagged, a family template is not, and a plain prefix guard is skipped", () => {
		const templated = scanSubjectLiterals("const s = `fabric.${x}.claim`;");
		expect(templated.map((hit) => literalAllowed(hit.literal))).toEqual([false]);
		const family = scanSubjectLiterals("const s = `fabric.ledger.event.${kind}`;");
		expect(family.map((hit) => literalAllowed(hit.literal))).toEqual([true]);
		const concatenated = scanSubjectLiterals("const s = 'fabric.' + suffix;");
		expect(concatenated.map((hit) => literalAllowed(hit.literal))).toEqual([false]);
		expect(scanSubjectLiterals('const p = "fabric."; subject.startsWith("fabric.")')).toEqual([]);
	});

	test("a prefix constant completed with + is flagged, while a startsWith guard on it is not (F-22)", () => {
		const dynamic = scanSubjectLiterals('const P = "fabric."; const s = P + suffix;');
		expect(dynamic.map((hit) => literalAllowed(hit.literal))).toEqual([false]);
		expect(scanSubjectLiterals('const P = "fabric."; subject.startsWith(P)')).toEqual([]);
	});

	test("a no-substitution template prefix constant completed with + is flagged like the string case (F-1)", () => {
		const dynamic = scanSubjectLiterals("const P = `fabric.`; const s = P + suffix;");
		expect(dynamic.map((hit) => literalAllowed(hit.literal))).toEqual([false]);
		expect(scanSubjectLiterals("const P = `fabric.`; subject.startsWith(P)")).toEqual([]);
	});

	test("a prefix constant completed with += is flagged like the + case", () => {
		const dynamic = scanSubjectLiterals('let P = "fabric."; P += suffix;');
		expect(dynamic.map((hit) => literalAllowed(hit.literal))).toEqual([false]);
	});

	test("a typed prefix constant completed with + is flagged like the untyped case", () => {
		const dynamic = scanSubjectLiterals('const P: string = "fabric."; const s = P + suffix;');
		expect(dynamic.map((hit) => literalAllowed(hit.literal))).toEqual([false]);
		expect(scanSubjectLiterals('const P: string = "fabric."; subject.startsWith(P)')).toEqual([]);
	});

	test("a prefix constant interpolated into prose is flagged nowhere: it builds no subject", () => {
		expect(scanSubjectLiterals('const P = "fabric."; const m = `starting with "${P}"`;')).toEqual([]);
	});

	test("a prefix constant opening a template is flagged like the + case", () => {
		const dynamic = scanSubjectLiterals('const P = "fabric."; const s = `${P}alert.anomaly`;');
		expect(dynamic.map((hit) => literalAllowed(hit.literal))).toEqual([false]);
	});

	test("every fabric subject literal in non-test source is registered", () => {
		const offenders: string[] = [];
		for (const file of sourceFiles()) {
			const text = readFileSync(join(ROOT, file), "utf8");
			if (!text.includes("fabric.")) continue;
			for (const hit of scanSubjectLiterals(text)) {
				if (!literalAllowed(hit.literal)) offenders.push(`${file}:${hit.line} ${hit.literal}`);
			}
		}
		expect(offenders).toEqual([]);
	});
});

describe("SubjectRegistryCache (fail-open snapshot)", () => {
	const snapshot: SubjectRegistrySnapshot = {
		version: 7,
		entries: [...FABRIC_SUBJECTS, { subject: "fabric.ops.flag.flipped", class: "derived", legacy: false, summary: "a flag changed" }],
	};

	function cache(load: () => Promise<SubjectRegistrySnapshot>, clock: { t: number }, ttlMs = 1_000): SubjectRegistryCache {
		return new SubjectRegistryCache({ load, ttlMs, now: () => clock.t });
	}

	test("before any load the static registry applies and the status is degraded, never ok", () => {
		const view = cache(async () => snapshot, { t: 0 }).view();
		expect(view).toMatchObject({ source: "static", status: "degraded", fallback: "never-loaded", version: FABRIC_SUBJECTS_VERSION });
	});

	test("a fresh snapshot is served with status ok", async () => {
		const clock = { t: 0 };
		const c = cache(async () => snapshot, clock);
		await c.refresh();
		const view = c.view();
		expect(view).toMatchObject({ source: "snapshot", status: "ok", version: 7, fallback: null });
		expect(isRegisteredSubject("fabric.ops.flag.flipped", view.entries)).toBe(true);
	});

	test("a snapshot past its ttl falls back to the static registry as stale", async () => {
		const clock = { t: 0 };
		const c = cache(async () => snapshot, clock);
		await c.refresh();
		clock.t = 1_000;
		expect(c.view()).toMatchObject({ source: "static", status: "degraded", fallback: "stale" });
	});

	test("an unreachable loader never rejects and reads as degraded", async () => {
		const c = cache(async () => Promise.reject(new Error("kv bucket unreachable")), { t: 0 });
		await c.refresh();
		expect(c.view()).toMatchObject({ source: "static", status: "degraded", fallback: "unreachable" });
	});

	test("a malformed snapshot is refused and reads as invalid", async () => {
		const bad = { version: 0, entries: [{ subject: "other.x", class: "derived", legacy: false, summary: "" }] } as SubjectRegistrySnapshot;
		const c = cache(async () => bad, { t: 0 });
		await c.refresh();
		expect(c.view()).toMatchObject({ source: "static", status: "degraded", fallback: "invalid" });
	});

	test("a failed reload after a good one still serves the fresh snapshot; past the ttl it degrades (F-20)", async () => {
		const clock = { t: 0 };
		let fail = false;
		const c = cache(async () => (fail ? Promise.reject(new Error("down")) : snapshot), clock);
		await c.refresh();
		fail = true;
		await c.refresh();
		expect(c.view()).toMatchObject({ source: "snapshot", status: "ok", version: 7 });
		clock.t = 1_000;
		expect(c.view()).toMatchObject({ source: "static", status: "degraded", fallback: "stale" });
	});

	test("a snapshot omitting static subjects is refused as truncated (F-21)", async () => {
		const truncated = { version: 9, entries: FABRIC_SUBJECTS.filter((entry) => entry.subject !== "fabric.lease.claim") } as SubjectRegistrySnapshot;
		const c = cache(async () => truncated, { t: 0 });
		await c.refresh();
		expect(c.view()).toMatchObject({ source: "static", status: "degraded", fallback: "invalid" });
	});

	test("null, empty, duplicate, wildcard and otherwise malformed snapshots are refused without rejecting", async () => {
		const entry = { subject: "fabric.ops.flag.flipped", class: "derived", legacy: false, summary: "a flag changed" };
		const bads: unknown[] = [
			null,
			{ version: 1, entries: [] },
			{ version: 1, entries: [entry, entry] },
			{ version: 1, entries: [{ ...entry, subject: "fabric.>" }] },
			{ version: 1, entries: [{ ...entry, subject: "fabric..x" }] },
			{ version: 1, entries: [{ ...entry, summary: 3 }] },
			{ version: 1, entries: [null] },
		];
		for (const bad of bads) {
			const c = cache(async () => bad as SubjectRegistrySnapshot, { t: 0 });
			await c.refresh();
			expect(c.view()).toMatchObject({ source: "static", status: "degraded", fallback: "invalid" });
		}
	});

	test("a snapshot reclassifying a static subject (class or legacy) is refused, even at a higher version", async () => {
		for (const mutate of [
			(e: (typeof FABRIC_SUBJECTS)[number]) => (e.subject === "fabric.lease.claim" ? { ...e, class: "derived" as const } : e),
			(e: (typeof FABRIC_SUBJECTS)[number]) => (e.subject === "fabric.ledger.event." ? { ...e, class: "derived" as const } : e),
			(e: (typeof FABRIC_SUBJECTS)[number]) => (e.subject === "fabric.lease.claim" ? { ...e, legacy: false } : e),
		]) {
			const c = cache(async () => ({ version: 9, entries: FABRIC_SUBJECTS.map(mutate) }), { t: 0 });
			await c.refresh();
			expect(c.view()).toMatchObject({ source: "static", status: "degraded", fallback: "invalid" });
		}
	});

	test("a snapshot adding an exact or longer-family entry that reclasses a static family member is refused (F-2)", async () => {
		for (const extra of [
			{ subject: "fabric.ledger.event.note", class: "derived" as const, legacy: false, summary: "extra exact" },
			{ subject: "fabric.ledger.event.note.", class: "derived" as const, legacy: false, summary: "extra family" },
		]) {
			const c = cache(async () => ({ version: 9, entries: [...FABRIC_SUBJECTS, extra] }), { t: 0 });
			await c.refresh();
			expect(c.view()).toMatchObject({ source: "static", status: "degraded", fallback: "invalid" });
		}
	});

	test("a snapshot adding an entry under a static family with the same class is still served", async () => {
		const c = cache(
			async () => ({ version: 9, entries: [...FABRIC_SUBJECTS, { subject: "fabric.ledger.event.note", class: "authoritative" as const, legacy: false, summary: "extra exact" }] }),
			{ t: 0 },
		);
		await c.refresh();
		expect(c.view()).toMatchObject({ source: "snapshot", status: "ok", version: 9 });
	});

	test("a snapshot older than the loaded one never downgrades the registry (F-5)", async () => {
		let current: SubjectRegistrySnapshot = snapshot;
		const c = cache(async () => current, { t: 0 });
		await c.refresh();
		current = { version: 3, entries: FABRIC_SUBJECTS };
		await c.refresh();
		const view = c.view();
		expect(view.version).toBe(7);
		expect(isRegisteredSubject("fabric.ops.flag.flipped", view.entries)).toBe(true);
	});

	test("a non-positive ttl is refused", () => {
		expect(() => new SubjectRegistryCache({ load: async () => snapshot, ttlMs: 0 })).toThrow(RangeError);
	});
});
