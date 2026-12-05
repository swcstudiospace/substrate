/**
 * The cross-anchor verifier (S2, Program II T2): a consistent pair decides
 * `consistent`; an inconsistent pair names its failure (gap, identity
 * mismatch, window non-overlap); a malformed root is a verdict, never a
 * throw. No network, no ledger, no clock — every root is a constant and
 * every window a fixture.
 */
import { describe, expect, test } from "bun:test";
import { verifyRealmJoin, type RealmJoinInput, type RealmSessionAnchor, type RealmSubstrateHour } from "./realm-join.ts";

const ROOT_A = "a".repeat(64);
const ROOT_B = "b".repeat(64);
const ROOT_C = "c".repeat(64);
const ROOT_D = "d".repeat(64);

function substrate(): RealmSubstrateHour[] {
	return [
		{ period_start: "2026-09-30T00:00:00.000Z", period_end: "2026-09-30T01:00:00.000Z", root: ROOT_A },
		{ period_start: "2026-09-30T01:00:00.000Z", period_end: "2026-09-30T02:00:00.000Z", root: ROOT_B },
	];
}

function realmSession(overrides: Partial<RealmSessionAnchor> = {}): RealmSessionAnchor {
	return {
		session_id: "sess-1",
		root: ROOT_C,
		window_start: "2026-09-30T00:30:00.000Z",
		window_end: "2026-09-30T01:30:00.000Z",
		...overrides,
	};
}

function input(overrides: Partial<RealmJoinInput> = {}): RealmJoinInput {
	return {
		graph_id: "ut-abc123-deadbeef",
		substrate: substrate(),
		realm: [realmSession()],
		sandboxSessionIds: ["sess-1"],
		...overrides,
	};
}

describe("verifyRealmJoin — a consistent pair", () => {
	test("overlapping coverage, matching identity and no gaps decides consistent", () => {
		const result = verifyRealmJoin(input());

		expect(result.status).toBe("consistent");
		expect(result.sandbox_session_ids).toEqual(["sess-1"]);
		expect(result.realm_roots).toEqual([ROOT_C]);
		expect(result.substrate_roots).toEqual([ROOT_A, ROOT_B]);
		expect(result.sessions[0]?.covered).toBe(true);
	});

	test("the explicit session list alone decides consistent when the loop record is absent", () => {
		const base = input();
		const result = verifyRealmJoin({ graph_id: base.graph_id, substrate: base.substrate, realm: base.realm });

		expect(result.status).toBe("consistent");
		expect(result.sandbox_session_ids).toEqual(["sess-1"]);
	});

	test("an R1 anchor-record-v2 graph id that names this graph still decides consistent", () => {
		const result = verifyRealmJoin(input({ realm: [realmSession({ graph_id: "ut-abc123-deadbeef" })] }));

		expect(result.status).toBe("consistent");
	});
});

describe("verifyRealmJoin — an inconsistent pair names its failure", () => {
	test("a sandbox session with no published Realm root decides identity-mismatch", () => {
		const result = verifyRealmJoin(input({ sandboxSessionIds: ["sess-1", "sess-2"] }));

		expect(result.status).toBe("identity-mismatch");
		expect(result.reason).toContain("sess-2");
		expect(result.status).not.toBe("consistent");
	});

	test("an R1 anchor-record-v2 graph id naming another graph decides identity-mismatch", () => {
		const result = verifyRealmJoin(input({ realm: [realmSession({ graph_id: "ut-other-graph" })] }));

		expect(result.status).toBe("identity-mismatch");
		expect(result.reason).toContain("ut-other-graph");
	});

	test("a Realm window overlapping no Substrate hour decides window-non-overlap", () => {
		const result = verifyRealmJoin(
			input({
				realm: [
					realmSession({
						root: ROOT_D,
						window_start: "2026-09-30T10:00:00.000Z",
						window_end: "2026-09-30T11:00:00.000Z",
					}),
				],
			}),
		);

		expect(result.status).toBe("window-non-overlap");
		expect(result.reason).toContain("sess-1");
	});
});

describe("verifyRealmJoin — a window gap is a gap, never a pass", () => {
	test("a Substrate gap inside the Realm window decides gap", () => {
		const result = verifyRealmJoin(
			input({
				substrate: [
					{ period_start: "2026-09-30T00:00:00.000Z", period_end: "2026-09-30T01:00:00.000Z", root: ROOT_A },
					{ period_start: "2026-09-30T02:00:00.000Z", period_end: "2026-09-30T03:00:00.000Z", root: ROOT_B },
				],
				realm: [
					realmSession({
						window_start: "2026-09-30T00:30:00.000Z",
						window_end: "2026-09-30T02:30:00.000Z",
					}),
				],
			}),
		);

		expect(result.status).toBe("gap");
		expect(result.reason).toContain("not fully covered");
		expect(result.status).not.toBe("consistent");
	});

	test("an overlapping hour with no root decides gap", () => {
		const result = verifyRealmJoin(
			input({
				substrate: [
					{ period_start: "2026-09-30T00:00:00.000Z", period_end: "2026-09-30T01:00:00.000Z", root: null },
					{ period_start: "2026-09-30T01:00:00.000Z", period_end: "2026-09-30T02:00:00.000Z", root: ROOT_B },
				],
			}),
		);

		expect(result.status).toBe("gap");
		expect(result.reason).toContain("has no root");
	});
});

describe("verifyRealmJoin — malformed evidence never throws", () => {
	test("a malformed Realm root decides malformed-root", () => {
		const result = verifyRealmJoin(input({ realm: [realmSession({ root: "not-a-root" })] }));

		expect(result.status).toBe("malformed-root");
		expect(result.status).not.toBe("consistent");
	});

	test("a malformed Substrate root decides malformed-root", () => {
		const result = verifyRealmJoin(
			input({
				substrate: [
					{ period_start: "2026-09-30T00:00:00.000Z", period_end: "2026-09-30T01:00:00.000Z", root: "xyz" },
					{ period_start: "2026-09-30T01:00:00.000Z", period_end: "2026-09-30T02:00:00.000Z", root: ROOT_B },
				],
			}),
		);

		expect(result.status).toBe("malformed-root");
	});

	test("an unparseable Realm window decides window-non-overlap, not a throw", () => {
		const result = verifyRealmJoin(input({ realm: [realmSession({ window_start: "not-a-time" })] }));

		expect(result.status).toBe("window-non-overlap");
	});

	test("no Realm sessions names not-applicable rather than fabricating a join", () => {
		const result = verifyRealmJoin(input({ realm: [], sandboxSessionIds: null }));

		expect(result.status).toBe("not-applicable");
		expect(result.status).not.toBe("consistent");
	});
});
