/**
 * Bridge tests against a fake Muse CLI. The fake counts its own
 * concurrent invocations (append S/E events to a log) and switches
 * behaviour through a control file, so no real model, subscription, or
 * network is involved.
 *
 * Real wall-clock waits below are unavoidable: the breaker cooldown and
 * the drainer poll live in the Python server process, so fake timers in
 * this process cannot drive them. Waits are paired with condition polls
 * (health / queue_depth) so a slow run fails on the condition, not the delay.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Every case spawns the Python bridge; on a loaded CI runner start-up plus one request can pass Bun's 5 s default.
setDefaultTimeout(20_000);

const SERVER = join(import.meta.dir, "server.py");
let portCounter = 33000 + (process.pid % 1000);

function sleep(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

const FAKE_MUSE = `#!/usr/bin/env python3
import json, os, sys, time
log = os.environ["FAKE_MUSE_LOG"]
def event(ch):
    fd = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    os.write(fd, (ch + "\\n").encode())
    os.close(fd)
event("S")
try:
    mode = open(os.environ["FAKE_MUSE_CONTROL"]).read().strip() or "ok"
    time.sleep(float(os.environ.get("FAKE_MUSE_SLEEP", "0")))
    if mode == "subscription":
        print("subscription exhausted: insufficient quota", file=sys.stderr)
        sys.exit(1)
    if mode == "rate":
        print("rate limit exceeded (HTTP 429)", file=sys.stderr)
        sys.exit(1)
    if mode == "protocol":
        print(json.dumps({"payload_type": "run.output.delta", "payload": {"kind": "run_output_delta", "text": "AP"}}))
        print(json.dumps({"payload_type": "run.output.delta", "payload": {"kind": "run_output_delta", "text": "PLE"}}))
        print(json.dumps({"payload_type": "run.terminal.completed", "payload": {"kind": "run_terminal", "text": "APPLE"}}))
    elif mode == "empty":
        print("muse: session log unavailable: no usable config directory", file=sys.stderr)
    else:
        args = sys.argv[1:]
        prompt = ""
        if "--prompt-file" in args:
            prompt = open(args[args.index("--prompt-file") + 1]).read()
        print(json.dumps({"text": "fake extraction output"}))
finally:
    event("E")
`;

interface Harness {
	port: number;
	dir: string;
	control: string;
	logFile: string;
	registry: string;
	child: ChildProcess;
	stderr: () => string;
}

function peakConcurrency(logFile: string): { peak: number; spawns: number } {
	if (!existsSync(logFile)) return { peak: 0, spawns: 0 };
	let running = 0;
	let peak = 0;
	let spawns = 0;
	for (const line of readFileSync(logFile, "utf8").split("\n")) {
		if (line === "S") {
			running += 1;
			spawns += 1;
			peak = Math.max(peak, running);
		} else if (line === "E") {
			running -= 1;
		}
	}
	return { peak, spawns };
}

function registryLines(registry: string): Array<Record<string, unknown>> {
	if (!existsSync(registry)) return [];
	return readFileSync(registry, "utf8")
		.split("\n")
		.filter((l) => l.trim())
		.map((l) => JSON.parse(l) as Record<string, unknown>);
}

async function waitForHealth(port: number, stderr: () => string): Promise<void> {
	const deadline = Date.now() + 8000;
	for (;;) {
		try {
			const res = await fetch(`http://127.0.0.1:${port}/health`);
			if (res.ok) return;
		} catch {
			/* not up yet */
		}
		if (Date.now() > deadline) throw new Error(`bridge never healthy. stderr: ${stderr()}`);
		await sleep(50);
	}
}

async function withServer(
	extraEnv: Record<string, string>,
	fn: (h: Harness) => Promise<void>,
): Promise<void> {
	const dir = mkdtempSync(join(tmpdir(), "bridge-test-"));
	const fake = join(dir, "fake-muse");
	writeFileSync(fake, FAKE_MUSE, { mode: 0o755 });
	const control = join(dir, "control");
	const logFile = join(dir, "muse.log");
	writeFileSync(control, "ok");
	const port = portCounter++;
	const statePath = join(dir, "breaker.json");
	const registry = join(dir, "queue.jsonl");
	let stderrBuf = "";
	const child = spawn("python3", [SERVER], {
		env: {
			...process.env,
			BRIDGE_PORT: String(port),
			BRIDGE_HOST: "127.0.0.1",
			BRIDGE_CLI_BIN: fake,
			STATE_PATH: statePath,
			REGISTRY_PATH: registry,
			BRIDGE_BREAKER_COOLDOWN_S: "1",
			BRIDGE_DRAIN_INTERVAL_S: "0.2",
			BRIDGE_QUEUE_TIMEOUT_S: "30",
			BRIDGE_REQUEST_TIMEOUT_S: "30",
			BRIDGE_CLI_TIMEOUT_S: "10",
			FAKE_MUSE_CONTROL: control,
			FAKE_MUSE_LOG: logFile,
			FAKE_MUSE_SLEEP: "0",
			...extraEnv,
		},
		stdio: ["ignore", "pipe", "pipe"],
	});
	child.stderr?.on("data", (d: Buffer) => {
		stderrBuf += d.toString();
	});
	const h: Harness = { port, dir, control, logFile, registry, child, stderr: () => stderrBuf };
	try {
		await waitForHealth(port, h.stderr);
		await fn(h);
	} finally {
		child.kill("SIGTERM");
		const { promise, resolve } = Promise.withResolvers<void>();
		child.once("exit", resolve);
		await promise;
		rmSync(dir, { recursive: true, force: true });
	}
}

