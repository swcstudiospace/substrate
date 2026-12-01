#!/usr/bin/env bun
/**
 * Ephemeral local test stack for the database-backed tests (`bun run test-stack start|wait|stop|status|url`).
 *
 * Finding it encodes: the `substrate-test-*` containers on a dev host were launched by ad hoc
 * `docker run` invocations — no compose file and no script owns them (unlike CI, which builds a
 * scratch Postgres from binaries, and unlike the rehearsal twin, which labels and tears down its
 * own containers). So `bun test` entrypoints (`*.pg.test.ts`) just read `SUBSTRATE_TEST_PG_URL`
 * and skip when it is unset, and a developer had to hand-assemble the stack and remember to clean
 * up its volumes. This script is that missing mechanism: `start` creates (or adopts, or reuses)
 * the stack, waits until it is healthy and prints the export line the entrypoints read; `stop`
 * removes the containers AND their volumes, so no test data survives between runs — except the
 * PG member, which is adopted as-is when `substrate-test-pg-5432` already serves the AGENTS.md
 * scratch contract (`127.0.0.1:5432`, database `substrate_test`) and is never removed, reconfigured,
 * or given a healthcheck by this script. An adopted PG is externally owned scratch: `stop` leaves
 * it (and its anonymous volume) alone and only tears down what this script created.
 *
 * Test data is fixture data: every `.pg.test.ts` entrypoint seeds its own rows under a per-run
 * marker and sweeps them in `afterAll`, so `stop` destroying volumes is safe by construction.
 * If a test ever depends on data it did not seed, that is a bug in the test — report it, do not
 * work around it here.
 *
 * Usage: bun run test-stack <start|wait|stop|status|url> [--timeout SEC] [--help]
 *
 * Exit codes: 0 the stack is up / down / healthy as asked, 1 a container never became healthy,
 * 2 bad usage or a refusal (including any attempt to touch a container or volume outside the
 * test set — production names are always refused).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

export class TestStackRefused extends Error {}

/** The PG member of the test set: the AGENTS.md scratch-PG contract on :5432. Adopted when it
 * already serves, created canonical (postgres:16, named volume, healthcheck) otherwise. */
export const TEST_PG_CONTAINER = "substrate-test-pg-5432" as const;

/** Exact container names this script may create, start, stop or remove. Nothing else. Ever. */
export const TEST_CONTAINERS = [
	TEST_PG_CONTAINER,
	"substrate-test-dragonfly",
	"substrate-test-greptime",
] as const;

export type TestContainerName = (typeof TEST_CONTAINERS)[number];

/** Named volume a canonical PG create owns. An adopted PG keeps its own (anonymous) volume,
 * which this script never touches. */
export const TEST_PG_VOLUME = "substrate-test-pg-5432-data" as const;

/** Exact volumes `stop` may remove. */
export const TEST_VOLUMES = ["substrate-test-greptime-data", TEST_PG_VOLUME] as const;

export type TestVolumeName = (typeof TEST_VOLUMES)[number];

/** Loopback host ports. :5432 is the AGENTS.md scratch-PG contract (prod lives on 25432/26379). */
export const TEST_PG_PORT = 5432;
export const TEST_DRAGONFLY_PORT = 16379;
export const TEST_GREPTIME_HTTP_PORT = 14000;
export const TEST_GREPTIME_RPC_PORT = 14001;

/** CI scratch shape (`postgres` superuser, `substrate_test` database, trust-or-password auth). */
export const TEST_PG_USER = "postgres";
export const TEST_PG_DB = "substrate_test";

export const PG_IMAGE = "postgres:16";
export const DRAGONFLY_IMAGE = "docker.dragonflydb.io/dragonflydb/dragonfly:latest";
export const GREPTIME_IMAGE = "greptime/greptimedb:v1.1.4";

/** Baked-in create-path limits: U2 idle snapshot +100% headroom on a 64MiB grid (swap == memory,
 * so a runaway is OOM-killed instead of spilling into swap). The adopted PG is never updated.
 * Dragonfly is the exception: v2.1 demands ~256MiB per io thread and exits below it, so it runs
 * single-threaded (`--proactor_threads=1`, plenty for a test cache) under a 320m ceiling. */
export const TEST_PG_MEMORY = "128m";
export const TEST_DRAGONFLY_MEMORY = "320m";
export const TEST_GREPTIME_MEMORY = "320m";

