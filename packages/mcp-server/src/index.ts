#!/usr/bin/env bun
/**
 * substrate-mcp entry point.
 *
 * Boots the HTTP surface even when a store is unreachable: an agent that gets a
 * thin brief is better off than one whose prompt hangs waiting for Railway. The
 * same applies to the observability plane — a missing collector or a non-durable
 * audit chain is reported at boot and again on `/healthz`, and never a reason to
 * refuse to start.
 *
 * The one exception is a self-contradictory identity config: a token value
 * listed under two surfaces, or a `SUBSTRATE_TOKEN_*` variable naming no
 * surface, refuses boot with one names-only line on stderr and exit 78
 * (EX_CONFIG) rather than silently re-attributing a token.
 */
import { existsSync, statSync } from "node:fs";
import { gatedFetch } from "@substrate/observability";
import {
	configWarnings,
	contextualRecallConfigWarnings,
	desktopConfigWarnings,
	eventIdempotencyConfigWarnings,
	hashVersionConfigWarnings,
	memoryLifecycleConfigWarnings,
	hindsightConfigWarnings,
	assertGreptimeEnforceBoot,
	loadConfig,
	memoryExpiryConfigWarnings,
	requestPathConfigWarnings,
	skillsGovernanceConfigWarnings,
	sloConfigWarnings,
	swarmTokenWarnings,
	bootFabricDataplane,
} from "./config.ts";
import { ConfigError } from "./config-error.ts";
import type { SubstrateConfig } from "./config.ts";
import { briefProfileConfigWarnings } from "./brief-profile.ts";
import { planningConfigWarnings } from "./planning/config.ts";
import { hindsightInventoryConfigWarnings } from "./hindsight-inventory.ts";
import { briefRecallConfigWarnings } from "./recall-snapshot.ts";
import { bufferRunner, createDesktopDriver } from "./desktop/driver.ts";
import { auditToolCalls, createObservability } from "./observe.ts";
import { clearInterval, setInterval } from "node:timers";
import { createAuditUnwrittenAlarm } from "./audit-alarm.ts";
import { createHttpServer } from "./server.ts";
import { anyFabricModeOn, fabricViewCache, loadBiscuitModule } from "./fabric-auth.ts";
import { Substrate } from "./service.ts";
import { SloNotifier } from "./slo-notify.ts";
import { DROPPED_METRIC, MetricsHistorySampler } from "./metrics-history.ts";
import { DocsLagTimer } from "./docs-lag-timer.ts";
import { createWatchdog, livezUrlFor } from "./watchdog.ts";
import { MentalModelRefresh } from "./mental-model-refresh.ts";
// phase-113c:begin
import type { MemoryReflectJob } from "./memory-reflect.ts";
// phase-113c:end
import { hindsightFromEnv, hindsightOp } from "./planes/hindsight.ts";
import { maintenanceHolds } from "./dataplane/features/operations/alerts.ts";
import { setExtraRedaction } from "./redact.ts";
import { identityAuditSink, identityContext } from "./dataplane/hooks/identity.ts";
import { IDENTITY } from "./dataplane/features/identity/index.ts";

