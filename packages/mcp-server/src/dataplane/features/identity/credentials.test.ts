import { describe, expect, test } from "bun:test";
import { HOLDERS } from "./holders.ts";
import { REVOCATION } from "./revocation.ts";
import { ROTATION } from "./rotation.ts";
import { CODEX, DAY, digest, HOUR, MINUTE, OMP, OPERATOR, OPERATOR_B, ok, read, TOKENS, world, type World } from "./testkit.ts";

async function revoke(w: World, name: keyof typeof TOKENS) {
	const made = ok(await w.h.create(OMP, REVOCATION, { credentialDigest: digest(name), reason: "leaked" }));
	return w.h.act(OPERATOR, REVOCATION, made.key, "approve");
}

describe("CF-IDENTITY-02 live revocation", () => {
	test("Given an active revocation, when the token is presented on MCP or REST, then it is refused 401 within the refresh interval without a restart.", async () => {
		const w = world();
		expect(await w.identity.revocations.refuses(w.context, TOKENS.omp, "/mcp")).toBe(false);
		ok(await revoke(w, "omp"));
		w.advance(6_000);
		expect(await w.identity.revocations.refuses(w.context, TOKENS.omp, "/mcp")).toBe(true);
		expect(await w.identity.revocations.refuses(w.context, TOKENS.omp, "/brief")).toBe(true);
		expect(await w.identity.revocations.refuses(w.context, TOKENS.ompTwo, "/mcp")).toBe(false);
		expect(w.actions()).toContain("identity.revocation.refused");
	});

	test("Given the database is down after a revocation loaded, when the token is presented, then it is still refused.", async () => {
		const w = world();
		ok(await revoke(w, "omp"));
		expect(await w.identity.revocations.refuses(w.context, TOKENS.omp, "/mcp")).toBe(true);
		w.advance(MINUTE);
		const down = { ...w.context, features: { ...w.context.features, list: async () => Promise.reject(new Error("database down")) } };
		expect(await w.identity.revocations.refuses(down, TOKENS.omp, "/mcp")).toBe(true);
	});

	test("Given a revocation that would leave no operator credential accepted, when approved, then it is refused.", async () => {
		const w = world();
		const first = ok(await w.h.create(OPERATOR, REVOCATION, { credentialDigest: digest("operator"), reason: "rotate" }));
		ok(await w.h.act(OPERATOR_B, REVOCATION, first.key, "approve"));
		const last = ok(await w.h.create(OPERATOR_B, REVOCATION, { credentialDigest: digest("operatorB"), reason: "rotate" }));
		const outcome = await w.h.act(OPERATOR_B, REVOCATION, last.key, "approve");
		expect(outcome.ok === false && outcome.error).toContain("no operator credential");
	});

	test("a surface revokes only its own token, an unknown digest is rejected and a lost reporter cannot approve", async () => {
		const w = world();
		expect((await w.h.create(CODEX, REVOCATION, { credentialDigest: digest("omp"), reason: "x" })).ok).toBe(false);
		const unknown = ok(await w.h.create(OMP, REVOCATION, { credentialDigest: "0".repeat(64), reason: "x" }));
		expect((await read(w, REVOCATION, unknown.key)).state).toBe("rejected");
		const lost = ok(await w.h.create(OPERATOR, REVOCATION, { credentialDigest: digest("omp"), reason: "lost", lost: true }));
		expect((await w.h.act(OPERATOR, REVOCATION, lost.key, "approve")).ok).toBe(false);
		ok(await w.h.act(OPERATOR_B, REVOCATION, lost.key, "approve"));
		ok(await w.h.act(OPERATOR, REVOCATION, lost.key, "lift"));
	});
});

const rotate = (w: World) => w.h.create(OMP, ROTATION, { surface: "omp", oldDigest: digest("omp"), newDigest: digest("ompTwo"), windowMinutes: 60 });

async function use(w: World, name: keyof typeof TOKENS) {
	w.identity.uses.accepted("omp", TOKENS[name], "/mcp", w.now());
	await w.identity.uses.flush(w.context);
}

