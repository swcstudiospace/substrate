import { describe, expect, test } from "bun:test";
import { endpointFromUrl } from "./spacetime-presence-events.ts";

describe("endpointFromUrl", () => {
	test("token-only URL maps to auth_token", () => {
		const endpoint = endpointFromUrl("nats://tok123@127.0.0.1:4422");
		expect(endpoint).toEqual({ host: "127.0.0.1", port: 4422, token: "tok123" });
	});
	test("user/pass URL maps to user+password", () => {
		const endpoint = endpointFromUrl("nats://alice:secret@127.0.0.1:4422");
		expect(endpoint).toEqual({ host: "127.0.0.1", port: 4422, user: "alice", password: "secret" });
	});
	test("rejects non-nats schemes and bad ports", () => {
		expect(endpointFromUrl("http://127.0.0.1:4422")).toBeNull();
		expect(endpointFromUrl("nats://127.0.0.1:99999")).toBeNull();
		expect(endpointFromUrl("not a url")).toBeNull();
	});
});