let config: SubstrateConfig;
try {
	// The one host probe `loadConfig` takes: whether the state directory exists,
	// so an unset SUBSTRATE_SLO_CHECKPOINT lands in it on a deployed host and
	// nowhere on a bare local run (uplift-3 N2).
	config = loadConfig(process.env, { directoryExists: (path) => existsSync(path) && statSync(path).isDirectory() });
	// Re-check the XFD-76 gate on the booted config (same refusal path as loadConfig above), so a
	// hand-built config that bypassed loadConfig cannot boot `enforce` without recorded soak evidence.
	assertGreptimeEnforceBoot(config, process.env);
} catch (error) {
	// A contradictory identity config refuses boot: exit 78 (EX_CONFIG) so the
	// unit stops instead of crash-looping. The message names variables only —
	// a refused credential in a log is still a credential in a log.
	if (error instanceof ConfigError) {
		process.stderr.write(`[substrate] refused — ${error.message}\n`);
		process.exit(78);
	}
	throw error;
}
const observability = createObservability(config);
const substrate = new Substrate(
	config,
	{ desktop: createDesktopDriver({ run: bufferRunner, dir: config.desktopDir }) },
	observability.observer,
	{ auditCalls: (caller, calls, transport) => auditToolCalls(observability, caller.surface, calls, transport) },
);
// FR-24b: the fail-open audit alarm. A fail-open record the audit sink refuses is reported here:
// the alarm raises a fabric alert through the service's own outbox when it is wired, and a stderr
// line either way, so no audited call proceeds unaudited in silence. The enqueue is resolved at
// report time, not here, so the alarm follows whatever outbox the service holds when it fires.
{
	const auditAlarm = createAuditUnwrittenAlarm({ enqueue: (message) => substrate.fabricAlertEnqueue()?.(message) ?? null });
	observability.onAuditUnwritten = (info, args) => {
		auditAlarm.report(info);
		const identity = identityContext(substrate.dataplane);
		if (identity !== null) void IDENTITY.gaps.unwritten(identity, { ...info, args });
	};
}
// v1.19 phase 131 (XFD-24): under SUBSTRATE_DRAGONFLY_GATE=enforce the cache must prove it will not evict the counters it holds.
// A cache that says it does is a configuration error (78, the unit stays down); one that did not answer is retried by the unit (75).
const counterRefusal = await substrate.counterGateRefusal();
if (counterRefusal !== null) {
	// Stop constructor-started planes before exiting, so nothing writes or dials after the refusal line (F-17).
	await substrate.stopFabricDataplane().catch(() => undefined);
	const detail =
		counterRefusal === "evicts-counters"
			? "the cache evicts keys that carry counters; run it with a noeviction policy (Dragonfly: without --cache_mode)"
			: "the cache did not prove that it keeps counters; it must answer INFO memory with its maxmemory_policy";
	process.exitCode = counterRefusal === "evicts-counters" ? 78 : 75;
	await new Promise<void>((resolve) => { process.stderr.write(`[substrate] refused — SUBSTRATE_DRAGONFLY_GATE=enforce: ${detail}, set SUBSTRATE_CACHE=0, or set the gate to off\n`, () => resolve()); });
	// Top-level module cannot return; exiting after the flush above (F-7) avoids truncating stderr/leaking sockets mid-write.
	process.exit(process.exitCode);
}
substrate.provideSloBudgets(() => observability.budgets());
substrate.startPlanningPoll();

for (const problem of await observability.start()) {
	process.stderr.write(`[substrate] degraded — ${problem}\n`);
}

for (const warning of [
	...configWarnings(config),
	...swarmTokenWarnings(config),
	...desktopConfigWarnings(config),
	...memoryExpiryConfigWarnings(config),
	...hashVersionConfigWarnings(config),
	...memoryLifecycleConfigWarnings(config),
	...skillsGovernanceConfigWarnings(config),
	...hindsightConfigWarnings(config),
	...sloConfigWarnings(config),
	...briefProfileConfigWarnings(config),
	...config.metricsHistory.problems,
	...briefRecallConfigWarnings(config),
	...hindsightInventoryConfigWarnings(config),
	...requestPathConfigWarnings(config),
	...contextualRecallConfigWarnings(config),
	...eventIdempotencyConfigWarnings(config),
	...config.mentalModels.warnings,
	...planningConfigWarnings(config.planning),
]) {
	process.stderr.write(`[substrate] misconfigured — ${warning}\n`);
}

