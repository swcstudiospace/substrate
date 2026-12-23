import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { loadConfig, loadFabricDataplaneSettings } from "./config.ts";
import { gatherFabricFacts } from "./fabric/gather.ts";
import { buildFabricStatus, r2Row } from "./fabric/status.ts";
import { archiveOf, chainEvents } from "./iceberg-lakehouse-support.ts";
import { archiveGateWiring, type LiveLedgerSource, periodPorts } from "./ledger-period-archive-live.ts";
import { S3BlobStore } from "./blob-store-s3.ts";
import { S3ArchiveObjectStore } from "./ledger-period-archive-s3.ts";
import { exportPeriod, type PeriodArchivePorts, verifyPeriod, verifyTtlWindow } from "./ledger-period-archive.ts";
import { MemoryBucket } from "./planes/iceberg-test-support.ts";
import { countedR2Client, createR2Client, loadR2Settings, lockHolds, R2_FREE_CLASS_A, R2_FREE_CLASS_B, R2Counters, r2RetentionProbe, type R2Settings } from "./r2.ts";
import { Substrate } from "./service.ts";
import { defined } from "./test-support.ts";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const SENTINELS = { SUBSTRATE_R2_ACCESS_KEY_ID: "sentinel-access", SUBSTRATE_R2_SECRET_ACCESS_KEY: "sentinel-secret", SUBSTRATE_R2_API_TOKEN: "sentinel-token" };
const ENV = { SUBSTRATE_R2_ENDPOINT: `https://${ACCOUNT}.r2.cloudflarestorage.com`, ...SENTINELS };
const DAY = "2020-01-01";
const BUCKET = "sentinel-bucket";
const noSentinel = (text: string): void => {
	expect(text).not.toContain("sentinel");
	expect(text).not.toContain(ACCOUNT);
};

describe("R2 settings (XFD-11)", () => {
	test("unset is null and reads nothing else; a full set loads, and the token is optional", () => {
		expect(loadR2Settings({ SUBSTRATE_R2_ACCESS_KEY_ID: "x" })).toBeNull();
		expect(loadFabricDataplaneSettings({}).r2).toBeNull();
		expect(loadR2Settings(ENV)).toEqual({ endpoint: ENV.SUBSTRATE_R2_ENDPOINT, accessKeyId: "sentinel-access", secretAccessKey: "sentinel-secret", apiToken: "sentinel-token" });
		expect(loadR2Settings({ ...ENV, SUBSTRATE_R2_API_TOKEN: " " })?.apiToken).toBeNull();
	});
	test("a plaintext endpoint or a missing key refuses boot by variable name and quotes no value", () => {
		for (const [over, name] of [[{ SUBSTRATE_R2_ENDPOINT: "http://sentinel.example" }, "SUBSTRATE_R2_ENDPOINT"], [{ SUBSTRATE_R2_ACCESS_KEY_ID: "" }, "SUBSTRATE_R2_ACCESS_KEY_ID"], [{ SUBSTRATE_R2_SECRET_ACCESS_KEY: "" }, "SUBSTRATE_R2_SECRET_ACCESS_KEY"]] as const) {
			let message = "";
			try {
				loadConfig({ ...ENV, ...over });
			} catch (cause) {
				message = String(cause);
			}
			expect(message).toContain(name);
			noSentinel(message);
		}
	});
});

