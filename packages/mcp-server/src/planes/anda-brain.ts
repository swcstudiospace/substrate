/**
 * The Anda Brain plane client, and {@link withBrain}: the Brain as a second backend behind the one {@link NexusPort}.
 *
 * The Brain is its own sidecar with its own store (`ANDA_BRAIN_URL`), beside the Nexus. It adds what the Nexus does
 * not have: model formation of observations into a memory graph, an LLM-free probe over it, and maintenance with
 * settlement counts. The wire, as the pinned `anda_brain` 0.13.8 serves it (`anda-brain-live.test.ts`):
 *
 * - `POST /admin/create_space` `{ user, space_id, tier }`; a space id is `[a-z0-9_]{1,64}`, so `sub-<surface>`
 *   travels as `sub_<surface>` ({@link toBrainSpace}).
 * - An observation is staged (`POST /v1/{s}/memory/sources`) and then observed (`POST /v1/{s}/memory`), both under
 *   the caller's key. No `observed_at` is sent: a replay must be byte-identical, and the Brain stamps the capture.
 * - `POST /v1/{s}/probe` answers entity names and types, never body text.
 * - `POST /v1/{s}/memory` `forget` on a source ref erases the staged bytes and excludes the source for good: staging
 *   it again answers 404, so an answer that left derived memory behind cannot be re-run. `semantic` erases what was
 *   formed too and answers `completed`; `partial` with "requires explicit source roots" means nothing was formed, and
 *   any other `partial` (formation still running) can leave derived memory in the graph.
 * - `POST /v1/{s}/maintenance` runs a deterministic settlement, persisted as `memory_status.last_settlement`, ahead
 *   of its model cycle. It is refused (400) while a formation or maintenance is processing.
 * - `formation_status.maintenance_at.<scope>` is the formation id the last completed cycle of that scope covered.
 *
 * A sidecar with `ED25519_PUBKEYS` wants a CWT signed by a listed key, sent as a bearer (`ANDA_BRAIN_TOKEN`); without
 * keys, loopback is the only guard. Every method settles to a closed {@link NexusResult} and never rejects.
 */
import type { PlaneFetch } from "@substrate/observability";
import {
	SHARED_SPACE,
	type NexusPort,
	type NexusReason,
	type NexusResult,
	type ObserveInput,
	type RecallHit,
	type RecallInput,
	type SettlementReport,
	type SettlementScope,
} from "../anda/port.ts";
import { asRecord, classify, MAX_ANDA_QUERY_CHARS, MAX_ANDA_TEXT_CHARS, numberField, stringField } from "./anda.ts";

/** Where the Brain is and how calls to it are bounded. */
export interface BrainClientConfig {
	url: string;
	/** Per-request bound. A maintenance POST settles before it answers, so it needs seconds. */
	timeoutMs: number;
	/** The bearer token; never logged or returned. */
	token?: string;
}

/** The Brain tier a space is created at: its node limit is `10^(tier+2)`. */
export const BRAIN_SPACE_TIER = 4;
/** The bound on the LLM-free probe, which sits inside a recall. */
export const BRAIN_PROBE_TIMEOUT_MS = 2_000;
/** The probe limit when a recall names none. */
export const BRAIN_PROBE_LIMIT = 10;
/** Mirrored observations in flight at once; one past the bound is dropped and reported, never queued. */
export const BRAIN_MIRROR_MAX_IN_FLIGHT = 32;

/** The principal a space is created for. With auth off the Brain accepts it from any loopback caller. */
const BRAIN_MANAGER = "aaaaa-aa";
/** The Brain's key bound is 1024 characters, and the observe call prefixes `observe:`. */
const MAX_BRAIN_KEY_CHARS = 1_016;

/** A substrate space name the Brain can hold without two names colliding: no `_`, so `-` → `_` is injective. */
const MAPPABLE_SPACE = /^[a-z0-9-]{1,64}$/;

/** The Brain's id for one substrate space, or null when the name cannot be one. */
export function toBrainSpace(space: string): string | null {
	return typeof space === "string" && MAPPABLE_SPACE.test(space) ? space.replaceAll("-", "_") : null;
}

/** What one maintenance request did to one space. `absent` holds nothing on the Brain; `busy` ran nothing. */
export type BrainMaintenance = { state: "settled"; report: SettlementReport } | { state: "busy" } | { state: "absent" };