// uplift-3 N2: the SLO transition notifier, scheduled only under
// SUBSTRATE_SLO_NOTIFY=1. Judges the same arrays `/slo` serves, emits through
// the service like every host job, and dedupes through the checkpoint.
const sloInputs = () => ({
	catalogue: observability.evaluate(),
	planes: observability.evaluatePlanes(substrate.planesConfigured()),
	burn: observability.evaluateBurn(),
	capacity: observability.evaluateCapacity(),
	breakers: substrate.planes.snapshots(),
});
// CF-INSIGHTS-11 and 16 judge the same arrays.
substrate.useObjectiveInputs(sloInputs);
const notifier = new SloNotifier({
	settings: config.sloNotify,
	evaluate: sloInputs,
	emit: (event) => substrate.emit(event, { writer: "server" }),
	records: observability.notifyRecords,
	webhookOwned: (objective) => substrate.dataplane?.runs("operations") === true && maintenanceHolds(objective, new Date()),
});
if (notifier.start()) {
	process.stdout.write(`[substrate] slo notifier: every ${config.sloNotify.intervalS} s, sustain ${config.sloNotify.sustainS} s, webhook ${config.sloNotify.webhookUrl === null ? "off" : "on"}\n`);
}

const migration = await substrate.migrate();
for (const problem of migration.errors) {
	process.stderr.write(`[substrate] degraded — ${problem}\n`);
}
// CF-IDENTITY-15 and 16: the runtime redaction rules and the sink that takes late audit records.
{
	const identity = identityContext(substrate.dataplane);
	if (identity !== null) {
		IDENTITY.gaps.sink = identityAuditSink(observability.audit);
		setExtraRedaction((text) => IDENTITY.rules.apply(text));
		await IDENTITY.rules.refresh(identity);
	}
}
// v1.7 phase 66: with SUBSTRATE_DOCS_TELEMETRY=on, one bounded retention pass now and one an hour (the migration above made the table). Off: nothing runs.
substrate.startRetrievalSweep();

// Phase 58 (live steering): restore the durable inbox before the server answers, then start its expiry timer (unref'd).
// Off, with nothing read, unless SUBSTRATE_PLANNING_STEERING and the audit table opt-in are both on; a failed read is
// reported and the inbox starts empty, so it never refuses boot.
await substrate.startSteering();
// v1.20 HC-23: after the inbox is restored, so a replayed message finds the notice it already queued. Off unless SUBSTRATE_DELTA_WATCH=on.
substrate.startRoomWatch();

// v1.17 phase 112: the NATS plane and the outbox relay, only when SUBSTRATE_NATS is not off. Off never calls the seam, so nothing dials.
await substrate.startExtraPlanes(config.extraPlanes, config.analytics);
substrate.startCloudPlanes();
substrate.startCognitionLoops();
substrate.startAnomalyLoop();
substrate.startCanaryGolden();
await bootFabricDataplane(config.fabricDataplane, (servers) => substrate.startFabricDataplane(servers));
// phase-G17:begin
substrate.startConsumerLagSampler();
// phase-G17:end
// AW-168-03: nothing is registered unless presence and planning steering are both on.
substrate.startWorkDrift({ timers: { setInterval: (handler, ms) => setInterval(handler, ms), clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>) } });

// uplift-4 S6: the durable metrics history, only under SUBSTRATE_METRICS_HISTORY=on.
// Samples the registry into `metric_samples` through the ledger client; fail-open,
// a failed write is a counted drop. Needs the ledger, so without one it stays off.
const metricsHistory = new MetricsHistorySampler({
	settings: { enabled: config.metricsHistory.enabled, intervalS: config.metricsHistory.intervalS, series: config.metricsHistory.series },
	snapshot: () => observability.snapshot(),
	runwayDays: () => observability.evaluateCapacity()[0]?.observed ?? null,
	beforeSample: () => substrate.refreshCorpusReadings(),
	record: async (rows) =>
		substrate.greptime === null
			? { stored: 0, drops: { unavailable: rows.length } }
			: await substrate.greptime.recordMetricSamples(rows, config.metricsHistory.ttl),
	onDrop: (reason, rows) => observability.instruments.registry.counter(DROPPED_METRIC).add(rows, { reason }),
});
if (metricsHistory.start()) {
	const seriesNote = config.metricsHistory.series === "extended" ? ", extended series" : "";
	process.stdout.write(`[substrate] metrics history: every ${config.metricsHistory.intervalS} s, ttl ${config.metricsHistory.ttl}${seriesNote}\n`);
}

