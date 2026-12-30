import { describe, expect, test } from "bun:test";
import { Admission } from "../../admission.ts";
import { loadConfig } from "../../config.ts";
import { redact, setExtraRedaction } from "../../redact.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { ELEVATION } from "../features/identity/grants.ts";
import { OMP, OPERATOR, ok, TOKENS, world, type World } from "../features/identity/testkit.ts";
import { clientAddress, elevated, identityAuditSink, scrubEvent } from "./identity.ts";

const engineOf = (w: World, runs = true): FeatureEngine => ({ runs: () => runs, serverContext: () => w.context }) as unknown as FeatureEngine;

describe("identity at the server's doors", () => {
	test("a batch is raised to operator only when every call in it is elevated, and never while the surface is off", async () => {
		const w = world();
		const made = ok(await w.h.create(OMP, ELEVATION, { operations: ["memory_forget_commit"], reason: "cleanup", minutes: 30 }));
		ok(await w.h.act(OPERATOR, ELEVATION, made.key, "approve"));
		expect(await elevated(engineOf(w), "omp", ["memory_forget_commit"])).toBe(true);
		expect(await elevated(engineOf(w), "omp", ["memory_forget_commit", "docs_ingest"])).toBe(false);
		expect(await elevated(engineOf(w), "omp", [])).toBe(false);
		expect(await elevated(engineOf(w, false), "omp", ["memory_forget_commit"])).toBe(false);
	});

	test("a configured bearer is removed from an event's summary and nested payload before storage", async () => {
		const w = world();
		const stored = await scrubEvent(w.context, { surface: "omp", kind: "note", summary: `used ${TOKENS.codex}`, payload: { deep: { list: [TOKENS.codex] } } });
		expect(JSON.stringify(stored)).not.toContain(TOKENS.codex);
	});

	test("a live budget override replaces the configured limit and its decisions are counted; a failing lookup does not", async () => {
		const settings = { ...loadConfig({}).admission, mode: "enforce" as const };
		const limits: string[][] = [];
		const decided: [string, boolean][] = [];
		const script = async (_source: string, _keys: readonly string[], args: readonly string[]) => {
			limits.push(args.slice(0, 2));
			return { ok: true as const, value: [1, 5, 0] };
		};
		await new Admission(settings, { script, override: async () => ({ rps: 77, burst: 99, overrideId: "o1" }), decided: (id, allowed) => decided.push([id, allowed]) }).admit({ surface: "omp", klass: "read", cost: 1 });
		await new Admission(settings, { script, override: async () => Promise.reject(new Error("down")) }).admit({ surface: "omp", klass: "read", cost: 1 });
		expect(limits[0]).toEqual(["77", "99"]);
		expect(limits[1]).not.toEqual(["77", "99"]);
		expect(decided).toEqual([["o1", true]]);
	});

	test("an exposure is owned by the authenticated writer, not the surface the event claims", async () => {
		const w = world();
		await scrubEvent(w.context, { surface: "codex", kind: "note", summary: `used ${TOKENS.omp}`, payload: { substrate_writer: "omp" } });
		expect(await w.h.features.list("CF-IDENTITY-14", { keyPrefix: "exp:" })).toMatchObject([{ data: { writer: "omp" } }]);
	});

	test("a forwarded address is believed only from a local or private peer", () => {
		const request = (remoteAddress: string) => ({ headers: { "x-forwarded-for": "198.51.100.7" }, socket: { remoteAddress } }) as unknown as Parameters<typeof clientAddress>[0];
		expect(clientAddress(request("203.0.113.5"))).toBe("203.0.113.5");
		expect(clientAddress(request("127.0.0.1"))).toBe("198.51.100.7");
		expect(clientAddress(request("::ffff:172.18.0.1"))).toBe("198.51.100.7");
	});

	test("an audit trail that does not verify is unknown, not empty", async () => {
		const audit = { append: async () => ({ written: true }), scan: async () => ({ verdict: { ok: false }, records: [] }) } as unknown as Parameters<typeof identityAuditSink>[0];
		await expect(identityAuditSink(audit).present(["marker"])).rejects.toThrow("does not verify");
	});

	test("the runtime redaction pass runs after the built-in rules", () => {
		setExtraRedaction((text) => text.replaceAll("zz-internal-42", "[RULE]"));
		try {
			expect(redact("id zz-internal-42")).toBe("id [RULE]");
		} finally {
			setExtraRedaction(null);
		}
		expect(redact("id zz-internal-42")).toBe("id zz-internal-42");
	});
});
