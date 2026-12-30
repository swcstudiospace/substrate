/**
 * Shutdown: `index.ts` drains retains and parked events inside the `server.close` callback, so a connection that stays
 * open must not hold that callback past systemd's stop timeout.
 */
import { describe, expect, test } from "bun:test";
import { connect } from "node:net";
import { loadConfig } from "./config.ts";
import { createObservability } from "./observe.ts";
import { createHttpServer, type HttpServerOptions } from "./server.ts";
import { Substrate } from "./service.ts";

const ENV = { SUBSTRATE_TOKEN_OMP: "tok-omp" };

async function serve(options: HttpServerOptions) {
	const config = loadConfig(ENV);
	const observability = createObservability(config, ENV);
	await observability.start();
	// An empty ledger that stays empty: a stream on it stays open until something ends it.
	const greptime = { latestPosition: async () => null, eventIdsAfter: async () => [] };
	const substrate = new Substrate(config, { index: null, greptime: greptime as never }, observability.observer);
	const server = createHttpServer(substrate, config, observability, options);
	const listening = Promise.withResolvers<void>();
	server.listen(0, "127.0.0.1", listening.resolve);
	await listening.promise;
	const address = server.address();
	if (address === null || typeof address === "string") throw new Error("missing test listener");
	const close = () => {
		const closed = Promise.withResolvers<void>();
		observability.stop();
		server.close(() => closed.resolve());
		return closed.promise;
	};
	return { server, port: address.port, close };
}

describe("server.close with connections still open", () => {
	test("ends a held event stream, so the close callback runs without waiting for the grace", async () => {
		// A grace longer than the test timeout: only ending the stream itself can pass.
		const { port, close } = await serve({ streamPollMs: 10, streamIdleMs: 60_000, closeGraceMs: 60_000 });
		const response = await fetch(`http://127.0.0.1:${port}/events/stream`, { headers: { authorization: "Bearer tok-omp" } });
		expect(response.status).toBe(200);
		const body = response.text();
		await close();
		// A clean end, not a reset: the client sees the whole response and reconnects.
		expect(await body).toBe("retry: 5000\n\n");
	});

	test("cuts a request that never finishes once the grace has passed", async () => {
		const { server, port, close } = await serve({ closeGraceMs: 100 });
		const arrived = Promise.withResolvers<void>();
		server.once("request", () => arrived.resolve());
		const socket = connect(port, "127.0.0.1");
		let answer = "";
		const gone = Promise.withResolvers<void>();
		socket.on("data", (chunk) => {
			answer += String(chunk);
		});
		socket.on("error", () => {});
		socket.on("close", () => gone.resolve());
		// Headers promise a body that is never sent, so the handler stays in its body read.
		socket.write(`POST /events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer tok-omp\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n`);
		await arrived.promise;
		await close();
		await gone.promise;
		expect(answer).toBe("");
	});
});