/**
 * What a forget left behind. `erased`: neither the source nor anything formed from it remains. `unverified`: the
 * source is erased, but memory derived from it may remain. `excluded`: an earlier forget already took the source,
 * and its outcome cannot be read back. `busy`: the space is forming or in maintenance, and nothing was changed.
 */
export type BrainForgetState = "erased" | "unverified" | "excluded" | "busy";

export interface BrainClient {
	/** Stage and observe one observation, creating the space first. Idempotent per `input.idempotencyKey`. */
	observe(input: ObserveInput): Promise<NexusResult<{ receiptRef: string }>>;
	/** Erase the observation `observe(input)` stored, and what was formed from it; also blocks a later mirror of it. */
	forget(input: ObserveInput): Promise<NexusResult<{ state: BrainForgetState }>>;
	/** The entities the space's graph matches `query` with; a space the Brain does not hold matches nothing. */
	probe(space: string, query: string, limit: number): Promise<NexusResult<RecallHit[]>>;
	/** Run one maintenance at `scope` and read its settlement. Never creates a space. */
	maintain(space: string, scope: SettlementScope): Promise<NexusResult<BrainMaintenance>>;
	/** Whether `GET /info` answers and the last guarded call was not refused for its credential. */
	ready(timeoutMs: number): Promise<boolean>;
}

/** The bounded operation label for one Brain request: a fixed table, never the path itself. */
export function brainOp(_method: string, url: string): string {
	const path = url.replace(/\?.*$/, "");
	for (const op of ["info", "create_space", "formation_status", "memory_status", "sources", "memory", "probe", "maintenance"]) {
		if (path.endsWith(`/${op}`)) return op;
	}
	return "other";
}

type Answer = { ok: true; status: number; body: Record<string, unknown> } | { ok: false; reason: NexusReason };

/** The reason for a status the caller did not expect. */
function refusal(status: number): NexusReason {
	if (status === 413 || status === 422) return "input-refused";
	return status === 429 || status >= 500 ? "unavailable" : "bad-response";
}

/** The `result` object of a 200 answer, or the closed reason there is none. */
function resultOf(answer: Answer): NexusResult<Record<string, unknown>> {
	if (!answer.ok) return answer;
	if (answer.status !== 200) return { ok: false, reason: refusal(answer.status) };
	const result = asRecord(answer.body.result);
	return result === null ? { ok: false, reason: "bad-response" } : { ok: true, value: result };
}

function errorMessage(body: Record<string, unknown>): string {
	const error = asRecord(body.error);
	return error === null ? "" : (stringField(error, "message") ?? "");
}

