/** XFD-03: the envelope-check consumer against a queue-backed NATS port. */
import { describe, expect, test } from "bun:test";
import type { ConsumerConfig } from "@nats-io/jetstream";
import { type NatsDelivery, NatsPlane, type NatsPort } from "../planes/nats.ts";
import { defined } from "../test-support.ts";
import { ENVELOPE_CONSUMER, EnvelopeConsumer } from "./envelope-consumer.ts";
import { FABRIC_SUBJECTS } from "./subjects.ts";

interface Queued {
	subject: string;
	payload: string;
	deliveries: number;
	/** `ready` is delivered by the next pull; `held` awaits its ack or nak; `settled` is done. */
	state: "ready" | "held" | "settled";
}

/** A durable consumer over an in-memory queue: only a nak makes a delivered message deliverable again. */
class QueuePort implements NatsPort {
	configs: Partial<ConsumerConfig>[] = [];
	published: { subject: string; payload: string; msgId: string }[] = [];
	queue: Queued[] = [];
	pullFails = false;

	add(subject: string, payload: string): Queued {
		const message: Queued = { subject, payload, deliveries: 0, state: "ready" };
		this.queue.push(message);
		return message;
	}

	async ensureConsumer(config: Partial<ConsumerConfig>): Promise<void> {
		this.configs.push(config);
	}

	async publish(message: { subject: string; payload: string; msgId: string }): Promise<void> {
		this.published.push(message);
	}

	async pull(_consumer: string, batch: number): Promise<NatsDelivery[]> {
		if (this.pullFails) throw new Error("no responders");
		return this.queue
			.filter((message) => message.state === "ready")
			.slice(0, batch)
			.map((message) => {
				message.deliveries += 1;
				message.state = "held";
				const settle = async () => {
					message.state = "settled";
				};
				const nak = async () => {
					message.state = "ready";
				};
				return { subject: message.subject, payload: message.payload, deliveryCount: message.deliveries, ack: settle, term: settle, nak };
			});
	}

	async lastOnSubject(): Promise<string | null> {
		return null;
	}

	async probe(): Promise<void> {}

	async close(): Promise<void> {}
}

const registered = defined(FABRIC_SUBJECTS.find((entry) => !entry.subject.endsWith("."))).subject;

function consumer(port: QueuePort, options: { mode?: "shadow" | "off"; intervalMs?: number } = {}): EnvelopeConsumer {
	return new EnvelopeConsumer({ plane: new NatsPlane({ mode: options.mode ?? "shadow", port }), registry: () => FABRIC_SUBJECTS, ...(options.intervalMs === undefined ? {} : { intervalMs: options.intervalMs }) });
}

describe("the envelope-check consumer (XFD-03)", () => {
	test("an unregistered subject is retried to the limit then dead-lettered, and the next message is still acked", async () => {
		const port = new QueuePort();
		const bad = port.add("fabric.zz.unknown.sent", "{}");
		const good = port.add(registered, "{}");
		const checker = consumer(port);
		expect(await checker.drain()).toEqual(["retrying", "acked"]);
		for (let pass = 0; pass < 3; pass++) expect(await checker.drain()).toEqual(["retrying"]);
		expect(await checker.drain()).toEqual(["dead-lettered"]);
		expect([bad.state, good.state]).toEqual(["settled", "settled"]);
		expect(port.published.map((message) => message.subject)).toEqual(["fabric.dlq.zz.unknown.sent"]);
		expect(JSON.parse(defined(port.published[0]).payload)).toEqual({ reason: "handler-error", deliveries: 5, family: "unregistered" });
		// The dead letter is on a registered family, so reading it back acks it rather than dead-lettering it again.
		port.add("fabric.dlq.zz.unknown.sent", defined(port.published[0]).payload);
		expect(await checker.drain()).toEqual(["acked"]);
		expect(port.configs).toEqual([expect.objectContaining({ durable_name: ENVELOPE_CONSUMER, max_deliver: 5, deliver_policy: "new", filter_subject: "fabric.>" })]);
	});

	test("an undecodable payload goes straight to the dead-letter subject", async () => {
		const port = new QueuePort();
		port.add(registered, "{not json");
		expect(await consumer(port).drain()).toEqual(["dead-lettered"]);
		expect(JSON.parse(defined(port.published[0]).payload)).toMatchObject({ reason: "decode-error", deliveries: 1 });
	});

	test("a failed pull confirms the consumer again on the next pass; with NATS off the port is never touched", async () => {
		const port = new QueuePort();
		port.pullFails = true;
		const checker = consumer(port);
		expect(await checker.drain()).toEqual([]);
		port.pullFails = false;
		port.add(registered, "{}");
		expect(await checker.drain()).toEqual(["acked"]);
		expect(port.configs).toHaveLength(2);
		const off = new QueuePort();
		expect(await consumer(off, { mode: "off" }).drain()).toEqual([]);
		expect(off.configs).toEqual([]);
	});

	test("start keeps passing until stop", async () => {
		const port = new QueuePort();
		const first = port.add(registered, "{}");
		const checker = consumer(port, { intervalMs: 5 });
		checker.start();
		checker.start();
		for (let i = 0; i < 200 && first.state !== "settled"; i++) await Bun.sleep(5);
		await checker.stop();
		const late = port.add(registered, "{}");
		await Bun.sleep(30);
		// A second start added no second loop: one stop ends it.
		expect([first.state, late.state]).toEqual(["settled", "ready"]);
	});
});
