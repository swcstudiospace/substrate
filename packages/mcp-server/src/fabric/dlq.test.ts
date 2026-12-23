/**
 * Ack policy, bounded retry and dead-letter subjects (v1.19 phase 129, XFD-03): a conformance test with a failing consumer
 * double and a broker double that redelivers until the consumer acks or terminates.
 */
import { describe, expect, test } from "bun:test";
import type { NatsDelivery } from "../planes/nats.ts";
import { DEFAULT_MAX_DELIVER, type DeadLetterEnvelope, dlqSubjectFor, fabricConsumerConfig, handleDelivery } from "./dlq.ts";
import { isRegisteredSubject } from "./subjects.ts";

/** One message on a broker double: it is delivered again after a nak, until it is acked or terminated. */
class Redelivery {
	private static nextId = 0;
	count = 0;
	settled: "acked" | "terminated" | null = null;
	naks: (number | undefined)[] = [];
	/** Stable per-message identity (as the live adapter's messageId/streamSequence): same across redeliveries of this message, distinct for the next. */
	readonly messageId = `msg-${++Redelivery.nextId}`;

	constructor(
		readonly subject: string,
		readonly payload: string,
	) {}

	next(): NatsDelivery {
		this.count += 1;
		return {
			subject: this.subject,
			payload: this.payload,
			messageId: this.messageId,
			deliveryCount: this.count,
			ack: async () => {
				this.settled = "acked";
			},
			nak: async (delayMs?: number) => {
				this.naks.push(delayMs);
			},
			term: async () => {
				this.settled = "terminated";
			},
		};
	}
}

function dlqSink(fail = false): { letters: { subject: string; envelope: DeadLetterEnvelope; key: string }[]; publish: (s: string, e: DeadLetterEnvelope, k: string) => Promise<void> } {
	const letters: { subject: string; envelope: DeadLetterEnvelope; key: string }[] = [];
	return {
		letters,
		publish: async (subject, envelope, key) => {
			if (fail) throw new Error("dlq down");
			if (!letters.some((letter) => letter.key === key)) letters.push({ subject, envelope, key });
		},
	};
}

describe("fabricConsumerConfig", () => {
	test("explicit acks, bounded deliveries, ack wait and backoff in nanoseconds", () => {
		const config = fabricConsumerConfig("recall_feedback", { maxDeliver: 3, backoffMs: [1_000, 5_000, 30_000], filterSubject: "fabric.recall.feedback" });
		expect(config).toMatchObject({ durable_name: "recall_feedback", ack_policy: "explicit", max_deliver: 3, ack_wait: 30_000_000_000, filter_subject: "fabric.recall.feedback" });
		// Backoff has one entry per redelivery: max_deliver - 1.
		expect(config.backoff).toEqual([1e9, 5e9]);
	});

	test("bad names and delivery counts are refused", () => {
		expect(() => fabricConsumerConfig("a.b")).toThrow(TypeError);
		expect(() => fabricConsumerConfig("ok", { maxDeliver: 0 })).toThrow(RangeError);
	});
});

describe("dlqSubjectFor", () => {
	test("maps under fabric.dlq. and the result is a registered subject", () => {
		expect(dlqSubjectFor("fabric.recall.feedback")).toBe("fabric.dlq.recall.feedback");
		expect(isRegisteredSubject(dlqSubjectFor("fabric.lease.claim"))).toBe(true);
		expect(dlqSubjectFor("fabric.dlq.recall.feedback")).toBe("fabric.dlq.recall.feedback");
		expect(() => dlqSubjectFor("other.subject")).toThrow(TypeError);
	});
});

