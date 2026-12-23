/**
 * The hosted read copies (v1.19 phase 131): boot settings, the read-only guard (XFD-23), the outage drill per hosted store
 * (XFD-28) and the sentinel check that no status surface carries a host, user or credential (XFD-27). Every store here is a
 * fake or a loopback socket; hosted hostnames use the reserved `.invalid` domain, which never resolves.
 */
import { callPlane } from "@substrate/observability";
import type { SQL } from "bun";
import { describe, expect, test } from "bun:test";
import { type CacheRedis, ReadThroughCache, bunRedis } from "../cache.ts";
import { ConfigError, loadConfig } from "../config.ts";
import { placeRoute } from "../dataplane-router.ts";
import { buildFabricCompliance } from "../fabric/compliance.ts";
import { buildFabricSuggestions } from "../fabric/optimize.ts";
import { gatherFabricFacts } from "../fabric/gather.ts";
import { buildFabricStatus, type CloudStatusRow } from "../fabric/status.ts";
import type { IndexStore } from "../index-store.ts";
import { Substrate } from "../service.ts";
import { CloudPlane, readPlaced } from "./cloud.ts";
import { createDatabendClient } from "./databend.ts";
import { withWarehouseCloud } from "./databend-cloud.ts";
import { CloudWriteRefused, type ReadCopyPort, TimescaleCloudPlane, assertIndexRead, sqlReadCopyPort } from "./timescale-cloud.ts";

const SENTINEL = { host: "zq-host-sentinel", user: "zq-user-sentinel", password: "zq-pass-sentinel" };
const AUTH = `${SENTINEL.user}:${SENTINEL.password}`;
const SUFFIX = "cloud.invalid";
const TWIN_PG = "postgres://twin@127.0.0.1:1/index";
const LOCAL_PG = "postgres://local@127.0.0.1:1/index";

/** A tagged-template client that records each statement and answers `rows`. */
function recordingSql(rows: unknown[] | (() => Promise<unknown[]>), sent: string[]): SQL {
	const tag = async (strings: readonly string[]) => {
		sent.push(strings.join("?"));
		return typeof rows === "function" ? rows() : rows;
	};
	return Object.assign(tag, {
		unsafe: async (text: string) => {
			sent.push(text);
			return rows;
		},
		begin: async () => {
			sent.push("BEGIN");
		},
	}) as unknown as SQL;
}

function fakePort(rows: unknown[] | (() => Promise<unknown[]>)): ReadCopyPort & { sent: string[]; opened: number; closed: boolean } {
	const port = {
		sent: [] as string[],
		opened: 0,
		closed: false,
		transaction: async <T>(work: (sql: SQL) => Promise<T>): Promise<T> => {
			port.opened += 1;
			return work(recordingSql(rows, port.sent));
		},
		close: async () => {
			port.closed = true;
		},
	};
	return port;
}

const never = (): Promise<never> => new Promise(() => {});
const CLOUD_GRAPH = { graph_id: "from-cloud", repo: null };
const LOCAL_GRAPH = { graph_id: "from-local", repo: null };

/** A service whose local index answers one graph and whose hosted copy is `port`. The placed read is called directly. */
function serviceWith(env: Record<string, string>, stores: Record<string, unknown> = {}) {
	const reads: string[] = [];
	const index = {
		recentGraphs: async () => {
			reads.push("local");
			return [LOCAL_GRAPH];
		},
	};
	const substrate = new Substrate(loadConfig(env), { index: index as unknown as IndexStore, greptime: null, cache: new ReadThroughCache({ redis: null, enabled: false, log: () => {} }), steering: { history: null, liveSessions: null }, ...stores });
	const recent = () => (substrate as unknown as { recentGraphsPlaced(index: unknown, sinceMs: number, limit: number): Promise<unknown[]> }).recentGraphsPlaced(index, 0, 10);
	return { substrate, recent, reads };
}

async function cloudRowsOf(substrate: Substrate): Promise<CloudStatusRow[]> {
	return buildFabricStatus(await gatherFabricFacts(substrate.fabricSources())).cloud ?? [];
}

