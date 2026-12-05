/**
 * `token-inventory` (Program II T9): the completeness check fails when a
 * token in force is unregistered; the rotation drill fixture proves the
 * dual-accept window has no auth gap; `tokenForSurface` refuses a surface
 * that is not in `SURFACES`. Names and paths only — no fixture value is a
 * real token.
 */
import { describe, expect, test } from "bun:test";
import {
	acceptedRefs,
	assertInventoryComplete,
	DEFAULT_DUAL_ACCEPT_WINDOW_MS,
	hasAuthGap,
	inventoryCompleteness,
	isAdmittedSurface,
	isTokenAccepted,
	planRotation,
	ROTATION_STEPS,
	rotationNotePayload,
	staleTokens,
	TOKEN_CLASSES,
	TOKEN_INVENTORY,
	TOKEN_INVENTORY_JSON,
	TOKEN_INVENTORY_VERSION,
	tokenAgeDays,
	tokenForSurface,
	UnadmittedSurfaceError,
	UnregisteredTokensError,
	windowForPlan,
} from "./token-inventory.ts";
import { SURFACES } from "./types.ts";

const NOW = 1_800_000_000_000;
const OLD_REF = "token-ref/old";
const NEW_REF = "token-ref/new";

describe("TOKEN_INVENTORY", () => {
	test("covers every surface exactly once, derived from SURFACES", () => {
		const surfaceRows = TOKEN_INVENTORY.filter((entry) => entry.tokenClass === "surface");
		expect(surfaceRows.map((entry) => entry.scope)).toEqual([...SURFACES]);
		for (const surface of SURFACES) {
			expect(tokenForSurface(surface).location).toBe("SUBSTRATE_TOKEN_" + surface.toUpperCase().replace(/-/g, "_"));
		}
	});

	test("names every token class the fabric holds", () => {
		const classes = new Set(TOKEN_INVENTORY.map((entry) => entry.tokenClass));
		expect([...classes].sort()).toEqual([...TOKEN_CLASSES].sort());
		expect(TOKEN_CLASSES).toEqual(["surface", "collector", "projector", "gateway"]);
	});

	test("the JSON form audits presence, never values", () => {
		const parsed = JSON.parse(TOKEN_INVENTORY_JSON) as unknown[];
		expect(parsed).toEqual([...TOKEN_INVENTORY]);
		expect(TOKEN_INVENTORY_JSON).not.toContain("SUBSTRATE_TOKEN_HERMES=");
		for (const entry of TOKEN_INVENTORY) {
			expect(Object.keys(entry).sort()).toEqual(["holder", "issuedAtMs", "location", "name", "scope", "tokenClass"]);
		}
	});
});

