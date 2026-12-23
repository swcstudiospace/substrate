/**
 * Capability-aware routing (F6, SPE-51534) at the service seam: the mode gates the tool, and the claim check is off / advisory / enforce.
 * No network: the claim check is a pure function of the order's evidence and the operator-declared registry.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const REGISTRY = JSON.stringify({ omp: { capabilities: ["shell", "browser"] }, muse: { capabilities: ["shell"] } });
function service(env: Record<string, string>) {
	return new Substrate(loadConfig(env), { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
}
const needs = { requires: ["shell", "browser"] };

describe("capability_route", () => {
	test("off answers capability-routing-disabled; on ranks, and a malformed requirement is refused", () => {
		expect(service({}).capabilityRoute({ requires: ["shell"] })).toMatchObject({ status: 503, body: { error: "capability-routing-disabled" } });
		const on = service({ SUBSTRATE_CAPABILITY_ROUTING: "advisory", SUBSTRATE_CAPABILITY_REGISTRY: REGISTRY });
		expect(on.capabilityRoute({ requires: ["shell", "browser"] })).toMatchObject({ status: 200, body: { eligible: ["omp"], partial: [{ surface: "muse", missing: ["browser"] }] } });
		expect(on.capabilityRoute({ requires: ["Bad"] }).status).toBe(400);
	});
	test("a malformed registry refuses the boot", () => {
		expect(() => service({ SUBSTRATE_CAPABILITY_REGISTRY: "{" })).toThrow(/SUBSTRATE_CAPABILITY_REGISTRY/);
	});
});

describe("claim check", () => {
	test("off never checks, even for a surface that lacks the capability", () => {
		expect(service({ SUBSTRATE_CAPABILITY_REGISTRY: REGISTRY }).capabilityClaimCheck("muse", needs)).toEqual({});
	});
	test("advisory lets the claim proceed and names what is missing and who is eligible", () => {
		const reply = service({ SUBSTRATE_CAPABILITY_ROUTING: "advisory", SUBSTRATE_CAPABILITY_REGISTRY: REGISTRY }).capabilityClaimCheck("muse", needs);
		expect(reply.refusal).toBeUndefined();
		expect(reply.advisory).toMatchObject({ missing: ["browser"], eligible: ["omp"] });
	});
	test("enforce refuses a claimant lacking a capability, including an undeclared or anonymous one, and lets a capable one through", () => {
		const enforce = service({ SUBSTRATE_CAPABILITY_ROUTING: "enforce", SUBSTRATE_CAPABILITY_REGISTRY: REGISTRY });
		expect(enforce.capabilityClaimCheck("muse", needs).refusal).toMatchObject({ error: "capability-mismatch", missing: ["browser"], eligible: ["omp"] });
		expect(enforce.capabilityClaimCheck("cursor", needs).refusal).toMatchObject({ missing: ["browser", "shell"] });
		expect(enforce.capabilityClaimCheck(null, needs).refusal).toBeDefined();
		expect(enforce.capabilityClaimCheck("omp", needs)).toEqual({});
	});
	test("an order with no requirements is never gated; a malformed one is refused under enforce, even for a capable claimant", () => {
		const enforce = service({ SUBSTRATE_CAPABILITY_ROUTING: "enforce", SUBSTRATE_CAPABILITY_REGISTRY: REGISTRY });
		expect(enforce.capabilityClaimCheck("cursor", undefined)).toEqual({});
		expect(enforce.capabilityClaimCheck("cursor", {})).toEqual({});
		for (const requires of ["shell", Array.from({ length: 21 }, (_, i) => `cap${i}`), ["Shell"]]) {
			expect(enforce.capabilityClaimCheck("omp", { requires }).refusal).toMatchObject({ error: "capability-requires-invalid" });
		}
		enforce.capabilityClaimCheck("muse", needs);
		expect(enforce.capabilityRoute({}).body).toMatchObject({ claim_checks: { refused: { omp: 3, muse: 1 }, ungated_malformed: 0 } });
	});
	test("under advisory a malformed requires is not gated, is named in the reply, and counts only once the claim is taken", () => {
		const advisory = service({ SUBSTRATE_CAPABILITY_ROUTING: "advisory", SUBSTRATE_CAPABILITY_REGISTRY: REGISTRY });
		const malformed = advisory.capabilityClaimCheck("cursor", { requires: "shell" });
		expect(malformed.refusal).toBeUndefined();
		expect(malformed.ungated).toBe(true);
		expect(malformed.advisory).toMatchObject({ error: "capability-requires-invalid" });
		expect(advisory.capabilityRoute({}).body).toMatchObject({ claim_checks: { refused: {}, ungated_malformed: 0 } });
		advisory.countCapabilityUngatedClaim();
		expect(advisory.capabilityRoute({}).body).toMatchObject({ claim_checks: { refused: {}, ungated_malformed: 1 } });
	});
});