export function createBrainClient(config: BrainClientConfig, deps: { fetch: PlaneFetch; now?: () => number }): BrainClient {
	const base = config.url.endsWith("/") ? config.url : `${config.url}/`;
	const clock = deps.now ?? Date.now;
	/** Spaces known to exist; only successes are remembered. */
	const known: Record<string, true> = {};
	/** Set while the Brain refuses this client's credential (no token, or an expired one). */
	let refused = false;

	async function call(path: string, body?: unknown, timeoutMs: number = config.timeoutMs): Promise<Answer> {
		try {
			const response = await deps.fetch(`${base}${path}`, {
				method: body === undefined ? "GET" : "POST",
				headers: {
					accept: "application/json",
					...(body === undefined ? {} : { "content-type": "application/json" }),
					// `GET /info` is open: the token goes to guarded routes only.
					...(config.token === undefined || path === "info" ? {} : { authorization: `Bearer ${config.token}` }),
				},
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
				signal: AbortSignal.timeout(timeoutMs),
			});
			// 401 is the credential (none, or expired); a 403 is one space's permission and leaves the Brain usable.
			if (response.status === 401) refused = true;
			else if (path !== "info" && response.ok) refused = false;
			let parsed: unknown;
			try {
				parsed = await response.json();
			} catch (cause) {
				const reason = classify(cause);
				if (reason === "timeout") return { ok: false, reason };
				return { ok: false, reason: response.ok ? "bad-response" : refusal(response.status) };
			}
			const record = asRecord(parsed);
			return record === null ? { ok: false, reason: "bad-response" } : { ok: true, status: response.status, body: record };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function ensureSpace(space: string): Promise<NexusReason | null> {
		if (known[space] === true) return null;
		const status = await call(`v1/${space}/formation_status`);
		if (!status.ok) return status.reason;
		if (status.status === 404) {
			const created = await call("admin/create_space", { user: BRAIN_MANAGER, space_id: space, tier: BRAIN_SPACE_TIER });
			if (!created.ok) return created.reason;
			// Two first observations may race to create one space; the loser's refusal is the space existing.
			if (created.status !== 200 && !errorMessage(created.body).includes("already exists")) return refusal(created.status);
		} else if (status.status !== 200) return refusal(status.status);
		known[space] = true;
		return null;
	}

	/** The Brain space `input` may be stored in, created if need be, or why it cannot be stored. */
	async function spaceFor(input: ObserveInput): Promise<NexusResult<string>> {
		const space = toBrainSpace(input.space);
		if (space === null) return { ok: false, reason: "space-refused" };
		const key = input.idempotencyKey;
		if (key === "" || key.length > MAX_BRAIN_KEY_CHARS || input.text === "" || input.text.length > MAX_ANDA_TEXT_CHARS) {
			return { ok: false, reason: "input-refused" };
		}
		const refused = await ensureSpace(space);
		return refused === null ? { ok: true, value: space } : { ok: false, reason: refused };
	}

	/** Staging is idempotent: the same key and bytes answer the same source ref. */
	const stage = (space: string, input: ObserveInput): Promise<Answer> =>
		call(`v1/${space}/memory/sources`, { messages: [{ role: "user", name: input.actor, content: input.text }], idempotency_key: input.idempotencyKey });

	async function observe(input: ObserveInput): Promise<NexusResult<{ receiptRef: string }>> {
		const held = await spaceFor(input);
		if (!held.ok) return held;
		const space = held.value;
		const key = input.idempotencyKey;
		const staged = resultOf(await stage(space, input));
		if (!staged.ok) return staged;
		const sourceRef = stringField(staged.value, "source_ref");
		if (sourceRef === null) return { ok: false, reason: "bad-response" };
		const answer = await call(`v1/${space}/memory`, { kip_memory: "2.0", operation: "observe", idempotency_key: `observe:${key}`, input: { source_ref: sourceRef } });
		if (!answer.ok) return answer;
		if (answer.status !== 200) return { ok: false, reason: refusal(answer.status) };
		const receipt = asRecord(answer.body.receipt);
		const receiptRef = receipt === null ? null : stringField(receipt, "receipt_ref");
		// `pending` (formation runs behind the receipt) and `succeeded` are both accepted observations.
		const status = stringField(answer.body, "status");
		if (receiptRef === null || (status !== "pending" && status !== "succeeded")) return { ok: false, reason: "bad-response" };
		return { ok: true, value: { receiptRef } };
	}

	async function forget(input: ObserveInput): Promise<NexusResult<{ state: BrainForgetState }>> {
		const held = await spaceFor(input);
		if (!held.ok) return held;
		const space = held.value;
		// A forget that lands while formation runs leaves what was formed, and cannot be re-run: wait instead.
		const status = resultOf(await call(`v1/${space}/formation_status`));
		if (!status.ok) return status;
		if (status.value.formation_processing === true || status.value.maintenance_processing === true) return { ok: true, value: { state: "busy" } };
		const answer = await stage(space, input);
		if (answer.ok && answer.status === 404 && errorMessage(answer.body).includes("excluded from memory")) return { ok: true, value: { state: "excluded" } };
		const staged = resultOf(answer);
		if (!staged.ok) return staged;
		const sourceRef = stringField(staged.value, "source_ref");
		if (sourceRef === null) return { ok: false, reason: "bad-response" };
		// A fresh key each time: a replayed key answers its first outcome without running anything.
		const forgot = await call(`v1/${space}/memory`, { kip_memory: "2.0", operation: "forget", idempotency_key: `forget:${crypto.randomUUID()}`, input: { target_ref: sourceRef, mode: "semantic" } });
		if (!forgot.ok) return forgot;
		if (forgot.status !== 200) return { ok: false, reason: refusal(forgot.status) };
		const outcome = asRecord(forgot.body.result);
		const state = outcome === null ? null : stringField(outcome, "status");
		if (state === "completed") return { ok: true, value: { state: "erased" } };
		if (state !== "partial") return { ok: false, reason: "unavailable" };
		const rootless = outcome !== null && stringField(outcome, "summary")?.includes("requires explicit source roots") === true;
		return { ok: true, value: { state: rootless ? "erased" : "unverified" } };
	}

	async function probe(space: string, query: string, limit: number): Promise<NexusResult<RecallHit[]>> {
		const brainSpace = toBrainSpace(space);
		if (brainSpace === null) return { ok: false, reason: "space-refused" };
		if (query.trim() === "" || query.length > MAX_ANDA_QUERY_CHARS) return { ok: false, reason: "input-refused" };
		const answer = await call(`v1/${brainSpace}/probe`, { query, limit }, Math.min(config.timeoutMs, BRAIN_PROBE_TIMEOUT_MS));
		if (answer.ok && answer.status === 404) return { ok: true, value: [] };
		const result = resultOf(answer);
		if (!result.ok) return result;
		if (result.value.found !== true) return { ok: true, value: [] };
		if (!Array.isArray(result.value.hits)) return { ok: false, reason: "bad-response" };
		const hits: RecallHit[] = [];
		for (const raw of result.value.hits) {
			const hit = asRecord(raw);
			const entity = hit === null ? null : stringField(hit, "entity");
			if (hit === null || entity === null) return { ok: false, reason: "bad-response" };
			const concept = stringField(hit, "name") ?? entity;
			hits.push({
				concept,
				text: `${stringField(hit, "type") ?? "Entity"}: ${concept}`,
				score: numberField(hit, "confidence") ?? 0,
				actor: stringField(hit, "source"),
				provenance: `anda-brain:${entity}`,
			});
		}
		return { ok: true, value: hits };
	}

	async function maintain(space: string, scope: SettlementScope): Promise<NexusResult<BrainMaintenance>> {
		const brainSpace = toBrainSpace(space);
		if (brainSpace === null) return { ok: false, reason: "space-refused" };
		const answer = await call(`v1/${brainSpace}/formation_status`);
		if (answer.ok && answer.status === 404) return { ok: true, value: { state: "absent" } };
		const status = resultOf(answer);
		if (!status.ok) return status;
		if (status.value.formation_processing === true || status.value.maintenance_processing === true) return { ok: true, value: { state: "busy" } };
		const processed = numberField(status.value, "formation_processed_id");
		const covered = asRecord(status.value.maintenance_at);
		if (processed === null || covered === null) return { ok: false, reason: "bad-response" };
		const lastCovered = Math.max(numberField(covered, "daydream") ?? 0, numberField(covered, "quick") ?? 0, numberField(covered, "full") ?? 0);
		const formedSinceLast = Math.max(0, processed - lastCovered);
		if (scope !== "full" && formedSinceLast === 0) {
			return { ok: true, value: { state: "settled", report: { scope, formedSinceLast: 0, corrections: 0, commitmentsDue: 0, archived: 0 } } };
		}
		const started = clock();
		const posted = await call(`v1/${brainSpace}/maintenance`, { trigger: "scheduled", scope });
		if (!posted.ok) return posted;
		if (posted.status === 400 && errorMessage(posted.body).includes("is processing")) return { ok: true, value: { state: "busy" } };
		if (posted.status !== 200) return { ok: false, reason: refusal(posted.status) };
		const memory = resultOf(await call(`v1/${brainSpace}/memory_status`));
		if (!memory.ok) return memory;
		// Only this request's settlement is reported: an older one, or one that failed, is never restated as counts.
		const settlement = asRecord(memory.value.last_settlement);
		const settledAt = settlement === null ? null : numberField(settlement, "settled_at");
		if (settlement === null || settledAt === null || settledAt < started || settlement.error || settlement.correction_scan_error) {
			return { ok: false, reason: "bad-response" };
		}
		const commitments = asRecord(settlement.commitments);
		const retention = asRecord(settlement.retention);
		const corrections = numberField(settlement, "new_corrections");
		const commitmentsDue = commitments === null ? null : numberField(commitments, "due");
		// Retention runs in a full cycle only; a narrower one archives nothing.
		const archived = scope !== "full" ? 0 : retention === null ? null : numberField(retention, "archived");
		if (corrections === null || commitmentsDue === null || archived === null) return { ok: false, reason: "bad-response" };
		return { ok: true, value: { state: "settled", report: { scope, formedSinceLast, corrections, commitmentsDue, archived } } };
	}

	return {
		observe,
		forget,
		probe,
		maintain,
		ready: async (timeoutMs) => {
			const answer = await call("info", undefined, timeoutMs);
			return answer.ok && answer.status === 200 && !refused;
		},
	};
}

/** The space names a Nexus `LIST SPACES` answer carries (strings or `{ id }` objects), or null when it cannot be read as one. */
function listedSpaces(answer: string): string[] | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(answer);
	} catch {
		return null;
	}
	const listed = Array.isArray(parsed) ? parsed : asRecord(parsed)?.spaces;
	if (!Array.isArray(listed)) return null;
	const spaces: string[] = [];
	for (const entry of listed) {
		const record = asRecord(entry);
		const id = typeof entry === "string" ? entry : record === null ? null : stringField(record, "id");
		if (id !== null) spaces.push(id);
	}
	return spaces;
}