/** Baked-in create-path CPU caps (`--cpus`, fractional): ~2x p95 CPU under load.
 * Measurement basis (2026-12-01, 8-vCPU dev host, `docker stats` snapshot): prod
 * members as the load proxy — pg ~3% (0.03 CPU), dragonfly ~5% (0.05 CPU),
 * greptime ~25% (0.25 CPU, the hottest member) — plus an idle test PG at 0.00%.
 * Test load is fixture-seeded `.pg.test.ts` traffic (lighter than prod), so p95
 * under a test run is estimated at PG/dragonfly <=0.25 CPU and greptime <=0.50 CPU
 * (single-threaded dragonfly cannot exceed 1 CPU by construction); each cap is 2x
 * that p95. Unlike memory, CPU is compressible (throttle, never OOM-kill), so the
 * grid rounds UP to leave burst room. Applied on `docker run` only — the adopted PG
 * and any already-created container keep their existing limits until recreated
 * (`stop` then `start`). To re-measure: put the stack under a real test run and use
 * `scripts/p95-container-limits-measure.sh --cpu` (samples `docker stats` %CPU, takes
 * the p95, suggests 2x caps). */
export const TEST_PG_CPUS = "0.50";
export const TEST_DRAGONFLY_CPUS = "0.50";
export const TEST_GREPTIME_CPUS = "1.0";

/** Label every container this script creates carries; `status` filters on it secondarily. */
export const TEST_STACK_LABEL = "substrate.test-stack";

export const DEFAULT_TIMEOUT_MS = 90_000;
export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 600_000;

export const USAGE = `Usage: bun run test-stack <command> [options]

Owns the ephemeral local test stack for the database-backed tests (*.pg.test.ts).

Commands:
  start            create (or reuse) the test containers, wait until healthy,
                   print: export SUBSTRATE_TEST_PG_URL='…'
  wait             wait until the existing stack is healthy (creates nothing)
  stop [name]      remove the test containers AND their volumes (default: all;
                   an adopted PG is never removed)
  status           list the test containers and their health
  url              print the export line for the managed stack

Options:
  --timeout SEC    how long start/wait waits for health (default 90, 1..600)
  -h, --help       print this help

The test set is exactly: ${TEST_CONTAINERS.join(", ")}.
Anything else — including substrate-prod-* — is refused, never touched.
Test data is fixture data: stop destroys volumes and the tests reseed.
The PG member is adopted as-is when substrate-test-pg-5432 already serves 127.0.0.1:5432
(externally owned scratch: never removed, reconfigured, or healthchecked here).
`;

/** Refuse any name outside the test set. Production names fail here, never at docker. */
export function assertTestContainer(name: string): TestContainerName {
	for (const allowed of TEST_CONTAINERS) {
		if (name === allowed) return allowed;
	}
	throw new TestStackRefused(`refusing to touch ${name}: not in the test set (${TEST_CONTAINERS.join(", ")})`);
}

/** Refuse any volume outside the test set. */
export function assertTestVolume(name: string): TestVolumeName {
	for (const allowed of TEST_VOLUMES) {
		if (name === allowed) return allowed;
	}
	throw new TestStackRefused(`refusing to remove volume ${name}: not in the test set (${TEST_VOLUMES.join(", ")})`);
}

/** Directory holding the generated scratch password (0600). Outside the repo, never committed. */
export function stateDir(): string {
	return join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "substrate-test-stack");
}

export function passwordPath(): string {
	return join(stateDir(), "pg-password");
}

/** Marker written when this script creates the PG container. An adopted PG has no marker, and
 * `stop` never removes a PG without one. */
export function pgManagedMarkerPath(): string {
	return join(stateDir(), "pg-managed");
}

/** The export line the `.pg.test.ts` entrypoints read. */
export function pgUrl(password: string): string {
	return pgUrlFor(TEST_PG_USER, password, TEST_PG_DB);
}

/** Same shape with explicit credentials (the adopted PG reports its own user/database). */
export function pgUrlFor(user: string, password: string, database: string): string {
	return `postgres://${user}:${password}@127.0.0.1:${TEST_PG_PORT}/${database}`;
}

export interface StackArgs {
	command: "start" | "wait" | "stop" | "status" | "url" | "help";
	stopName: string | null;
	timeoutMs: number;
}

