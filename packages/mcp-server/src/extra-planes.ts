/**
 * The v1.18 plane controller: starts the Qdrant, Redpanda and ClickHouse planes from the boot settings, exposes their
 * snapshots to the fabric status, composes the CDC publish onto the outbox relay, and runs the embedding sync loop.
 *
 * With every plane off nothing is constructed and nothing runs: `ExtraPlanes.start` returns a controller that holds three nulls.
 */
import type { Publish } from "./fabric-outbox.ts";
import { type EmbeddingSyncDeps, type SyncReport, runEmbeddingSync } from "./embedding-sync.ts";
import { redpandaPublisher } from "./cdc-relay.ts";
import type { LagSources } from "./fabric/lag.ts";
import type { PlaneResourceName } from "./fabric/status.ts";
import { type ClickHousePlane, startClickHousePlane } from "./planes/clickhouse.ts";
import type { PlaneMode, PlaneSnapshot } from "./planes/plane-kit.ts";
import type { ExtraPlaneSettings } from "./planes/plane-settings.ts";
import { type QdrantPlane, startQdrantPlane } from "./planes/qdrant.ts";
import { type RedpandaPlane, startRedpandaPlane } from "./planes/redpanda.ts";
import { ensureBankCollections } from "./vector-collections.ts";
import { ANALYTICS_OFF, type AnalyticsSettings } from "./analytics-settings.ts";
import { Analytics } from "./extra-planes-analytics.ts";
import type { DriftState } from "./embedding-drift.ts";

/**
 * Publishes to `primary`, then to `secondary`. A secondary failure is swallowed (reported to `onSecondaryError`) unless
 * `secondaryMode` is `enforce`, where it throws so the outbox keeps the row pending and the primary's own dedupe absorbs the retry.
 */
export function composePublish(primary: Publish, secondary: Publish, secondaryMode: PlaneMode, onSecondaryError: (cause: unknown) => void = () => {}): Publish {
	return async (subject, payload, msgId) => {
		await primary(subject, payload, msgId);
		try {
			await secondary(subject, payload, msgId);
		} catch (cause) {
			if (secondaryMode === "enforce") throw cause;
			onSecondaryError(cause);
		}
	};
}

export interface VectorSyncRuntime {
	deps: Omit<EmbeddingSyncDeps, "plane" | "prepare">;
	intervalMs?: number | undefined;
	/** Most batches one round may run before yielding; a round stops early when caught up or on any non-synced status. */
	maxBatchesPerRound?: number | undefined;
	onReport?: ((report: SyncReport) => void) | undefined;
}

export class ExtraPlanes {
	private timer: ReturnType<typeof setInterval> | null = null;
	private running = false;
	/** When a sync round last found nothing left to embed (XFD-32); null until one has. */
	private vectorFreshAtMs: number | null = null;
	/**
	 * Shadow Redpanda gap latch: a failed shadow publish is marked published in the outbox, so once a failure is
	 * seen the backlog can never prove the plane gap-free again. Latched for the controller's life (a known-good
	 * resync means a restart); a later success must not clear it by overwriting `lastCall`.
	 */
	private shadowPublishGap = false;
	private shadowGapAt = 0;
	private shadowGapFailed = 0;
	/** Cumulative Redpanda failures at construction (the start probe included); any later increase latches the gap. */
	private redpandaFailedAtStart: number;

	private constructor(
		readonly qdrant: QdrantPlane | null,
		readonly redpanda: RedpandaPlane | null,
		readonly clickhouse: ClickHousePlane | null,
		private readonly settings: ExtraPlaneSettings,
		/** v1.18 phase 122: telemetry, the sink loop and the drift monitor. */
		readonly analytics: Analytics,
		/** Failures before the start probe, supplied by `start`: a baseline read after the probe already includes its failure. */
		initialRedpandaFailed?: number,
	) {
		this.redpandaFailedAtStart = initialRedpandaFailed ?? redpanda?.snapshot().failed ?? 0;
	}

	/** Starts every plane that is not off and probes it once. Off planes are never constructed. */
	static async start(settings: ExtraPlaneSettings, options: { fetchImpl?: typeof fetch | undefined; analytics?: AnalyticsSettings | undefined; onDriftAlert?: ((state: DriftState) => void) | undefined } = {}): Promise<ExtraPlanes> {
		const qdrant = await startQdrantPlane({ mode: settings.qdrant.mode, url: settings.qdrant.url ?? undefined, apiKey: settings.qdrant.apiKey, fetchImpl: options.fetchImpl });
		const redpanda = await startRedpandaPlane({ mode: settings.redpanda.mode, proxyUrl: settings.redpanda.proxyUrl ?? undefined, fetchImpl: options.fetchImpl });
		const clickhouse = await startClickHousePlane({ mode: settings.clickhouse.mode, url: settings.clickhouse.url ?? undefined, user: settings.clickhouse.user, password: settings.clickhouse.password, fetchImpl: options.fetchImpl });
		// Baseline BEFORE the probe: the probe itself can increment `failed`, and a post-probe baseline would hide it.
		const redpandaFailedBeforeProbe = redpanda?.snapshot().failed ?? 0;
		await Promise.all([qdrant?.probe(), redpanda?.probe(), clickhouse?.probe()]);
		const analytics = new Analytics(options.analytics ?? ANALYTICS_OFF, redpanda, clickhouse, options.onDriftAlert);
		analytics.startSink();
		return new ExtraPlanes(qdrant, redpanda, clickhouse, settings, analytics, redpandaFailedBeforeProbe);
	}

