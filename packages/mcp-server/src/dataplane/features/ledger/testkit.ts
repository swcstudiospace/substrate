/** A ledger with hourly membership and anchors in memory, and the fakes of the external clients, for the ledger tests. */
import { formatMemo, HOUR_MS, hourIso, hourStart, merkleRootHex, type Runner } from "@substrate/ledger";
import { z } from "zod";
import { stub } from "../../../test-support.ts";
import type { BlobStore } from "../../../blob-store.ts";
import { loadConfig, type SubstrateConfig } from "../../../config.ts";
import { eventHash, sha256Hex } from "../../../event.ts";
import type { AnchorRow, EvmAnchorRow, HourLeaf } from "../../../greptime.ts";
import type { EmitOptions, Substrate } from "../../../service.ts";
import type { EventInput, SubstrateEvent } from "../../../types.ts";
import { event } from "../../fixtures.testkit.ts";
import { type Actor, type FeatureId, type TestHarness, type TestHarnessOptions, WRITER_FIELD, type Writer } from "../../engine/types.ts";
import { testHarness } from "../../engine/testing.ts";
import { divergencesOffThread } from "./audit-verify.ts";
import type { LedgerPorts } from "./common.ts";
import { ledgerModules } from "./index.ts";

export const OMP: Actor = { surface: "omp", isOperator: false, isServer: false };
export const OPERATOR: Actor = { surface: "muse", isOperator: true, isServer: false };
export const SERVER: Actor = { surface: "substrate", isOperator: false, isServer: true };
/** 2026-12-28T10:00Z, the hour the tests write into. */
export const HOUR0 = Date.parse("2026-12-28T10:00:00.000Z");
export const PERIOD = hourIso(HOUR0);
export const PUBKEY = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";

const rpcCall = z.object({ id: z.number(), method: z.string(), params: z.array(z.unknown()) });

export class World {
	now = HOUR0 + 3 * HOUR_MS;
	readonly events: SubstrateEvent[] = [];
	readonly hours = new Map<number, HourLeaf[]>();
	readonly anchors = new Map<number, AnchorRow>();
	readonly evm = new Map<number, EvmAnchorRow>();
	/** Memo transactions on the fake chain, by signature. */
	readonly chain = new Map<string, string>();
	readonly sent: string[][] = [];
	readonly logs: string[] = [];
	/** Questions put on the fake HITL bus. */
	readonly asked: string[] = [];
	ledgerDown = false;
	chainDown = false;
	/** How far the clock moves while one hour's members are read. */
	leafReadMs = 0;
	private next = 0;
	harness: TestHarness | null = null;

	/** Ingests an event into the hour holding `ingestedAt`, stamped as the server would for `writer` (default: its surface). */
	add(over: Partial<SubstrateEvent> = {}, ingestedAt = HOUR0 + this.next * 1000, writer: Writer | null = over.surface ?? "omp"): SubstrateEvent {
		this.next += 1;
		const session = over.session_id === undefined ? "s-1" : over.session_id;
		const prev = this.events.findLast((other) => other.session_id === session)?.hash ?? null;
		const { hash: _unused, ...body } = event({ id: `evt_${this.next}`, ts: new Date(ingestedAt).toISOString(), session_id: session, prev, repo: null, ...over });
		if (writer !== null) body.payload = { ...body.payload, [WRITER_FIELD]: writer };
		const stored: SubstrateEvent = { ...body, hash: eventHash(body) };
		this.events.push(stored);
		const period = hourStart(ingestedAt);
		this.hours.set(period, [...(this.hours.get(period) ?? []), { event_id: stored.id, ingested_at: ingestedAt, hash: stored.hash }]);
		return stored;
	}

	receipt(callId: string, over: Partial<SubstrateEvent> = {}, capture: Record<string, unknown> = {}, ingestedAt?: number, writer?: Writer | null): SubstrateEvent {
		const payload = { action: "tool.receipt", call_id: callId, tool: "bash", outcome: "ok", started_at: new Date(HOUR0).toISOString(), duration_ms: 5, args_digest: sha256Hex(callId), args_keys: ["command"], ...capture };
		return this.add({ kind: "tool.call", summary: "tool receipt: bash", payload, ...over }, ingestedAt, writer);
	}

	/** What the hourly job leaves behind: an anchors row and its memo transaction. */
	anchor(periodMs = HOUR0): AnchorRow {
		const leaves = this.hours.get(periodMs) ?? [];
		const memo = formatMemo({ periodStartMs: periodMs, rootHex: merkleRootHex(leaves.map((leaf) => leaf.hash)), count: leaves.length });
		const row: AnchorRow = {
			period_start: hourIso(periodMs),
			period_end: hourIso(periodMs + HOUR_MS),
			root: merkleRootHex(leaves.map((leaf) => leaf.hash)),
			event_count: leaves.length,
			memo,
			tx_sig: `tx-${periodMs}`,
			signer: PUBKEY,
			cluster: "devnet",
			slot: 1,
			anchored_at: new Date(this.now).toISOString(),
			stale_hashes: null,
		};
		this.anchors.set(periodMs, row);
		this.chain.set(row.tx_sig, memo);
		return row;
	}

