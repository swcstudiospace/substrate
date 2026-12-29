import { describe, expect, test } from "bun:test";
import { bucketStep, type BucketState } from "../../../admission.ts";
import { DEFAULT_GRANTS, grantFor } from "../../../memory-policy.ts";
import { BUDGET, ELEVATION, elevationAllows, GRANT, leaseGrants } from "./grants.ts";
import { HOUR, MINUTE, OMP, OPERATOR, OPERATOR_B, ok, world, type World } from "./testkit.ts";

async function elevate(w: World) {
	const made = ok(await w.h.create(OMP, ELEVATION, { operations: ["memory_forget"], reason: "cleanup", minutes: 30 }));
	ok(await w.h.act(OPERATOR, ELEVATION, made.key, "approve"));
	return made;
}

describe("CF-IDENTITY-07 operator elevation", () => {
	test("Given an active grant for one operation, when the surface calls another operator operation, then it is refused.", async () => {
		const w = world();
		await elevate(w);
		expect(await elevationAllows(w.context, "omp", "memory_forget")).toBe(true);
		expect(await elevationAllows(w.context, "omp", "session_rollback")).toBe(false);
		expect(w.actions()).toContain("identity.elevation.used");
	});

	test("Given the grant expired between request and dispatch, when the call runs, then it is refused.", async () => {
		const w = world();
		await elevate(w);
		w.advance(31 * MINUTE);
		expect(await elevationAllows(w.context, "omp", "memory_forget")).toBe(false);
	});

	test("Given the requester is the only operator, when it approves itself, then it is refused.", async () => {
		const w = world();
		const made = ok(await w.h.create(OPERATOR, ELEVATION, { operations: ["memory_forget"], reason: "cleanup", minutes: 30 }));
		const outcome = await w.h.act(OPERATOR, ELEVATION, made.key, "approve");
		expect(outcome.ok === false && outcome.code).toBe("dataplane.forbidden");
	});
});

describe("CF-IDENTITY-08 write leases", () => {
	const lease = async (w: World) => {
		const made = ok(await w.h.create(OMP, GRANT, { surfaces: ["omp"], scopes: ["repo"], kinds: ["handoff"], expiresAt: new Date(w.now().getTime() + HOUR).toISOString(), reason: "migration" }));
		ok(await w.h.act(OPERATOR, GRANT, made.key, "approve"));
		return made;
	};
	const decide = async (w: World) => grantFor("omp", { class: "repo", id: "owner/name", canonical: "repo:owner/name" }, "handoff", [...DEFAULT_GRANTS, ...(await leaseGrants(w.context))]);

	test("Given an active lease, when the grantee writes in that scope, then the write is allowed and the decision quotes the lease.", async () => {
		const w = world();
		expect(await decide(w)).toBeNull();
		const made = await lease(w);
		expect((await decide(w))?.name).toBe(`lease:${made.key}`);
	});

	test("Given the lease expired, when the same write is retried, then it is refused.", async () => {
		const w = world();
		await lease(w);
		w.advance(2 * HOUR);
		expect(await decide(w)).toBeNull();
	});

	test("a lease with an unknown scope is rejected", async () => {
		const w = world();
		const made = ok(await w.h.create(OMP, GRANT, { surfaces: ["omp"], scopes: ["universe"], kinds: ["fact"], expiresAt: new Date(w.now().getTime() + HOUR).toISOString(), reason: "x" }));
		expect((await w.h.features.get(GRANT, made.key))?.state).toBe("rejected");
	});
});

describe("CF-IDENTITY-13 admission override", () => {
	const configured = { rps: 1, burst: 2 };
	const config = () => ({ ...world().config.admission, classes: { read: configured, write: configured, coordination: configured } });

	async function raise(w: World) {
		const made = ok(await w.h.create(OMP, BUDGET, { klass: "write", rps: 5, burst: 10, minutes: 10, reason: "backfill" }));
		ok(await w.h.act(OPERATOR, BUDGET, made.key, "approve"));
		return made;
	}
	/** One burst of `calls` against the limit in force, as admission applies it. */
	async function burst(w: World, calls: number): Promise<number> {
		let state: BucketState | null = null;
		let admitted = 0;
		for (let call = 0; call < calls; call += 1) {
			const raised = await w.identity.budgets.limitFor(w.context, "omp", "write");
			const step = bucketStep(state, raised ?? configured, w.now().getTime(), 1);
			state = step.state;
			if (step.allowed) admitted += 1;
			if (raised !== null) w.identity.budgets.decided(raised.overrideId, step.allowed);
		}
		return admitted;
	}

	test("Given an active override, when the surface bursts, then it is admitted up to the override and the effect is counted.", async () => {
		const w = world({}, { admission: config() });
		const made = await raise(w);
		expect(await burst(w, 15)).toBe(10);
		expect(ok(await w.h.act(OPERATOR_B, BUDGET, made.key, "revoke")).data).toMatchObject({ admitted: 10, limited: 5 });
	});

	test("Given the override expires mid-burst, when the next call arrives, then the configured limit applies without a restart.", async () => {
		const w = world({}, { admission: config() });
		await raise(w);
		expect(await w.identity.budgets.limitFor(w.context, "omp", "write")).not.toBeNull();
		w.advance(11 * MINUTE);
		expect(await w.identity.budgets.limitFor(w.context, "omp", "write")).toBeNull();
		expect(await burst(w, 5)).toBe(2);
	});

	test("an override above the maximum is denied", async () => {
		const w = world({}, { admission: config() });
		const made = ok(await w.h.create(OMP, BUDGET, { klass: "write", rps: 500, burst: 10, minutes: 10, reason: "x" }));
		expect((await w.h.features.get(BUDGET, made.key))?.state).toBe("denied");
	});
});
