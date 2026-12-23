/**
 * The Redpanda stream plane (v1.18 phase 119, NF3): an ordered, keyed, replayable CDC log for analytics fan-out and
 * counterfactual replay. It does not replace NATS JetStream (the event and queue plane, ADR 0021) or the transactional
 * outbox, and it is never the ledger writer: it consumes changes the outbox already committed.
 *
 * The live adapter speaks the Redpanda HTTP Proxy (pandaproxy REST) over `fetch`; there is no Kafka client dependency.
 * Off (`SUBSTRATE_REDPANDA` unset or `off`) opens nothing and sends nothing.
 */
import { FakeGate, PlaneArgumentError, PlaneCore, type FakePortHooks, type PlaneBreakerSettings, type PlaneCallResult, type PlaneMode, parsePlaneMode, parsePlaneUrl } from "./plane-kit.ts";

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
}

export class RedpandaPlane extends PlaneCore {
	private readonly port: RedpandaPort;

	constructor(options: RedpandaPlaneOptions) {
		super({ name: "redpanda", mode: options.mode, probePort: () => options.port.probe(), closePort: () => options.port.close(), deadlineMs: options.deadlineMs, breaker: options.breaker, now: options.now });
		this.port = options.port;
	}

	async publish(topic: string, record: ProduceRecord): Promise<PlaneCallResult<void>> {
		assertFabricTopic(topic);
		if (record.key === "" || record.dedupeKey === "") throw new RedpandaArgumentError("Redpanda record needs a non-empty key and dedupe key");
		return this.run(() => this.port.produce(topic, [record]));
	}

	async poll(group: string, topics: readonly string[], max: number, timeoutMs: number): Promise<PlaneCallResult<RedpandaRecord[]>> {
		if (group === "") throw new RedpandaArgumentError("Redpanda consumer group must be non-empty");
		for (const t of topics) assertFabricTopic(t);
		if (!Number.isInteger(max) || max < 1 || max > REDPANDA_MAX_POLL) throw new RedpandaArgumentError(`Redpanda poll size must be an integer from 1 to ${REDPANDA_MAX_POLL}`);
		if (!(timeoutMs > 0)) throw new RedpandaArgumentError("Redpanda poll timeout must be positive");
		return this.run(() => this.port.poll(group, topics, max, timeoutMs), timeoutMs + this.deadlineMs);
	}

