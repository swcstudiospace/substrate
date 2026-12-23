/**
 * Continuum adapter for the Substrate GSPL loop (Graph Phase Continuum
 * upgrade, Wave 4). Mirrors GSPL loop transitions into the estate continuum:
 * one kernel node per GSPL node (`<graph_id>/<node_id>`, sanitised), driven
 * with the kernel driver discipline (SPEC §6, following the Wave 3
 * Ultrathink adapter): send the event to the node's XState actor -> if the
 * machine's history did not grow it is a refusal (returned, never mirrored)
 * -> for LAND, resolve the evidence ref against `continuum_receipts` BEFORE
 * touching the actor -> insert one `continuum_transitions` row (seq =
 * history length) -> publish to JetStream subject
 * `continuum.machine.<node_id>` (stream CONTINUUM_MACHINES) -> persist the
 * `continuum_snapshots` row (DELETE + INSERT).
 *
 * The GSPL -> kernel mapping is the shared contract
 * (`loop-continuum-contract.json`, vendored byte-identical beside this
 * file; contract 1.0.0, kernel spec 1.0.0, phase machine 1.1.0):
 *   - first sight of a node creates it in `proposed`;
 *   - PHASE_QUEUED -> PHASE_DISCUSSED is ACTIVATE;
 *   - moves wholly inside kernel `active` are documented no-ops;
 *   - -> PHASE_BLOCKED is BLOCK (the machine records the origin state;
 *     RESUME returns to that origin and nowhere else — the GSPL resume
 *     target is intra-active detail);
 *   - PHASE_IN_REVIEW -> PHASE_EXECUTING (the rework edge) is
 *     HOLD (kind=rework) + REPROPOSE + ACTIVATE, never a cycle;
 *   - PHASE_MERGED -> PHASE_AUDITED is LAND behind guard G1: a continuum
 *     receipt citing every native evidence_ref is seeded first and LAND
 *     carries `ledger://receipts/<id>`; empty evidence_refs REFUSES the
 *     LAND (returned + recorded by the caller; the local GSPL transition
 *     is unaffected — dual-write is advisory under the strangler rule).
 *   - HTIL open is GATE; HTIL answered is GATE_APPROVE (the S3 HTIL face
 *     of the same contract).
 *
 * Strangler seam: everything is inert unless env
 * `SUBSTRATE_CONTINUUM_ADAPTER` is exactly "1" (see {@link isEnabled}).
 * Mirror failures NEVER throw into callers: they are appended to the
 * store-and-forward outbox (env `CONTINUUM_OUTBOX`, or a temp-dir default)
 * and warned on the console; `flushOutbox()` retries them.
 *
 * The adapter dual-writes NEW transitions only. Existing loop records are
 * never backfilled or migrated by this module.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { LOOP_PHASE_STATES, type LoopPhaseState } from "./loop-phase-states.ts";

/** Kernel event vocabulary (SPEC §3). */
export type ContinuumEvent =
	| { type: "ACTIVATE"; at: string }
	| { type: "GATE"; at: string; question: string }
	| { type: "GATE_APPROVE"; at: string; note?: string }
	| { type: "GATE_REJECT"; at: string; reason: string }
	| { type: "LAND"; at: string; evidenceRef: string }
	| { type: "HOLD"; at: string; reason: string }
	| { type: "BLOCK"; at: string; reason: string }
	| { type: "RESUME"; at: string }
	| { type: "REPROPOSE"; at: string; note?: string };

export interface MirrorResult {
	nodeId: string;
	event: string;
	refused: boolean;
	/** Why a refusal happened (machine refusal, unresolved evidence, disabled). */
	why?: string;
	/** Ledger seq (= machine history length) when the transition mirrored. */
	seq?: number;
	toState?: string;
	/** True for a documented kernel-granularity no-op (intra-active move). */
	noop?: boolean;
}

interface HistoryRecord {
	from: string;
	to: string;
	event: string;
	at: string;
	note?: string;
	origin?: string;
}

interface ActorLike {
	send(event: ContinuumEvent): void;
	getSnapshot(): {
		value: unknown;
		context: {
			history: HistoryRecord[];
			gateQuestion?: string;
			holdReason?: string;
			holdOrigin?: string;
		};
	};
	getPersistedSnapshot(): unknown;
}

