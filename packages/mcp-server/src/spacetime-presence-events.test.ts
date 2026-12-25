import { describe, expect, test } from "bun:test";
import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { MAX_INBOUND_BYTES, endpointFromUrl, publishJetStream } from "./spacetime-presence-events.ts";

describe("endpointFromUrl", () => {
	test("token-only URL maps to auth_token", () => {
		const endpoint = endpointFromUrl("nats://tok123@127.0.0.1:4422");
		expect(endpoint).toEqual({ host: "127.0.0.1", port: 4422, token: "tok123" });
	});
	test("user/pass URL maps to user+password", () => {
		const endpoint = endpointFromUrl("nats://alice:secret@127.0.0.1:4422");
		expect(endpoint).toEqual({ host: "127.0.0.1", port: 4422, user: "alice", password: "secret" });
	});
	test("tls schemes map to a tls endpoint", () => {
		expect(endpointFromUrl("tls://tok123@127.0.0.1:4422")).toEqual({ host: "127.0.0.1", port: 4422, token: "tok123", tls: true });
		expect(endpointFromUrl("nats+tls://alice:secret@nats.example.com")).toEqual({ host: "nats.example.com", port: 4222, user: "alice", password: "secret", tls: true });
	});
	test("publishJetStream fails fast on oversize buffered data / advertised MSG size", async () => {
		for (const bytes of ["x".repeat(MAX_INBOUND_BYTES + 1), `MSG _INBOX.x 1 ${MAX_INBOUND_BYTES + 1}\r\n`]) {
			const server: Server = createServer((sock) => {
				sock.on("error", () => undefined);
				sock.write(bytes);
			});
			await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
			const port = (server.address() as AddressInfo).port;
			const ack = await publishJetStream({ host: "127.0.0.1", port }, "s", "{}");
			expect(ack).toBeNull();
			server.closeAllConnections?.();
			await new Promise<void>((r) => server.close(() => r()));
		}
	});
	test("rejects non-nats schemes and bad ports", () => {
		expect(endpointFromUrl("http://127.0.0.1:4422")).toBeNull();
		expect(endpointFromUrl("nats://127.0.0.1:99999")).toBeNull();
		expect(endpointFromUrl("not a url")).toBeNull();
	});
});
