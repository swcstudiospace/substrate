import type { SubstrateConfig } from "../config.ts";
import { claimVerdict, requirementsOf, routeFor } from "../capability-routing.ts";
import type { Surface } from "../types.ts";

/** F6 (SPE-51534): the advisory capability router and its claim check, over the operator-declared registry. */
export class CapabilityRouter {
	/** F6 (SPE-51534): in-process claim-check counts, reported by `capability_route`: enforced refusals by surface (a malformed `requires` included), and claims an order's malformed `requires` left ungated in advisory mode. */
	private readonly capabilityRefusals = new Map<string, number>();
	private capabilityUngatedClaims = 0;

	private readonly settings: () => SubstrateConfig["capabilityRouting"];

	constructor(settings: () => SubstrateConfig["capabilityRouting"]) {
		this.settings = settings;
	}

	/** `capability_route` (F6, SPE-51534): ranks surfaces for a set of required capability tokens from the operator-declared registry. Advisory: it changes nothing. */
	route(input: { requires?: unknown }): { status: number; body: Record<string, unknown> } {
		const settings = this.settings();
		if (settings.mode === "off") return { status: 503, body: { ok: false, error: "capability-routing-disabled", problem: "capability routing is off: set SUBSTRATE_CAPABILITY_ROUTING=advisory or enforce" } };
		const requires = requirementsOf({ requires: input.requires ?? [] });
		if (!requires.ok) return { status: 400, body: { ok: false, error: "capability-invalid", problem: requires.problem } };
		return {
			status: 200,
			body: {
				ok: true,
				mode: settings.mode,
				...routeFor(settings.registry, requires.value),
				claim_checks: { refused: Object.fromEntries(this.capabilityRefusals), ungated_malformed: this.capabilityUngatedClaims },
				notice: "Profiles are operator-declared, not surface-reported; an undeclared surface is unknown, not incapable.",
			},
		};
	}

	/**
	 * The capability check for one work-order claim, from the order's `trigger_evidence.requires`. Off: no check. Advisory: the claim proceeds and
	 * the reply names what the claimant lacks. Enforce: a claimant lacking a required capability (an undeclared surface lacks them all) is refused
	 * before the claim is taken, counted by surface. An order whose `requires` is malformed fails closed under enforce: `requires` is set by whoever
	 * opens the order, so leaving it ungated would let any opener bypass enforcement; the claim is refused with `capability-requires-invalid`, counted
	 * by surface and logged to stderr. Under advisory it is not gated, but it is never silent: logged, named in the reply's advisory, and marked
	 * `ungated` so the caller counts it with `countUngatedClaim` once the claim is actually taken.
	 */
	claimCheck(surface: Surface | null, evidence: Record<string, unknown> | undefined): { refusal?: Record<string, unknown>; advisory?: Record<string, unknown>; ungated?: true } {
		const settings = this.settings();
		if (settings.mode === "off") return {};
		const requires = requirementsOf(evidence);
		if (!requires.ok) {
			process.stderr.write(`[substrate] capability ${settings.mode}: work-order claim by ${surface ?? "anonymous"} ${settings.mode === "enforce" ? "refused" : "not gated"}: ${requires.problem}\n`);
			if (settings.mode === "enforce") {
				this.countRefusal(surface);
				return { refusal: { error: "capability-requires-invalid", message: "this order's requires is malformed, so no surface can be shown to hold it; reopen the order with valid capability tokens", problem: requires.problem } };
			}
			return { advisory: { error: "capability-requires-invalid", problem: requires.problem, note: "the order's requires is malformed, so the claim is not capability-checked" }, ungated: true };
		}
		if (requires.value.length === 0) return {};
		const verdict = claimVerdict(settings.registry, surface, requires.value);
		if (verdict.ok) return {};
		const detail = { requires: requires.value, missing: verdict.missing, eligible: routeFor(settings.registry, requires.value).eligible };
		if (settings.mode === "advisory") return { advisory: { ...detail, note: "the claimant's declared capabilities do not cover this order; claim proceeds in advisory mode" } };
		this.countRefusal(surface);
		return { refusal: { error: "capability-mismatch", message: "this order needs capabilities the claimant's declared profile lacks; claim it from an eligible surface", ...detail } };
	}

	/** Counts one claim a malformed `requires` left ungated under advisory; called only after the queue took the claim, so a failed claim is not counted. */
	countUngatedClaim(): void {
		this.capabilityUngatedClaims += 1;
	}

	private countRefusal(surface: Surface | null): void {
		const key = surface ?? "anonymous";
		this.capabilityRefusals.set(key, (this.capabilityRefusals.get(key) ?? 0) + 1);
	}
}