describe("CF-IDENTITY-03 usage-proven rotation", () => {
	test("Given the window ended and the old token was used an hour ago, when swept, then the rotation is cutover_due and names that use.", async () => {
		const w = world();
		const made = ok(await rotate(w));
		const usedAt = new Date(w.now().getTime() + MINUTE);
		w.advance(MINUTE);
		await use(w, "omp");
		w.advance(HOUR);
		await w.h.sweep();
		const record = await read<{ oldLastAcceptedAt: string }>(w, ROTATION, made.key);
		expect(record.state).toBe("cutover_due");
		expect(record.data.oldLastAcceptedAt).toBe(usedAt.toISOString());
	});

	test("Given two concurrent rotations of one credential, when both start, then one is refused.", async () => {
		const w = world();
		const outcomes = await Promise.all([
			rotate(w),
			w.h.create(OMP, ROTATION, { surface: "omp", oldDigest: digest("omp"), newDigest: "1".repeat(64), windowMinutes: 60 }),
		]);
		expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
	});

	test("Given a completed rotation, when token age is queried, then the new digest has an issue time.", async () => {
		const config = world().config;
		const tokens = new Map(config.tokens);
		const w = world({}, { tokens });
		const made = ok(await rotate(w));
		w.advance(MINUTE);
		await use(w, "ompTwo");
		ok(await w.h.features.act(ROTATION, made.key, "cutover"));
		tokens.delete(TOKENS.omp);
		ok(await w.h.act(OMP, ROTATION, made.key, "complete"));
		w.advance(2 * DAY);
		const answer = await w.h.query(OMP, ROTATION, "token_age");
		expect(answer.ok && (answer.result as { tokens: unknown[] }).tokens).toMatchObject([{ credentialDigest: digest("ompTwo"), ageDays: 2, state: "revoked" }]);
	});

	test("without recorded use it stays in dual_accept past the window and reports overdue", async () => {
		const w = world();
		const made = ok(await rotate(w));
		w.advance(2 * HOUR);
		await w.h.sweep();
		expect((await read(w, ROTATION, made.key)).state).toBe("dual_accept");
		const answer = await w.h.query(OMP, ROTATION, "token_age");
		expect(answer.ok && (answer.result as { tokens: unknown[] }).tokens).toMatchObject([{ overdue: true }]);
	});
});

interface Row {
	credentialDigest: string;
	lastAcceptedAt: string | null;
}
async function register(w: World): Promise<Row[]> {
	const answer = await w.h.query(OPERATOR, HOLDERS, "register");
	if (!answer.ok) throw new Error(answer.error);
	return (answer.result as { holders: Row[] }).holders;
}

describe("CF-IDENTITY-04 holder register", () => {
	test("Given a surface with two values, when each is used, then two holder rows show separate last use.", async () => {
		const w = world();
		await use(w, "omp");
		const first = w.now().toISOString();
		w.advance(HOUR);
		await use(w, "ompTwo");
		const rows = await register(w);
		expect(rows).toHaveLength(2);
		expect(rows.find((row) => row.credentialDigest === digest("omp"))?.lastAcceptedAt).toBe(first);
		expect(rows.find((row) => row.credentialDigest === digest("ompTwo"))?.lastAcceptedAt).toBe(w.now().toISOString());
	});

	test("Given usage recording was down for part of the window, when swept, then no credential is marked dormant.", async () => {
		const w = world();
		await use(w, "omp");
		const key = `cred:omp:${digest("omp")}`;
		ok(await w.h.act(OPERATOR, HOLDERS, key, "register", { holder: "ci", host: "builder" }));
		w.advance(20 * DAY);
		await w.h.sweep();
		expect((await read(w, HOLDERS, key)).state).toBe("registered");
	});

	test("a credential with a fully recorded quiet window goes dormant and revives when accepted", async () => {
		const w = world();
		await use(w, "omp");
		const key = `cred:omp:${digest("omp")}`;
		ok(await w.h.act(OPERATOR, HOLDERS, key, "register", { holder: "ci", host: "builder" }));
		for (let step = 0; step < 15 * 24 * 12; step += 1) {
			w.advance(5 * MINUTE);
			await w.identity.uses.flush(w.context);
		}
		ok(await w.h.features.act(HOLDERS, key, "dormant"));
		w.advance(MINUTE);
		await use(w, "omp");
		expect(ok(await w.h.features.act(HOLDERS, key, "revive")).state).toBe("registered");
	}, 30_000);

	test("Given a query of the register, when answered, then it holds digests and names and never a token value.", async () => {
		const w = world();
		await use(w, "omp");
		ok(await w.h.act(OPERATOR, HOLDERS, `cred:omp:${digest("omp")}`, "register", { holder: "ci", host: "builder" }));
		const text = JSON.stringify(await register(w));
		expect(text).toContain(digest("omp"));
		expect(text).toContain("builder");
		for (const token of Object.values(TOKENS)) expect(text).not.toContain(token);
	});
});
