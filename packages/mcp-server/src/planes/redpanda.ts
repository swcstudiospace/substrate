/**
 * The Redpanda stream plane (v1.18 phase 119, NF3): an ordered, keyed, replayable CDC log for analytics fan-out and
 * counterfactual replay. It does not replace NATS JetStream (the event and queue plane, ADR 0021) or the transactional
 * outbox, and it is never the ledger writer: it consumes changes the outbox already committed.
 *
 * The live adapter speaks the Redpanda HTTP Proxy (pandaproxy REST) over `fetch`; there is no Kafka client dependency.
 * Off (`SUBSTRATE_REDPANDA` unset or `off`) opens nothing and sends nothing.
 */
import { FakeGate, PlaneArgumentError, PlaneCore, type FakePortHooks, type PlaneBreakerSettings, type PlaneCallObserver, type PlaneCallResult, type PlaneMode, parsePlaneMode, parsePlaneUrl } from "./plane-kit.ts";

/** The hard ceiling on one HTTP request. Above any plane deadline or poll timeout; it only bounds a hung connection. */
const HTTP_ABORT_MS = 30_000;

export type RedpandaMode = PlaneMode;
export const parseRedpandaMode = (raw: string | undefined): RedpandaMode => parsePlaneMode("SUBSTRATE_REDPANDA", raw);

export const REDPANDA_TOPIC_PREFIX = "fabric-";
export const REDPANDA_MAX_POLL = 1_000;
export const REDPANDA_FAKE_PARTITIONS = 3;

/** A topic outside `fabric-*`, an empty key or dedupe key, or a poll size outside 1..1000. Thrown before any mode check. */
export class RedpandaArgumentError extends PlaneArgumentError {
	constructor(message: string) {
		super(message);
		this.name = "RedpandaArgumentError";
	}
}

export interface ProduceRecord {
	key: string;
	value: string;
	/** Carried as a header so consumers can drop a redelivered record. */
	dedupeKey: string;
}

export interface RedpandaRecord {
	topic: string;
	partition: number;
	offset: number;
	key: string;
	value: string;
	dedupeKey: string;
}

export interface OffsetCommit {
	topic: string;
	partition: number;
	/** The offset of the last record handled; the committed position becomes offset + 1. */
	offset: number;
}

/** The broker surface the plane needs. The live HTTP-proxy adapter and the in-memory fake both implement it. */
export interface RedpandaPort {
	produce(topic: string, records: readonly ProduceRecord[]): Promise<void>;
	poll(group: string, topics: readonly string[], max: number, timeoutMs: number): Promise<RedpandaRecord[]>;
	commit(group: string, offsets: readonly OffsetCommit[]): Promise<void>;
	probe(): Promise<void>;
	close(): Promise<void>;
}

export function assertFabricTopic(topic: string): void {
	if (!/^fabric-[a-z0-9][a-z0-9._-]{0,200}$/.test(topic)) throw new RedpandaArgumentError(`Redpanda topic must match ^${REDPANDA_TOPIC_PREFIX}[a-z0-9][a-z0-9._-]*$`);
}

export interface RedpandaPlaneOptions {
	mode: RedpandaMode;
	port: RedpandaPort;
	deadlineMs?: number | undefined;
	breaker?: PlaneBreakerSettings | undefined;
	now?: (() => number) | undefined;
	observe?: PlaneCallObserver | undefined;
}

export class RedpandaPlane extends PlaneCore {
	private readonly port: RedpandaPort;
	private lastPublishOutcome: "ok" | "failed" | null = null;

	/** The last publish's outcome; probe, poll and commit do not move it. `null` until a publish has run. */
	lastPublish(): "ok" | "failed" | null {
		return this.lastPublishOutcome;
	}

	constructor(options: RedpandaPlaneOptions) {
		super({ name: "redpanda", mode: options.mode, probePort: () => options.port.probe(), closePort: () => options.port.close(), deadlineMs: options.deadlineMs, breaker: options.breaker, now: options.now, observe: options.observe });
		this.port = options.port;
	}

	async publish(topic: string, record: ProduceRecord): Promise<PlaneCallResult<void>> {
		assertFabricTopic(topic);
		if (record.key === "" || record.dedupeKey === "") throw new RedpandaArgumentError("Redpanda record needs a non-empty key and dedupe key");
		const result = await this.run(() => this.port.produce(topic, [record]), undefined, "produce");
		if (result.ok) this.lastPublishOutcome = "ok";
		else if (result.outcome === "failed") this.lastPublishOutcome = "failed";
		return result;
	}