// uplift-4 S7: the docs merge-trigger lag warning is settled here, on an unref'd
// timer, so `/slo` and `/metrics` only read the verdicts. With
// SUBSTRATE_DOCS_TRIGGER_LAG_MIN=0 a pass finds nothing owed and does nothing.
const docsLagTimer = new DocsLagTimer({
	settle: () => substrate.settleDocsLag(),
	idle: () => substrate.docsLagIdle(),
	intervalS: config.docsFreshness.lagCheckS,
});
if (docsLagTimer.start()) {
	process.stdout.write(`[substrate] docs lag check: every ${config.docsFreshness.lagCheckS} s\n`);
}

// phase-115m:begin
// v1.17 MF19: the ledger divergence sweep. A no-op unless SUBSTRATE_LEDGER_DIVERGENCE is on; it registers nothing and reads nothing when off.
if (substrate.startLedgerDivergenceSweep()) {
	process.stdout.write("[substrate] ledger divergence sweep: on\n");
}
// phase-115m:end

// FR-15b: the consumer lag monitor. A no-op unless SUBSTRATE_CONSUMER_LAG_ALERT is on.
if (substrate.startConsumerLagSweep()) {
	process.stdout.write("[substrate] consumer lag alert: on\n");
}

// FR-27: the Hindsight consolidation watch. A no-op unless SUBSTRATE_CONSOLIDATION_WATCH is on.
if (substrate.startConsolidationWatch()) {
	process.stdout.write("[substrate] consolidation watch: on\n");
}

// ADR 0033: the data plane features' sweeps. A no-op unless SUBSTRATE_DATAPLANE is on.
if (substrate.startDataplane()) {
	process.stdout.write("[substrate] data plane: on\n");
}

// Phase 78 (cross-layer): scheduler for reconcile wired via cross-layer-reconcile-run.ts + infra/vps
// staged unit+timer (op gate: cp + enable --now). memory.forget pair complete. Repair via CLI noted
// with op gate. (In-process like this one for frequent; daily external as designed.)
process.stdout.write(`[substrate] cross-layer reconcile: daily via external run (infra staged, op gate)\n`);
// Identity Fabric middleware (fabric-auth.ts): engaged only when a
// SUBSTRATE_FABRIC_MODE_<SURFACE> is set. The Biscuit verifier loads
// here — a load failure refuses the boot, because an engaged fabric
// branch that cannot verify must not half-exist. The view cache then
// refreshes against fabricd in the background; a failed first refresh
// is not fatal (shadow/dual degrade to legacy, enforce fails closed
// per request) but it is said out loud.
if (anyFabricModeOn(config.fabric)) {
	await loadBiscuitModule();
	const cache = fabricViewCache(config.fabric);
	if (cache) {
		const loaded = await cache.refresh();
		cache.start();
		process.stdout.write(
			`[substrate] identity fabric: modes engaged (${Object.entries(config.fabric.modes)
				.filter(([, m]) => m && m !== "off")
				.map(([surface, m]) => `${surface}=${m}`)
				.join(", ")}), view ${loaded ? "loaded" : "UNAVAILABLE — refreshing in background"}\n`,
		);
	}
}

const server = createHttpServer(substrate, config, observability);
// uplift-4 S3: the systemd watchdog. A no-op unless SUBSTRATE_WATCHDOG=1 and
// systemd gave this process a NOTIFY_SOCKET (Type=notify); `start()` below is
// where READY=1 goes out, once the server listens.
const { watchdog } = createWatchdog(process.env, livezUrlFor(config.host, config.port), (line) => process.stderr.write(line));

