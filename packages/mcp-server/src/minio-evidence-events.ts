// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Event emission for the MinIO wave-evidence pair (`minio-evidence.ts`)
 * — W4, resource uplift. The spec's observability leg for MinIO is
 * "access logging OR emitted events"; this module is the emitted-events
 * half, and the W4 record files why server-side audit configuration
 * (which needs a config change and a restart of the shared warehouse
 * server) is deferred to the W6 hardening wave instead.
 *
 * Events ride the estate plane exactly as the W3 units do: the
 * chain-bridge publisher is reused as-is (`publishJetStream` with an
 * HPUB `Nats-Msg-Id` dedupe header, PUBACK required — a publish the
 * broker did not ack is reported as failed, never assumed delivered)
 * on subjects under `continuum.minio.>` in the CONTINUUM_MACHINES
 * stream. Payloads carry bucket, key, byte count, sha256 and the
 * principal NAME — never a credential, never object content.
 *
 * Credential discipline: the NATS URL comes from `MINIO_NATS_URL`
 * only, supplied through the pair's own env file
 * (/etc/substrate/substrate-minio.env). There is no fallback that
 * reads any shared estate env file (the W3 F-12 lesson). The value is
 * never printed or logged. The publisher's own INFO-entitlement gate
 * (F-10/F-63) applies unchanged through the reused code.
 */
import {
	endpointFromUrl,
	type NatsEndpoint,
	type PubAck,
	publishJetStream,
} from "./chain-bridge-publisher.ts";

export type MinioEventOp = "put" | "get" | "verify" | "ensure" | "health";

export interface MinioEvent {
	subject: string;
	payload: Record<string, unknown>;
	dedupeKey: string;
}

/** Resolves the plane endpoint from MINIO_NATS_URL, or null when unset/unparseable (emission off). */
export function resolveMinioNatsEndpoint(
	env: Record<string, string | undefined>,
): NatsEndpoint | null {
	const raw = env.MINIO_NATS_URL;
	if (!raw) return null;
	return endpointFromUrl(raw);
}

export function buildMinioEvent(
	op: MinioEventOp,
	fields: {
		bucket?: string;
		key?: string;
		bytes?: number;
		sha256?: string;
		principal: string;
		match?: boolean;
		state?: string;
		now: Date;
	},
): MinioEvent {
	const ts = fields.now.toISOString();
	const subject =
		op === "ensure" || op === "health" ? "continuum.minio.health" : `continuum.minio.object.${op}`;
	// Dedupe identity is the operation itself (op + bucket + key +
	// content hash): a retried publish of the same operation inside
	// the stream dedupe window is a duplicate, and the PUBACK says
	// so; the timestamp lives in the payload, not the key.
	const dedupeKey = [
		"minio",
		op,
		fields.bucket ?? "-",
		fields.key ?? "-",
		fields.sha256 ?? fields.state ?? "-",
	].join(":");
	const payload: Record<string, unknown> = {
		event: subject,
		ts,
		op,
		principal: fields.principal,
		dedupe_key: dedupeKey,
	};
	if (fields.bucket !== undefined) payload.bucket = fields.bucket;
	if (fields.key !== undefined) payload.key = fields.key;
	if (fields.bytes !== undefined) payload.bytes = fields.bytes;
	if (fields.sha256 !== undefined) payload.sha256 = fields.sha256;
	if (fields.match !== undefined) payload.match = fields.match;
	if (fields.state !== undefined) payload.state = fields.state;
	return { subject, payload, dedupeKey };
}

/** The publisher shape the pair core depends on; injectable for tests. */
export type MinioEventPublisher = (event: MinioEvent) => Promise<PubAck | null>;

/**
 * Builds the live publisher for an endpoint (or a no-op answering null
 * when no endpoint is configured — the caller records the event as
 * unemitted rather than pretending it landed).
 */
export function makeMinioEventPublisher(endpoint: NatsEndpoint | null): MinioEventPublisher {
	if (endpoint === null) return () => Promise.resolve(null);
	return (event) => publishJetStream(event.subject, JSON.stringify(event.payload), event.dedupeKey, endpoint);
}