	async poll(group: string, topics: readonly string[], max: number, timeoutMs: number): Promise<PlaneCallResult<RedpandaRecord[]>> {
		if (group === "") throw new RedpandaArgumentError("Redpanda consumer group must be non-empty");
		for (const t of topics) assertFabricTopic(t);
		if (!Number.isInteger(max) || max < 1 || max > REDPANDA_MAX_POLL) throw new RedpandaArgumentError(`Redpanda poll size must be an integer from 1 to ${REDPANDA_MAX_POLL}`);
		if (!(timeoutMs > 0)) throw new RedpandaArgumentError("Redpanda poll timeout must be positive");
		return this.run(() => this.port.poll(group, topics, max, timeoutMs), timeoutMs + this.deadlineMs, "poll");
	}

	async commit(group: string, offsets: readonly OffsetCommit[]): Promise<PlaneCallResult<void>> {
		if (group === "") throw new RedpandaArgumentError("Redpanda consumer group must be non-empty");
		return this.run(() => this.port.commit(group, offsets), undefined, "commit");
	}

	/**
	 * Polls one batch, runs `handler` over it, and commits ONLY after the handler resolved for the whole batch. A handler that
	 * throws commits nothing, so every record of the batch is redelivered (at-least-once).
	 */
	async consumeBatch(group: string, topics: readonly string[], handler: (records: readonly RedpandaRecord[]) => Promise<void>, options: { max?: number | undefined; timeoutMs?: number | undefined} = {}): Promise<ConsumeOutcome> {
		const polled = await this.poll(group, topics, options.max ?? 100, options.timeoutMs ?? 500);
		if (!polled.ok) return { status: polled.outcome === "skipped" ? "skipped" : "poll-failed", handled: 0 };
		if (polled.value.length === 0) return { status: "empty", handled: 0 };
		try {
			await handler(polled.value);
		} catch {
			return { status: "handler-failed", handled: 0 };
		}
		const last = new Map<string, OffsetCommit>();
		for (const r of polled.value) {
			const k = `${r.topic}\u0000${r.partition}`;
			const cur = last.get(k);
			if (cur === undefined || r.offset > cur.offset) last.set(k, { topic: r.topic, partition: r.partition, offset: r.offset });
		}
		const committed = await this.commit(group, [...last.values()]);
		return committed.ok ? { status: "committed", handled: polled.value.length } : { status: "commit-failed", handled: polled.value.length };
	}
}

export type ConsumeOutcome = { status: "skipped" | "poll-failed" | "empty" | "handler-failed" | "committed" | "commit-failed"; handled: number };

export interface FakeRedpandaPort extends RedpandaPort, FakePortHooks {
	/** Records by `topic/partition`, in offset order. */
	readonly log: Map<string, RedpandaRecord[]>;
	/** Committed position per `group|topic|partition` (the next offset to read). */
	readonly committed: Map<string, number>;
}

const hashKey = (key: string): number => {
	let h = 2166136261;
	for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
	return h;
};

export function createFakeRedpandaPort(): FakeRedpandaPort {
	const gate = new FakeGate();
	const polledMax = new Map<string, number>();
	const fake: FakeRedpandaPort = {
		log: new Map(),
		committed: new Map(),
		failNext: (n) => gate.failNext(n),
		hangNext: () => gate.hangNext(),
		get calls() {
			return gate.calls;
		},
		async produce(topic, records) {
			await gate.gate();
			for (const r of records) {
				const partition = hashKey(r.key) % REDPANDA_FAKE_PARTITIONS;
				const k = `${topic}/${partition}`;
				const list = fake.log.get(k) ?? [];
				list.push({ topic, partition, offset: list.length, key: r.key, value: r.value, dedupeKey: r.dedupeKey });
				fake.log.set(k, list);
			}
		},
		async poll(group, topics, max) {
			await gate.gate();
			const out: RedpandaRecord[] = [];
			for (const topic of topics) {
				for (let partition = 0; partition < REDPANDA_FAKE_PARTITIONS; partition++) {
					const list = fake.log.get(`${topic}/${partition}`) ?? [];
					const from = fake.committed.get(`${group}|${topic}|${partition}`) ?? 0;
					for (const rec of list.slice(from)) {
						if (out.length >= max) break;
						out.push(rec);
						const pk = `${group}|${topic}|${partition}`;
						polledMax.set(pk, Math.max(polledMax.get(pk) ?? -1, rec.offset));
					}
				}
			}
			return out;
		},
		async commit(group, offsets) {
			await gate.gate();
			for (const o of offsets) {
				const pk = `${group}|${o.topic}|${o.partition}`;
				if ((polledMax.get(pk) ?? -1) < o.offset) throw new Error("commit of an offset that was never polled");
				fake.committed.set(pk, Math.max(fake.committed.get(pk) ?? 0, o.offset + 1));
			}
		},
		probe: () => gate.gate(),
		close: async () => {},
	};
	return fake;
}