/** Parse the command line; returns `{ error }` for an unknown command, flag or value. */
export function parseArgs(argv: string[]): { args: StackArgs } | { error: string } {
	let command: StackArgs["command"] | null = null;
	let stopName: string | null = null;
	let timeoutMs = DEFAULT_TIMEOUT_MS;
	const rest: string[] = [];
	for (const arg of argv) {
		if (arg === "-h" || arg === "--help") return { args: { command: "help", stopName: null, timeoutMs } };
		if (arg.startsWith("--timeout=")) {
			const secs = Number(arg.slice("--timeout=".length));
			if (!Number.isInteger(secs) || secs < 1 || secs > 600) {
				return { error: `--timeout takes an integer 1..600 (seconds), got ${arg.slice("--timeout=".length)}` };
			}
			timeoutMs = secs * 1000;
			continue;
		}
		if (arg.startsWith("-")) return { error: `unknown flag ${arg}` };
		rest.push(arg);
	}
	for (const token of rest) {
		if (command === null && (token === "start" || token === "wait" || token === "stop" || token === "status" || token === "url")) {
			command = token;
			continue;
		}
		if (command === "stop" && stopName === null) {
			stopName = token;
			continue;
		}
		return { error: `unexpected argument ${token}` };
	}
	if (command === null) return { error: "missing command: start|wait|stop|status|url" };
	return { args: { command, stopName, timeoutMs } };
}

interface DockerResult {
	ok: boolean;
	out: string;
	err: string;
}

function docker(args: string[], extraEnv?: Record<string, string>): DockerResult {
	const run = Bun.spawnSync(["docker", ...args], {
		stdout: "pipe",
		stderr: "pipe",
		env: { ...process.env, ...extraEnv },
	});
	return {
		ok: run.exitCode === 0,
		out: run.stdout.toString(),
		err: run.stderr.toString(),
	};
}

/** Container ids for the exact test names (running or not). Never a filter that can match more. */
export function existingTestContainers(): Map<TestContainerName, string> {
	const found = new Map<TestContainerName, string>();
	for (const name of TEST_CONTAINERS) {
		const ps = docker(["ps", "-aq", "--filter", `name=^/${name}$`]);
		if (!ps.ok) continue;
		const id = ps.out.trim().split("\n").map((line) => line.trim()).filter((line) => line.length > 0)[0];
		if (id !== undefined) found.set(name, id);
	}
	return found;
}

function readPassword(): string | null {
	try {
		if (!existsSync(passwordPath())) return null;
		const password = readFileSync(passwordPath(), "utf8").trim();
		return password.length > 0 ? password : null;
	} catch {
		return null;
	}
}

function writePassword(password: string): void {
	mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
	writeFileSync(passwordPath(), `${password}\n`, { mode: 0o600 });
	try {
		chmodSync(passwordPath(), 0o600);
	} catch {
		// The mode argument already applied; a chmod failure changes nothing.
	}
}

/** Credentials the adopted PG reports about itself, via a read-only `docker inspect` of its
 * own Env (the database itself is never queried for credentials). `null` when absent. */
function inspectPgCredentials(): { user: string; password: string; database: string } | null {
	const probe = docker(["inspect", "-f", "{{json .Config.Env}}", TEST_PG_CONTAINER]);
	if (!probe.ok) return null;
	let env: unknown;
	try {
		env = JSON.parse(probe.out);
	} catch {
		return null;
	}
	if (!Array.isArray(env)) return null;
	const get = (key: string): string | null => {
		for (const entry of env) {
			if (typeof entry === "string" && entry.startsWith(`${key}=`)) return entry.slice(key.length + 1);
		}
		return null;
	};
	return {
		user: get("POSTGRES_USER") ?? "postgres",
		password: get("POSTGRES_PASSWORD") ?? "",
		database: get("POSTGRES_DB") ?? "substrate_test",
	};
}