interface KernelModule {
	phaseStateMachine: unknown;
	KERNEL_VERSION: string;
	PHASE_MACHINE_VERSION: string;
	createActor: (
		machine: unknown,
		options: { input?: unknown; snapshot?: unknown },
	) => ActorLike & { start(): ActorLike };
}

/** The vendored shared contract's state_map (GSPL state -> kernel state). */
export const STATE_MAP: Readonly<Record<string, string>> = (() => {
	try {
		const raw = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "loop-continuum-contract.json"), "utf8");
		return (JSON.parse(raw) as { state_map: Record<string, string> }).state_map;
	} catch {
		return {};
	}
})();

/** Kernel state for a GSPL state, or undefined when the contract does not map it. */
export function kernelStateFor(gsplState: string): string | undefined {
	return STATE_MAP[gsplState];
}

/** Sanitise one node-identity segment: no dots or whitespace (contract). */
export function sanitiseSegment(segment: string): string {
	return segment.replace(/[.\s]+/g, "-");
}

/** Full kernel node id `<graph_id>/<node_id>`, both segments sanitised. */
export function deriveNodeId(graphId: string, nodeId: string): string {
	return `${sanitiseSegment(graphId)}/${sanitiseSegment(nodeId)}`;
}

const now = (): string => new Date().toISOString();
const esc = (value: string): string => value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

/** Whether the adapter is switched on by env (strangler seam): exactly "1". */
export function isEnabled(env: Record<string, string | undefined> = process.env): boolean {
	return env.SUBSTRATE_CONTINUUM_ADAPTER === "1";
}

// ---------------------------------------------------------------------------
// Pure mapping (contract event rules). No I/O: unit-tested directly.
// ---------------------------------------------------------------------------

export interface LoopTransitionLike {
	graph_id: string;
	node_id: string;
	from_state: string;
	to_state: string;
	phase?: string;
	correlation_id?: string;
	actor?: string;
	evidence_refs?: string[];
}

export type MappingPlan =
	| { kind: "events"; events: ContinuumEvent[] }
	| { kind: "noop"; why: string }
	| { kind: "refused"; event: string; why: string };

/**
 * Decide the kernel events for one GSPL transition. LAND is planned with an
 * empty evidenceRef placeholder: the driver seeds the receipt and fills the
 * ref in at mirror time (the pure planner never invents a ref).
 */
export function planKernelEvents(ev: LoopTransitionLike, at: string = now()): MappingPlan {
	const from = ev.from_state;
	const to = ev.to_state;
	const fromK = kernelStateFor(from);
	const toK = kernelStateFor(to);
	if (fromK === undefined || toK === undefined) {
		return {
			kind: "refused",
			event: "UNKNOWN",
			why: `unmapped GSPL state in ${from} -> ${to}: the shared contract state_map has no entry`,
		};
	}
	// Entry into PHASE_BLOCKED: BLOCK; the machine records the origin (G2/G3).
	if (to === "PHASE_BLOCKED") {
		return { kind: "events", events: [{ type: "BLOCK", at, reason: `PHASE_BLOCKED from ${from}` }] };
	}
	// Exit from PHASE_BLOCKED: RESUME to the recorded origin, nowhere else.
	if (from === "PHASE_BLOCKED") {
		return { kind: "events", events: [{ type: "RESUME", at }] };
	}
	// The rework edge: a recorded scope reset, never a cycle.
	if (from === "PHASE_IN_REVIEW" && to === "PHASE_EXECUTING") {
		return {
			kind: "events",
			events: [
				{ type: "HOLD", at, reason: "kind=rework PHASE_IN_REVIEW->PHASE_EXECUTING" },
				{ type: "REPROPOSE", at, note: "kind=rework PHASE_IN_REVIEW->PHASE_EXECUTING" },
				{ type: "ACTIVATE", at },
			],
		};
	}
	// The audit pass: LAND, only behind resolvable evidence (guard G1).
	if (from === "PHASE_MERGED" && to === "PHASE_AUDITED") {
		if (!ev.evidence_refs || ev.evidence_refs.length === 0) {
			return {
				kind: "refused",
				event: "LAND",
				why: "empty evidence_refs: guard G1 refuses the LAND (no resolvable continuum receipt can be seeded); the local GSPL transition is unaffected",
			};
		}
		return { kind: "events", events: [{ type: "LAND", at, evidenceRef: "" }] };
	}
	// Leaving proposed for a working state.
	if (from === "PHASE_QUEUED" && to === "PHASE_DISCUSSED") {
		return { kind: "events", events: [{ type: "ACTIVATE", at }] };
	}
	// Moves wholly inside one kernel state (in practice: inside `active`).
	if (fromK === toK) {
		return {
			kind: "noop",
			why: `intra-${fromK} move ${from} -> ${to}: documented no-op at kernel granularity; the local GSPL record keeps the fine-grained move`,
		};
	}
	return {
		kind: "refused",
		event: "UNKNOWN",
		why: `no kernel mapping for ${from} (${fromK}) -> ${to} (${toK}) in the shared contract event rules`,
	};
}

