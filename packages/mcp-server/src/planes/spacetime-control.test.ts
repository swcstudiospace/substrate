import { describe, expect, test } from "bun:test";
import { PlaneConfigError } from "./plane-kit.ts";
import { loadSpacetimeControlSettings, SpacetimeControlPlane, type SpacetimeControlSettings } from "./spacetime-control.ts";

const settings = (mode: "write" | "readwrite"): SpacetimeControlSettings => ({ mode, database: "control", token: "t" });

const sqlReply = (columns: string[], rows: unknown[][]): Response =>
	new Response(JSON.stringify([{ schema: { elements: columns.map((name) => ({ name: { some: name } })) }, rows }]), { status: 200 });

function service(answer: (url: string) => Response = () => new Response(null, { status: 200 })) {
	const calls: { url: string; body: string }[] = [];
	return {
		calls,
		fetch: async (url: string, init: RequestInit): Promise<Response> => {
			calls.push({ url, body: String(init.body) });
			return answer(url);
		},
	};
}

describe("control plane settings", () => {
	test("off builds nothing; a live mode needs a database and a token", () => {
		expect(loadSpacetimeControlSettings({})).toBeNull();
		const env = { SUBSTRATE_SPACETIME_CONTROL: "readwrite", SUBSTRATE_SPACETIME_CONTROL_DB: "control", SUBSTRATE_SPACETIME_CONTROL_TOKEN: "t" };
		expect(loadSpacetimeControlSettings(env)).toEqual(settings("readwrite"));
		for (const bad of [{ SUBSTRATE_SPACETIME_CONTROL: "on" }, { SUBSTRATE_SPACETIME_CONTROL_DB: "a/b" }, { SUBSTRATE_SPACETIME_CONTROL_TOKEN: "" }]) {
			expect(() => loadSpacetimeControlSettings({ ...env, ...bad })).toThrow(PlaneConfigError);
		}
	});
});

describe("control plane reads", () => {
	test("write mode publishes but never queries", async () => {
		const fake = service();
		const plane = new SpacetimeControlPlane({ settings: settings("write"), fetch: fake.fetch });
		plane.advanceDirective("d1", "delivered");
		await plane.drain();
		expect(await plane.steeringCommand("c1")).toBeUndefined();
		expect(await plane.boardSession("s1")).toBeUndefined();
		expect(fake.calls.map((call) => call.url.split("/call/")[1])).toEqual(["advance_live_directive"]);
	});

	test("readwrite mode maps rows, tells an absent one from an unreadable one, and keeps ids out of the query text", async () => {
		let status = 200;
		const fake = service(() => (status === 200 ? sqlReply(["command_id", "target_session_id", "kind", "state", "created_at_ms"], [["c1", "s1", "note", "applied", 5]]) : new Response(null, { status })));
		const plane = new SpacetimeControlPlane({ settings: settings("readwrite"), fetch: fake.fetch });
		expect(await plane.steeringCommand("c1")).toEqual({ commandId: "c1", targetSessionId: "s1", kind: "note", state: "applied", createdAtMs: 5 });
		expect(await plane.steeringCommand("x' OR '1'='1")).toBeNull();
		expect(fake.calls).toHaveLength(1);
		status = 500;
		expect(await plane.steeringCommand("c1")).toBeUndefined();
	});
});