function ensurePgContainer(password: string, created: TestContainerName[]): void {
	const ps = docker(["ps", "-aq", "--filter", `name=^/${TEST_PG_CONTAINER}$`]);
	const id = ps.out.trim().split("\n").map((line) => line.trim()).filter((line) => line.length > 0)[0];
	if (id !== undefined) {
		// Adopted as-is: externally owned scratch. Start it when stopped, but never
		// reconfigure it — no healthcheck injection, no volume changes, no limits.
		const running = docker(["inspect", "-f", "{{.State.Running}}", TEST_PG_CONTAINER]);
		if (running.out.trim() !== "true") docker(["start", TEST_PG_CONTAINER]);
		return;
	}
	const run = docker(
		[
			"run",
			"-d",
			"--name",
			TEST_PG_CONTAINER,
			"--label",
			`${TEST_STACK_LABEL}=managed`,
			"-p",
			`127.0.0.1:${TEST_PG_PORT}:5432`,
			"--memory",
			TEST_PG_MEMORY,
			"--memory-swap",
			TEST_PG_MEMORY,
			"--cpus",
			TEST_PG_CPUS,
			"-v",
			`${TEST_PG_VOLUME}:/var/lib/postgresql/data`,
			"-e",
			"POSTGRES_USER",
			"-e",
			"POSTGRES_DB",
			"-e",
			"POSTGRES_PASSWORD",
			"--health-cmd",
			// Unix-socket probe: stock-image `local trust` needs no password, while a
			// `-h 127.0.0.1` probe would fail closed on scram without one.
			`pg_isready -U ${TEST_PG_USER} -d ${TEST_PG_DB}`,
			"--health-interval",
			"2s",
			"--health-retries",
			"60",
			PG_IMAGE,
		],
		{ POSTGRES_USER: TEST_PG_USER, POSTGRES_DB: TEST_PG_DB, POSTGRES_PASSWORD: password },
	);
	if (!run.ok) {
		throw new TestStackRefused(`scratch postgres failed to start: ${run.err.trim().split("\n")[0] ?? "unknown"}`);
	}
	created.push(TEST_PG_CONTAINER);
	writeFileSync(pgManagedMarkerPath(), "managed\n");
}

function ensureDragonflyContainer(created: TestContainerName[]): void {
	const ps = docker(["ps", "-aq", "--filter", "name=^/substrate-test-dragonfly$"]);
	const id = ps.out.trim().split("\n").map((line) => line.trim()).filter((line) => line.length > 0)[0];
	if (id !== undefined) {
		const running = docker(["inspect", "-f", "{{.State.Running}}", "substrate-test-dragonfly"]);
		if (running.out.trim() !== "true") docker(["start", "substrate-test-dragonfly"]);
		return;
	}
	const run = docker([
		"run",
		"-d",
		"--name",
		"substrate-test-dragonfly",
		"--label",
		`${TEST_STACK_LABEL}=managed`,
		"-p",
		`127.0.0.1:${TEST_DRAGONFLY_PORT}:6379`,
		"--memory",
		TEST_DRAGONFLY_MEMORY,
		"--memory-swap",
		TEST_DRAGONFLY_MEMORY,
		"--cpus",
		TEST_DRAGONFLY_CPUS,
		"--health-cmd",
		"redis-cli -p 6379 ping",
		"--health-interval",
		"2s",
		"--health-retries",
		"60",
		DRAGONFLY_IMAGE,
		// Single-threaded: v2.1 requires ~256MiB per io thread and exits otherwise; one
		// thread is plenty for the fixture-seeded test cache. (Proven: 8 threads exit under 64m.)
		"--proactor_threads",
		"1",
	]);
	if (!run.ok) {
		throw new TestStackRefused(`scratch dragonfly failed to start: ${run.err.trim().split("\n")[0] ?? "unknown"}`);
	}
	created.push("substrate-test-dragonfly");
}

function ensureGreptimeContainer(created: TestContainerName[]): void {
	const ps = docker(["ps", "-aq", "--filter", "name=^/substrate-test-greptime$"]);
	const id = ps.out.trim().split("\n").map((line) => line.trim()).filter((line) => line.length > 0)[0];
	if (id !== undefined) {
		const running = docker(["inspect", "-f", "{{.State.Running}}", "substrate-test-greptime"]);
		if (running.out.trim() !== "true") docker(["start", "substrate-test-greptime"]);
		return;
	}
	// No in-image healthcheck (the image ships no curl): readiness is the
	// host-side /health poll in `containerHealthy`. Loopback-bound only.
	const run = docker([
		"run",
		"-d",
		"--name",
		"substrate-test-greptime",
		"--label",
		`${TEST_STACK_LABEL}=managed`,
		"-p",
		`127.0.0.1:${TEST_GREPTIME_HTTP_PORT}:4000`,
		"-p",
		`127.0.0.1:${TEST_GREPTIME_RPC_PORT}:4001`,
		"--memory",
		TEST_GREPTIME_MEMORY,
		"--memory-swap",
		TEST_GREPTIME_MEMORY,
		"--cpus",
		TEST_GREPTIME_CPUS,
		"-v",
		"substrate-test-greptime-data:/greptimedb_data",
		GREPTIME_IMAGE,
		"standalone",
		"start",
		"--http-addr",
		"0.0.0.0:4000",
		"--rpc-bind-addr",
		"0.0.0.0:4001",
		"--data-home",
		"/greptimedb_data",
	]);
	if (!run.ok) {
		throw new TestStackRefused(`scratch greptime failed to start: ${run.err.trim().split("\n")[0] ?? "unknown"}`);
	}
	created.push("substrate-test-greptime");
}