describe("boot settings", () => {
	const message = (env: Record<string, string>): string => {
		try {
			loadConfig(env);
		} catch (error) {
			expect(error).toBeInstanceOf(ConfigError);
			return error instanceof Error ? error.message : "";
		}
		return "";
	};

	test("nothing set: no hosted copy, no cloud class and no suffix", () => {
		const config = loadConfig({});
		expect(config.cloudPlanes).toEqual({ index: null, databend: null });
		expect(config.dbEndpoints.cloudSuffixes).toEqual([]);
	});

	test("a hosted URL needs TLS and a listed suffix; the refusal names the variable and never the value", () => {
		const base = { SUBSTRATE_PG_URL: LOCAL_PG, SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX };
		const url = (query: string) => `postgres://${AUTH}@${SENTINEL.host}.${SUFFIX}:5432/db${query}`;
		expect(loadConfig({ ...base, SUBSTRATE_INDEX_CLOUD_URL: url("?sslmode=verify-full") }).cloudPlanes.index?.endpointClass).toBe("cloud-tls");
		// F-4/F-5: case/alias spellings and pooler modes (require/verify-ca) are accepted, not refused.
		for (const q of ["?sslmode=require", "?sslmode=verify-ca", "?ssl-mode=verify-full", "?ssl_mode=verify-full", "?SSLMODE=verify-full", "?sslmode=VERIFY-FULL"]) {
			expect(loadConfig({ ...base, SUBSTRATE_INDEX_CLOUD_URL: url(q) }).cloudPlanes.index?.endpointClass).toBe("cloud-tls");
		}
		expect(loadConfig({ ...base, SUBSTRATE_INDEX_CLOUD_URL: TWIN_PG }).cloudPlanes.index?.endpointClass).toBe("loopback");
		const refused: Record<string, string>[] = [
			{ ...base, SUBSTRATE_INDEX_CLOUD_URL: url("") },
			{ ...base, SUBSTRATE_INDEX_CLOUD_URL: url("?sslmode=prefer") },
			{ ...base, SUBSTRATE_INDEX_CLOUD_URL: url("?sslmode=require&sslmode=verify-full") },
			{ ...base, SUBSTRATE_INDEX_CLOUD_URL: url("?sslmode=verify-full&sslmode=require") },
			{ ...base, SUBSTRATE_INDEX_CLOUD_URL: url("?sslmode=verify-full&sslmode=verify-full") },
			{ ...base, SUBSTRATE_INDEX_CLOUD_URL: url("?sslmode=require&ssl-mode=disable") },
			{ SUBSTRATE_PG_URL: LOCAL_PG, SUBSTRATE_INDEX_CLOUD_URL: url("?sslmode=require") },
			{ SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX, SUBSTRATE_INDEX_CLOUD_URL: url("?sslmode=require") },
			{ ...base, SUBSTRATE_INDEX_CLOUD_URL: `https://${AUTH}@${SENTINEL.host}.${SUFFIX}` },
		];
		for (const env of refused) {
			const text = message(env);
			expect(text).toContain("SUBSTRATE_INDEX_CLOUD_URL");
			for (const secret of Object.values(SENTINEL)) expect(text).not.toContain(secret);
		}
	});

	test("the warehouse twin is off by default, needs its URL when on, and needs the local warehouse to be read", () => {
		const twin = { DATABEND_CLOUD_URL: "http://127.0.0.1:1" };
		expect(loadConfig(twin).cloudPlanes.databend).toBeNull();
		expect(loadConfig({ ...twin, SUBSTRATE_DATABEND: "Shadow" }).cloudPlanes.databend).toMatchObject({ mode: "shadow", endpointClass: "loopback", user: "root", password: "" });
		expect(message({ SUBSTRATE_DATABEND: "shadow" })).toContain("DATABEND_CLOUD_URL");
		expect(message({ SUBSTRATE_DATABEND: "on" })).toContain("SUBSTRATE_DATABEND");
		expect(message({ ...twin, SUBSTRATE_DATABEND: "enforce" })).toContain("DATABEND_URL");
		expect(message({ DATABEND_CLOUD_URL: `http://${SENTINEL.host}.${SUFFIX}`, SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX, SUBSTRATE_DATABEND: "shadow" })).not.toContain(SENTINEL.host);
	});

	test("F-2: plaintext TEI/Anda cloud URLs boot under warn (default) and refuse only under enforce", () => {
		const env = { SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX };
		expect(loadConfig({ ...env, TEI_URL: `http://x.${SUFFIX}:8080` }).dbEndpoints.tei).toBe("direct");
		expect(loadConfig({ ...env, ANDA_NEXUS_URL: `http://x.${SUFFIX}:8080` }).dbEndpoints.anda).toBe("direct");
		expect(message({ ...env, TEI_URL: `http://x.${SUFFIX}:8080`, SUBSTRATE_DB_ENDPOINT_POLICY: "enforce" })).toContain("TEI_URL is a direct endpoint");
		expect(message({ ...env, ANDA_NEXUS_URL: `http://x.${SUFFIX}:8080`, SUBSTRATE_DB_ENDPOINT_POLICY: "enforce" })).toContain("ANDA_NEXUS_URL is a direct endpoint");
		// Malformed sslmode spellings the driver ignores must not read as cloud-tls (F-3).
		const malformed = (q: string) => `postgres://${AUTH}@${SENTINEL.host}.${SUFFIX}:5432/db${q}`;
		for (const q of ["?ssl--mode=require", "?s_s_l_m_o_d_e=require", "?sslmode_=require"]) {
			expect(message({ SUBSTRATE_PG_URL: LOCAL_PG, SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX, SUBSTRATE_INDEX_CLOUD_URL: malformed(q) })).toContain("SUBSTRATE_INDEX_CLOUD_URL");
		}
	});

	test("under a listed suffix plaintext refuses boot, and so does an authoritative store, in warn mode too", () => {
		const env = { SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX };
		expect(message({ ...env, DRAGONFLY_URL: `redis://x.${SUFFIX}:6379` })).toContain("DRAGONFLY_URL is a plaintext URL");
		expect(message({ ...env, DATABEND_URL: `http://x.${SUFFIX}` })).toContain("DATABEND_URL is a plaintext URL");
		expect(message({ ...env, SUBSTRATE_PG_URL: `postgres://x.${SUFFIX}/db?sslmode=verify-full` })).toContain("authoritative");
		expect(message({ ...env, SUBSTRATE_PG_URL: `postgres://x.${SUFFIX}/db`, SUBSTRATE_DB_PROXY_ALLOW: `x.${SUFFIX}:5432` })).toContain("plaintext");
		const accepted = loadConfig({ ...env, DRAGONFLY_URL: `rediss://x.${SUFFIX}:6379`, DATABEND_URL: `https://x.${SUFFIX}`, SUBSTRATE_DB_ENDPOINT_POLICY: "enforce" });
		expect(accepted.dbEndpoints).toMatchObject({ classes: { dragonfly: "cloud-tls" }, databend: "cloud-tls" });
		expect(accepted.cacheEnabled).toBe(true);
	});
});

