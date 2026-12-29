import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AddressInfo, createServer, type Socket } from "node:net";

/**
 * Process-boundary tests for the one-shot anchor entry point
 * (`anchor-run.ts`, D28-11 / ANCHOR-04, validation gap G1).
 *
 * These run the REAL entry process with a scrubbed environment — `env -i`
 * clears every inherited variable, so no real `GREPTIME_*`, `SOLANA_*`,
 * `SUBSTRATE_*`, token, key path, or config value can reach the child, and
 * the child cwd is an empty scratch dir so no repo `.env` file is loaded.
 * A trap `solana` on the child's PATH records any CLI invocation; absence
 * of the marker proves the child never reached a send path.
 *
 * Missing config must exit 2 with usage before any Runner, store, or RPC
 * port is constructed — hence no send, no write, and no request are
 * possible on these paths, and the trap proves it.
 */
const ANCHOR_RUN = new URL("./anchor-run.ts", import.meta.url).pathname;

interface EntryResult {
	code: number;
	stdout: string;
	stderr: string;
	cliInvoked: boolean;
}

/** `stopWhen`: the child is killed once it resolves, for a test that needs only what the child sent, not how it exited. */
async function runEntry(args: string[], extraEnv: Record<string, string> = {}, stopWhen?: Promise<unknown>): Promise<EntryResult> {
	const home = mkdtempSync(join(tmpdir(), "p28-anchor-run-"));
	const bin = join(home, "bin");
	mkdirSync(bin);
	const marker = join(home, "cli-invoked");
	// Any CLI invocation — `solana` or `solana-keygen` — leaves the marker.
	// Quoted via JSON so the tmp path cannot break out of the literal.
	for (const name of ["solana", "solana-keygen"]) {
		writeFileSync(join(bin, name), `#!/usr/bin/env bash\ntouch ${JSON.stringify(marker)}\nexit 1\n`);
		chmodSync(join(bin, name), 0o700);
	}
	const childEnv = [
		"env",
		"-i",
		`PATH=${bin}:/usr/bin:/bin`,
		`HOME=${home}`,
		`XDG_CONFIG_HOME=${join(home, ".config")}`,
		`XDG_CACHE_HOME=${join(home, ".cache")}`,
		`XDG_RUNTIME_DIR=${home}`,
		...Object.entries(extraEnv).map(([key, value]) => `${key}=${value}`),
		process.execPath,
		ANCHOR_RUN,
		...args,
	];
	const proc = Bun.spawn(childEnv, { cwd: home, stdout: "pipe", stderr: "pipe" });
	void stopWhen?.then(() => proc.kill(), () => undefined);
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return {
		code,
		stdout,
		stderr,
		cliInvoked: existsSync(marker),
	};
}