/**
 * The Nexus with the Brain beside it: the one choke point, so formation, wiring, docs, playbook and attention
 * callers are unchanged. The Nexus stays the answer; a Brain failure is reported or ignored, never passed on.
 *
 * - `observe`: the Nexus first; on ok the same observation is mirrored to the Brain without being awaited.
 * - `forgetObservation`: the Brain's `forget` of a mirrored observation; the Nexus forgets by assertion id.
 * - `recall`: in `enforce` only, the Brain's probe runs alongside and its hits follow the Nexus's, within `limit`
 *   (the two score scales are not comparable, so nothing is re-sorted).
 * - `maintain`: the Brain's, over every `sub-*` space the Nexus lists, summed. The Nexus has no settlement to read.
 */
export function withBrain<P extends NexusPort>(nexus: P, brain: BrainClient, mode: "shadow" | "enforce", report: (line: string) => void): P {
	let mirroring = 0;

	function mirror(input: ObserveInput): void {
		if (mirroring >= BRAIN_MIRROR_MAX_IN_FLIGHT) {
			report(`anda brain: observation for ${input.space} dropped, ${BRAIN_MIRROR_MAX_IN_FLIGHT} already in flight`);
			return;
		}
		mirroring += 1;
		void brain.observe(input).then((answer) => {
			mirroring -= 1;
			if (!answer.ok) report(`anda brain: observation for ${input.space} not mirrored: ${answer.reason}`);
		});
	}

	async function maintain(_space: string, scope: SettlementScope): Promise<NexusResult<SettlementReport>> {
		const listed = await nexus.executeKip(SHARED_SPACE, "LIST SPACES");
		if (!listed.ok) return listed;
		const spaces = listedSpaces(listed.value);
		if (spaces === null) return { ok: false, reason: "bad-response" };
		const total: SettlementReport = { scope, formedSinceLast: 0, corrections: 0, commitmentsDue: 0, archived: 0 };
		let settled = 0;
		let busy = 0;
		let failure: NexusReason | null = null;
		// One space at a time: each cycle spends model calls, and one failing space does not stop the others.
		for (const space of spaces) {
			if (!space.startsWith("sub-") || toBrainSpace(space) === null) continue;
			const answer = await brain.maintain(space, scope);
			if (!answer.ok) {
				report(`anda brain: ${scope} maintenance of ${space} failed: ${answer.reason}`);
				failure ??= answer.reason;
			} else if (answer.value.state === "busy") busy += 1;
			else if (answer.value.state === "settled") {
				settled += 1;
				total.formedSinceLast += answer.value.report.formedSinceLast;
				total.corrections += answer.value.report.corrections;
				total.commitmentsDue += answer.value.report.commitmentsDue;
				total.archived += answer.value.report.archived;
			}
		}
		if (failure !== null) return { ok: false, reason: failure };
		// Every space the Brain holds was busy: nothing was settled, so no counts are claimed.
		if (settled === 0 && busy > 0) return { ok: false, reason: "unavailable" };
		return { ok: true, value: total };
	}

	return {
		...nexus,
		observe: async (input: ObserveInput) => {
			const answer = await nexus.observe(input);
			if (answer.ok) mirror(input);
			return answer;
		},
		recall:
			mode !== "enforce"
				? nexus.recall
				: async (input: RecallInput) => {
						const [answer, probed] = await Promise.all([nexus.recall(input), brain.probe(input.space, input.query, input.limit ?? BRAIN_PROBE_LIMIT)]);
						if (!answer.ok || !probed.ok || probed.value.length === 0) return answer;
						const merged = [...answer.value.hits, ...probed.value];
						const hits = input.limit === undefined ? merged : merged.slice(0, input.limit);
						return { ok: true, value: { ...answer.value, hits } };
					},
		maintain,
		forgetObservation: brain.forget,
	};
}
