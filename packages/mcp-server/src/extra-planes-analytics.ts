/**
 * The analytics side of the v1.18 planes (phase 122): the recall and tool telemetry publishers, the sink loop into ClickHouse, and
 * the embedding drift monitor. Held apart from `extra-planes.ts` so that file stays the plane controller.
 */
import type { AnalyticsSettings } from "./analytics-settings.ts";
import { EmbeddingDriftDetector, type DriftState } from "./embedding-drift.ts";
import { BatchInserter, type ClickHousePlane } from "./planes/clickhouse.ts";
import type { RedpandaPlane } from "./planes/redpanda.ts";
import { type PublishOutcome, type RecallTelemetryEvent, SINK_BATCH, type SinkTally, createTelemetrySink, publishRecallEvent } from "./recall-telemetry.ts";
import { TOOL_SINK_FEED, type ToolCallReport, buildToolEvent, publishToolEvent } from "./tool-telemetry.ts";

export interface PublishTally {
	published: number;
	failed: number;
	skipped: number;
}

export interface AnalyticsStats {
	telemetry: { enabled: boolean } & PublishTally;
	tools: { enabled: boolean } & PublishTally;
	sink: { enabled: boolean } & SinkTally & { dropped: number };
	drift: { enabled: boolean; alerts: number; banks: DriftState[] };
}

export class Analytics {
	private readonly recalls: PublishTally = { published: 0, failed: 0, skipped: 0 };
	private readonly toolCalls: PublishTally = { published: 0, failed: 0, skipped: 0 };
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
		// A sink round can poll both feeds; allow up to two sink batches before a flush and five batches buffered, above BatchInserter's 500/5000 defaults.
		this.inserter = settings.telemetrySink && redpanda !== null && clickhouse !== null ? new BatchInserter({ plane: clickhouse, maxRows: SINK_BATCH * 2, maxBuffered: SINK_BATCH * 5 }) : null;
		this.sink = this.inserter !== null && redpanda !== null ? createTelemetrySink({ redpanda, inserter: this.inserter, ...(settings.toolTelemetry ? { feeds: [TOOL_SINK_FEED] } : {}), onCaughtUp: () => { this.sinkFreshAtMs = Date.now(); } }) : null;
	}

	/** Fire-and-forget: publishes one event when telemetry is on and Redpanda is up. Never throws, never waits on the caller's path. */
	record(event: RecallTelemetryEvent): void {
		if (!this.settings.recallTelemetry) return;
		if (this.redpanda === null) {
			this.recalls.skipped += 1;
			return;
		}
		this.count(this.recalls, publishRecallEvent(this.redpanda, event));
	}

	/** The same for one tool call (DM-167-02). */
	recordTool(report: ToolCallReport): void {
		if (!this.settings.toolTelemetry) return;
		if (this.redpanda === null) {
			this.toolCalls.skipped += 1;
			return;
		}
		this.count(this.toolCalls, publishToolEvent(this.redpanda, buildToolEvent(report, Date.now())));
	}

	private count(tally: PublishTally, publishing: Promise<PublishOutcome>): void {
		void publishing.then((outcome) => {
			tally[outcome] += 1;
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
			telemetry: { enabled: this.settings.recallTelemetry, ...this.recalls },
			tools: { enabled: this.settings.toolTelemetry, ...this.toolCalls },
			sink: { enabled: this.sink !== null, ...(this.sink?.tally ?? empty), dropped: this.inserter?.dropped ?? 0 },
			drift: { enabled: this.drift !== null, alerts: this.driftAlerts, banks: this.drift?.states() ?? [] },
		};
	}
}