describe("the archive over an R2-shaped endpoint (XFD-11)", () => {
	const objects = new Map<string, Uint8Array<ArrayBuffer>>();
	const seen: { method: string; path: string; auth: string }[] = [];
	let server: ReturnType<typeof Bun.serve>;
	let r2: R2Settings;
	beforeAll(() => {
		server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			async fetch(request) {
				const path = new URL(request.url).pathname;
				seen.push({ method: request.method, path, auth: request.headers.get("authorization") ?? "" });
				if (request.method === "PUT") {
					objects.set(path, new Uint8Array(await request.arrayBuffer()));
					return new Response(null, { headers: { etag: '"x"' } });
				}
				const bytes = objects.get(path);
				if (path.includes("denied")) return new Response(`<Error><Code>AccessDenied</Code><Message>${BUCKET} sentinel-access</Message></Error>`, { status: 403 });
				if (bytes === undefined) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
				return new Response(request.method === "HEAD" ? null : bytes, { headers: { etag: '"x"', "content-length": String(bytes.byteLength) } });
			},
		});
		r2 = defined(loadR2Settings({ ...SENTINELS, SUBSTRATE_R2_ENDPOINT: `http://127.0.0.1:${server.port}` }));
	});
	afterAll(() => server.stop(true));

	test("a period is written, read back and verified through the existing port, in the named bucket, signed for region auto", async () => {
		const client = createR2Client(r2, BUCKET);
		const ports = archiveOf(client, (day) => chainEvents(day, 3));
		expect((await exportPeriod(ports, DAY)).ok).toBe(true);
		expect(await verifyPeriod(ports, DAY)).toMatchObject({ ok: true, value: { manifest: { count: 3 } } });
		expect([...objects.keys()].every((path) => path.startsWith(`/${BUCKET}/ledger-archive/`))).toBe(true);
		expect(await new S3ArchiveObjectStore(client).read("absent")).toBeNull();
		for (const { auth } of seen) {
			expect(auth).toContain("/auto/s3/aws4_request");
			expect(auth).not.toContain("sentinel-secret");
		}
	});
	test("the operator's period command uses the endpoint when it is set", async () => {
		const outcome = periodPorts({ bucket: BUCKET, prefix: "cmd/", r2 }, { source: () => null });
		if (!outcome.ok) throw new Error("expected ports");
		await outcome.ports.objects.write("k", new Uint8Array([1]));
		expect(objects.has(`/${BUCKET}/cmd/k`)).toBe(true);
	});
	test("a refused call throws, and its message has the code and no key, bucket or endpoint", async () => {
		const store = new S3ArchiveObjectStore(createR2Client(r2, BUCKET));
		const failure = await store.read("denied").catch((cause: unknown) => cause);
		expect(failure).toBeInstanceOf(Error);
		for (const text of [String(failure), String(failure instanceof Error ? failure.cause : ""), Bun.inspect(failure)]) noSentinel(text);
		expect(String(failure)).toContain("R2 refused or did not answer");
	});
});

