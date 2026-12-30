/** The one boundary to NATS JetStream for the events features; tests pass a fake {@link BrokerSource}. */
import { AckPolicy, type ConsumerInfo, DeliverPolicy, jetstream, jetstreamManager, JetStreamApiError, type SeqMsgRequest } from "@nats-io/jetstream";
import { connect } from "@nats-io/transport-node";
import { EVENT_SUBJECT_PREFIX } from "../../../event-outbox.ts";
import { FABRIC_STREAM, type NatsDelivery, natsConnectOptions } from "../../../planes/nats.ts";
import type { FeatureDeps } from "../../engine/types.ts";
import { parseObject } from "./util.ts";

export interface StreamState {
	readonly name: string;
	readonly subjects: readonly string[];
	readonly maxAgeSeconds: number;
	readonly duplicateWindowSeconds: number;
	readonly maxBytes: number;
	readonly firstSeq: number;
	readonly lastSeq: number;
}

export interface ConsumerState {
	readonly name: string;
	/** Empty means every subject of the stream. */
	readonly filterSubjects: readonly string[];
	readonly pending: number;
	readonly ackPending: number;
	readonly ackFloorSeq: number;
	/** Zero or negative means unlimited. */
	readonly maxDeliver: number;
	readonly metadata: Readonly<Record<string, string>>;
}

export interface StreamMessage {
	readonly seq: number;
	readonly subject: string;
	readonly payload: string;
	readonly msgId: string;
	readonly at: string;
}

export interface MaxDeliveryAdvisory {
	readonly consumer: string;
	readonly streamSeq: number;
	readonly deliveries: number;
}

export interface EventBroker {
	/** Counts reconnects, so a caller can tell the broker came back. */
	epoch(): number;
	/** The configured stream unless `name` is given. Throws when the broker does not answer. */
	streamState(name?: string): Promise<StreamState>;
	publish(subject: string, payload: string, msgId: string): Promise<void>;
	/** The message at `seq`, or with `filter` the first one at or after it on that subject; null when there is none. */
	message(seq: number, filter?: string): Promise<StreamMessage | null>;
	/** Which of the wanted ledger event ids have an announcement on the stream since `since`. */
	announcedIds(since: string, wanted: ReadonlySet<string>): Promise<Set<string>>;
	consumer(name: string): Promise<ConsumerState | null>;
	consumers(): Promise<ConsumerState[]>;
	/** A durable copy of `from` that starts at `startSeq`. Idempotent. */
	copyConsumer(from: string, name: string, startSeq: number): Promise<void>;
	deleteConsumer(name: string): Promise<void>;
	/** Pauses until `until`; null resumes. */
	pauseConsumer(name: string, until: Date | null): Promise<void>;
	/** Pulls from a durable consumer, creating it (new messages only) when absent. */
	pull(consumer: string, filter: string, batch: number): Promise<NatsDelivery[]>;
	/** Removes and returns the max-delivery advisories seen since the last call. */
	advisories(): MaxDeliveryAdvisory[];
	requeue(advisory: MaxDeliveryAdvisory): void;
}

/** Throws when the broker is off or unreachable. */
export type BrokerSource = (deps: FeatureDeps) => Promise<EventBroker>;

const ADVISORY_BUFFER = 1_000;
const NS_PER_S = 1_000_000_000;

function toState(info: ConsumerInfo): ConsumerState {
	const { config } = info;
	return {
		name: info.name,
		filterSubjects: config.filter_subjects ?? (config.filter_subject === undefined || config.filter_subject === "" ? [] : [config.filter_subject]),
		pending: info.num_pending,
		ackPending: info.num_ack_pending,
		ackFloorSeq: info.ack_floor.stream_seq,
		maxDeliver: config.max_deliver ?? -1,
		metadata: config.metadata ?? {},
	};
}

/** 10014: no such consumer; 10037: no such message. */
function isApiCode(cause: unknown, code: number): boolean {
	return cause instanceof JetStreamApiError && cause.code === code;
}

