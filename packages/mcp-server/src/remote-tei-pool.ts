/**
 * The remote TEI pool (TEI-Mac W1). N `createTeiClient` members over one remote config, behind the
 * `SUBSTRATE_TEI_REMOTE=on` env gate. Refs SPE-44276, SPE-44311.
 *
 * Additive-only: this file is new and self-contained on purpose. It never edits `config.ts`,
 * `planes/tei.ts`, `embed.ts`, `service.ts` or `store-lock.test.ts`, never imports the service's
 * default client, and never mutates the global fetch: every member gets its own pool-owned fetch
 * closure. Flat `src/remote-tei-*.ts` layout because `src/embed.ts` is a file, so an `src/embed/`
 * directory would collide with it.
 *
 * Contract:
 * - `createRemotePool(remoteConfig, { size?, idleTimeoutMs? })` builds `size` members (default 1)
 *   with the same remote config passed through verbatim: no extra pins, no URL rewriting. A pool
 *   of 1 therefore answers exactly like one `createTeiClient(remoteConfig)` on the same fixtures.
 * - `embed` fans contiguous shards out to the members concurrently and reassembles the vectors in
 *   input order; each member still chunks by `min(config.batch, server max_client_batch_size)`,
 *   so every request stays within the batch caps. The caller's `timeoutMs` is passed through
 *   unchanged: the pool adds no timeout of its own, so a per-attempt budget is spent once.
 * - `snapshot` is shared from the primary (member 0); `info`/`health` read from the primary too.
 * - `probe` fans out to every member and answers ok only when all do (first member-order failure
 *   otherwise). `close` stops admission and drains in-flight calls; afterwards the pool sends
 *   nothing further.
 * - Fail-fast: a missing `SUBSTRATE_TEI_REMOTE=on` gate, a bad `size`/`idleTimeoutMs`, or an API
 *   key on a non-https URL throws at creation. The token header only ever goes over https, and
 *   neither the key nor the URL is ever logged or quoted in an error.
 */
import type { TeiClient, TeiDeps, TeiEmbedOptions, TeiEmbedResult, TeiHealthResult, TeiInfoResult, TeiReason } from "./planes/tei.ts";
import { MAX_TEXTS_PER_CALL, createTeiClient } from "./planes/tei.ts";
import type { TeiConfig } from "./config.ts";

/** The env gate that arms the remote pool. Anything but `on` (trimmed, any case) refuses creation. */
export const REMOTE_TEI_ENV_VAR = "SUBSTRATE_TEI_REMOTE";
export const REMOTE_TEI_ENV_ON = "on";

/** Bounds for `size`: at least 1 so member 0 always exists; capped so nonsense fails fast. */
export const REMOTE_POOL_SIZE_MIN = 1;
export const REMOTE_POOL_SIZE_MAX = 64;

export interface RemotePoolOptions {
	/** Member count. Default 1, which answers exactly like one `createTeiClient(remoteConfig)`. */
	size?: number;
	/**
	 * Validated and exposed, but not acted on: members are stateless fetch clients holding no
	 * sockets, so there is nothing idle to reap. Kept for the resilience wiring (N4).
	 */
	idleTimeoutMs?: number;
	/** Test/fixture seam: the fetch every member's own closure delegates to. Defaults to the live global fetch. */
	fetch?: TeiDeps["fetch"];
	/** Env seam: read for the `SUBSTRATE_TEI_REMOTE` gate. Defaults to `process.env`. */
	env?: Record<string, string | undefined>;
}

export interface RemotePool extends TeiClient {
	/** The member count. */
	readonly size: number;
	/** The validated `idleTimeoutMs`, or null when unset. */
	readonly idleTimeoutMs: number | null;
	/**
	 * Stops admission, then resolves once in-flight calls settle. Idempotent. After `close`
	 * returns, every `embed`/`info`/`health`/`probe` answers without sending anything.
	 */
	close(): Promise<void>;
}

type PoolFetch = NonNullable<TeiDeps["fetch"]>;

function checkGate(env: Record<string, string | undefined>): void {
	const gate = (env[REMOTE_TEI_ENV_VAR] ?? "").trim().toLowerCase();
	if (gate !== REMOTE_TEI_ENV_ON) throw new Error(`remote TEI pool requires ${REMOTE_TEI_ENV_VAR}=${REMOTE_TEI_ENV_ON}`);
}

function checkSize(raw: number | undefined): number {
	if (raw === undefined) return REMOTE_POOL_SIZE_MIN;
	if (!Number.isInteger(raw) || raw < REMOTE_POOL_SIZE_MIN || raw > REMOTE_POOL_SIZE_MAX) {
		throw new RangeError(`remote TEI pool size must be an integer ${REMOTE_POOL_SIZE_MIN}..${REMOTE_POOL_SIZE_MAX}`);
	}
	return raw;
}

