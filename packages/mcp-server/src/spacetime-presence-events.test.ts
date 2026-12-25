import { describe, expect, test } from "bun:test";
import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { MAX_INBOUND_BYTES, endpointFromUrl, publishJetStream, resolveEndpoint } from "./spacetime-presence-events.ts";

/** net.Server has no closeAllConnections in these types: track accepted sockets and destroy them so close() finishes. */
function trackConnections(server: Server): Set<Socket> {
	const sockets = new Set<Socket>();
	server.on("connection", (sock: Socket) => {
		sockets.add(sock);
		sock.on("close", () => sockets.delete(sock));
	});
	return sockets;
}

async function closeServer(server: Server, sockets: Set<Socket>): Promise<void> {
	for (const sock of sockets) sock.destroy();
	await new Promise<void>((r) => server.close(() => r()));
}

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
			const sockets = trackConnections(server);
			await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
			const port = (server.address() as AddressInfo).port;
			const ack = await publishJetStream({ host: "127.0.0.1", port }, "s", "{}");
			expect(ack).toBeNull();
			await closeServer(server, sockets);
		}
	});
	test("rejects plaintext endpoints off this host (the credential rides CONNECT on INFO)", () => {
		expect(endpointFromUrl("nats://tok123@nats.example.com:4222")).toBeNull();
		expect(endpointFromUrl("nats://alice:secret@192.0.2.10")).toBeNull();
		expect(endpointFromUrl("nats://tok123@localhost:4422")).toEqual({ host: "localhost", port: 4422, token: "tok123" });
	});

	test("strips IPv6 brackets so the endpoint host is a connectable literal (F-8)", () => {
		expect(endpointFromUrl("nats://tok123@[::1]:4422")).toEqual({ host: "::1", port: 4422, token: "tok123" });
		expect(endpointFromUrl("tls://tok123@[::1]:4422")).toEqual({ host: "::1", port: 4422, token: "tok123", tls: true });
	});

	test("resolveEndpoint has no shared-env-file fallback (F-12)", () => {
		expect(resolveEndpoint({})).toBeNull();
		expect(resolveEndpoint({ PRESENCE_NATS_URL: "nats://tok123@127.0.0.1:4422" })).toEqual({ host: "127.0.0.1", port: 4422, token: "tok123" });
	});

	test("rejects non-nats schemes and bad ports", () => {
		expect(endpointFromUrl("http://127.0.0.1:4422")).toBeNull();
		expect(endpointFromUrl("nats://127.0.0.1:99999")).toBeNull();
		expect(endpointFromUrl("not a url")).toBeNull();
	});
});

