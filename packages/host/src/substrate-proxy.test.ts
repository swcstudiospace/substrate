/**
 * Tests for the host substrate proxy: the bearer is attached on the host, the VM's own
 * Authorization is dropped, and only POST-able /mcp is forwarded. The bearer value below is a
 * fixture; the assertions check header presence and the `Bearer ` scheme only.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSubstrateProxy, loadProxyKey } from "./substrate-proxy.ts";

const FIXTURE_BEARER = "fixture-host-bearer";
const FIXTURE_KEY = "fixture-proxy-key";

function listen(server: Server): Promise<number> {
	const { promise, resolve } = Promise.withResolvers<number>();
	server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
	return promise;
}

function close(server: Server): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	server.close(() => resolve());
	return promise;
}

type Seen = { method: string | undefined; url: string | undefined; authorization: string | undefined; body: string };

async function withUpstream(run: (port: number, seen: Seen[]) => Promise<void>): Promise<void> {
	const seen: Seen[] = [];
	const upstream = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk: Buffer) => {
			body += chunk.toString("utf8");
		});
		req.on("end", () => {
			seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization, body });
			res.writeHead(200, { "content-type": "application/json", "x-upstream": "yes" });
			res.end(JSON.stringify({ ok: true }));
		});
	});
	const port = await listen(upstream);
	try {
		await run(port, seen);
	} finally {
		await close(upstream);
	}
}

async function withProxy(upstreamPort: number, run: (port: number) => Promise<void>): Promise<void> {
	const proxy = createSubstrateProxy({
		upstream: `http://127.0.0.1:${upstreamPort}/mcp`,
		bearer: FIXTURE_BEARER,
		key: FIXTURE_KEY,
		log: () => {},
	});
	const port = await listen(proxy);
	try {
		await run(port);
	} finally {
		await close(proxy);
	}
}

describe("substrate proxy", () => {
	test("attaches the host bearer and drops any VM-supplied Authorization", async () => {
		await withUpstream(async (upstreamPort, seen) => {
			await withProxy(upstreamPort, async (port) => {
				const res = await fetch(`http://127.0.0.1:${port}/mcp/${FIXTURE_KEY}`, {
					method: "POST",
					headers: { "content-type": "application/json", authorization: "Bearer vm-supplied" },
					body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
				});
				expect(res.status).toBe(200);
				expect(res.headers.get("x-upstream")).toBe("yes");
				expect(await res.json()).toEqual({ ok: true });
			});
			expect(seen).toHaveLength(1);
			expect(seen[0]?.authorization).toBe(`Bearer ${FIXTURE_BEARER}`);
			expect(seen[0]?.method).toBe("POST");
			expect(seen[0]?.url).toBe("/mcp");
			expect(seen[0]?.body).toBe('{"jsonrpc":"2.0","id":1,"method":"tools/list"}');
		});
	});

	test("refuses a missing or wrong key, any other path and a foreign Host without contacting the upstream", async () => {
		await withUpstream(async (upstreamPort, seen) => {
			await withProxy(upstreamPort, async (port) => {
				for (const path of ["/admin", "/mcp", "/mcp/wrong-key", `/mcp/${FIXTURE_KEY}/x`]) {
					const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body: "{}" });
					expect([path, res.status]).toEqual([path, 404]);
				}
				const { promise, resolve } = Promise.withResolvers<number>();
				request(
					{ host: "127.0.0.1", port, path: `/mcp/${FIXTURE_KEY}`, method: "POST", headers: { host: `other.example:${port}` } },
					(res) => {
						res.resume();
						resolve(res.statusCode ?? 0);
					},
				).end("{}");
				expect(await promise).toBe(421);
			});
			expect(seen).toHaveLength(0);
		});
	});

	test("the path key is stable across restarts and readable by its owner only", () => {
		const dir = mkdtempSync(join(tmpdir(), "proxy-key-"));
		try {
			const path = join(dir, "proxy-key");
			const key = loadProxyKey(path);
			expect(loadProxyKey(path)).toBe(key);
			expect(statSync(path).mode & 0o777).toBe(0o600);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("an unusable stored key is regenerated once and then stable", () => {
		const dir = mkdtempSync(join(tmpdir(), "proxy-key-"));
		try {
			const path = join(dir, "proxy-key");
			writeFileSync(path, "truncated", { mode: 0o600 });
			const key = loadProxyKey(path);
			expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
			expect(loadProxyKey(path)).toBe(key);
			expect(statSync(path).mode & 0o777).toBe(0o600);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("answers 502 when the upstream is unreachable", async () => {
		const deadUpstream = createServer();
		const deadPort = await listen(deadUpstream);
		await close(deadUpstream);
		await withProxy(deadPort, async (port) => {
			const res = await fetch(`http://127.0.0.1:${port}/mcp/${FIXTURE_KEY}`, { method: "POST", body: "{}" });
			expect(res.status).toBe(502);
		});
	});
});