	private greptime() {
		const up = (): void => {
			if (this.ledgerDown) throw new Error("ledger down");
		};
		return {
			anchorForPeriod: async (ms: number) => {
				up();
				return this.anchors.get(ms) ?? null;
			},
			hourLeaves: async (ms: number) => {
				up();
				this.now += this.leafReadMs;
				return [...(this.hours.get(ms) ?? [])].sort((a, b) => a.ingested_at - b.ingested_at);
			},
			ingestTimeOf: async (eventId: string) => {
				up();
				let first: number | null = null;
				for (const leaves of this.hours.values()) {
					for (const leaf of leaves) {
						if (leaf.event_id !== eventId) continue;
						if (first === null || leaf.ingested_at < first) first = leaf.ingested_at;
					}
				}
				return first;
			},
			anchorsBetween: async (from: number, to: number) => {
				up();
				return [...this.anchors].filter(([ms]) => ms >= from && ms < to).sort(([a], [b]) => a - b).map(([, row]) => row);
			},
			evmAnchorForPeriod: async (ms: number) => {
				up();
				return this.evm.get(ms) ?? null;
			},
			eventsByIds: async (ids: readonly string[], includePayload = false) => {
				up();
				return this.events
					.filter((stored) => ids.includes(stored.id))
					.map((stored) => ({
						id: stored.id,
						ts: (() => {
							const ms = Date.parse(stored.ts);
							if (!Number.isFinite(ms)) throw new Error(`testkit eventsByIds: event ${stored.id} has an unreadable ts`);
							return ms;
						})(),
						surface: stored.surface,
						session_id: stored.session_id,
						graph_id: stored.graph_id,
						node_id: stored.node_id,
						linear_identifier: stored.linear_identifier,
						step: stored.step,
						repo: stored.repo,
						branch: stored.branch,
						actor: stored.actor,
						kind: stored.kind,
						summary: stored.summary,
						...(includePayload ? { payload: JSON.stringify(stored.payload) } : {}),
						hash: stored.hash,
						prev: stored.prev,
					}));
			},
			anchorCoverage: async () => {
				up();
				const uncoveredHours = [...this.hours.keys()].filter((ms) => !this.anchors.has(ms) && this.now - ms >= HOUR_MS).sort((a, b) => a - b).map(hourIso);
				return { newestAnchoredHour: null, lagHours: null, uncoveredHours, more: false, lastArchiveWindow: null };
			},
		};
	}

	ports(over: Partial<LedgerPorts> = {}): LedgerPorts {
		const blobs = new Map<string, Uint8Array>();
		const store: BlobStore = {
			put: async (bytes) => {
				const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
				blobs.set(digest, bytes);
				return digest;
			},
			get: async (digest) => blobs.get(digest) ?? null,
			has: async (digest) => blobs.has(digest),
			remove: async (digest) => blobs.delete(digest),
		};
		const runner: Runner = async (argv) => {
			if (this.chainDown) return { code: 1, stdout: "", stderr: "unreachable" };
			this.sent.push([...argv]);
			const signature = "5".repeat(63) + String(this.sent.length);
			this.chain.set(signature, argv[argv.indexOf("--with-memo") + 1] ?? "");
			return { code: 0, stdout: JSON.stringify({ signature }), stderr: "" };
		};
		const rpc = async (_url: unknown, init?: RequestInit): Promise<Response> => {
			if (this.chainDown) throw new Error("connection refused");
			const call = rpcCall.parse(JSON.parse(String(init?.body)));
			let result: unknown = null;
			if (call.method === "getSignaturesForAddress") result = [...this.chain].map(([signature, memo]) => ({ signature, memo, err: null }));
			if (call.method === "getTransaction") {
				const memo = this.chain.get(String(call.params[0]));
				result = memo === undefined ? null : { slot: 1, meta: { err: null }, transaction: { message: { accountKeys: [{ pubkey: PUBKEY, signer: true }], instructions: [{ programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", parsed: memo }] } } };
			}
			return new Response(JSON.stringify({ jsonrpc: "2.0", id: call.id, result }));
		};
		return { runner, fetch: rpc as typeof fetch, env: {}, log: (line) => this.logs.push(line), blobs: () => store, auditDivergences: divergencesOffThread, snark: null, ...over };
	}

	/** A harness over the named features only, with this world as its ledger. */
	start(ids: readonly FeatureId[], options: { ports?: Partial<LedgerPorts>; env?: Record<string, string>; config?: Partial<SubstrateConfig>; sql?: TestHarnessOptions["sql"] } = {}): TestHarness {
		const loaded = loadConfig({ SOLANA_ANCHOR_KEYPAIR: "/keys/anchor.json", SOLANA_ANCHOR_PUBKEY: PUBKEY, SUBSTRATE_HANDOFF_KEY: "k".repeat(48), ...options.env });
		const emit = async (input: EventInput, emitted: EmitOptions = {}) => {
			if (this.ledgerDown) return { event: event(), stored: false };
			const stored = this.add(
				{ surface: input.surface, kind: input.kind, summary: input.summary, session_id: input.session_id ?? null, repo: input.repo ?? null, payload: input.payload ?? {} },
				this.now,
				emitted.writer ?? null,
			);
			await this.harness?.observe(stored);
			return { event: stored, stored: true };
		};
		const modules = ledgerModules(this.ports(options.ports)).filter((module) => ids.includes(module.id));
		this.harness = testHarness(modules, {
			now: () => new Date(this.now),
			ledger: this.events,
			substrate: stub<Substrate>({
				greptime: this.greptime(),
				index: { htilBus: () => ({ ask: async (question: { question_id: string }) => void this.asked.push(question.question_id) }) },
				emit,
			}),
			config: { ...loaded, ...options.config },
			...(options.sql === undefined ? {} : { sql: options.sql }),
		});
		return this.harness;
	}
}