describe("anchor-run entry process boundary", () => {
	test("missing GREPTIME_URL exits 2 with usage and no CLI/store/RPC effect", async () => {
		const result = await runEntry([]);
		expect(result.code).toBe(2);
		expect(result.stderr).toContain("GREPTIME_URL");
		expect(result.stderr).toContain("usage:");
		expect(result.cliInvoked).toBe(false);
	});

	test("GREPTIME_URL without identity exits 2 naming the key settings", async () => {
		let requests = 0;
		const trap = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch: () => { requests += 1; return new Response("unexpected store call", { status: 500 }); },
		});
		try {
			const env: Record<string, string> = {};
			env["GREPTIME_URL"] = trap.url.href;
			const result = await runEntry([], env);
			expect(result.code).toBe(2);
			expect(result.stderr).toContain("SOLANA_ANCHOR_KEYPAIR");
			expect(result.stderr).toContain("SOLANA_ANCHOR_PUBKEY");
			expect(result.stderr).toContain("usage:");
			expect(result.cliInvoked).toBe(false);
			expect(requests).toBe(0);
		} finally {
			trap.stop(true);
		}
	});

	test("a refused SOLANA_RPC_URL exits 2 naming the key, with no CLI call and no request", async () => {
		let requests = 0;
		const trap = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch: () => { requests += 1; return new Response("unexpected store call", { status: 500 }); },
		});
		try {
			for (const url of [
				"https://api.mainnet-beta.solana.com",
				"https://API.TESTNET.solana.com/devnet",
				"https://user:s3cret@api.devnet.solana.com",
				"ftp://api.devnet.solana.com",
			]) {
				const env: Record<string, string> = {};
				env["GREPTIME_URL"] = trap.url.href;
				env["SOLANA_ANCHOR_KEYPAIR"] = "/nonexistent/keypair.json";
				env["SOLANA_ANCHOR_PUBKEY"] = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
				env["SOLANA_RPC_URL"] = url;
				const result = await runEntry([], env);
				expect(result.code).toBe(2);
				expect(result.stderr).toContain("SOLANA_RPC_URL");
				expect(result.stderr).toContain("usage:");
				expect(result.stderr).not.toContain("s3cret");
				expect(result.cliInvoked).toBe(false);
				expect(requests).toBe(0);
			}
		} finally {
			trap.stop(true);
		}
	}, 30_000);

	test("the entry's plane start asks the broker for the stream SUBSTRATE_NATS_STREAM names", async () => {
		const greptime = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("unexpected store call", { status: 500 }) });
		const broker = await fakeNats();
		try {
			const env: Record<string, string> = {};
			env["GREPTIME_URL"] = greptime.url.href;
			env["SOLANA_ANCHOR_KEYPAIR"] = "/nonexistent/keypair.json";
			env["SOLANA_ANCHOR_PUBKEY"] = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
			env["SUBSTRATE_NATS"] = "shadow";
			env["SUBSTRATE_NATS_URL"] = broker.url;
			env["SUBSTRATE_NATS_STREAM"] = "CONTINUUM_MACHINES";
			const stopped = await runEntry([], env, broker.streamRequest);
			// A child that exited on its own never sent a stream request: the already-settled fallback names how it exited.
			const seen = await Promise.race([broker.streamRequest, Promise.resolve(`child exited ${stopped.code}: ${stopped.stderr}`)]);
			expect(seen).toBe("$JS.API.STREAM.INFO.CONTINUUM_MACHINES");
		} finally {
			broker.stop();
			greptime.stop(true);
		}
	}, 30_000);

	test("an unknown flag exits 2 with usage", async () => {
		const result = await runEntry(["--bogus"]);
		expect(result.code).toBe(2);
		expect(result.stderr).toContain("--bogus");
		expect(result.stderr).toContain("usage:");
		expect(result.cliInvoked).toBe(false);
	});
});

describe("anchor-run chain B outcome", () => {
	const KEYS = { SUBSTRATE_EVM_KEYSTORE: "/nonexistent/keystore", SUBSTRATE_EVM_PASSWORD_FILE: "/nonexistent/password" };
	const ON = { SUBSTRATE_EVM_ANCHOR: "on", SUBSTRATE_EVM_ANCHOR_ADDRESS: `0x${"a".repeat(40)}` };

	/** Runs the entry against an empty store, so chain A has nothing to do and succeeds; `evmStoreDown` fails chain B's statements. */
	async function runChainB(extraEnv: Record<string, string>, evmStoreDown = false): Promise<EntryResult> {
		const store = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch: async (request) => {
				if (evmStoreDown && (await request.text()).includes("anchors_evm")) return new Response("down", { status: 500 });
				return Response.json({ output: [{ records: { schema: { column_schemas: [] }, rows: [] } }] });
			},
		});
		try {
			return await runEntry([], {
				["GREPTIME_URL"]: store.url.href,
				SOLANA_ANCHOR_KEYPAIR: "/nonexistent/keypair.json",
				SOLANA_ANCHOR_PUBKEY: "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T",
				...extraEnv,
			});
		} finally {
			store.stop(true);
		}
	}

	test("a refused chain B configuration exits 1 with the reason, after the Solana leg", async () => {
		const result = await runChainB({ ...ON, ...KEYS, SUBSTRATE_EVM_ANCHOR_NETWORK: "expchain" });
		expect(result.stdout).toContain("nothing to anchor");
		expect(result.stderr).toContain("SUBSTRATE_EVM_GENESIS");
		expect(result.code).toBe(1);
	}, 30_000);

	test("chain B on without a keystore exits 1 naming the settings", async () => {
		const result = await runChainB(ON);
		expect(result.stdout).toContain("nothing to anchor");
		expect(result.stderr).toContain("SUBSTRATE_EVM_KEYSTORE");
		expect(result.code).toBe(1);
	}, 30_000);

	test("an unrecognised SUBSTRATE_EVM_ANCHOR value warns and leaves the exit code alone", async () => {
		const typo = await runChainB({ SUBSTRATE_EVM_ANCHOR: "onn" });
		expect(typo.stderr).toContain("SUBSTRATE_EVM_ANCHOR is not a recognised value");
		expect(typo.code).toBe(0);
		const off = await runChainB({ SUBSTRATE_EVM_ANCHOR: "off" });
		expect(off.stderr).not.toContain("[anchor-evm]");
		expect(off.code).toBe(0);
	}, 30_000);

	test("auto with no endpoint answering logs one waiting line and leaves the exit code to the Solana leg", async () => {
		const rpc = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("down", { status: 530 }) });
		try {
			const result = await runChainB({
				...ON,
				SUBSTRATE_EVM_ANCHOR: "auto",
				SUBSTRATE_EVM_ANCHOR_NETWORK: "expchain",
				SUBSTRATE_EVM_RPC_URL: rpc.url.href,
				SUBSTRATE_EVM_GENESIS_FILE: "/nonexistent/evm-genesis.json",
			});
			expect(result.stderr.match(/\[anchor-evm\].*/g)).toEqual(["[anchor-evm] waiting: expchain no RPC endpoint answered chain id 18880"]);
			expect(result.code).toBe(0);
		} finally {
			rpc.stop(true);
		}
	}, 30_000);

	test("a chain B run failure is logged and does not change the exit code", async () => {
		const result = await runChainB({ ...ON, ...KEYS }, true);
		expect(result.stderr).toContain("[anchor-evm] amoy");
		expect(result.code).toBe(0);
	}, 30_000);
});