function checkIdleTimeoutMs(raw: number | undefined): number | null {
	if (raw === undefined) return null;
	if (!Number.isFinite(raw) || raw <= 0) {
		throw new RangeError("remote TEI pool idleTimeoutMs must be a positive finite number");
	}
	return raw;
}

/**
 * Fail-fast shape check. Throws before any member exists, so a misconfigured pool can never send
 * a first request. Never quotes the URL or the key.
 */
function checkRemoteConfig(remoteConfig: TeiConfig | null): void {
	if (remoteConfig === null) return;
	if (remoteConfig.apiKey !== undefined && !/^https:\/\//i.test(remoteConfig.url)) {
		throw new Error("remote TEI with an API key requires an https URL");
	}
}

/**
 * `size` `createTeiClient(remoteConfig)` members. The config passes through verbatim; each member
 * owns its fetch closure (over the shared base), so the pool never touches the global fetch
 * object or the service's default client.
 */
export function createRemotePool(remoteConfig: TeiConfig | null, options: RemotePoolOptions = {}): RemotePool {
	checkGate(options.env ?? process.env);
	const size = checkSize(options.size);
	const idleTimeoutMs = checkIdleTimeoutMs(options.idleTimeoutMs);
	checkRemoteConfig(remoteConfig);

	const fallback: PoolFetch = (input: string | URL | Request, init?: RequestInit) => fetch(input, init);
	const base: PoolFetch = options.fetch ?? fallback;
	const primary: TeiClient = createTeiClient(remoteConfig, {
		fetch: (input: string | URL | Request, init?: RequestInit) => base(input, init),
	});
	const members: TeiClient[] = [primary];
	for (let i = 1; i < size; i += 1) {
		members.push(
			createTeiClient(remoteConfig, {
				fetch: (input: string | URL | Request, init?: RequestInit) => base(input, init),
			}),
		);
	}

	let closed = false;
	let cursor = 0;
	const inFlight = new Set<Promise<unknown>>();

	function track<T>(pending: Promise<T>): Promise<T> {
		inFlight.add(pending);
		return pending.finally(() => {
			inFlight.delete(pending);
		});
	}

	/** Every post-close call answers without sending: the closed reason in the client's own vocabulary. */
	function refused(): { ok: false; reason: "breaker-open" } {
		return { ok: false, reason: "breaker-open" };
	}

	async function embed(texts: readonly string[], embedOptions: TeiEmbedOptions = {}): Promise<TeiEmbedResult> {
		if (closed) return refused();
		if (members.length === 1) return track(primary.embed(texts, embedOptions));
		if (texts.length > MAX_TEXTS_PER_CALL) return { ok: false, reason: "input-refused" };
		if (texts.length === 0) return track(primary.embed(texts, embedOptions));
		const start = cursor;
		cursor += 1;
		const per = Math.ceil(texts.length / members.length);
		const shards: { member: TeiClient; shard: string[] }[] = [];
		for (let i = 0; i < members.length; i += 1) {
			const member = members[(start + i) % members.length];
			if (member === undefined) continue;
			const shard = texts.slice(i * per, (i + 1) * per);
			if (shard.length === 0) continue;
			shards.push({ member, shard });
		}
		if (shards.length === 0) {
			// Unreachable: texts is non-empty, so at least one shard is non-empty.
			return { ok: false, reason: "unavailable" };
		}
		const settled = await Promise.all(shards.map(({ member, shard }) => track(member.embed(shard, embedOptions))));
		for (const result of settled) {
			if (!result.ok) return result;
		}
		const head = settled[0];
		if (head === undefined || !head.ok) {
			// Unreachable: the loop above returned every failure, so the head is ok.
			return { ok: false, reason: "unavailable" };
		}
		const vectors: Float32Array[] = [];
		for (const result of settled) {
			if (result.ok) vectors.push(...result.vectors);
		}
		return { ok: true, vectors, model: head.model, dim: head.dim };
	}

	async function info(timeoutMs?: number): Promise<TeiInfoResult> {
		if (closed) return refused();
		return track(primary.info(timeoutMs));
	}

	async function health(timeoutMs?: number): Promise<TeiHealthResult> {
		if (closed) return refused();
		return track(primary.health(timeoutMs));
	}

	async function probe(timeoutMs?: number): Promise<{ ok: true } | { ok: false; reason: TeiReason }> {
		if (closed) return refused();
		if (members.length === 1) return track(primary.probe(timeoutMs));
		const settled = await Promise.all(members.map((member) => track(member.probe(timeoutMs))));
		for (const result of settled) {
			if (!result.ok) return result;
		}
		return { ok: true };
	}

	async function close(): Promise<void> {
		closed = true;
		const pending = [...inFlight];
		if (pending.length > 0) await Promise.allSettled(pending);
	}

	return {
		get configured(): boolean {
			return remoteConfig !== null && !closed;
		},
		embed,
		info,
		health,
		probe,
		snapshot: () => primary.snapshot(),
		size,
		idleTimeoutMs,
		close,
	};
}
