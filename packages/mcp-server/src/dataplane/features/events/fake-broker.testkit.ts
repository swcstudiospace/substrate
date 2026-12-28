/** An in-memory JetStream at the {@link EventBroker} boundary: one stream, durable consumers, id dedupe and advisories. */
import { EVENT_SUBJECT_PREFIX } from "../../../event-outbox.ts";
import { FABRIC_SUBJECT_PREFIX, type NatsDelivery } from "../../../planes/nats.ts";
import type { BrokerSource, ConsumerState, EventBroker, MaxDeliveryAdvisory, StreamMessage, StreamState } from "./broker.ts";
import { parseObject, subjectMatches } from "./util.ts";

export interface FakeConsumer {
	filter: string;
	/** The next sequence it will be handed. */
	next: number;
	ackFloorSeq: number;
	unacked: Set<number>;
	maxDeliver: number;
	metadata: Record<string, string>;
	paused: boolean;
}

export class FakeBroker implements EventBroker {
	down = false;
	/** Answers reads but refuses publishes. */
	refusing = false;
	reconnects = 0;
	readonly messages: StreamMessage[] = [];
	readonly durables = new Map<string, FakeConsumer>();
	readonly pendingAdvisories: MaxDeliveryAdvisory[] = [];
	config: Omit<StreamState, "firstSeq" | "lastSeq"> = {
		name: "FABRIC",
		subjects: [`${FABRIC_SUBJECT_PREFIX}>`],
		maxAgeSeconds: 604_800,
		duplicateWindowSeconds: 120,
		maxBytes: 1_073_741_824,
	};

	constructor(private readonly now: () => Date = () => new Date()) {}

	readonly source: BrokerSource = async () => {
		this.check();
		return this;
	};

	private check(): void {
		if (this.down) throw new Error("connection refused");
	}

	addConsumer(name: string, options: Partial<FakeConsumer> = {}): FakeConsumer {
		const consumer: FakeConsumer = { filter: `${FABRIC_SUBJECT_PREFIX}>`, next: 1, ackFloorSeq: 0, unacked: new Set(), maxDeliver: 5, metadata: {}, paused: false, ...options };
		this.durables.set(name, consumer);
		return consumer;
	}

	append(subject: string, payload: unknown, msgId: string): number {
		const seq = this.messages.length + 1;
		this.messages.push({ seq, subject, payload: typeof payload === "string" ? payload : JSON.stringify(payload), msgId, at: this.now().toISOString() });
		return seq;
	}

	epoch(): number {
		return this.reconnects;
	}

	async streamState(): Promise<StreamState> {
		this.check();
		return { ...this.config, firstSeq: this.messages[0]?.seq ?? 1, lastSeq: this.messages.at(-1)?.seq ?? 0 };
	}

	async publish(subject: string, payload: string, msgId: string): Promise<void> {
		this.check();
		if (this.refusing) throw new Error("publish refused");
		if (msgId === "" || !this.messages.some((message) => message.msgId === msgId)) this.append(subject, payload, msgId);
	}

	async message(seq: number, filter?: string): Promise<StreamMessage | null> {
		this.check();
		return this.messages.find((message) => (filter === undefined ? message.seq === seq : message.seq >= seq && subjectMatches(filter, message.subject))) ?? null;
	}

	async announcedIds(_since: string, wanted: ReadonlySet<string>): Promise<Set<string>> {
		this.check();
		const found = new Set<string>();
		for (const message of this.messages) {
			const id = message.subject.startsWith(EVENT_SUBJECT_PREFIX) ? parseObject(message.payload)?.["id"] : undefined;
			if (typeof id === "string" && wanted.has(id)) found.add(id);
		}
		return found;
	}

	private state(name: string, consumer: FakeConsumer): ConsumerState {
		const pending = this.messages.filter((message) => message.seq >= consumer.next && subjectMatches(consumer.filter, message.subject)).length;
		return { name, filterSubjects: [consumer.filter], pending, ackPending: consumer.unacked.size, ackFloorSeq: consumer.ackFloorSeq, maxDeliver: consumer.maxDeliver, metadata: consumer.metadata };
	}

	async consumer(name: string): Promise<ConsumerState | null> {
		this.check();
		const consumer = this.durables.get(name);
		return consumer === undefined ? null : this.state(name, consumer);
	}

	async consumers(): Promise<ConsumerState[]> {
		this.check();
		return [...this.durables].map(([name, consumer]) => this.state(name, consumer));
	}

	async copyConsumer(from: string, name: string, startSeq: number): Promise<void> {
		this.check();
		const source = this.durables.get(from);
		if (this.durables.has(name)) return;
		if (source === undefined) throw new Error(`no consumer ${from}`);
		this.addConsumer(name, { filter: source.filter, maxDeliver: source.maxDeliver, metadata: source.metadata, next: startSeq, ackFloorSeq: startSeq - 1 });
	}

	async deleteConsumer(name: string): Promise<void> {
		this.check();
		this.durables.delete(name);
	}

	async pauseConsumer(name: string, until: Date | null): Promise<void> {
		this.check();
		const consumer = this.durables.get(name);
		if (consumer !== undefined) consumer.paused = until !== null;
	}

	/** Acknowledging on a deleted durable changes nothing that survives it. */
	ack(consumer: FakeConsumer, seq: number): void {
		consumer.unacked.delete(seq);
		if (consumer.unacked.size === 0) consumer.ackFloorSeq = consumer.next - 1;
	}

	async pull(name: string, filter: string, batch: number): Promise<NatsDelivery[]> {
		this.check();
		const consumer = this.durables.get(name) ?? this.addConsumer(name, { filter });
		if (consumer.paused) return [];
		const deliveries: NatsDelivery[] = [];
		for (const message of this.messages) {
			if (deliveries.length >= batch) break;
			if (message.seq < consumer.next || !subjectMatches(consumer.filter, message.subject)) continue;
			consumer.next = message.seq + 1;
			consumer.unacked.add(message.seq);
			deliveries.push({ subject: message.subject, payload: message.payload, messageId: message.msgId, streamSequence: message.seq, deliveryCount: 1, ack: async () => this.ack(consumer, message.seq) });
		}
		return deliveries;
	}

	advisories(): MaxDeliveryAdvisory[] {
		return this.pendingAdvisories.splice(0);
	}

	requeue(advisory: MaxDeliveryAdvisory): void {
		this.pendingAdvisories.push(advisory);
	}
}
