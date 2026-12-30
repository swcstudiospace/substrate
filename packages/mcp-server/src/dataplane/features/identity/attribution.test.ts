import { describe, expect, test } from "bun:test";
import { ATTRIBUTION } from "./attribution.ts";
import { CODEX, OMP, OPERATOR, ok, read, world } from "./testkit.ts";

const fabric = (name: string) => ({ principalId: `principal-${name}`, credentialId: `credential-${name}` });

describe("CF-IDENTITY-01 principal attribution", () => {
	test("Given two fabric principals on one surface, when each calls a tool, then each call is attributed to its own principal and credential.", async () => {
		const w = world();
		for (const name of ["a", "b"]) await w.identity.attributions.record(w.context, { requestId: `r-${name}`, tool: "graph_get", surface: "omp", fabric: fabric(name) });
		for (const name of ["a", "b"]) {
			const record = await read(w, ATTRIBUTION, `r-${name}|graph_get`);
			expect(record.state).toBe("attributed");
			expect(record.data).toMatchObject(fabric(name));
		}
	});

	test("Given a request body naming another principal, when the call is recorded, then the authenticated principal is stored and the claim ignored.", async () => {
		const w = world();
		const request = { requestId: "r1", tool: "graph_get", surface: "omp" as const, fabric: fabric("a"), body: { principalId: "principal-mallory" }, principalId: "principal-mallory" };
		await w.identity.attributions.record(w.context, request);
		expect((await read(w, ATTRIBUTION, "r1|graph_get")).data).toMatchObject(fabric("a"));
		expect((await w.h.create(OMP, ATTRIBUTION, { requestId: "r2", tool: "t", surface: "omp", authPath: "fabric", at: w.now().toISOString() })).ok).toBe(false);
	});

	test("Given a legacy bearer, when it calls, then the record is unattributed rather than assigned the surface's last principal.", async () => {
		const w = world();
		await w.identity.attributions.record(w.context, { requestId: "r1", tool: "graph_get", surface: "omp", fabric: fabric("a") });
		await w.identity.attributions.record(w.context, { requestId: "r2", tool: "graph_get", surface: "omp" });
		const record = await read(w, ATTRIBUTION, "r2|graph_get");
		expect(record.state).toBe("unattributed");
		expect(record.data).not.toHaveProperty("principalId");
		expect((await w.h.features.act(ATTRIBUTION, record.key, "attribute")).ok).toBe(false);
	});

	test("an unattributed call is recorded without a ledger event, an attributed one with one", async () => {
		const w = world();
		await w.identity.attributions.record(w.context, { requestId: "r1", tool: "graph_get", surface: "omp" });
		expect((await read(w, ATTRIBUTION, "r1|graph_get")).state).toBe("unattributed");
		expect(w.h.emitted).toEqual([]);
		await w.identity.attributions.record(w.context, { requestId: "r2", tool: "graph_get", surface: "omp", fabric: fabric("a") });
		expect(w.h.emitted.map((event) => event.payload?.["action"])).toEqual(["identity.attribution.recorded"]);
	});

	test("an operator disputes only what the registry view bears out, and a surface sees only its own", async () => {
		const principals = new Map([["principal-a", { status: "active" }]]);
		const w = world({ registry: () => ({ principals, revokedCredentialIds: new Set() }) });
		await w.identity.attributions.record(w.context, { requestId: "r1", tool: "graph_get", surface: "omp", fabric: fabric("a") });
		expect((await w.h.act(OPERATOR, ATTRIBUTION, "r1|graph_get", "dispute", { reason: "unexpected" })).ok).toBe(false);
		principals.set("principal-a", { status: "suspended" });
		expect(ok(await w.h.act(OPERATOR, ATTRIBUTION, "r1|graph_get", "dispute", { reason: "unexpected" })).state).toBe("disputed");
		principals.set("principal-a", { status: "active" });
		expect(ok(await w.h.act(OPERATOR, ATTRIBUTION, "r1|graph_get", "restore")).state).toBe("attributed");
		const other = await w.h.query(CODEX, ATTRIBUTION, "activity");
		expect(other.ok && (other.result as { principals: unknown[] }).principals).toEqual([]);
	});
});