describe("XFD-23: the hosted index copy is read-only", () => {
	test("the guard accepts plain reads and refuses writes, locks, session changes and anything it cannot read simply", () => {
		for (const ok of ["select 1", "SELECT * FROM t WHERE updated_at > $1 ORDER BY updated DESC;", "with a as (select 1) select * from a", "select 'delete from t; drop' as text", "select 1 -- delete\n, 2"]) {
			expect(() => assertIndexRead(ok)).not.toThrow();
		}
		for (const bad of [
			"insert into t values (1)",
			"UPDATE t SET a = 1",
			"with gone as (delete from t returning *) select * from gone",
			"select * into copy from t",
			"select * from t for update",
			"select * from t for share",
			"select 1; drop table t",
			"select setval('s', 1)",
			"select pg_advisory_lock(1)",
			"set default_transaction_read_only = off",
			"select E'\\'' , delete from t --'",
			"select U&'\\0027' from t",
			'select U&"x" from t',
			"select $$x$$",
			"/* select */ truncate t",
			"",
		]) {
			expect(() => assertIndexRead(bad)).toThrow(CloudWriteRefused);
		}
	});

	test("a write through the copy is thrown before any statement is sent, and is not a plane fault", async () => {
		const port = fakePort([]);
		const plane = new TimescaleCloudPlane({ port, endpointClass: "loopback" });
		await expect(plane.readIndex((index) => (index as unknown as IndexStore).setGraphStatus("g", "done"))).rejects.toBeInstanceOf(CloudWriteRefused);
		await expect(plane.readIndex((index) => (index as unknown as IndexStore).expireLease("g", "n"))).rejects.toBeInstanceOf(CloudWriteRefused);
		await expect(plane.readIndex((index) => (index as unknown as IndexStore).sweep({ apply: true }))).rejects.toBeInstanceOf(CloudWriteRefused);
		expect(port.sent).toEqual([]);
		expect(plane.snapshot()).toMatchObject({ failed: 0, breaker: "closed" });
	});

	test("the URL set: the placed read is served by the copy once a probe answered, by one SELECT", async () => {
		const port = fakePort([CLOUD_GRAPH]);
		const { substrate, recent, reads } = serviceWith({ SUBSTRATE_PG_URL: LOCAL_PG, SUBSTRATE_INDEX_CLOUD_URL: TWIN_PG }, { indexCloudPort: port });
		expect(await cloudRowsOf(substrate)).toMatchObject([{ resource: "timescaledb-cloud", state: "unknown", reason: "not-probed", endpointClass: "loopback" }]);
		expect(await recent()).toEqual([LOCAL_GRAPH]);
		await Bun.sleep(0);
		expect(await recent()).toEqual([CLOUD_GRAPH]);
		expect(reads).toEqual(["local"]);
		expect(port.sent.at(-1)).toStartWith("select graph_id, repo from graph_index");
		expect(await cloudRowsOf(substrate)).toMatchObject([{ state: "ok", reason: null }]);
		await substrate.stopFabricDataplane();
		expect(port.closed).toBe(true);
	});

	test("unset: the port is never built or opened, reads are local, and the status has the keys it had", async () => {
		const port = fakePort([CLOUD_GRAPH]);
		const { substrate, recent } = serviceWith({ SUBSTRATE_PG_URL: LOCAL_PG }, { indexCloudPort: port });
		substrate.startCloudPlanes();
		expect(await recent()).toEqual([LOCAL_GRAPH]);
		expect(port.opened).toBe(0);
		expect(Object.keys(buildFabricStatus(await gatherFabricFacts(substrate.fabricSources())))).not.toContain("cloud");
	});

	test("a refused cloud statement falls back locally in a placed read, and proxy metadata does not leak (F-2/F-24)", async () => {
		const port = fakePort([CLOUD_GRAPH]);
		const plane = new TimescaleCloudPlane({ port, endpointClass: "loopback" });
		await plane.probe();
		const read = () => readPlaced({ dataClass: "index-read", plane, cloud: () => plane.readIndex(async (copy) => {
			await (copy as unknown as IndexStore).setGraphStatus("g", "done");
			return [{ graph_id: "the-cloud-copy", repo: null }];
		}), local: async () => [LOCAL_GRAPH] });
		expect(await read()).toEqual([LOCAL_GRAPH]);
		const { readOnlySql } = await import("./timescale-cloud.ts");
		const secret = recordingSql([], []) as unknown as Record<string, unknown>;
		Object.assign(secret, { url: "postgres://u:zq-pass-sentinel@x/db", options: { password: "zq-pass-sentinel" } });
		const proxied = readOnlySql(secret as never) as unknown as Record<string, unknown>;
		expect(proxied.url).toBeUndefined();
		expect(proxied.options).toBeUndefined();
	});

	test("an empty copy is not up, so it cannot hide the local rows", async () => {
		const plane = new TimescaleCloudPlane({ port: fakePort([]), endpointClass: "loopback" });
		expect((await plane.probe()).ok).toBe(false);
	});
});

