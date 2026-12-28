import { describe, expect, test } from "bun:test";
import { CONSUMER_REGISTER_ACTION, CONSUMER_RETIRE_ACTION, consumersFromEnv, foldConsumers, isUnchanged, parseRegister, withOrphans, type RegistryRow } from "./consumer-registry.ts";

const KINDS = ["note", "warning", "commit"];
const reg = (surface: string, ts: string, payload: Record<string, unknown>): RegistryRow => ({ surface, ts, payload: { action: CONSUMER_REGISTER_ACTION, name: "indexer", programme: "search", purpose: "indexes notes for search", kinds: [], ...payload } });
const retire = (surface: string, ts: string, name = "indexer"): RegistryRow => ({ surface, ts, payload: { action: CONSUMER_RETIRE_ACTION, name } });

describe("parseRegister", () => {
	test("a good registration is normalised, redacted and capped; kinds are deduplicated and sorted", () => {
		const secret = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2)}`;
		const parsed = parseRegister({ name: "indexer", programme: "search", purpose: `indexes notes, token ${secret} ${"x".repeat(400)}`, kinds: ["warning", "note", "note"] }, KINDS);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.value.purpose).not.toContain(secret);
		expect(parsed.value.purpose.length).toBeLessThanOrEqual(240);
		expect(parsed.value.kinds).toEqual(["note", "warning"]);
	});

	test("a bad name or programme, a missing or thin purpose and an unknown kind are refused", () => {
		const ok = { name: "indexer", programme: "search", purpose: "indexes notes for search" };
		expect(parseRegister({ ...ok, name: "Bad Name" }, KINDS).ok).toBe(false);
		expect(parseRegister({ ...ok, programme: "" }, KINDS).ok).toBe(false);
		expect(parseRegister({ ...ok, purpose: "short" }, KINDS).ok).toBe(false);
		expect(parseRegister({ ...ok, purpose: undefined }, KINDS).ok).toBe(false);
		expect(parseRegister({ ...ok, kinds: ["nope"] }, KINDS).ok).toBe(false);
		expect(parseRegister({ ...ok, kinds: "note" }, KINDS).ok).toBe(false);
	});

	test("on for 1/true/yes/on, off otherwise", () => {
		for (const spelling of ["on", "1", "true", " YES "]) expect(consumersFromEnv(spelling)).toBe(true);
		for (const other of [undefined, "", "off", "0", "onn", "enabled", "2"]) expect(consumersFromEnv(other)).toBe(false);
	});
});

describe("foldConsumers", () => {
	test("the same name under two surfaces is two consumers; a later register updates and keeps the first registration time", () => {
		const consumers = foldConsumers([reg("omp", "2026-12-20T00:00:01.000Z", {}), reg("muse", "2026-12-20T00:00:02.000Z", {}), reg("omp", "2026-12-20T00:00:03.000Z", { purpose: "indexes notes and warnings" })]);
		expect(consumers).toHaveLength(2);
		const omp = consumers.find((consumer) => consumer.surface === "omp");
		expect(omp).toMatchObject({ purpose: "indexes notes and warnings", registered_at: "2026-12-20T00:00:01.000Z", retired_at: null });
	});

	test("a retire marks the consumer, a later register revives it, and a retire for a stranger is ignored", () => {
		const retired = foldConsumers([reg("omp", "2026-12-20T00:00:01.000Z", {}), retire("omp", "2026-12-20T00:00:02.000Z")]);
		expect(retired[0]?.retired_at).toBe("2026-12-20T00:00:02.000Z");
		expect(foldConsumers([reg("omp", "2026-12-20T00:00:01.000Z", {}), retire("omp", "2026-12-20T00:00:02.000Z"), reg("omp", "2026-12-20T00:00:03.000Z", {})])[0]?.retired_at).toBeNull();
		expect(foldConsumers([retire("omp", "2026-12-20T00:00:01.000Z")])).toEqual([]);
	});

	test("malformed rows are skipped without throwing", () => {
		const rows: RegistryRow[] = [{ surface: "omp", ts: "t", payload: { action: CONSUMER_REGISTER_ACTION } }, { surface: "omp", ts: "t", payload: { action: "other", name: "x" } }, reg("omp", "2026-12-20T00:00:01.000Z", {})];
		expect(foldConsumers(rows)).toHaveLength(1);
	});

	test("unchanged detection and orphan marking", () => {
		const [held] = foldConsumers([reg("omp", "2026-12-20T00:00:01.000Z", {})]);
		expect(isUnchanged(held, { name: "indexer", programme: "search", purpose: "indexes notes for search", kinds: [] })).toBe(true);
		expect(isUnchanged(held, { name: "indexer", programme: "other", purpose: "indexes notes for search", kinds: [] })).toBe(false);
		expect(isUnchanged(undefined, { name: "indexer", programme: "search", purpose: "indexes notes for search", kinds: [] })).toBe(false);
		expect(withOrphans(held === undefined ? [] : [held], (programme) => programme === "search")[0]?.programme_registered).toBe(true);
		expect(withOrphans(held === undefined ? [] : [held], () => false)[0]?.programme_registered).toBe(false);
	});
});