async function open(servers: string, stream: string): Promise<EventBroker> {
	const nc = await connect({ ...natsConnectOptions(servers), timeout: 5_000 });
	const jsm = await jetstreamManager(nc);
	const js = jetstream(nc);
	let epoch = 0;
	const buffered: MaxDeliveryAdvisory[] = [];
	const requeue = (advisory: MaxDeliveryAdvisory): void => {
		buffered.push(advisory);
		if (buffered.length > ADVISORY_BUFFER) buffered.shift();
	};
	void (async () => {
		for await (const status of nc.status()) if (status.type === "reconnect") epoch += 1;
	})().catch(() => undefined);
	nc.subscribe(`$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.${stream}.>`, {
		callback: (error, message) => {
			if (error !== null) return;
			const body = parseObject(message.string());
			if (body === null || typeof body["consumer"] !== "string" || typeof body["stream_seq"] !== "number") return;
			requeue({ consumer: body["consumer"], streamSeq: body["stream_seq"], deliveries: typeof body["deliveries"] === "number" ? body["deliveries"] : 0 });
		},
	});
	const consumerInfo = async (name: string): Promise<ConsumerInfo | null> => {
		try {
			return await jsm.consumers.info(stream, name);
		} catch (cause) {
			if (isApiCode(cause, 10014)) return null;
			throw cause;
		}
	};
	return {
		epoch: () => epoch,
		async streamState(name = stream) {
			const { config, state } = await jsm.streams.info(name);
			return {
				name: config.name,
				subjects: config.subjects ?? [],
				maxAgeSeconds: config.max_age / NS_PER_S,
				duplicateWindowSeconds: (config.duplicate_window ?? 0) / NS_PER_S,
				maxBytes: config.max_bytes,
				firstSeq: state.first_seq,
				lastSeq: state.last_seq,
			};
		},
		async publish(subject, payload, msgId) {
			await js.publish(subject, payload, { msgID: msgId });
		},
		async message(seq, filter) {
			try {
				// The server reads `next_by_subj` on this request (first match at or after `seq`); the client's type omits it.
				const request: SeqMsgRequest & { next_by_subj?: string } = filter === undefined ? { seq } : { seq, next_by_subj: filter };
				const stored = await jsm.streams.getMessage(stream, request);
				if (stored === null) return null;
				return { seq: stored.seq, subject: stored.subject, payload: stored.string(), msgId: stored.header.get("Nats-Msg-Id"), at: stored.time.toISOString() };
			} catch (cause) {
				if (isApiCode(cause, 10037)) return null;
				throw cause;
			}
		},
		async announcedIds(since, wanted) {
			const found = new Set<string>();
			const reader = await js.consumers.get(stream, { filter_subjects: `${EVENT_SUBJECT_PREFIX}>`, deliver_policy: DeliverPolicy.StartTime, opt_start_time: since });
			let left = (await reader.info()).num_pending;
			while (left > 0 && found.size < wanted.size) {
				let read = 0;
				for await (const message of await reader.fetch({ max_messages: Math.min(left, 1_000), expires: 2_000 })) {
					read += 1;
					const id = parseObject(message.string())?.["id"];
					if (typeof id === "string" && wanted.has(id)) found.add(id);
				}
				// A short read with messages still expected would report delivered events as missing.
				if (read === 0) throw new Error("the stream stopped answering while it was being read");
				left -= read;
			}
			return found;
		},
		async consumer(name) {
			const info = await consumerInfo(name);
			return info === null ? null : toState(info);
		},
		async consumers() {
			const all: ConsumerState[] = [];
			for await (const info of jsm.consumers.list(stream)) all.push(toState(info));
			return all;
		},
		async copyConsumer(from, name, startSeq) {
			if ((await consumerInfo(name)) !== null) return;
			const { opt_start_time: _time, pause_until: _pause, ...config } = (await jsm.consumers.info(stream, from)).config;
			await jsm.consumers.add(stream, { ...config, durable_name: name, name, deliver_policy: DeliverPolicy.StartSequence, opt_start_seq: startSeq });
		},
		async deleteConsumer(name) {
			if ((await consumerInfo(name)) !== null) await jsm.consumers.delete(stream, name);
		},
		async pauseConsumer(name, until) {
			if ((await consumerInfo(name)) === null) return;
			if (until === null) await jsm.consumers.resume(stream, name);
			else await jsm.consumers.pause(stream, name, until);
		},
		async pull(consumer, filter, batch) {
			if ((await consumerInfo(consumer)) === null) await jsm.consumers.add(stream, { durable_name: consumer, ack_policy: AckPolicy.Explicit, deliver_policy: DeliverPolicy.New, filter_subject: filter });
			const reader = await js.consumers.get(stream, consumer);
			const deliveries: NatsDelivery[] = [];
			for await (const message of await reader.fetch({ max_messages: batch, expires: 1_000 })) {
				deliveries.push({
					subject: message.subject,
					payload: message.string(),
					messageId: message.headers?.get("Nats-Msg-Id") ?? "",
					streamSequence: message.info.streamSequence,
					deliveryCount: message.info.deliveryCount,
					ack: async () => message.ack(),
					nak: async (delayMs) => message.nak(delayMs),
					term: async () => message.term(),
				});
			}
			return deliveries;
		},
		advisories: () => buffered.splice(0),
		requeue,
	};
}

/** The live source: one connection per server and stream, opened on first use and dialled again after a failed connect. */
export function liveBroker(): BrokerSource {
	const open_ = new Map<string, Promise<EventBroker>>();
	return (deps) => {
		const settings = deps.config.fabricDataplane;
		if (settings.nats === "off" || settings.natsUrl === null) return Promise.reject(new Error("the NATS plane is off"));
		const stream = settings.natsStream ?? FABRIC_STREAM;
		const key = `${settings.natsUrl} ${stream}`;
		let broker = open_.get(key);
		if (broker === undefined) {
			broker = open(settings.natsUrl, stream);
			open_.set(key, broker);
			broker.catch(() => open_.delete(key));
		}
		return broker;
	};
}