describe("XFD-28: a hosted store that goes dark leaves the local answers standing", () => {
	test("timescaledb-cloud: a hang and then a refusal both answer locally, name their reason, and a returning copy is picked up", async () => {
		let now = 1_000;
		let answer: () => Promise<unknown[]> = async () => [CLOUD_GRAPH];
		const plane = new TimescaleCloudPlane({ port: fakePort(() => answer()), endpointClass: "cloud-tls", deadlineMs: 20, reprobeMs: 100, breaker: { failureThreshold: 2, openMs: 50 }, now: () => now });
		const read = () => readPlaced({ dataClass: "index-read", plane, cloud: () => plane.readIndex((copy) => copy.recentGraphs(0, 5)), local: async () => [LOCAL_GRAPH] });
		await plane.probe();
		expect(await read()).toEqual([CLOUD_GRAPH]);

		answer = never;
		expect(await read()).toEqual([LOCAL_GRAPH]);
		expect(plane.cloudSnapshot()).toMatchObject({ lastFailure: "timeout", lastCall: "failed" });

		answer = async () => {
			throw new Error(`refused by ${SENTINEL.host}`);
		};
		expect(await read()).toEqual([LOCAL_GRAPH]);
		await Bun.sleep(1);
		expect(plane.cloudSnapshot()).toMatchObject({ lastFailure: "error", breaker: "open" });
		const { failed } = plane.snapshot();
		expect(await read()).toEqual([LOCAL_GRAPH]);
		await Bun.sleep(1);
		expect(plane.snapshot().failed).toBe(failed);

		answer = async () => [CLOUD_GRAPH];
		now += 200;
		expect(await read()).toEqual([LOCAL_GRAPH]);
		await Bun.sleep(1);
		expect(await read()).toEqual([CLOUD_GRAPH]);
	});

	test("databend-cloud: a blackholed twin times out once, the local warehouse answers, and the row is degraded", async () => {
		const answerWith = (kind: string) =>
			(async (_url: string, init?: RequestInit) => {
				const probe = String(init?.body).includes("version()");
				const row = probe ? [["v1"]] : [["memory", kind, "t", "s", "src", "h", null]];
				const names = probe ? ["version"] : ["kind", "id", "title", "snippet", "source", "content_hash", "updated_at"];
				return Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data: row, error: null });
			}) as unknown as typeof fetch;
		let twin = answerWith("from-cloud");
		let calls = 0;
		const { substrate } = serviceWith(
			{ DATABEND_URL: "http://127.0.0.1:1", DATABEND_CLOUD_URL: "http://127.0.0.1:2", SUBSTRATE_DATABEND: "enforce", SUBSTRATE_DATABEND_TIMEOUT_MS: "100" },
			{
				databendFetch: answerWith("from-local"),
				databendCloudFetch: (url: string, init?: RequestInit) => {
					calls += 1;
					return twin(url, init);
				},
			},
		);
		const ids = async () => (await substrate.warehouseSearch({ query: "x" })).hits.map((hit: { id: string }) => hit.id);
		substrate.startCloudPlanes();
		await Bun.sleep(5);
		expect(await ids()).toEqual(["from-cloud"]);
		twin = ((_url: string, init?: RequestInit) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
			})) as unknown as typeof fetch;
		expect(await ids()).toEqual(["from-local"]);
		expect(await cloudRowsOf(substrate)).toMatchObject([{ resource: "databend-cloud", state: "degraded", reason: "timeout", mode: "enforce" }]);
		const before = calls;
		expect(await ids()).toEqual(["from-local"]);
		expect(calls).toBe(before);
	});

	test("databend-cloud: a failing twin never opens the local warehouse breaker", async () => {
		let calls = 0;
		const { substrate } = serviceWith(
			{ DATABEND_URL: "http://127.0.0.1:1", DATABEND_CLOUD_URL: "http://127.0.0.1:2", SUBSTRATE_DATABEND: "shadow" },
			{
				databendCloudFetch: async () => {
					calls += 1;
					throw new Error("the twin is down");
				},
			},
		);
		const internals = substrate as unknown as { databendCloud: CloudPlane; planes: { gate(name: "databend"): { breaker: { snapshot(): { state: string } } | null } } };
		for (let i = 0; i < 8; i += 1) await internals.databendCloud.probe();
		expect(calls).toBeGreaterThanOrEqual(5);
		expect(internals.planes.gate("databend").breaker?.snapshot().state).toBe("closed");
	});

	test("dragonfly-cloud: a hosted cache endpoint carries no presence, bus hint or event stream", async () => {
		const { substrate } = serviceWith({ DRAGONFLY_URL: `rediss://x.${SUFFIX}:6379`, SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX, SUBSTRATE_EVENT_BUS: "on", SUBSTRATE_EVENT_STREAM: "on" });
		expect(substrate.eventBus).toBeNull();
		expect((substrate as unknown as { planning: { presenceConfigured(): boolean } }).planning.presenceConfigured()).toBe(false);
		expect(await substrate.readEventStream({ surface: "omp" }, {})).toMatchObject({ status: 503, body: { error: "event-stream.unavailable" } });
	});

	test("databend-cloud: shadow probes and reports the twin but never reads it", async () => {
		let calls = 0;
		const { substrate } = serviceWith(
			{ DATABEND_URL: "http://127.0.0.1:1", DATABEND_CLOUD_URL: "http://127.0.0.1:2", SUBSTRATE_DATABEND: "shadow" },
			{
				databendFetch: async () => Response.json({ state: "Failed" }),
				databendCloudFetch: async () => {
					calls += 1;
					return Response.json({});
				},
			},
		);
		substrate.startCloudPlanes();
		await Bun.sleep(5);
		expect(calls).toBeGreaterThan(0);
		expect(await cloudRowsOf(substrate)).toMatchObject([{ resource: "databend-cloud", mode: "shadow" }]);
		const probed = calls;
		await substrate.warehouseSearch({ query: "x" });
		expect(calls).toBe(probed);
	});

	test("dragonfly-cloud: a server that accepts and never answers costs one deadline, the loader answers, and the row is degraded", async () => {
		const blackhole = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
		try {
			const redis = bunRedis(`redis://127.0.0.1:${blackhole.port}`, { connectTimeoutMs: 50, commandTimeoutMs: 50 });
			const cache = new ReadThroughCache({ redis, enabled: true, commandTimeoutMs: 100, log: () => {} });
			const { substrate } = serviceWith({ DRAGONFLY_URL: `rediss://x.${SUFFIX}:6379`, SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX }, { cache });
			expect(await cloudRowsOf(substrate)).toMatchObject([{ resource: "dragonfly-cloud", state: "unknown" }]);
			const load = () => cache.getOrLoad({ klass: "memory-search", surface: "omp", args: {}, generations: [], load: async () => ["durable"] });
			expect(await load()).toEqual(["durable"]);
			expect(await cloudRowsOf(substrate)).toMatchObject([{ resource: "dragonfly-cloud", state: "degraded", reason: "error", endpointClass: "cloud-tls" }]);
		} finally {
			blackhole.stop(true);
		}
	});

	test("dragonfly-cloud: no row while the cache is off", async () => {
		const { substrate } = serviceWith({ DRAGONFLY_URL: `rediss://x.${SUFFIX}:6379`, SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX, SUBSTRATE_CACHE: "0" });
		expect(await cloudRowsOf(substrate)).toEqual([]);
	});

	test("spacetimedb-cloud: presence is never routed to it, up or down", () => {
		for (const state of ["ok", "degraded", "unknown"] as const) {
			expect(placeRoute({ dataClass: "presence", stores: ["dragonfly"] }, { "spacetimedb-cloud": state }).stores).toEqual(["dragonfly"]);
		}
	});

	test("one background probe at a time, and none while the plane is off", async () => {
		let probes = 0;
		const make = (mode: "off" | "enforce") =>
			new CloudPlane({
				name: "databend-cloud",
				mode,
				endpointClass: "loopback",
				probePort: async () => {
					probes += 1;
				},
				closePort: async () => {},
			});
		const plane = make("enforce");
		plane.revive();
		plane.revive();
		await Bun.sleep(0);
		plane.revive();
		expect(probes).toBe(1);
		make("off").revive();
		await Bun.sleep(0);
		expect(probes).toBe(1);
	});
});