async function containerHealthy(name: TestContainerName): Promise<boolean> {
	if (name === "substrate-test-greptime") {
		try {
			const response = await fetch(`http://127.0.0.1:${TEST_GREPTIME_HTTP_PORT}/health`, {
				signal: AbortSignal.timeout(2000),
			});
			return response.status === 200;
		} catch {
			return false;
		}
	}
	if (name === TEST_PG_CONTAINER) {
		// The adopted scratch carries no healthcheck (and this script never injects one),
		// so readiness is the image's own `pg_isready` over `docker exec`: a read-only
		// probe, no configuration change. TCP first (proves the loopback mapping), then
		// the unix socket as a fallback.
		const creds = inspectPgCredentials();
		if (creds === null) return false;
		const tcp = docker(["exec", TEST_PG_CONTAINER, "pg_isready", "-h", "127.0.0.1", "-U", creds.user, "-d", creds.database]);
		if (tcp.ok) return true;
		const sock = docker(["exec", TEST_PG_CONTAINER, "pg_isready", "-U", creds.user, "-d", creds.database]);
		return sock.ok;
	}
	const probe = docker(["inspect", "-f", "{{.State.Health.Status}}", name]);
	return probe.ok && probe.out.trim() === "healthy";
}

async function waitHealthy(timeoutMs: number): Promise<TestContainerName[]> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const results = await Promise.all(
			TEST_CONTAINERS.map(async (name) => ({ name, ok: await containerHealthy(name) })),
		);
		const unwell = results.filter((entry) => !entry.ok).map((entry) => entry.name);
		if (unwell.length === 0) return [];
		if (Date.now() >= deadline) return unwell;
		await Bun.sleep(1000);
	}
}

/** Remove exactly the named test containers and volumes. Every name is guarded first. */
export function removeStack(names: readonly string[], volumes: readonly string[]): { removed: string[]; missing: string[] } {
	const removed: string[] = [];
	const missing: string[] = [];
	for (const raw of names) {
		const name = assertTestContainer(raw);
		const ps = docker(["ps", "-aq", "--filter", `name=^/${name}$`]);
		const id = ps.out.trim().split("\n").map((line) => line.trim()).filter((line) => line.length > 0)[0];
		if (id === undefined) {
			missing.push(name);
			continue;
		}
		const rm = docker(["rm", "-f", name]);
		if (!rm.ok) throw new TestStackRefused(`could not remove ${name}: ${rm.err.trim().split("\n")[0] ?? "unknown"}`);
		removed.push(name);
	}
	for (const raw of volumes) {
		const volume = assertTestVolume(raw);
		docker(["volume", "rm", volume]);
	}
	return { removed, missing };
}

async function cmdStart(timeoutMs: number): Promise<number> {
	// The adopted PG carries no managed password state (it predates this script by design),
	// so only a canonical PG create needs the stored secret. Generate it when missing.
	let password = readPassword();
	if (password === null) {
		password = randomBytes(24).toString("hex");
		writePassword(password);
	}
	const created: TestContainerName[] = [];
	try {
		ensurePgContainer(password, created);
		ensureDragonflyContainer(created);
		ensureGreptimeContainer(created);
	} catch (error) {
		if (error instanceof TestStackRefused) {
			process.stderr.write(`[test-stack] ${error.message}\n`);
			return 2;
		}
		throw error;
	}
	const unwell = await waitHealthy(timeoutMs);
	if (unwell.length > 0) {
		if (created.length > 0) removeStack(created, []);
		process.stderr.write(`[test-stack] unhealthy after timeout, removed what this run started: ${unwell.join(", ")}\n`);
		return 1;
	}
	// The adopted PG authenticates with its own Env credentials (read-only from inspect);
	// a canonical create uses the managed secret above.
	const creds = inspectPgCredentials();
	const url =
		creds !== null && creds.password.length > 0
			? pgUrlFor(creds.user, creds.password, creds.database)
			: pgUrl(password);
	process.stdout.write(`export SUBSTRATE_TEST_PG_URL='${url}'\n`);
	return 0;
}