describe("publishJetStream happy path", () => {
	test("completes INFO, CONNECT/PING, PONG, SUB, PUB and acked MSG PUBACK (token auth framing)", async () => {
		const frames: string[] = [];
		let inbox = "";
		let pubSubject = "";
		let pubPayload = "";
		const server: Server = createServer((sock: Socket) => {
			sock.on("error", () => undefined);
			sock.write('INFO {"server_id":"fake","server_name":"fake-nats","auth_required":true,"max_payload":1048576}\r\n');
			let buffer = "";
			let expectPayload = false;
			sock.on("data", (chunk: Buffer) => {
				buffer += chunk.toString("utf8");
				for (;;) {
					const end = buffer.indexOf("\r\n");
					if (end < 0) return;
					const line = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					if (expectPayload) {
						expectPayload = false;
						pubPayload = line;
						frames.push(`PAYLOAD ${line}`);
						const body = JSON.stringify({ stream: "CONTINUUM_MACHINES", seq: 42 });
						sock.write(`MSG ${inbox} ${inbox} ${Buffer.byteLength(body)}\r\n${body}\r\n`);
						continue;
					}
					frames.push(line);
					if (line.startsWith("CONNECT ")) sock.write("PONG\r\n");
					else if (line.startsWith("SUB ")) inbox = line.split(" ")[1] ?? "";
					else if (line.startsWith("PUB ")) {
						const parts = line.split(" ");
						pubSubject = parts[1] ?? "";
						expectPayload = true;
					}
				}
			});
		});
		const sockets = trackConnections(server);
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
		const port = (server.address() as AddressInfo).port;
		try {
			const ack = await publishJetStream({ host: "127.0.0.1", port, token: "tok123" }, "continuum.presence.session.open", JSON.stringify({ hello: "world" }));
			expect(ack).toEqual({ stream: "CONTINUUM_MACHINES", seq: 42 });
			const connectLine = frames.find((f) => f.startsWith("CONNECT "));
			expect(connectLine).toBeDefined();
			const connect = JSON.parse((connectLine ?? "").slice("CONNECT ".length)) as Record<string, unknown>;
			expect(connect.auth_token).toBe("tok123");
			expect(connect.name).toBe("substrate-presence");
			expect(connect.verbose).toBe(false);
			expect(frames).toContain("PING");
			expect(frames.some((f) => f.startsWith("SUB _INBOX.presence."))).toBe(true);
			expect(pubSubject).toBe("continuum.presence.session.open");
			expect(JSON.parse(pubPayload)).toEqual({ hello: "world" });
			expect(inbox.startsWith("_INBOX.presence.")).toBe(true);
		} finally {
			await closeServer(server, sockets);
		}
	});
	test("CONNECT frames user/pass credentials", async () => {
		let connectLine = "";
		const server: Server = createServer((sock: Socket) => {
			sock.on("error", () => undefined);
			sock.write('INFO {"server_id":"fake","server_name":"fake-nats","auth_required":true}\r\n');
			let buffer = "";
			let inbox = "";
			let expectPayload = false;
			sock.on("data", (chunk: Buffer) => {
				buffer += chunk.toString("utf8");
				for (;;) {
					const end = buffer.indexOf("\r\n");
					if (end < 0) return;
					const line = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					if (expectPayload) {
						expectPayload = false;
						const body = JSON.stringify({ stream: "S", seq: 7 });
						sock.write(`MSG ${inbox} ${inbox} ${Buffer.byteLength(body)}\r\n${body}\r\n`);
					} else if (line.startsWith("CONNECT ")) { connectLine = line; sock.write("PONG\r\n"); }
					else if (line.startsWith("SUB ")) inbox = line.split(" ")[1] ?? "";
					else if (line.startsWith("PUB ")) expectPayload = true;
				}
			});
		});
		const sockets = trackConnections(server);
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
		const port = (server.address() as AddressInfo).port;
		try {
			const ack = await publishJetStream({ host: "127.0.0.1", port, user: "alice", password: "secret" }, "s", "{}");
			expect(ack).toEqual({ stream: "S", seq: 7 });
			const connect = JSON.parse(connectLine.slice("CONNECT ".length)) as Record<string, unknown>;
			expect(connect.user).toBe("alice");
			expect(connect.pass).toBe("secret");
		} finally {
			await closeServer(server, sockets);
		}
	});
});

describe("publishJetStream server entitlement (F-10)", () => {
	test("never sends CONNECT to a plaintext server whose INFO does not declare auth_required", async () => {
		const frames: string[] = [];
		const server: Server = createServer((sock: Socket) => {
			sock.on("error", () => undefined);
			sock.write('INFO {"server_id":"fake","server_name":"fake-nats","max_payload":1048576}\r\n');
			sock.on("data", (chunk: Buffer) => {
				frames.push(chunk.toString("utf8"));
			});
		});
		const sockets = trackConnections(server);
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
		const port = (server.address() as AddressInfo).port;
		try {
			const ack = await publishJetStream({ host: "127.0.0.1", port, token: "tok123" }, "continuum.presence.session.open", "{}");
			expect(ack).toBeNull();
			expect(frames.join("")).not.toContain("CONNECT");
			expect(frames.join("")).not.toContain("tok123");
		} finally {
			await closeServer(server, sockets);
		}
	});
});