async function health(port: number): Promise<Record<string, unknown>> {
	const res = await fetch(`http://127.0.0.1:${port}/health`);
	const body: Record<string, unknown> = (await res.json()) as Record<string, unknown>;
	return body;
}

async function extract(port: number, prompt: string): Promise<Response> {
	return fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ model: "fake", messages: [{ role: "user", content: prompt }] }),
	});
}

async function contentOf(res: Response): Promise<string> {
	const body = (await res.json()) as { choices: Array<{ message: { content: string } }> };
	return body.choices[0]?.message.content ?? "";
}

describe("lightrag-llm-bridge", () => {
	test("burst queue: 20 simultaneous requests complete with peak Muse processes <= 2", async () => {
		await withServer({ FAKE_MUSE_SLEEP: "0.15" }, async (h) => {
			const responses = await Promise.all(
				Array.from({ length: 20 }, (_, i) => extract(h.port, `burst prompt ${i}`)),
			);
			for (const res of responses) {
				expect(res.status).toBe(200);
				expect(res.headers.get("x-lightrag-llm")).toBe("real-model");
				expect(res.headers.get("x-extraction-provenance")).toBe("real-model");
				expect(await contentOf(res)).toBe("fake extraction output");
			}
			const { peak, spawns } = peakConcurrency(h.logFile);
			expect(spawns).toBe(20);
			expect(peak).toBeLessThanOrEqual(2);
			expect(peak).toBeGreaterThanOrEqual(2);
		});
	});

	test("breaker open/probe: subscription exhaustion opens the breaker, degraded is served while open, one probe closes it", async () => {
		await withServer({ FAKE_MUSE_SLEEP: "0.4" }, async (h) => {
			// Subscription-exhausted fake CLI: first request errors and opens the breaker.
			writeFileSync(h.control, "subscription");
			const first = await extract(h.port, "breaker probe prompt");
			expect(first.status).toBe(503);
			const firstBody = (await first.json()) as { error: { code: string } };
			expect(firstBody.error.code).toBe("subscription_exhausted");
			expect((await health(h.port)).breaker).toBe("open");
			expect(peakConcurrency(h.logFile).spawns).toBe(1);

			// While open: labelled degraded, no CLI spawn, Retry-After set.
			const degraded = await extract(h.port, "degraded prompt");
			expect(degraded.status).toBe(200);
			expect(degraded.headers.get("x-lightrag-llm")).toBe("degraded");
			expect(degraded.headers.get("x-extraction-provenance")).toBe("degraded");
			expect(degraded.headers.get("retry-after")).not.toBeNull();
			expect(await contentOf(degraded)).toBe("<|COMPLETE|>");
			expect(peakConcurrency(h.logFile).spawns).toBe(1);

			// After the cooldown, a single probe goes through and closes the breaker.
			writeFileSync(h.control, "ok");
			await sleep(1200);
			const spawnsBeforeProbe = peakConcurrency(h.logFile).spawns;
			const probeResults = await Promise.all([
				extract(h.port, "probe a"),
				extract(h.port, "probe b"),
				extract(h.port, "probe c"),
			]);
			const real = probeResults.filter((r) => r.headers.get("x-extraction-provenance") === "real-model");
			expect(real.length).toBeGreaterThanOrEqual(1);
			expect(peakConcurrency(h.logFile).spawns - spawnsBeforeProbe).toBe(1);
			expect((await health(h.port)).breaker).toBe("closed");
		});
	});

	test("provenance queue drain: degraded set is queued exactly, and drains to zero when the real model is healthy again", async () => {
		await withServer({}, async (h) => {
			writeFileSync(h.control, "subscription");
			const opener = await extract(h.port, "open the breaker");
			expect(opener.status).toBe(503);

			const degradedPrompts = ["degraded doc one", "degraded doc two", "degraded doc three"];
			for (const prompt of degradedPrompts) {
				const res = await extract(h.port, prompt);
				expect(res.status).toBe(200);
				expect(res.headers.get("x-extraction-provenance")).toBe("degraded");
			}
			const queued = registryLines(h.registry).filter((e) => e.type === "queued");
			expect(queued.length).toBe(3);
			for (const entry of queued) expect(entry.provenance).toBe("degraded");
			expect((await health(h.port)).queue_depth).toBe(3);

			// Real model healthy again: probe closes the breaker, drainer empties the queue.
			writeFileSync(h.control, "ok");
			await sleep(1200);
			const probe = await extract(h.port, "closing probe");
			expect(probe.headers.get("x-extraction-provenance")).toBe("real-model");

			const deadline = Date.now() + 8000;
			for (;;) {
				if ((await health(h.port)).queue_depth === 0) break;
				if (Date.now() > deadline) throw new Error(`queue never drained. stderr: ${h.stderr()}`);
				await sleep(100);
			}
			const drained = registryLines(h.registry).filter((e) => e.type === "drained");
			expect(drained.length).toBe(3);
		});
	});

	test("session protocol: terminal text wins over deltas, stderr chatter is never served", async () => {
		await withServer({}, async (h) => {
			writeFileSync(h.control, "protocol");
			const res = await extract(h.port, "protocol prompt");
			expect(res.status).toBe(200);
			expect(await contentOf(res)).toBe("APPLE");
		});
	});

	test("empty stdout with stderr warnings is a 502, never cached chatter", async () => {
		await withServer({}, async (h) => {
			writeFileSync(h.control, "empty");
			const res = await extract(h.port, "empty prompt");
			expect(res.status).toBe(502);
			const body = (await res.json()) as { error: { code: string } };
			expect(body.error.code).toBe("cli_error");
		});
	});
});