describe("XFD-27: hosted endpoints stay secret references in every status surface", () => {
	const hosted = (scheme: string, rest = "") => `${scheme}://${AUTH}@${SENTINEL.host}.${SUFFIX}${rest}`;
	const failing = async () => {
		throw new Error(`connect ${hosted("https")} failed`);
	};

	test("status, compliance, health, and warehouse replies carry classes and states only", async () => {
		const written: string[] = [];
		const stderr = process.stderr.write;
		process.stderr.write = ((chunk: string | Uint8Array) => {
			written.push(String(chunk));
			return true;
		}) as typeof process.stderr.write;
		try {
			const redis: CacheRedis = { get: failing, set: failing, incr: failing };
			const cache = new ReadThroughCache({ redis, enabled: true });
			const { substrate, recent } = serviceWith(
				{
					SUBSTRATE_DB_CLOUD_SUFFIXES: SUFFIX,
					SUBSTRATE_PG_URL: LOCAL_PG,
					SUBSTRATE_INDEX_CLOUD_URL: hosted("postgres", ":5432/db?sslmode=verify-full"),
					DRAGONFLY_URL: hosted("rediss", ":6379"),
					DATABEND_URL: hosted("https"),
					DATABEND_CLOUD_URL: `https://${SENTINEL.host}.${SUFFIX}`,
					DATABEND_CLOUD_USER: SENTINEL.user,
					DATABEND_CLOUD_PASSWORD: SENTINEL.password,
					SUBSTRATE_DATABEND: "enforce",
				},
				{ indexCloudPort: fakePort(failing), databendFetch: failing, databendCloudFetch: failing, cache },
			);
			substrate.startCloudPlanes();
			await Bun.sleep(5);
			await recent();
			await cache.getOrLoad({ klass: "memory-search", surface: "omp", args: {}, generations: [], load: async () => [] });
			// The production cache runs its commands under this gate, whose breaker keeps the last error text.
			await callPlane(substrate.planes.gate("cache"), "get", failing).catch(() => {});
			const facts = await gatherFabricFacts(substrate.fabricSources());
			const status = buildFabricStatus(facts);
			const surfaces = {
				status,
				compliance: buildFabricCompliance({ facts, status, suggestions: buildFabricSuggestions(status, facts) }),
				health: await substrate.health(),
				warehouse: [await substrate.warehouseStatus(), await substrate.warehouseSearch({ query: "x" }), await substrate.warehouseCoverage()],
			};
			for (const [name, value] of Object.entries(surfaces)) {
				const text = JSON.stringify(value);
				for (const secret of [...Object.values(SENTINEL), SUFFIX]) expect({ name, secret, leaked: text.includes(secret) }).toEqual({ name, secret, leaked: false });
			}
			// The log is the operator's own and may name a host in a transport error; it never holds a credential.
			expect(written.join("")).not.toContain(SENTINEL.password);
			expect(surfaces.health.planes.cache.breaker?.lastError).toBe("withheld: hosted endpoint");
			expect(status.cloud?.map(({ resource, endpointClass, state, reason }) => ({ resource, endpointClass, state, reason }))).toEqual([
				{ resource: "timescaledb-cloud", endpointClass: "cloud-tls", state: "degraded", reason: "error" },
				{ resource: "databend-cloud", endpointClass: "cloud-tls", state: "degraded", reason: "error" },
				{ resource: "dragonfly-cloud", endpointClass: "cloud-tls", state: "degraded", reason: "error" },
			]);
		} finally {
			process.stderr.write = stderr;
		}
	});

	test("a refused cache URL is reported in health without its host", () => {
		const { dragonflyRefused } = loadConfig({ DRAGONFLY_URL: hosted("redis", ":6379") });
		expect(dragonflyRefused).toContain("DRAGONFLY_URL");
		for (const secret of Object.values(SENTINEL)) expect(dragonflyRefused).not.toContain(secret);
	});
});