	/** One entry per plane that was configured (not off); the fabric status gives each a row. */
	snapshots(): Partial<Record<PlaneResourceName, PlaneSnapshot | null>> {
		const out: Partial<Record<PlaneResourceName, PlaneSnapshot | null>> = {};
		if (this.qdrant !== null) out.qdrant = this.qdrant.snapshot();
		if (this.redpanda !== null) out.redpanda = this.redpanda.snapshot();
		if (this.clickhouse !== null) out.clickhouse = this.clickhouse.snapshot();
		return out;
	}

	/**
	 * One lag reader per plane that is up (XFD-32). `outboxFreshAt` is the relay backlog's reading: Redpanda is fed by the relay, so
	 * that is its freshness while `SUBSTRATE_CDC_RELAY` is on. Under `shadow` the relay marks a row published although the
	 * Redpanda publish failed, so after a failed call the backlog proves nothing and the plane has said nothing. The failure
	 * is latched (`shadowPublishGap`): the cumulative failure count rising past its start value proves one even when a later
	 * success has already overwritten `lastCall`, and only a restart/resync clears it.
	 */
	private latchShadowGap(failed: number): void {
		this.shadowPublishGap = true;
		this.shadowGapAt = Date.now();
		this.shadowGapFailed = failed;
	}

	/** A resync/replay proved the shadow plane gap-free: clear the latch and re-baseline failures. */
	noteRedpandaResync(): void {
		this.shadowPublishGap = false;
		this.redpandaFailedAtStart = this.redpanda?.snapshot().failed ?? this.redpandaFailedAtStart;
	}

	lagSources(outboxFreshAt: () => Promise<number | null>): LagSources {
		const { redpanda } = this;
		return {
			...(redpanda === null
				? {}
				: {
						redpanda: async () => {
							if (!this.settings.cdcRelay) return null;
							if (this.settings.redpanda.mode === "enforce") return outboxFreshAt();
							const snap = redpanda.snapshot();
							if (snap.failed > this.redpandaFailedAtStart || snap.lastCall === "failed") this.latchShadowGap(snap.failed);
							// Time-bounded: with no new failure for 15 minutes the latch expires (a resync clears it sooner via noteRedpandaResync).
							if (this.shadowPublishGap && snap.failed === this.shadowGapFailed && Date.now() - this.shadowGapAt > 15 * 60_000) this.shadowPublishGap = false;
							return this.shadowPublishGap ? null : outboxFreshAt();
						},
					}),
			...(this.qdrant === null ? {} : { qdrant: async () => this.vectorFreshAtMs }),
			...(this.clickhouse === null ? {} : { clickhouse: async () => this.analytics.sinkFreshAtMs }),
		};
	}

	/** Adds the Redpanda sink behind `primary` when `SUBSTRATE_CDC_RELAY` is on and the plane is up; otherwise returns `primary` untouched. */
	withCdc(primary: Publish, onSecondaryError?: (cause: unknown) => void): Publish {
		if (!this.settings.cdcRelay || this.redpanda === null) return primary;
		return composePublish(primary, redpandaPublisher(this.redpanda), this.settings.redpanda.mode, (cause) => {
			// Only reached for a non-enforce secondary: the row is still marked published, so latch the lag gap now rather than waiting for a lag read to notice.
			this.latchShadowGap(this.redpanda?.snapshot().failed ?? 0);
			onSecondaryError?.(cause);
		});
	}

	/** Runs sync batches until caught up, a batch fails, or `maxBatches` is reached. Never rejects. */
	async syncRound(runtime: VectorSyncRuntime): Promise<SyncReport | null> {
		const plane = this.qdrant;
		if (plane === null) return null;
		let last: SyncReport | null = null;
		for (let i = 0; i < (runtime.maxBatchesPerRound ?? 5); i++) {
			try {
				last = await runEmbeddingSync({
					...runtime.deps,
					plane,
					...(this.analytics.driftEnabled ? { onEmbedded: this.analytics.onEmbedded } : {}),
					prepare: async (banks, dimension) => {
						const ensured = await ensureBankCollections(plane, banks, { size: dimension, schemaVersion: runtime.deps.schemaVersion });
						return ensured.entries.every((e) => e.status === "created" || e.status === "present");
					},
				});
			} catch {
				return last;
			}
			runtime.onReport?.(last);
			if (last.status === "caught-up") this.vectorFreshAtMs = Date.now();
			if (last.status !== "synced") break;
		}
		return last;
	}

	/** Starts the sync loop when `SUBSTRATE_VECTOR_SYNC` is on and Qdrant is up. A round already running is never overlapped. */
	startVectorSync(runtime: VectorSyncRuntime): void {
		if (!this.settings.vectorSync || this.qdrant === null || this.timer !== null) return;
		this.timer = setInterval(() => {
			if (this.running) return;
			this.running = true;
			void this.syncRound(runtime).finally(() => {
				this.running = false;
			});
		}, runtime.intervalMs ?? 60_000);
		this.timer.unref?.();
	}

	async stop(): Promise<void> {
		if (this.timer !== null) clearInterval(this.timer);
		this.timer = null;
		await this.analytics.stop();
		await Promise.all([this.qdrant?.close(), this.redpanda?.close(), this.clickhouse?.close()]);
	}
}