describe("inventoryCompleteness", () => {
	test("passes when every token in force is registered", () => {
		const result = inventoryCompleteness(TOKEN_INVENTORY, {
			SUBSTRATE_TOKEN_HERMES: "present",
			SUBSTRATE_TOKEN_SUBSTRATE: "present",
			SUBSTRATE_OPERATOR_TOKENS: "present",
		});
		expect(result).toEqual({ version: TOKEN_INVENTORY_VERSION, ok: true, unregistered: [] });
	});

	test("a token in force but unregistered fails the completeness check", () => {
		const result = inventoryCompleteness(TOKEN_INVENTORY, {
			SUBSTRATE_TOKEN_HERMES: "present",
			SUBSTRATE_TOKEN_DESK_GATEWAY: "present",
			SUBSTRATE_TOKEN_PLANTED: "present",
		});
		expect(result.ok).toBe(false);
		expect(result.unregistered).toEqual(["SUBSTRATE_TOKEN_DESK_GATEWAY", "SUBSTRATE_TOKEN_PLANTED"]);
	});

	test("assertInventoryComplete throws typed with the unregistered names only", () => {
		let thrown: unknown = null;
		try {
			assertInventoryComplete(TOKEN_INVENTORY, ["SUBSTRATE_TOKEN_DESK_GATEWAY"]);
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBeInstanceOf(UnregisteredTokensError);
		expect((thrown as UnregisteredTokensError).unregistered).toEqual(["SUBSTRATE_TOKEN_DESK_GATEWAY"]);
	});

	test("file-held tokens check by location path as well as by name", () => {
		const byPath = inventoryCompleteness(TOKEN_INVENTORY, ["/etc/substrate/tokens"]);
		expect(byPath.ok).toBe(true);
	});
});

describe("tokenForSurface", () => {
	test("returns the registry row for an admitted surface", () => {
		const row = tokenForSurface("substrate");
		expect(row.name).toBe("SUBSTRATE_TOKEN_SUBSTRATE");
		expect(row.tokenClass).toBe("surface");
		expect(row.scope).toBe("substrate");
	});

	test("refuses typed for a surface that is not in SURFACES", () => {
		expect(isAdmittedSurface("desk-gateway")).toBe(false);
		let thrown: unknown = null;
		try {
			tokenForSurface("desk-gateway");
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBeInstanceOf(UnadmittedSurfaceError);
		expect((thrown as UnadmittedSurfaceError).surface).toBe("desk-gateway");
		expect((thrown as Error).message).toContain("check:phase-close");
	});
});

describe("planRotation", () => {
	test("emits issue-new, dual-accept, revoke-old with one window", () => {
		const plan = planRotation("surface", { nowMs: NOW, reason: "drill" });
		expect(plan.map((step) => step.step)).toEqual([...ROTATION_STEPS]);
		for (const step of plan) {
			expect(step.tokenClass).toBe("surface");
			expect(step.windowStartMs).toBe(NOW);
			expect(step.windowEndMs).toBe(NOW + DEFAULT_DUAL_ACCEPT_WINDOW_MS);
			expect(step.audit.surface).toBe("substrate");
			expect(step.audit.tool).toBe("token_rotate");
			expect(step.audit.mode).toBe("fail-closed");
		}
	});

	test("shapes a ledger note payload with names and times only", () => {
		const plan = planRotation("gateway", { nowMs: NOW, reason: "drill" });
		const dual = plan[1];
		expect(dual).toBeDefined();
		const payload = rotationNotePayload(dual as (typeof plan)[number]);
		expect(payload).toEqual({
			action: "token.rotate",
			token_class: "gateway",
			step: "dual-accept",
			window_start_ms: NOW,
			window_end_ms: NOW + DEFAULT_DUAL_ACCEPT_WINDOW_MS,
			registry_version: TOKEN_INVENTORY_VERSION,
		});
	});
});

describe("rotation drill: no auth gap across the dual-accept window", () => {
	const plan = planRotation("surface", { nowMs: NOW, reason: "drill" });
	const window = windowForPlan(plan, OLD_REF, NEW_REF);

	test("before the window only the old ref is accepted", () => {
		expect(acceptedRefs(window, NOW - 1)).toEqual([OLD_REF]);
		expect(isTokenAccepted(window, NEW_REF, NOW - 1)).toBe(false);
	});

	test("inside the window both refs are accepted", () => {
		expect(acceptedRefs(window, NOW)).toEqual([OLD_REF, NEW_REF]);
		expect(isTokenAccepted(window, OLD_REF, NOW)).toBe(true);
		expect(isTokenAccepted(window, NEW_REF, NOW)).toBe(true);
		expect(acceptedRefs(window, NOW + 3_600_000)).toEqual([OLD_REF, NEW_REF]);
	});

	test("at or after the window end only the new ref is accepted; the old is refused", () => {
		const end = NOW + DEFAULT_DUAL_ACCEPT_WINDOW_MS;
		expect(acceptedRefs(window, end)).toEqual([NEW_REF]);
		expect(isTokenAccepted(window, OLD_REF, end)).toBe(false);
		expect(isTokenAccepted(window, NEW_REF, end)).toBe(true);
		expect(isTokenAccepted(window, OLD_REF, end + 1)).toBe(false);
	});

	test("no auth gap at any sampled instant", () => {
		const samples = [NOW - 1, NOW, NOW + 1, NOW + DEFAULT_DUAL_ACCEPT_WINDOW_MS - 1, NOW + DEFAULT_DUAL_ACCEPT_WINDOW_MS, NOW + DEFAULT_DUAL_ACCEPT_WINDOW_MS + 1];
		for (const instant of samples) {
			expect(hasAuthGap(window, instant)).toBe(false);
		}
	});
});

describe("age and freshness", () => {
	test("unknown age reads as null and fails the freshness check", () => {
		const entry = tokenForSurface("omp");
		expect(tokenAgeDays(entry, NOW)).toBeNull();
		expect(staleTokens([entry], NOW, 90)).toEqual([entry]);
	});

	test("records whole days for an entry with an issue time", () => {
		const entry = { ...tokenForSurface("omp"), issuedAtMs: NOW };
		expect(tokenAgeDays(entry, NOW)).toBe(0);
		expect(tokenAgeDays(entry, NOW + 86_400_000)).toBe(1);
		expect(tokenAgeDays(entry, NOW + 30 * 86_400_000)).toBe(30);
		expect(staleTokens([entry], NOW + 30 * 86_400_000, 90)).toEqual([]);
		expect(staleTokens([entry], NOW + 91 * 86_400_000, 90)).toEqual([entry]);
	});
});