/** Every PHASE_* state the contract maps (coverage helper for tests). */
export function mappedPhaseStates(): LoopPhaseState[] {
	return LOOP_PHASE_STATES.filter((state) => kernelStateFor(state) !== undefined);
}

// ---------------------------------------------------------------------------
// Plane plumbing (Databend via bendsql, JetStream via the sibling publisher).
// ---------------------------------------------------------------------------

interface AdapterConfig {
	outboxPath: string;
	kernelPackage: string;
	bendsql: string;
	passFile: string;
	python: string;
	natsUrl: string;
	publishScript: string;
	schemaFile: string;
}

let config: AdapterConfig | undefined;
let kernel: KernelModule | undefined;
let kernelLoadError: string | undefined;
let schemaApplied = false;
const actors = new Map<string, ActorLike>();
const registeredGraphs = new Set<string>();

function defaultConfig(): AdapterConfig {
	const env = process.env;
	const home = homedir();
	const here = dirname(fileURLToPath(import.meta.url));
	return {
		outboxPath: env.CONTINUUM_OUTBOX ?? join(tmpdir(), "substrate-continuum-outbox.jsonl"),
		kernelPackage: env.CONTINUUM_KERNEL_PACKAGE ?? join(home, "src/wave3/continuum-kernel/package"),
		bendsql: env.CONTINUUM_BENDSQL ?? join(home, "src/wave3/continuum-tools/bendsql"),
		passFile: env.CONTINUUM_PASS_FILE ?? join(home, ".continuum/databend-omega.pass"),
		python: env.CONTINUUM_PYTHON ?? join(home, "src/wave3/continuum-tools/.venv/bin/python"),
		natsUrl: env.CONTINUUM_NATS_URL ?? "nats://127.0.0.1:4422",
		publishScript: join(here, "loop-continuum-publish.py"),
		schemaFile: join(here, "loop-continuum-schema.sql"),
	};
}

/**
 * Initialise the adapter (idempotent). Safe to call when disabled: it then
 * stays a no-op. Applies the vendored ledger schema idempotently on first
 * successful init.
 */
export function initContinuumAdapter(): boolean {
	if (!isEnabled()) return false;
	config = defaultConfig();
	guarded("ensureSchema", {}, () => ensureSchema(config as AdapterConfig));
	return true;
}

/** Whether init has run with the adapter enabled. */
export function continuumReady(): boolean {
	return config !== undefined && isEnabled();
}

function loadKernel(): KernelModule {
	if (kernel) return kernel;
	if (kernelLoadError) throw new Error(kernelLoadError);
	const cfg = config ?? defaultConfig();
	try {
		const req = createRequire(import.meta.url);
		const index = req(join(cfg.kernelPackage, "dist/src/index.js")) as {
			phaseStateMachine: unknown;
			KERNEL_VERSION: string;
			PHASE_MACHINE_VERSION: string;
		};
		const xstate = req(join(cfg.kernelPackage, "node_modules/xstate/dist/xstate.esm.js")) as {
			createActor: KernelModule["createActor"];
		};
		kernel = { ...index, createActor: xstate.createActor };
		return kernel;
	} catch (error) {
		kernelLoadError = `continuum kernel load failed: ${error instanceof Error ? error.message : String(error)}`;
		throw new Error(kernelLoadError);
	}
}