describe("retention lock in the archive gate (XFD-18)", () => {
	const NOW = Date.parse("2020-12-31T00:00:00Z");
	const settings = defined(loadR2Settings(ENV));
	const rule = (over: Record<string, unknown> = {}) => ({ id: "r", enabled: true, prefix: "ledger-archive/", condition: { type: "Indefinite" }, ...over });

	/** The gate over one archived day in a memory bucket, with the Cloudflare API answering `rules`. */
	async function gate(rules: unknown, options: { status?: number; r2?: R2Settings | null } = {}) {
		const bucket = new MemoryBucket();
		const events = chainEvents(DAY, 3);
		const archive = archiveOf(bucket, () => events);
		expect((await exportPeriod({ ...archive, now: () => new Date("2020-01-02T00:00:00Z") }, DAY)).ok).toBe(true);
		const calls: { url: string; headers: Headers }[] = [];
		const wiring = archiveGateWiring(
			{ gate: true, bucket: BUCKET, prefix: "ledger-archive/", r2: options.r2 === undefined ? settings : options.r2 },
			{
				source: (): LiveLedgerSource | null => null,
				stores: () => ({ objects: new S3ArchiveObjectStore(bucket, { prefix: "ledger-archive/" }), blobs: new S3BlobStore(bucket, { prefix: "ledger-archive/blobs/" }) }),
				now: () => NOW,
				fetchImpl: (async (url: string, init: RequestInit) => {
					calls.push({ url, headers: new Headers(init.headers) });
					return new Response(JSON.stringify({ success: true, result: { rules } }), { status: options.status ?? 200 });
				}) as unknown as typeof fetch,
			},
		);
		if (!("ports" in wiring)) throw new Error("expected ports");
		const ports: PeriodArchivePorts = { ...wiring.ports, readPeriod: async () => events, liveHead: async () => events.at(-1)?.hash ?? null, livePeriods: async () => [DAY] };
		return { calls, outcome: await verifyTtlWindow(ports, 30 * 86_400_000, new Date(NOW)) };
	}

	test("locked: the TTL proceeds, after one read of the bucket's rules", async () => {
		const { outcome, calls } = await gate([rule()]);
		expect(outcome).toEqual({ ok: true, value: [DAY] });
		expect(calls.map(({ url }) => url)).toEqual([`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/lock`]);
		expect(calls[0]?.headers.get("authorization")).toBe("Bearer sentinel-token");
		expect(calls[0]?.headers.has("cf-r2-jurisdiction")).toBe(false);
	});
	test("no rule, a disabled one, an expired one, or one that covers the manifest but not the events: the TTL is refused", async () => {
		for (const rules of [[], null, [rule({ enabled: false })], [rule({ prefix: "other/" })], [rule({ condition: { type: "Age", maxAgeSeconds: 86_400 } })], [rule({ condition: { type: "Date", date: "2020-06-01T00:00:00Z" } })], [rule({ condition: { type: "Someday" } })], [rule({ prefix: "ledger-archive/archive/" })]]) {
			const { outcome } = await gate(rules);
			expect(outcome).toMatchObject({ ok: false, refusal: { code: "retention_unlocked" } });
			if (!outcome.ok) noSentinel(outcome.refusal.message);
		}
	});
	test("rules that cannot be read refuse the TTL: an API error, no token, or an endpoint that is not R2", async () => {
		for (const over of [{ status: 403 }, { r2: { ...settings, apiToken: null } }, { r2: { ...settings, endpoint: "https://sentinel.example" } }]) {
			const { outcome } = await gate([rule()], over);
			expect(outcome).toMatchObject({ ok: false, refusal: { code: "retention_unreadable" } });
			if (!outcome.ok) noSentinel(outcome.refusal.message);
		}
		expect((await gate("nonsense")).outcome).toMatchObject({ refusal: { code: "retention_unreadable" } });
	});
	test("a bucket that is not on R2 keeps the gate it had: no lock is asked for", async () => {
		const { outcome, calls } = await gate([], { r2: null });
		expect(outcome).toEqual({ ok: true, value: [DAY] });
		expect(calls).toEqual([]);
	});
	test("an age or a date holds until it passes, and a jurisdiction endpoint names its jurisdiction", async () => {
		const at = Date.parse("2020-01-02T00:00:00Z");
		const age = { enabled: true, condition: { type: "Age", maxAgeSeconds: 100 } };
		expect([lockHolds(age, "k", at, at + 99_000), lockHolds(age, "k", at, at + 100_000), lockHolds(age, "k", at, at - 1), lockHolds(age, "k", Number.NaN, at)]).toEqual([true, false, false, false]);
		expect(lockHolds({ enabled: true, condition: { type: "Date", date: "2020-01-03T00:00:00Z" } }, "k", at, at)).toBe(true);
		let jurisdiction: string | null = null;
		const probe = r2RetentionProbe({ ...settings, endpoint: `https://${ACCOUNT}.eu.r2.cloudflarestorage.com` }, BUCKET, "", {
			fetchImpl: (async (_url: string, init: RequestInit) => {
				jurisdiction = new Headers(init.headers).get("cf-r2-jurisdiction");
				return new Response(JSON.stringify({ success: true, result: { rules: [{ enabled: true, condition: { type: "Indefinite" } }] } }));
			}) as unknown as typeof fetch,
		});
		expect(await probe({ period: DAY, count: 1, first_seq: 1, last_seq: 1, sha256: "a", chain_head: "b", created_at: "2020-01-02T00:00:00Z" })).toBe(true);
		expect(String(jurisdiction)).toBe("eu");
	});
	test("every probe call refetches the lock rules, so a cleared cache never honours the first fetch forever", async () => {
		let fetches = 0;
		const probe = r2RetentionProbe(settings, BUCKET, "", {
			fetchImpl: (async () => {
				fetches++;
				return new Response(JSON.stringify({ success: true, result: { rules: [{ enabled: true, condition: { type: "Indefinite" } }] } }));
			}) as unknown as typeof fetch,
		});
		const manifest = (period: string) => ({ period, count: 1, first_seq: 1, last_seq: 1, sha256: "a", chain_head: "b", created_at: "2020-01-02T00:00:00Z" });
		expect([await probe(manifest(DAY)), await probe(manifest("2020-01-02"))]).toEqual([true, true]);
		expect(fetches).toBe(2);
	});
});

