/**
 * The analytics side of the v1.18 planes (phase 122): the recall telemetry publisher, the sink loop into ClickHouse, and the
 * embedding drift monitor. Held apart from `extra-planes.ts` so that file stays the plane controller.
 */
import type { AnalyticsSettings } from "./analytics-settings.ts";
import { EmbeddingDriftDetector, type DriftState } from "./embedding-drift.ts";
import { BatchInserter, type ClickHousePlane } from "./planes/clickhouse.ts";
import type { RedpandaPlane } from "./planes/redpanda.ts";
import { type RecallTelemetryEvent, type SinkTally, createTelemetrySink, publishRecallEvent } from "./recall-telemetry.ts";

export interface AnalyticsStats {
	telemetry: { enabled: boolean; published: number; failed: number; skipped: number };
	sink: { enabled: boolean } & SinkTally & { dropped: number };
	drift: { enabled: boolean; alerts: number; banks: DriftState[] };
}

export class Analytics {
	private published = 0;
	private failed = 0;
	private skipped = 0;
	private driftAlerts = 0;
	/** When the sink last reached the end of the topic (XFD-32); null until it has. */
	sinkFreshAtMs: number | null = null;
	private readonly drift: EmbeddingDriftDetector | null;
	private readonly inserter: BatchInserter | null;
	private readonly sink: ReturnType<typeof createTelemetrySink> | null;
	private timer: ReturnType<typeof setInterval> | null = null;
	private running = false;

	constructor(
		private readonly settings: AnalyticsSettings,
		private readonly redpanda: RedpandaPlane | null,
		clickhouse: ClickHousePlane | null,
		private readonly onDriftAlert: (state: DriftState) => void = () => {},
	) {
		this.drift = settings.embeddingDrift ? new EmbeddingDriftDetector() : null;
		this.inserter = settings.telemetrySink && redpanda !== null && clickhouse !== null ? new BatchInserter({ plane: clickhouse }) : null;
		this.sink = this.inserter !== null && redpanda !== null ? createTelemetrySink({ redpanda, inserter: this.inserter, onCaughtUp: () => { this.sinkFreshAtMs = Date.now(); } }) : null;
	}

	/** Fire-and-forget: publishes one event when telemetry is on and Redpanda is up. Never throws, never waits on the caller's path. */
	record(event: RecallTelemetryEvent): void {
		if (!this.settings.recallTelemetry) return;
		if (this.redpanda === null) {
			this.skipped += 1;
			return;
		}
		void publishRecallEvent(this.redpanda, event).then((outcome) => {
			if (outcome === "published") this.published += 1;
			else if (outcome === "skipped") this.skipped += 1;
			else this.failed += 1;
		});
	}

	/** The embedding sync's feed. */
	onEmbedded = (bank: string, vectors: readonly (readonly number[])[]): void => {
		if (this.drift === null) return;
		const state = this.drift.observe(bank, vectors);
		if (state.alert) {
			this.driftAlerts += 1;
			this.onDriftAlert(state);
		}
	};

	get driftEnabled(): boolean {
		return this.drift !== null;
	}

	startSink(intervalMs = 5_000): void {
		if (this.sink === null || this.timer !== null) return;
		const sink = this.sink;
		this.timer = setInterval(() => {
			if (this.running) return;
			this.running = true;
			void sink.runOnce().finally(() => {
				this.running = false;
			});
		}, intervalMs);
		this.timer.unref?.();
	}

	async stop(): Promise<void> {
		if (this.timer !== null) clearInterval(this.timer);
		this.timer = null;
		await this.inserter?.flush().catch(() => undefined);
	}

	stats(): AnalyticsStats {
		const empty: SinkTally = { rounds: 0, inserted: 0, malformed: 0, failedRounds: 0 };
		return {
			telemetry: { enabled: this.settings.recallTelemetry, published: this.published, failed: this.failed, skipped: this.skipped },
			sink: { enabled: this.sink !== null, ...(this.sink?.tally ?? empty), dropped: this.inserter?.dropped ?? 0 },
			drift: { enabled: this.drift !== null, alerts: this.driftAlerts, banks: this.drift?.states() ?? [] },
		};
	}
}