function dsn(cfg: AdapterConfig): string {
	const pass = readFileSync(cfg.passFile, "utf8").trim();
	return `databend://omega_prime:${pass}@127.0.0.1:18000/default?sslmode=disable`;
}

function sql(cfg: AdapterConfig, query: string): string {
	return execFileSync(
		cfg.bendsql,
		["--dsn", dsn(cfg), `--query=SET ROLE omega_plane; USE kanbanos_bridge; ${query}`],
		{ encoding: "utf8" },
	);
}

function sqlRows(cfg: AdapterConfig, query: string): string[][] {
	const out = sql(cfg, query).trim();
	return out ? out.split("\n").map((line) => line.split("\t")) : [];
}

/** bendsql CSV-unquoting for a single raw field (kernel driver DF-064 shape). */
function unquoteField(raw: string): string {
	return raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw;
}

function publish(cfg: AdapterConfig, subject: string, payload: unknown): string {
	const file = join(tmpdir(), `continuum-substrate-pub-${process.pid}.json`);
	writeFileSync(file, JSON.stringify(payload));
	return execFileSync(cfg.python, [cfg.publishScript, subject, file], {
		encoding: "utf8",
		env: { ...process.env, CONTINUUM_NATS_URL: cfg.natsUrl },
	}).trim();
}

function toOutbox(cfg: AdapterConfig, op: string, args: unknown, error: unknown): void {
	const line = JSON.stringify({
		at: now(),
		op,
		args,
		error: error instanceof Error ? error.message : String(error),
	});
	try {
		appendFileSync(cfg.outboxPath, `${line}\n`);
	} catch {
		// The outbox itself is best-effort; the warning below still fires.
	}
	console.warn(`[loop-continuum-adapter] ${op} failed, queued to outbox: ${line}`);
}

/** Run one mirror op; on failure queue it in the outbox instead of throwing. */
function guarded<T>(op: string, args: unknown, run: () => T): T | undefined {
	const cfg = config ?? defaultConfig();
	try {
		return run();
	} catch (error) {
		toOutbox(cfg, op, args, error);
		return undefined;
	}
}

/** Apply the vendored ledger schema (idempotent; CREATE TABLE IF NOT EXISTS). */
export function ensureSchema(cfg: AdapterConfig = config ?? defaultConfig()): void {
	if (schemaApplied) return;
	const raw = readFileSync(cfg.schemaFile, "utf8");
	const stmts = raw
		.split("\n")
		.filter((line) => !line.trim().startsWith("--"))
		.join("\n")
		.split(/;\s*\n/)
		.map((s) => s.trim())
		.filter((s) => s.startsWith("CREATE TABLE"));
	for (const stmt of stmts) sql(cfg, stmt);
	schemaApplied = true;
}

function ensureGraph(cfg: AdapterConfig, graphId: string, title?: string, owner?: string): void {
	if (registeredGraphs.has(graphId)) return;
	const k = loadKernel();
	const existing = sqlRows(cfg, `SELECT graph_id FROM continuum_graphs WHERE graph_id = '${esc(graphId)}'`);
	if (!existing.length) {
		sql(
			cfg,
			`INSERT INTO continuum_graphs (graph_id, title, owner, kernel_version, machine_version, created_at) VALUES ('${esc(graphId)}', '${esc(title ?? `substrate GSPL graph ${graphId}`)}', '${esc(owner ?? "substrate")}', '${esc(k.KERNEL_VERSION)}', '${esc(k.PHASE_MACHINE_VERSION)}', '${now()}')`,
		);
	}
	registeredGraphs.add(graphId);
}