describe("R2 operation counters (XFD-19)", () => {
	test("archive traffic is counted by class, and the row carries counts and limits with no bucket or key", async () => {
		const bucket = new MemoryBucket();
		const counters = new R2Counters(() => Date.parse("2026-12-22T00:00:00Z"));
		const ports = archiveOf(countedR2Client(bucket, counters), (day) => chainEvents(day, 3));
		await exportPeriod(ports, DAY);
		await verifyPeriod(ports, DAY);
		expect(counters.read()).toEqual({ classA: 2, classB: 4, since: "2026-12-22T00:00:00.000Z" });
		const row = r2Row(counters.read(), "2026-12-22T01:00:00.000Z");
		expect(row).toEqual({ resource: "r2", state: "ok", classA: 2, classB: 4, classALimit: R2_FREE_CLASS_A, classBLimit: R2_FREE_CLASS_B, since: "2026-12-22T00:00:00.000Z", source: "r2.counters", checkedAt: "2026-12-22T01:00:00.000Z" });
		noSentinel(JSON.stringify(row));
	});
	test("a failed call counts too, a delete does not, and a new month starts from zero", async () => {
		let now = Date.parse("2026-12-31T23:59:00Z");
		const counters = new R2Counters(() => now);
		const client = countedR2Client(new MemoryBucket(), counters);
		await expect(client.file("absent").arrayBuffer()).rejects.toThrow("R2 refused");
		await client.delete("absent");
		expect(counters.read()).toMatchObject({ classA: 0, classB: 1 });
		now += 120_000;
		expect(counters.read()).toEqual({ classA: 0, classB: 0, since: "2027-01-01T00:00:00.000Z" });
	});
	test("fabric_status serves the row only with the flag on, and names nothing of the account", async () => {
		const statusFor = async (env: Record<string, string>) => {
			const substrate = new Substrate(loadConfig(env), { index: null, greptime: null, steering: { history: null, liveSessions: null } });
			return buildFabricStatus(await gatherFabricFacts(substrate.fabricSources()));
		};
		expect("r2" in (await statusFor(ENV))).toBe(false);
		expect((await statusFor({ SUBSTRATE_R2_BUDGET_ALERT: "on" })).r2).toMatchObject({ state: "unconfigured" });
		const status = await statusFor({ ...ENV, SUBSTRATE_R2_BUDGET_ALERT: "on", SUBSTRATE_LEDGER_ARCHIVE_GATE: "on", SUBSTRATE_LEDGER_ARCHIVE_BUCKET: BUCKET });
		expect(status.r2).toMatchObject({ state: "ok", classA: 0, classB: 0 });
		noSentinel(JSON.stringify(status));
	});
	test("either class at 80 percent of its allowance turns the row degraded; no endpoint is unconfigured", () => {
		const at = "2026-12-22T01:00:00.000Z";
		const state = (classA: number, classB: number) => r2Row({ classA, classB, since: at }, at).state;
		expect([state(799_999, 0), state(800_000, 0), state(0, 7_999_999), state(0, 8_000_000)]).toEqual(["ok", "degraded", "ok", "degraded"]);
		expect(r2Row(null, at)).toMatchObject({ state: "unconfigured", since: null });
	});
});
