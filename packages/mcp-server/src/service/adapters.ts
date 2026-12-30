import { RedisClient } from "bun";
import type { BreakerSnapshot } from "@substrate/observability";
import type { SubstrateConfig } from "../config.ts";
import type { EndpointClass } from "../db-endpoints.ts";
import { createEventBus, type EventBus, type EventBusClient } from "../event-bus.ts";
import { dragonflyPresenceBackend } from "../planning/presence-client.ts";
import { DragonflyPresenceStore } from "../planning/presence-dragonfly.ts";

/**
 * One Bun `RedisClient` as the bus uses it (phase 50). It connects before its first command, because
 * `enableOfflineQueue: false` rejects a command sent before connect (the cache's rule too). A failed connect
 * rejects the command waiting on it, and the bus drops the client and makes another.
 */
export function busClient(url: string, connectTimeoutMs: number): EventBusClient {
	const redis = new RedisClient(url, {
		connectionTimeout: connectTimeoutMs,
		idleTimeout: 0,
		autoReconnect: false,
		maxRetries: 0,
		enableOfflineQueue: false,
	});
	const connected = redis.connect();
	// Handled here, so a client closed before any command leaves no unhandled rejection behind.
	connected.catch(() => undefined);
	return {
		publish: async (channel, message) => {
			await connected;
			return redis.publish(channel, message);
		},
		subscribe: async (channel, onMessage) => {
			await connected;
			return redis.subscribe(channel, onMessage);
		},
		close: () => redis.close(),
	};
}

/**
 * The production bus (phase 50, D50-g): Bun's RedisClient on the cache endpoint, with the cache's connect
 * budget. No client retries and no offline queue: the bus owns its reconnect backoff (D50-h). Off with a
 * boot line when the endpoint is missing or refused.
 */
export function productionEventBus(config: SubstrateConfig): EventBus | null {
	if (config.eventBus.offReason !== null) process.stderr.write(`[substrate] event bus off: ${config.eventBus.offReason}\n`);
	const hosted = hostedCacheEndpoint(config);
	if (hosted && config.eventBus.enabled) process.stderr.write("[substrate] event bus off: DRAGONFLY_URL is a hosted endpoint, and bus hints are local-only\n");
	return createEventBus({
		enabled: config.eventBus.enabled && !hosted,
		url: config.dragonflyUrl ?? "",
		makeClient: (url) => busClient(url, config.cacheConnectTimeoutMs),
		log: (line) => process.stderr.write(`[substrate] ${line}\n`),
		now: Date.now,
		setTimer: (handler, ms) => {
			const timer = setTimeout(handler, ms);
			return () => clearTimeout(timer);
		},
	});
}

/** XFD-27: a hosted store's transport error can name its host, so health shows that there was one and not its text. Every other endpoint class is unchanged. */
export function withholdCloudError(breaker: BreakerSnapshot | null, endpointClass: EndpointClass | undefined): BreakerSnapshot | null {
	if (breaker === null || breaker.lastError === null || endpointClass !== "cloud-tls") return breaker;
	return { ...breaker, lastError: "withheld: hosted endpoint" };
}

/**
 * ADR 0027: a hosted store only ever sits in front of a local one. A `cloud-tls` DRAGONFLY_URL may serve the read-through
 * cache (its loader is local), and nothing else: presence, bus hints and the event stream are local-only data.
 */
export function hostedCacheEndpoint(config: SubstrateConfig): boolean {
	return config.dbEndpoints.classes.dragonfly === "cloud-tls";
}

/** The presence store (phase 52): Dragonfly on the cache endpoint, or null when that endpoint is unset, refused or hosted. Connects on first use. */
export function productionPresence(config: SubstrateConfig): DragonflyPresenceStore | null {
	if (!config.dragonflyUrl || config.dragonflyRefused !== null || hostedCacheEndpoint(config)) return null;
	return new DragonflyPresenceStore(dragonflyPresenceBackend(config.dragonflyUrl, config.cacheConnectTimeoutMs));
}