function restoreOrCreateActor(cfg: AdapterConfig, nodeId: string, title?: string, owner?: string): ActorLike {
	const cached = actors.get(nodeId);
	if (cached) return cached;
	const k = loadKernel();
	const rows = sqlRows(cfg, `SELECT snapshot FROM continuum_snapshots WHERE node_id = '${esc(nodeId)}'`);
	let actor: ActorLike;
	if (rows.length) {
		const raw = unquoteField(rows[0].join("\t"));
		actor = k.createActor(k.phaseStateMachine, { snapshot: JSON.parse(raw) }).start();
	} else {
		actor = k
			.createActor(k.phaseStateMachine, {
				input: { nodeId, title: title ?? nodeId, owner: owner ?? "substrate" },
			})
			.start();
	}
	actors.set(nodeId, actor);
	return actor;
}

function persistSnapshot(cfg: AdapterConfig, actor: ActorLike, nodeId: string): void {
	const k = loadKernel();
	const snap = actor.getSnapshot();
	const ctx = snap.context;
	sql(cfg, `DELETE FROM continuum_snapshots WHERE node_id = '${esc(nodeId)}'`);
	sql(
		cfg,
		`INSERT INTO continuum_snapshots (node_id, graph_id, state, gate_question, hold_reason, hold_origin, snapshot, kernel_version, saved_at) VALUES ('${esc(nodeId)}', '${esc(nodeId.split("/")[0])}', '${esc(String(snap.value))}', '${esc(ctx.gateQuestion ?? "")}', '${esc(ctx.holdReason ?? "")}', '${esc(ctx.holdOrigin ?? "")}', '${esc(JSON.stringify(actor.getPersistedSnapshot()))}', '${esc(`${k.KERNEL_VERSION}/${k.PHASE_MACHINE_VERSION}`)}', '${now()}')`,
	);
}

/** Guard §4.1: a LAND ref resolves only against a real continuum_receipts row. */
function resolveEvidence(cfg: AdapterConfig, ref: string | undefined): boolean {
	if (!ref) return false;
	const match = /^ledger:\/\/receipts\/(.+)$/.exec(ref);
	if (!match) return false;
	const rows = sqlRows(cfg, `SELECT receipt_id FROM continuum_receipts WHERE receipt_id = '${esc(match[1])}'`);
	return rows.length > 0;
}

/** Seed (replace) one evidence receipt row. Exported for scenario/proof drivers. */
export function seedReceipt(id: string, tool: string, outcome: string, detail: string, correlationId = ""): void {
	if (!continuumReady()) return;
	const cfg = config as AdapterConfig;
	guarded("seedReceipt", { id, tool, outcome, detail }, () => {
		sql(cfg, `DELETE FROM continuum_receipts WHERE receipt_id = '${esc(id)}'`);
		sql(
			cfg,
			`INSERT INTO continuum_receipts (receipt_id, ts, correlation_id, caller, tool, outcome, detail) VALUES ('${esc(id)}', '${now()}', '${esc(correlationId)}', 'substrate-continuum-adapter', '${esc(tool)}', '${esc(outcome)}', '${esc(detail)}')`,
		);
	});
}

/**
 * The driver discipline for one node (SPEC §6). Never throws: a machine
 * refusal or an unresolved LAND ref returns `{ refused: true, why }` and
 * mirrors nothing; an infrastructure failure is queued to the outbox and
 * reported as a refusal with the error as its reason.
 */