	async commit(group: string, offsets: readonly OffsetCommit[]): Promise<PlaneCallResult<void>> {
		if (group === "") throw new RedpandaArgumentError("Redpanda consumer group must be non-empty");
		return this.run(() => this.port.commit(group, offsets));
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

/** The records media type, for produce and fetch. */
const KAFKA_JSON = "application/vnd.kafka.json.v2+json";
/** The control media type: Redpanda answers 415 to a consumer create, subscription, commit or delete sent as {@link KAFKA_JSON}. */
const KAFKA_CONTROL = "application/vnd.kafka.v2+json";

interface ConsumerInstance {
	base: string;
	topics: string;
	/** Records fetched and not committed. The proxy hands a record to an instance once, so a poll serves these before it fetches more. */
	held: RedpandaRecord[];
	/** Keys of held records actually handed to a caller; commit removes only those, never by watermark alone. */
	delivered: Set<string>;
}

/**
 * The live adapter over the Redpanda HTTP Proxy (pandaproxy). One consumer instance per group, created on first poll and replaced
 * after a failed one. A new instance starts at the oldest retained record, not at the group's committed offset (seen on v25.2.1), so a
 * restart replays the topic: a handler must drop repeats by dedupe key, as the telemetry sink does.
 */
export function createRedpandaPort(proxyUrl: string, fetchImpl: typeof fetch = fetch): RedpandaPort {
	/** Every request is aborted after the hard ceiling, so a hung server never leaves a socket open past the plane deadline's bookkeeping. */
	const http = (target: string, init: RequestInit = {}): Promise<Response> => fetchImpl(target, { ...init, signal: AbortSignal.timeout(HTTP_ABORT_MS) });
	const control = (target: string, method: "POST" | "DELETE", body?: unknown): Promise<Response> => http(target, { method, headers: { "content-type": KAFKA_CONTROL }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
	const instances = new Map<string, ConsumerInstance>();
	const recordKey = (r: RedpandaRecord): string => `${r.topic}/${r.partition}/${r.offset}`;
	const json = async (response: Response): Promise<unknown> => {
		if (!response.ok) { const e = new Error(`redpanda http ${response.status}`) as Error & { status: number }; e.status = response.status; throw e; }
		const text = await response.text();
		if (text === "") return null;
		try {
			return JSON.parse(text) as unknown;
		} catch (cause) {
			// Tag only a SyntaxError raised by parsing this 200 body; a SyntaxError/TypeError from elsewhere (shape handling, a malformed base_uri) is not proof the broker forgot the instance.
			if (cause instanceof SyntaxError) (cause as SyntaxError & { redpandaBodyParse?: boolean }).redpandaBodyParse = true;
			throw cause;
		}
	};
	// A forgotten instance can surface as 404, a 5xx, a timeout/AbortError, a fetch network failure, or a non-JSON 200 body — replace (carrying held) on those. The only SyntaxError source here is JSON.parse in json(), so any SyntaxError (tagged, untagged or cross-realm, matched by name) replaces. A fetch TypeError replaces when its wording or its cause code names a network failure ("fetch failed", "Failed to fetch", "NetworkError when attempting to fetch resource", "Load failed", an ECONNREFUSED-style cause); a bare TypeError with none of those markers is this code's own shape handling and keeps the instance. A 200 records reply of the wrong shape throws a tagged SyntaxError in poll (below). Only a 4xx other than 404 is a caller/config error worth keeping the instance for.
	const shouldReplaceInstance = (cause: unknown): boolean => { const s = (cause as { status?: unknown } | null)?.status; if (typeof s === "number") return s === 404 || s >= 500; const name = (cause as { name?: unknown } | null)?.name; if (name === "AbortError" || name === "TimeoutError" || name === "SyntaxError") return true; if (name === "TypeError" || cause instanceof TypeError) { const code = ((cause as { cause?: unknown }).cause as { code?: unknown } | null)?.code; if (typeof code === "string" && code !== "") return true; return /fetch failed|failed to fetch|network\s?error|load failed/i.test((cause as TypeError).message ?? ""); } return false; };
	// On commit only a proven-forgotten instance (404) is replaced: dropping on a transient 5xx/timeout would strand the caller with no instance to retry the same offsets on ("no consumer instance for group"), forcing a replay from the oldest record instead. Any other failure keeps the instance so the same commit can be retried on it.
	const shouldReplaceOnCommit = (cause: unknown): boolean => (cause as { status?: unknown }).status === 404;
	const savedHeld = new Map<string, RedpandaRecord[]>();
	const drop = async (group: string, keepHeld = false): Promise<void> => {
		const have = instances.get(group);
		instances.delete(group);
		if (keepHeld && have !== undefined && have.held.length > 0) savedHeld.set(group, have.held);
		// No live instance: keep any held saved by an earlier drop(true) so instanceFor (or a failed replacement's poll catch) cannot discard it before the next instance reads it.
		else if (have !== undefined) savedHeld.delete(group);
		if (have !== undefined) await control(have.base, "DELETE").catch(() => undefined);
	};
	const instanceFor = async (group: string, topics: readonly string[]): Promise<ConsumerInstance> => {
		const wanted = [...topics].sort().join(",");
		const have = instances.get(group);
		if (have !== undefined && have.topics === wanted) return have;
		await drop(group);
		const created = (await json(await control(`${proxyUrl}/consumers/${encodeURIComponent(group)}`, "POST", { format: "json", "auto.offset.reset": "earliest", "auto.commit.enable": "false" }))) as { base_uri: string };
		const instance: ConsumerInstance = { base: created.base_uri, topics: wanted, held: (savedHeld.get(group) ?? []).filter((r) => topics.includes(r.topic)), delivered: new Set<string>() };
		try {
			await json(await control(`${instance.base}/subscription`, "POST", { topics }));
		} catch (cause) {
			// Restore the carried held records the failed instance was constructed with, merged without loss or duplication, before discarding it.
			if (instance.held.length > 0) {
				const prev = savedHeld.get(group) ?? [];
				const seen = new Set(instance.held.map(recordKey));
				savedHeld.set(group, [...instance.held, ...prev.filter((r) => !seen.has(recordKey(r)))]);
			}
			await control(instance.base, "DELETE").catch(() => undefined);
			throw cause;
		}
		// Only a subscribed instance owns the carried held; a failed subscription leaves savedHeld for the next attempt.
		savedHeld.delete(group);
		instances.set(group, instance);
		return instance;
	};
	return {
		async produce(topic, records) {
			const reply = (await json(await http(`${proxyUrl}/topics/${encodeURIComponent(topic)}`, { method: "POST", headers: { "content-type": KAFKA_JSON }, body: JSON.stringify({ records: records.map((r) => ({ key: r.key, value: { dedupe_key: r.dedupeKey, body: r.value } })) }) }))) as { offsets?: { error_code?: number }[] } | null;
			// A record the broker refused (an unknown topic, say) is an error code inside a 200 reply.
			const refused = reply?.offsets?.find((o) => (o.error_code ?? 0) !== 0);
			if (refused !== undefined) throw new Error(`redpanda refused a record: kafka error ${refused.error_code}`);
		},
		async poll(group, topics, max, timeoutMs) {
			// The port enforces the plane's own bound: with max 0 the fetch below must not run and grow held without serving anything.
			if (!Number.isInteger(max) || max < 1 || max > REDPANDA_MAX_POLL) throw new RedpandaArgumentError(`Redpanda poll size must be an integer from 1 to ${REDPANDA_MAX_POLL}`);
			try {
				const instance = await instanceFor(group, topics);
				const take = (): RedpandaRecord[] => { const out = instance.held.slice(0, max); for (const r of out) instance.delivered.add(recordKey(r)); return out; };
				if (instance.held.length >= max) return take();
				const rows = (await json(await http(`${instance.base}/records?timeout=${Math.floor(timeoutMs)}&max_bytes=1048576`, { headers: { accept: KAFKA_JSON } }))) as { topic: string; partition: number; offset: number; key: string; value: { dedupe_key?: string; body?: string } | null }[];
				if (!Array.isArray(rows)) throw Object.assign(new SyntaxError("redpanda records reply is not a JSON array"), { redpandaBodyParse: true });
				// A record some other producer wrote has no envelope: it is passed on empty for the handler to skip, never thrown on, or it would block the topic.
				{ const seen = new Set(instance.held.map(recordKey)); for (const r of rows) { if (r === null || typeof r !== "object" || Array.isArray(r)) continue; const rec = { topic: r.topic, partition: r.partition, offset: r.offset, key: r.key, value: r.value?.body ?? "", dedupeKey: r.value?.dedupe_key ?? `${r.topic}/${r.partition}/${r.offset}` }; if (!seen.has(recordKey(rec))) { instance.held.push(rec); seen.add(recordKey(rec)); } } }
				return take();
			} catch (cause) {
				// A forgotten instance is replaced (carrying held); a 4xx other than 404 keeps the instance for a retry on it.
				if (shouldReplaceInstance(cause)) await drop(group, true);
				throw cause;
			}
		},
		async commit(group, offsets) {
			const have = instances.get(group);
			if (have === undefined) throw new Error("no consumer instance for group");
			try {
				await json(await control(`${have.base}/offsets`, "POST", { partitions: offsets.map((o) => ({ topic: o.topic, partition: o.partition, offset: o.offset + 1 })) }));
			} catch (cause) {
				// A forgotten instance (404) is replaced carrying held records; any other failure (a transient 5xx, a timeout, a 4xx) keeps the instance and its server-side position so the same commit can be retried on it immediately.
				if (shouldReplaceOnCommit(cause)) await drop(group, true);
				throw cause;
			}
			// Remove only the delivered run contiguous backwards from each committed offset: committing only offset 7 of a delivered {5,7} removes 7 alone, never 5 (which may be unhandled behind a gap). Anchoring at an arbitrary first delivered offset would discard it.
			const remove = new Set<string>();
			for (const o of offsets) {
				const delivered = have.held.filter((r) => r.topic === o.topic && r.partition === o.partition && have.delivered.has(recordKey(r)) && r.offset <= o.offset).sort((a, b) => b.offset - a.offset);
				let prev = o.offset;
				for (const r of delivered) { if (r.offset !== prev) break; remove.add(recordKey(r)); prev -= 1; }
			}
			have.held = have.held.filter((r) => !remove.has(recordKey(r)));
			have.delivered = new Set(have.held.filter((r) => have.delivered.has(recordKey(r)) && !remove.has(recordKey(r))).map(recordKey));
		},
		async probe() {
			await json(await http(`${proxyUrl}/brokers`));
		},
		async close() {
			for (const group of [...instances.keys()]) await drop(group);
		},
	};
}

/** Builds the plane from flag values. Returns null when off: nothing is constructed and nothing is opened. */
export async function startRedpandaPlane(options: { mode: RedpandaMode; proxyUrl: string | undefined; fetchImpl?: typeof fetch | undefined; deadlineMs?: number | undefined}): Promise<RedpandaPlane | null> {
	if (options.mode === "off") return null;
	const url = parsePlaneUrl("SUBSTRATE_REDPANDA_PROXY_URL", options.proxyUrl);
	return new RedpandaPlane({ mode: options.mode, port: createRedpandaPort(url, options.fetchImpl), deadlineMs: options.deadlineMs });
}