const KAFKA_JSON = "application/vnd.kafka.json.v2+json";

/** The live adapter over the Redpanda HTTP Proxy (pandaproxy). One consumer instance per group, created on first poll. */
export function createRedpandaPort(proxyUrl: string, fetchImpl: typeof fetch = fetch): RedpandaPort {
	/** Every request is aborted after the hard ceiling, so a hung server never leaves a socket open past the plane deadline's bookkeeping. */
	const http = (target: string, init: RequestInit = {}): Promise<Response> => fetchImpl(target, { ...init, signal: AbortSignal.timeout(HTTP_ABORT_MS) });
	const instances = new Map<string, { base: string; topics: string }>();
	const json = async (response: Response): Promise<unknown> => {
		if (!response.ok) throw new Error(`redpanda http ${response.status}`);
		const text = await response.text();
		return text === "" ? null : (JSON.parse(text) as unknown);
	};
	const instanceFor = async (group: string, topics: readonly string[]): Promise<string> => {
		const wanted = [...topics].sort().join(",");
		const have = instances.get(group);
		if (have !== undefined && have.topics === wanted) return have.base;
		const created = (await json(await http(`${proxyUrl}/consumers/${encodeURIComponent(group)}`, { method: "POST", headers: { "content-type": KAFKA_JSON }, body: JSON.stringify({ format: "json", "auto.offset.reset": "earliest", "auto.commit.enable": "false" }) }))) as { base_uri: string };
		await json(await http(`${created.base_uri}/subscription`, { method: "POST", headers: { "content-type": KAFKA_JSON }, body: JSON.stringify({ topics }) }));
		instances.set(group, { base: created.base_uri, topics: wanted });
		return created.base_uri;
	};
	return {
		async produce(topic, records) {
			await json(await http(`${proxyUrl}/topics/${encodeURIComponent(topic)}`, { method: "POST", headers: { "content-type": KAFKA_JSON }, body: JSON.stringify({ records: records.map((r) => ({ key: r.key, value: { dedupe_key: r.dedupeKey, body: r.value } })) }) }));
		},
		async poll(group, topics, max, timeoutMs) {
			const base = await instanceFor(group, topics);
			const rows = (await json(await http(`${base}/records?timeout=${Math.floor(timeoutMs)}&max_bytes=1048576`, { headers: { accept: KAFKA_JSON } }))) as { topic: string; partition: number; offset: number; key: string; value: { dedupe_key: string; body: string } }[];
			return rows.slice(0, max).map((r) => ({ topic: r.topic, partition: r.partition, offset: r.offset, key: r.key, value: r.value.body, dedupeKey: r.value.dedupe_key }));
		},
		async commit(group, offsets) {
			const have = instances.get(group);
			if (have === undefined) throw new Error("no consumer instance for group");
			await json(await http(`${have.base}/offsets`, { method: "POST", headers: { "content-type": KAFKA_JSON }, body: JSON.stringify({ partitions: offsets.map((o) => ({ topic: o.topic, partition: o.partition, offset: o.offset + 1 })) }) }));
		},
		async probe() {
			await json(await http(`${proxyUrl}/brokers`));
		},
		async close() {
			for (const { base } of instances.values()) await http(base, { method: "DELETE", headers: { "content-type": KAFKA_JSON } }).catch(() => undefined);
			instances.clear();
		},
	};
}

/** Builds the plane from flag values. Returns null when off: nothing is constructed and nothing is opened. */
export async function startRedpandaPlane(options: { mode: RedpandaMode; proxyUrl: string | undefined; fetchImpl?: typeof fetch | undefined; deadlineMs?: number | undefined; observe?: PlaneCallObserver | undefined }): Promise<RedpandaPlane | null> {
	if (options.mode === "off") return null;
	const url = parsePlaneUrl("SUBSTRATE_REDPANDA_PROXY_URL", options.proxyUrl);
	return new RedpandaPlane({ mode: options.mode, port: createRedpandaPort(url, options.fetchImpl), deadlineMs: options.deadlineMs, observe: options.observe });
}