export function mirrorEvent(nodeId: string, event: ContinuumEvent, title?: string, owner?: string): MirrorResult {
	const base: MirrorResult = { nodeId, event: event.type, refused: true };
	if (!continuumReady()) return { ...base, why: "substrate continuum adapter disabled or not initialised" };
	const cfg = config as AdapterConfig;
	const result = guarded("mirrorEvent", { nodeId, event }, (): MirrorResult => {
		ensureGraph(cfg, nodeId.split("/")[0], title, owner);
		// LAND evidence resolves BEFORE the actor is touched (guard §4.1).
		if (event.type === "LAND" && !resolveEvidence(cfg, event.evidenceRef)) {
			return { ...base, why: `evidence ref does not resolve: ${event.evidenceRef || "(empty)"}` };
		}
		const actor = restoreOrCreateActor(cfg, nodeId, title, owner);
		const before = actor.getSnapshot().context.history.length;
		actor.send(event);
		const history = actor.getSnapshot().context.history;
		if (history.length === before) {
			return {
				...base,
				why: `machine refused ${event.type} in state ${String(actor.getSnapshot().value)}`,
			};
		}
		const rec = history[history.length - 1] as HistoryRecord;
		const origin = rec.origin ?? "";
		const evidenceRef = rec.event === "LAND" && event.type === "LAND" ? event.evidenceRef : "";
		sql(
			cfg,
			`INSERT INTO continuum_transitions (node_id, graph_id, seq, from_state, to_state, event, origin_state, evidence_ref, at, note) VALUES ('${esc(nodeId)}', '${esc(nodeId.split("/")[0])}', ${history.length}, '${esc(rec.from)}', '${esc(rec.to)}', '${esc(rec.event)}', ${origin ? `'${esc(origin)}'` : "NULL"}, ${evidenceRef ? `'${esc(evidenceRef)}'` : "NULL"}, '${esc(rec.at)}', '${esc(rec.note ?? "")}')`,
		);
		publish(cfg, `continuum.machine.${nodeId}`, { node_id: nodeId, seq: history.length, ...rec });
		persistSnapshot(cfg, actor, nodeId);
		return { nodeId, event: event.type, refused: false, seq: history.length, toState: rec.to };
	});
	return result ?? { ...base, why: "mirror failed; queued to outbox" };
}

/** Receipt id seeded for a node's audit LAND. */
export function auditReceiptId(graphId: string, nodeId: string): string {
	return `rcpt-substrate-${sanitiseSegment(graphId)}-${sanitiseSegment(nodeId)}-audit`;
}

/**
 * Mirror one GSPL loop transition per the shared contract. Returns one
 * result per kernel event driven (the rework edge drives three), a single
 * no-op result for intra-active moves, or a single refusal result. Never
 * throws; a no-op when the adapter is disabled.
 */
export function mirrorLoopTransition(ev: LoopTransitionLike): MirrorResult[] {
	const nodeId = deriveNodeId(ev.graph_id, ev.node_id);
	if (!continuumReady()) {
		return [{ nodeId, event: "MIRROR", refused: true, why: "substrate continuum adapter disabled or not initialised" }];
	}
	const plan = planKernelEvents(ev);
	if (plan.kind === "refused") {
		return [{ nodeId, event: plan.event, refused: true, why: plan.why }];
	}
	if (plan.kind === "noop") {
		return [{ nodeId, event: "NOOP", refused: false, noop: true, why: plan.why }];
	}
	const results: MirrorResult[] = [];
	for (const event of plan.events) {
		if (event.type === "LAND") {
			// Guard G1: seed the receipt citing every native evidence ref
			// (plus the correlation id) BEFORE the LAND, then land behind it.
			const receiptId = auditReceiptId(ev.graph_id, ev.node_id);
			const detail = `GSPL audit pass graph ${ev.graph_id} node ${ev.node_id} correlation ${ev.correlation_id ?? ""} evidence_refs: ${(ev.evidence_refs ?? []).join(", ")}`;
			seedReceipt(receiptId, "substrate-gspl-audit", "audited", detail, ev.correlation_id ?? "");
			results.push(mirrorEvent(nodeId, { ...event, evidenceRef: `ledger://receipts/${receiptId}` }));
		} else {
			results.push(mirrorEvent(nodeId, event));
		}
	}
	return results;
}

/** HTIL question opened -> GATE on the GSPL node (the S3 HTIL face). */
export function mirrorHtilOpen(args: {
	graph_id: string;
	node_id: string;
	question: string;
	correlation_id?: string;
}): MirrorResult {
	return mirrorEvent(deriveNodeId(args.graph_id, args.node_id), { type: "GATE", at: now(), question: args.question });
}

/** HTIL question answered -> GATE_APPROVE on the GSPL node. */
export function mirrorHtilAnswered(args: {
	graph_id: string;
	node_id: string;
	question?: string;
	correlation_id?: string;
	note?: string;
}): MirrorResult {
	return mirrorEvent(deriveNodeId(args.graph_id, args.node_id), {
		type: "GATE_APPROVE",
		at: now(),
		note: args.note ?? `HTIL answered: ${args.question ?? ""}`,
	});
}