// Memory governance: the weekly mental-model refresh is built inside the listen callback, after startRecall.
// Until then it is null, so a signal that arrives first has nothing to stop.
let mentalModelRefresh: MentalModelRefresh | null = null;
// phase-113c:begin
// MF9 consolidation and MF11 contradiction passes: null unless one of their flags is on.
let memoryMaintenance: MemoryReflectJob | null = null;
// phase-113c:end

server.listen(config.port, config.host, () => {
	const stores = [migration.index ? "index" : null, migration.greptime ? "greptime" : null]
		.filter(Boolean)
		.join(" + ");
	const identity = config.allowAnonymous
		? config.tokens.size > 0
			? `anonymous bridge, ${config.tokens.size} tokens`
			: "anonymous"
		: `${config.tokens.size} tokens`;
	process.stdout.write(
		`[substrate] listening on http://${config.host}:${config.port} ` +
			`(${stores || "no stores"}, ${identity}, ` +
			`audit ${observability.audit.durable ? observability.audit.path : "in memory"}, ` +
			`claims ${substrate.requireRecordedClaims ? "fail-closed" : "fail-open"})\n`,
	);
	if (watchdog.start()) process.stdout.write("[substrate] watchdog: armed, READY=1 first, then heartbeat gated on event-loop lag and loopback /livez\n");
	// D48-d: one `db.endpoint` note per configured data plane, recorded once at boot. A refused write never blocks boot.
	void substrate.emitDbEndpoints();
	// uplift-4 S5: each timer starts only under its own flag (both default off) and is unref'd.
	const background = substrate.startRecall();
	// Phase 52: the planning observer's scan timer. Off while SUBSTRATE_PLANNING_ROOTS is unset; unref'd.
	substrate.startPlanning();
	if (background.recall) process.stdout.write(`[substrate] brief recall: ${config.briefRecall.mode}, refresh every ${config.briefRecall.intervalS} s, snapshot ttl ${config.briefRecall.ttlS} s\n`);
	if (background.inventory) process.stdout.write(`[substrate] hindsight inventory: on, every ${config.hindsightInventory.intervalS} s, read-only\n`);
	// Memory governance: the weekly mental-model refresh, named by HINDSIGHT_MENTAL_MODELS. Unref'd; the first pass
	// is seven days after start. No model named means no timer.
	mentalModelRefresh = new MentalModelRefresh({
		models: config.mentalModels.models,
		hindsight: () => (config.vmGuest ? null : hindsightFromEnv()),
		fetchImpl: gatedFetch(substrate.planes.gate("hindsight"), fetch, hindsightOp),
		emit: (event) => substrate.emit(event),
	});
	// CF-PLANES-12 refreshes the mental models while the planes surface runs and the index holds its records.
	if ((!substrate.dataplane?.runs("planes") || substrate.index === null) && mentalModelRefresh.start()) process.stdout.write(`[substrate] mental-model refresh: ${config.mentalModels.models.length} model(s), every 7 days\n`);
	// phase-113c:begin
	memoryMaintenance = substrate.memoryMaintenanceJob();
	if (memoryMaintenance?.start()) {
		process.stdout.write(`[substrate] memory maintenance: every 24 h, consolidation ${config.memoryReflect ? "on" : "off"}, contradictions ${config.memoryContradictions}\n`);
	}
	// phase-113c:end
});

/** How long the final OTLP export may take before shutdown stops waiting for it. */
const SHUTDOWN_FLUSH_MS = 2000;
/** How long in-flight background retains may take before shutdown stops waiting for them. */
const SHUTDOWN_RETAIN_MS = 10_000;
/** How long parked ledger events may take on their last pass before shutdown stops waiting for them. */
const SHUTDOWN_EVENT_MS = 5_000;
/** How long in-flight planning transition records may take before shutdown stops waiting for them. */
const SHUTDOWN_TRANSITION_MS = 5000;

let shuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => {
		// A repeated signal must not start a second drain: `close` on a closing server calls back at once, and that
		// drain's exit would cut the first one off.
		if (shuttingDown) return;
		shuttingDown = true;
		notifier.stop();
		metricsHistory.stop();
		// Before the flush below: no new lag pass starts once shutdown began.
		docsLagTimer.stop();
		substrate.stopPlanningPoll();
		substrate.stopRetrievalSweep();
		// phase-115m:begin
		void substrate.stopLedgerDivergenceSweep().catch(() => process.stderr.write("[substrate] ledger divergence sweep: the Timescale ledger did not close\n"));
		// phase-115m:end
		// The timer is cleared now; a pass in flight (a read or an enqueue) is awaited inside the bound below.
		const consumerLagStopped = substrate.stopConsumerLagSweep();
		const dataplaneStopped = substrate.stopDataplane();
		// The weekly refresh timer is cleared with the others; a pass in flight is awaited in the bound below.
		mentalModelRefresh?.stop();
		// phase-113c:begin
		memoryMaintenance?.stop();
		// phase-113c:end
		// Cancelled first and awaited with the flush below: no ping after shutdown began,
		// and a stuck systemd-notify child is killed rather than outliving the process.
		const watchdogStopped = watchdog.stop();
		// uplift-4 S5: the recall prefetch and Hindsight inventory timers are cleared now and
		// their in-flight work is awaited inside the same bound as the flush below.
		const recallStopped = substrate.stopRecall();
		// Phase 47: the cache preloader's timer is cleared with them; a tick in flight finishes on its own.
		substrate.stopPreload();
		void substrate.stopRoomWatch();
		void substrate.stopContinuum().catch(() => process.stderr.write("[substrate] continuum: queued records were not all written\n"));
		// Phase 52: the planning observer's timer is cleared now; a scan in flight is awaited inside the bound below.
		const planningStopped = substrate.stopPlanning();
		// Phase 58: the steering expiry timer is cleared with them; a pass in flight is awaited inside the same bound.
		substrate.stopWorkDrift();
		const steeringStopped = substrate.stopSteering();
		// Phase 50: the wake-up hint connections close with the timers; no subscriber outlives the shutdown.
		substrate.stopEventBus();
		observability.stop();
		server.close(async () => {
			// In-flight background retains finish first (bounded), then the retain
			// outbox gets one due pass inside the same bound: an accepted write
			// answered before its forward landed must not lose that forward
			// silently on restart (the durable outbox keeps the rest).
			await substrate.drainPendingRetains(SHUTDOWN_RETAIN_MS, { abandon: true });
			// Phase 76: parked ledger events get one due pass, then a memory-only buffer hands what is left to the dead-letter
			// store, so no event leaves the process without a record of where it went.
			await substrate.drainPendingEvents(SHUTDOWN_EVENT_MS, { abandon: true });
			// Planning transition records in flight are awaited within their own bound, after the retains and before the flush below.
			await substrate.planningObserver.settleTransitions(Bun.sleep(SHUTDOWN_TRANSITION_MS));
			// The last export before shutdown, so the counters a restart resets are not
			// simply lost — and *awaited*, within a bound. Firing it and exiting
			// immediately lost it on an idle server, where the close callback runs at once
			// and killed the request mid-flight. The bound matters just as much: a
			// collector that hangs must not delay a systemd stop into a SIGKILL.
			// The SLO checkpoint (uplift-3 N2) is written inside the same bound: it is
			// what lets the next epoch pick the series up where this one left them.
			await Promise.race([
				Promise.all([
					observability.exporter?.flush().catch(() => undefined) ?? Promise.resolve(),
					observability.flush(),
					metricsHistory.flush(),
					docsLagTimer.flush(),
					substrate.planningRefreshIdle(),
					mentalModelRefresh?.flush(),
					// phase-113c:begin
					memoryMaintenance?.flush(),
					// phase-113c:end
					watchdogStopped,
					recallStopped,
					planningStopped,
					steeringStopped,
					consumerLagStopped,
					dataplaneStopped,
					substrate.stopFabricDataplane(),
				]),
				Bun.sleep(SHUTDOWN_FLUSH_MS),
			]);
			process.exit(0);
		});
	});
}
