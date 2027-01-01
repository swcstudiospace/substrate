/**
 * XFD-03 (v1.19 phase 129): the substrate's own durable pull consumer on FABRIC, run when `SUBSTRATE_FABRIC_CONSUMER=on`.
 * It checks that each message decodes and is on a registered subject. One that is not is redelivered up to the limit
 * (an undecodable one is not) and then lands on `fabric.dlq.>` as a reason and a count, and the consumer moves on
 * (`dlq.ts`). It reads from the moment it is created, not the stream's history.
 */
import { type ConsumerConfig, DeliverPolicy } from "@nats-io/jetstream";
import { FABRIC_SUBJECT_PREFIX, type NatsPlane } from "../planes/nats.ts";
import { redact } from "../redact.ts";
import { type DeliveryOutcome, fabricConsumerConfig, handleDelivery } from "./dlq.ts";
import { resolveSubject, type SubjectEntry } from "./subjects.ts";

export const ENVELOPE_CONSUMER = "substrate-envelope-check";
const PULL_BATCH = 50;
const PULL_WAIT_MS = 1_000;
const DEFAULT_INTERVAL_MS = 5_000;

export interface EnvelopeConsumerOptions {
	plane: Pick<NatsPlane, "ensureConsumer" | "pull" | "publish">;
	/** The registry subjects are checked against, read per delivery so a reloaded snapshot applies. */
	registry: () => readonly SubjectEntry[];
	/** Pause between passes. */
	intervalMs?: number;
}

export class EnvelopeConsumer {
	private readonly options: EnvelopeConsumerOptions;
	// Filtered to fabric subjects: on a shared stream (SUBSTRATE_NATS_STREAM) other tenants' subjects are not this consumer's to judge.
	private readonly config: Partial<ConsumerConfig> = { ...fabricConsumerConfig(ENVELOPE_CONSUMER, { filterSubject: `${FABRIC_SUBJECT_PREFIX}>` }), deliver_policy: DeliverPolicy.New };
	private ready = false;
	private stopped = true;
	private timer: Timer | null = null;
	private running: Promise<unknown> = Promise.resolve();

	constructor(options: EnvelopeConsumerOptions) {
		this.options = options;
	}

	start(): void {
		if (!this.stopped) return;
		this.stopped = false;
		this.schedule(0);
	}

	/** Stops scheduling and waits for the pass in flight. */
	async stop(): Promise<void> {
		this.stopped = true;
		if (this.timer !== null) clearTimeout(this.timer);
		this.timer = null;
		await this.running;
	}

	/** One pass: confirms the consumer, then settles one batch. Resolves with each delivery's outcome; never rejects. */
	async drain(): Promise<DeliveryOutcome[]> {
		if (!this.ready) this.ready = await this.options.plane.ensureConsumer(this.config);
		if (!this.ready) return [];
		const pulled = await this.options.plane.pull(ENVELOPE_CONSUMER, PULL_BATCH, PULL_WAIT_MS);
		if (!pulled.ok) {
			// The consumer may have been removed under us: confirm it again on the next pass.
			this.ready = false;
			return [];
		}
		const outcomes: DeliveryOutcome[] = [];
		for (const delivery of pulled.messages) {
			outcomes.push(
				await handleDelivery(delivery, async (subject) => this.check(subject), {
					consumerConfig: this.config,
					publishDlq: (subject, envelope, dedupeKey) => this.options.plane.publish(subject, { ...envelope }, { dedupeKey }),
				}),
			);
		}
		return outcomes;
	}

	private check(subject: string): void {
		if (resolveSubject(subject, this.options.registry()) === null) throw new Error("unregistered subject");
	}

	private schedule(delayMs: number): void {
		if (this.stopped) return;
		this.timer = setTimeout(() => {
			this.running = this.drain()
				.catch((cause) => process.stderr.write(`[substrate] envelope consumer pass failed: ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}\n`))
				.then(() => this.schedule(this.options.intervalMs ?? DEFAULT_INTERVAL_MS));
		}, delayMs);
		this.timer.unref?.();
	}
}