/**
 * Drive one raw kernel event on a node (scenario/proof use: fabricated-ref
 * LAND attempts, gate-reject, post-land attempts). `nodeId` is the full
 * `<graph>/<node>` id. Returns the driver result/refusal dict.
 */
export function driveEvent(nodeId: string, title: string, owner: string, event: ContinuumEvent): MirrorResult {
	return mirrorEvent(nodeId, event, title, owner);
}

/** Current snapshot summary for one node, or `{ exists: false }`. */
export function nodeState(nodeId: string): Record<string, unknown> {
	if (!continuumReady()) return { exists: false, node_id: nodeId, why: "adapter disabled or not initialised" };
	const cfg = config as AdapterConfig;
	const result = guarded("nodeState", { nodeId }, (): Record<string, unknown> => {
		const rows = sqlRows(
			cfg,
			`SELECT state, gate_question, hold_reason, hold_origin, kernel_version, saved_at FROM continuum_snapshots WHERE node_id = '${esc(nodeId)}'`,
		);
		if (!rows.length) return { exists: false, node_id: nodeId };
		const [state, gate_question, hold_reason, hold_origin, kernel_version, saved_at] = rows[0] as string[];
		const count = Number(sqlRows(cfg, `SELECT count() FROM continuum_transitions WHERE node_id = '${esc(nodeId)}'`)[0]?.[0] ?? 0);
		return { exists: true, node_id: nodeId, state, gate_question, hold_reason, hold_origin, kernel_version, saved_at, transitions: count };
	});
	return result ?? { exists: false, node_id: nodeId, why: "nodeState failed; queued to outbox" };
}

/** Held + gated nodes under a node-id prefix (the board view). */
export function board(prefix: string): Array<Record<string, string>> {
	if (!continuumReady()) return [];
	const cfg = config as AdapterConfig;
	const result = guarded("board", { prefix }, (): Array<Record<string, string>> => {
		const rows = sqlRows(
			cfg,
			`SELECT node_id, state, gate_question, hold_reason, hold_origin FROM continuum_snapshots WHERE node_id LIKE '${esc(prefix)}%' AND state IN ('held', 'gated') ORDER BY node_id`,
		);
		return rows.map(([node_id, state, gate_question, hold_reason, hold_origin]) => ({
			node_id: node_id as string,
			state: state as string,
			gate_question: gate_question as string,
			hold_reason: hold_reason as string,
			hold_origin: hold_origin as string,
		}));
	});
	return result ?? [];
}

/**
 * Retry every queued outbox entry (mirrorEvent ops are replayed through
 * the driver; seedReceipt ops re-seed). Entries that fail again stay in
 * the outbox. Returns how many flushed and how many remain.
 */
export function flushOutbox(): { flushed: number; remaining: number } {
	if (!config) return { flushed: 0, remaining: 0 };
	const cfg = config;
	let lines: string[] = [];
	try {
		lines = readFileSync(cfg.outboxPath, "utf8").split("\n").filter((line) => line.trim());
	} catch {
		return { flushed: 0, remaining: 0 };
	}
	const remaining: string[] = [];
	let flushed = 0;
	for (const line of lines) {
		try {
			const entry = JSON.parse(line) as {
				op: string;
				args: { nodeId?: string; event?: ContinuumEvent; id?: string; tool?: string; outcome?: string; detail?: string };
			};
			if (entry.op === "mirrorEvent" && entry.args.nodeId && entry.args.event) {
				const res = mirrorEvent(entry.args.nodeId, entry.args.event);
				if (res.refused && res.why?.includes("outbox")) throw new Error(res.why);
				flushed++;
			} else if (entry.op === "seedReceipt" && entry.args.id) {
				seedReceipt(entry.args.id, entry.args.tool ?? "", entry.args.outcome ?? "", entry.args.detail ?? "");
				flushed++;
			} else {
				remaining.push(line);
			}
		} catch {
			remaining.push(line);
		}
	}
	writeFileSync(cfg.outboxPath, remaining.length ? `${remaining.join("\n")}\n` : "");
	return { flushed, remaining: remaining.length };
}