async function cmdWait(timeoutMs: number): Promise<number> {
	const existing = existingTestContainers();
	if (existing.size === 0) {
		process.stderr.write("[test-stack] refusing: no test containers exist; `start` creates them.\n");
		return 2;
	}
	const unwell = await waitHealthy(timeoutMs);
	if (unwell.length > 0) {
		process.stderr.write(`[test-stack] unhealthy after timeout: ${unwell.join(", ")}\n`);
		return 1;
	}
	process.stdout.write(`healthy: ${TEST_CONTAINERS.join(", ")}\n`);
	return 0;
}

function cmdStop(stopName: string | null): number {
	const pgManaged = existsSync(pgManagedMarkerPath());
	let names: TestContainerName[];
	let volumes: string[];
	if (stopName === null) {
		// An adopted PG is externally owned scratch: leave it (and its volume) running.
		names = [...TEST_CONTAINERS].filter((name) => name !== TEST_PG_CONTAINER || pgManaged);
		volumes = [...TEST_VOLUMES];
	} else if (stopName === TEST_PG_CONTAINER && !pgManaged) {
		process.stderr.write(
			`[test-stack] refusing: ${TEST_PG_CONTAINER} is adopted, not created by this script (externally owned scratch).\n` +
				"It stays running; remove it yourself with docker if you really mean it.\n",
		);
		return 2;
	} else {
		const name = assertTestContainer(stopName);
		names = [name];
		volumes =
			name === TEST_PG_CONTAINER ? [TEST_PG_VOLUME] : name === "substrate-test-greptime" ? ["substrate-test-greptime-data"] : [];
	}
	try {
		const { removed, missing } = removeStack(names, volumes);
		if (names.includes(TEST_PG_CONTAINER)) {
			try {
				rmSync(pgManagedMarkerPath(), { force: true });
			} catch {
				// Marker already gone; the PG is down either way.
			}
		}
		if (stopName === null) {
			try {
				rmSync(passwordPath(), { force: true });
			} catch {
				// State already gone; the stack is down either way.
			}
		}
		for (const name of removed) process.stdout.write(`removed ${name}\n`);
		for (const name of missing) process.stdout.write(`absent ${name}\n`);
		return 0;
	} catch (error) {
		if (error instanceof TestStackRefused) {
			process.stderr.write(`[test-stack] ${error.message}\n`);
			return 2;
		}
		throw error;
	}
}

function cmdStatus(): number {
	for (const name of TEST_CONTAINERS) {
		const ps = docker(["ps", "--filter", `name=^/${name}$`, "--format", "{{.Names}} {{.Status}}"]);
		const line = ps.out.trim();
		process.stdout.write(`${name}: ${line.length > 0 ? line : "absent"}\n`);
	}
	// Same-prefix strays this script never touches (e.g. a second ad hoc pg).
	const all = docker(["ps", "-a", "--filter", "name=substrate-test-", "--format", "{{.Names}}"]);
	const known = new Set<string>(TEST_CONTAINERS);
	for (const line of all.out.split("\n")) {
		const stray = line.trim();
		if (stray.length > 0 && !known.has(stray)) {
			process.stdout.write(`stray (unmanaged, never touched): ${stray}\n`);
		}
	}
	return 0;
}

function cmdUrl(): number {
	const creds = inspectPgCredentials();
	if (creds === null) {
		process.stderr.write("[test-stack] refusing: no test PG (run `start` first).\n");
		return 2;
	}
	const stored = readPassword();
	const effective = creds.password.length > 0 ? creds.password : stored;
	if (effective === null) {
		process.stderr.write("[test-stack] refusing: adopted PG sets no password and no managed state exists.\n");
		return 2;
	}
	process.stdout.write(`export SUBSTRATE_TEST_PG_URL='${pgUrlFor(creds.user, effective, creds.database)}'\n`);
	return 0;
}

export async function main(argv: string[]): Promise<number> {
	const parsed = parseArgs(argv);
	if ("error" in parsed) {
		process.stderr.write(`[test-stack] ${parsed.error}\n${USAGE}`);
		return 2;
	}
	switch (parsed.args.command) {
		case "help":
			process.stdout.write(USAGE);
			return 0;
		case "start":
			return cmdStart(parsed.args.timeoutMs);
		case "wait":
			return cmdWait(parsed.args.timeoutMs);
		case "stop":
			return cmdStop(parsed.args.stopName);
		case "status":
			return cmdStatus();
		case "url":
			return cmdUrl();
	}
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