describe("handleDelivery", () => {
	test("a handler that succeeds acks the delivery", async () => {
		const message = new Redelivery("fabric.recall.feedback", JSON.stringify({ n: 1 }));
		const sink = dlqSink();
		expect(await handleDelivery(message.next(), async () => {}, { publishDlq: sink.publish })).toBe("acked");
		expect(message.settled).toBe("acked");
	});

	test("a poison message is retried with backoff, then dead-lettered once with a reason enum only, and the consumer moves on", async () => {
		const poison = new Redelivery("fabric.recall.feedback", JSON.stringify({ secret: "SENTINEL-DO-NOT-LEAK" }));
		const healthy = new Redelivery("fabric.alert.anomaly", JSON.stringify({ n: 2 }));
		const sink = dlqSink();
		const handled: string[] = [];
		const handler = async (subject: string): Promise<void> => {
			if (subject === "fabric.recall.feedback") throw new Error("SENTINEL-DO-NOT-LEAK in the error text");
			handled.push(subject);
		};
		const outcomes: string[] = [];
		while (poison.settled === null) {
			outcomes.push(await handleDelivery(poison.next(), handler, { publishDlq: sink.publish, backoffMs: [10, 20] }));
			// The healthy message behind it is never blocked.
			if (healthy.settled === null) outcomes.push(await handleDelivery(healthy.next(), handler, { publishDlq: sink.publish }));
		}
		expect(poison.count).toBe(DEFAULT_MAX_DELIVER);
		expect(poison.settled).toBe("terminated");
		expect(poison.naks).toEqual([10, 20, 20, 20]);
		expect(healthy.settled).toBe("acked");
		expect(handled).toEqual(["fabric.alert.anomaly"]);
		expect(outcomes.filter((o) => o === "dead-lettered")).toHaveLength(1);
		expect(sink.letters).toHaveLength(1);
		expect(sink.letters[0]?.subject).toBe("fabric.dlq.recall.feedback");
		expect(sink.letters[0]?.envelope).toEqual({ reason: "handler-error", deliveries: DEFAULT_MAX_DELIVER, family: "fabric.recall.feedback" });
		expect(JSON.stringify(sink.letters)).not.toContain("SENTINEL");
	});

	test("an undecodable payload goes to the dead-letter subject on its first delivery", async () => {
		const message = new Redelivery("fabric.alert.anomaly", "{not json");
		const sink = dlqSink();
		expect(await handleDelivery(message.next(), async () => {}, { publishDlq: sink.publish })).toBe("dead-lettered");
		expect(sink.letters[0]?.envelope.reason).toBe("decode-error");
		expect(message.settled).toBe("terminated");
	});

	test("when the dead-letter publish fails the message is nak'd, never terminated or lost", async () => {
		const message = new Redelivery("fabric.alert.anomaly", JSON.stringify({}));
		const down = dlqSink(true);
		const failing = async (): Promise<void> => {
			throw new Error("boom");
		};
		let outcome = "";
		for (let i = 0; i < DEFAULT_MAX_DELIVER; i++) outcome = await handleDelivery(message.next(), failing, { publishDlq: down.publish });
		expect(outcome).toBe("dlq-unavailable");
		expect(message.settled).toBeNull();
		// A dead-letter publish that reports ok: false counts as not landed too.
		const another = new Redelivery("fabric.alert.anomaly", "{bad");
		expect(await handleDelivery(another.next(), failing, { publishDlq: async () => ({ ok: false }) })).toBe("dlq-unavailable");
	});

	test("only unambiguous receipts are landed (F-4): bare numbers/strings and status/outcome shapes nak", async () => {
		for (const result of [{ ok: 0 }, { ok: "true" }, false, { error: "down" }, { ok: false }, {}, { status: "failed" }, { published: false }, 0, 7, "receipt-1", "", { outcome: "published" }, { status: "ok" }, { status: "published" }, { published: true }, null]) {
			const message = new Redelivery("fabric.alert.anomaly", "{bad");
			expect(await handleDelivery(message.next(), async () => {}, { publishDlq: async () => result })).toBe("dlq-unavailable");
			expect(message.settled).toBeNull();
		}
		for (const result of [undefined, true, { ok: true }, { stream: "FABRIC", seq: 42 }]) {
			const message = new Redelivery("fabric.alert.anomaly", "{bad");
			expect(await handleDelivery(message.next(), async () => {}, { publishDlq: async () => result })).toBe("dead-lettered");
		}
	});

	test("a repeated dead-letter attempt for the same message carries the same dedupe key", async () => {
		const sink = dlqSink();
		const first = new Redelivery("fabric.alert.anomaly", "{bad");
		const delivery = first.next();
		await handleDelivery(delivery, async () => {}, { publishDlq: sink.publish });
		await handleDelivery(delivery, async () => {}, { publishDlq: sink.publish });
		expect(sink.letters).toHaveLength(1);
	});

	test("distinct messages with identical payloads each get their own dead letter (no dedupe collision)", async () => {
		const sink = dlqSink();
		for (const _ of [1, 2]) {
			const message = new Redelivery("fabric.alert.anomaly", "{bad");
			await handleDelivery(message.next(), async () => {}, { publishDlq: sink.publish });
		}
		expect(sink.letters).toHaveLength(2);
		expect(sink.letters[0]?.key).not.toBe(sink.letters[1]?.key);
	});

	test("the consumer config's max_deliver bounds the handler, and a delivery without a count is terminal", async () => {
		const sink = dlqSink();
		const failing = async (): Promise<void> => {
			throw new Error("boom");
		};
		const message = new Redelivery("fabric.alert.anomaly", JSON.stringify({}));
		const consumerConfig = fabricConsumerConfig("recall_feedback", { maxDeliver: 2 });
		expect(await handleDelivery(message.next(), failing, { publishDlq: sink.publish, consumerConfig })).toBe("retrying");
		expect(await handleDelivery(message.next(), failing, { publishDlq: sink.publish, consumerConfig })).toBe("dead-lettered");
		let acked = false;
		const uncounted: NatsDelivery = { subject: "fabric.alert.anomaly", payload: JSON.stringify({}), messageId: "uncounted-1", ack: async () => { acked = true; }, nak: async () => {}, term: async () => { acked = true; } };
		expect(await handleDelivery(uncounted, failing, { publishDlq: sink.publish })).toBe("dead-lettered");
		expect(acked).toBe(true);
	});

	test("a failing delivery already on a DLQ subject terminates there without publishing a successor dead letter", async () => {
		const sink = dlqSink();
		const failing = async (): Promise<void> => {
			throw new Error("dlq handler boom");
		};
		const message = new Redelivery("fabric.dlq.alert.anomaly", JSON.stringify({}));
		let outcome = "";
		while (message.settled === null && message.count < DEFAULT_MAX_DELIVER + 2) outcome = await handleDelivery(message.next(), failing, { publishDlq: sink.publish });
		expect(message.count).toBe(DEFAULT_MAX_DELIVER);
		expect(outcome).toBe("dead-lettered");
		expect(message.settled).toBe("terminated");
		expect(sink.letters).toHaveLength(0);
	});

	test("a delivery with no per-message identity lands one dead letter via the payload-hash fallback, never dropped (F-2)", async () => {
		const sink = dlqSink();
		const state: { settled: string | null } = { settled: null };
		const delivery: NatsDelivery = { subject: "fabric.alert.anomaly", payload: "{bad", ack: async () => { state.settled = "acked"; }, nak: async () => { state.settled = "naked"; }, term: async () => { state.settled = "terminated"; } };
		expect(await handleDelivery(delivery, async () => {}, { publishDlq: sink.publish })).toBe("dead-lettered");
		expect(state.settled).toBe("terminated");
		expect(sink.letters).toHaveLength(1);
		// A repeated attempt for the same payload reuses the fallback key, so the sink keeps one letter.
		expect(await handleDelivery(delivery, async () => {}, { publishDlq: sink.publish })).toBe("dead-lettered");
		expect(sink.letters).toHaveLength(1);
		// A handler-poisoned valid payload from such a port is dead-lettered too, not silently terminated.
		const poisoned: NatsDelivery = { subject: "fabric.alert.anomaly", payload: JSON.stringify({ n: 1 }), ack: async () => {}, nak: async () => {}, term: async () => {} };
		expect(await handleDelivery(poisoned, async () => { throw new Error("boom"); }, { publishDlq: sink.publish })).toBe("dead-lettered");
		expect(sink.letters).toHaveLength(2);
		// Only a failed publish of that letter is the retryable, nak'ing dlq-unavailable case.
		const downState: { settled: string | null } = { settled: null };
		const down: NatsDelivery = { subject: "fabric.alert.anomaly", payload: "{bad2", ack: async () => { downState.settled = "acked"; }, nak: async () => { downState.settled = "naked"; }, term: async () => { downState.settled = "terminated"; } };
		expect(await handleDelivery(down, async () => {}, { publishDlq: async () => { throw new Error("dlq down"); } })).toBe("dlq-unavailable");
		expect(downState.settled).toBe("naked");
	});

	test("a bad partial consumerConfig never rejects: it falls back to the default limit (F-3)", async () => {
		const sink = dlqSink();
		const ok = new Redelivery("fabric.alert.anomaly", JSON.stringify({}));
		expect(await handleDelivery(ok.next(), async () => {}, { publishDlq: sink.publish, consumerConfig: { max_deliver: 0 } })).toBe("acked");
		const bad = new Redelivery("fabric.alert.anomaly", JSON.stringify({}));
		expect(await handleDelivery(bad.next(), async () => { throw new Error("boom"); }, { publishDlq: sink.publish, consumerConfig: { max_deliver: 0 } })).toBe("retrying");
		expect(await handleDelivery(new Redelivery("fabric.alert.anomaly", JSON.stringify({})).next(), async () => { throw new Error("boom"); }, { publishDlq: sink.publish, maxDeliver: 0 })).toBe("retrying");
	});

	test("a delivery from a port that does not model nak or term still settles: ack stands in for term", async () => {
		let acked = false;
		const delivery: NatsDelivery = { subject: "fabric.alert.anomaly", payload: "{bad", streamSequence: 9, ack: async () => { acked = true; } };
		expect(await handleDelivery(delivery, async () => {}, { publishDlq: async () => {} })).toBe("dead-lettered");
		expect(acked).toBe(true);
	});
});