/**
 * A broker that speaks just enough NATS for the entry's plane start to reach its stream lookup: INFO, PONG, and an account
 * info reply. `streamRequest` resolves with the first `$JS.API.STREAM.*` subject the client sends. That request is never
 * answered, so the plane start runs out its deadline and the entry would anchor without fabric events.
 */
async function fakeNats(): Promise<{ url: string; streamRequest: Promise<string>; stop: () => void }> {
	const { promise: streamRequest, resolve: sawStreamRequest } = Promise.withResolvers<string>();
	const sockets = new Set<Socket>();
	const server = createServer((socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
		socket.write(`INFO {"server_id":"fake","server_name":"fake-nats","version":"2.10.0","proto":1,"host":"127.0.0.1","port":4222,"headers":true,"max_payload":1048576}\r\n`);
		let buffer = "";
		let inboxSid = "";
		socket.on("data", (chunk: Buffer) => {
			buffer += chunk.toString("latin1");
			for (;;) {
				const eol = buffer.indexOf("\r\n");
				if (eol === -1) return;
				const tokens = buffer.slice(0, eol).split(" ");
				const op = tokens[0]?.toUpperCase();
				if (op === "PUB" || op === "HPUB") {
					const total = Number(tokens[tokens.length - 1]);
					if (buffer.length < eol + 2 + total + 2) return;
					buffer = buffer.slice(eol + 2 + total + 2);
					const subject = tokens[1] ?? "";
					const reply = tokens.length === (op === "PUB" ? 4 : 5) ? tokens[2] : undefined;
					if (subject.startsWith("$JS.API.STREAM.")) sawStreamRequest(subject);
					else if (subject === "$JS.API.INFO" && reply !== undefined) {
						const info = JSON.stringify({ type: "io.nats.jetstream.api.v1.account_info_response", memory: 0, storage: 0, streams: 0, consumers: 0, limits: {}, api: { total: 0, errors: 0 } });
						socket.write(`MSG ${reply} ${inboxSid} ${Buffer.byteLength(info)}\r\n${info}\r\n`);
					}
					continue;
				}
				buffer = buffer.slice(eol + 2);
				if (op === "PING") socket.write("PONG\r\n");
				else if (op === "SUB" && tokens[1]?.startsWith("_INBOX.")) inboxSid = tokens[tokens.length - 1] ?? "";
			}
		});
		socket.on("error", () => {});
	});
	const { promise: listening, resolve: listened } = Promise.withResolvers<void>();
	server.listen(0, "127.0.0.1", listened);
	await listening;
	const { port } = server.address() as AddressInfo;
	const stop = (): void => {
		server.close();
		for (const socket of sockets) socket.destroy();
		sockets.clear();
	};
	return { url: `nats://127.0.0.1:${port}`, streamRequest, stop };
}