describe("abort and timeout contract through the warehouse clients", () => {
	const cfg = { url: "http://127.0.0.1:1", user: "u", password: "p", database: "substrate_warehouse", timeoutMs: 1000 };

	test("sendQuery: an already-aborted signal sends nothing and answers timeout", async () => {
		let calls = 0;
		const client = createDatabendClient(cfg, {
			fetch: (async () => {
				calls += 1;
				return Response.json({});
			}) as unknown as typeof fetch,
		});
		const controller = new AbortController();
		controller.abort();
		expect(await client.query("SELECT 1", 1000, controller.signal)).toEqual({ ok: false, reason: "timeout" });
		expect(calls).toBe(0);
	});

	test("sendQuery: a body that stalls after headers is cut at timeoutMs", async () => {
		const client = createDatabendClient(cfg, {
			fetch: (async (_url: string, init?: RequestInit) => {
				const signal = init?.signal;
				return {
					ok: true,
					status: 200,
					json: () =>
						new Promise((_resolve, reject) => {
							signal?.addEventListener("abort", () => reject(signal.reason));
						}),
				};
			}) as unknown as typeof fetch,
		});
		const started = Date.now();
		expect(await client.query("SELECT 1", 20)).toEqual({ ok: false, reason: "timeout" });
		expect(Date.now() - started).toBeLessThan(1000);
	});

	test("withWarehouseCloud forwards a caller signal to the twin and to the local fallback", async () => {
		const cloudCalls = { n: 0 };
		const localCalls = { n: 0 };
		const hanging = (calls: { n: number }) =>
			(async (_url: string, init?: RequestInit) =>
				new Promise((_resolve, reject) => {
					calls.n += 1;
					init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
				})) as unknown as typeof fetch;
		const plane = new CloudPlane({ name: "databend-cloud", mode: "enforce", endpointClass: "loopback", deadlineMs: 1000, probePort: async () => {}, closePort: async () => {} });
		await plane.probe();
		const wrapped = withWarehouseCloud(createDatabendClient(cfg, { fetch: hanging(localCalls) }), createDatabendClient(cfg, { fetch: hanging(cloudCalls) }), plane, 1000);
		const caller = new AbortController();
		const reading = wrapped.query("SELECT 1", 1000, caller.signal);
		setTimeout(() => caller.abort(), 10);
		expect(await reading).toEqual({ ok: false, reason: "timeout" });
		expect(cloudCalls.n).toBe(1);
		expect(localCalls.n).toBe(0);
		const aborted = new AbortController();
		aborted.abort();
		expect(await wrapped.search("x", 10, { signal: aborted.signal })).toEqual({ ok: false, reason: "timeout" });
		expect(await wrapped.coverage(aborted.signal)).toEqual({ ok: false, reason: "timeout" });
		expect(cloudCalls.n).toBe(1);
		expect(localCalls.n).toBe(0);
	});

	test("shadow databend-cloud is reprobed on the timer without any warehouse read", async () => {
		let up = false;
		const { substrate } = serviceWith(
			{ DATABEND_URL: "http://127.0.0.1:1", DATABEND_CLOUD_URL: "http://127.0.0.1:2", SUBSTRATE_DATABEND: "shadow" },
			{
				databendFetch: async () => Response.json({ state: "Failed" }),
				databendCloudFetch: async () => {
					if (!up) throw new Error("down");
					return Response.json({ state: "Succeeded", schema: [{ name: "version", type: "String" }], data: [["v1"]], error: null });
				},
			},
		);
		substrate.startCloudPlanes(5);
		await Bun.sleep(15);
		expect(await cloudRowsOf(substrate)).toMatchObject([{ resource: "databend-cloud", state: "degraded" }]);
		up = true;
		await Bun.sleep(25);
		expect(await cloudRowsOf(substrate)).toMatchObject([{ resource: "databend-cloud", state: "ok" }]);
		await substrate.stopFabricDataplane();
	});
});

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
describe.skipIf(!PG_URL)("the live port against a scratch Postgres", () => {
	test("reads run in a read-only transaction, and the server refuses a write that skipped the guard", async () => {
		const port = sqlReadCopyPort(PG_URL ?? "");
		try {
			const seen = await port.transaction(async (sql) => (await sql`select current_setting('transaction_read_only') as ro, current_setting('default_transaction_read_only') as fallback`) as unknown[]);
			expect(seen).toMatchObject([{ ro: "on", fallback: "on" }]);
			await expect(port.transaction(async (sql) => await sql`create table xfd131_never (a int)`)).rejects.toThrow(/read-only/);
		} finally {
			await port.close();
		}
	});
});
