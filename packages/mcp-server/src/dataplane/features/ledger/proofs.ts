/**
 * CF-LEDGER-04 single-call inclusion proofs and CF-LEDGER-05 session subroots.
 */
import { hourEnd, hourIso, isClosed, merkleProofHex, merkleRootHex, verifyMerkleProofAgainstCommitment } from "@substrate/ledger";
import { z } from "zod";
import { eventHash, sha256Hex } from "../../../event.ts";
import { INGEST_LAG_MS } from "../../../greptime.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { CallInclusionProof, SessionSubroot } from "../../catalogue/ledger.ts";
import { action, creation, feature, type Actor, type FeatureApi, type FeatureDeps, type FeatureModule, type FeatureRecord, query } from "../../engine/types.ts";
import { anchorRpc } from "./chain.ts";
import { allRecords, anchoredHour, carry, describe, type LedgerPorts, noInput, refusal, sessionEvent, sessionEvents, sessionReadRefusal, short, step, store, zHour, zId, zRepo } from "./common.ts";
import { originalLeaves, supplementProof } from "./supplements.ts";

export interface ProofData extends CallInclusionProof {
	sessionId: string;
	hash: string;
}

/** The transactions that carry an hour's memo, on each chain that has one. */
export async function txRefs(deps: FeatureDeps, periodMs: number): Promise<CallInclusionProof["txRefs"]> {
	const greptime = store(deps);
	const refs: CallInclusionProof["txRefs"] = [];
	const solana = await greptime.anchorForPeriod(periodMs);
	if (solana !== null) refs.push({ chain: "solana-devnet", tx: solana.tx_sig });
	const evm = deps.config.evmAnchor;
	if (evm !== null) {
		const row = await greptime.evmAnchorForPeriod(periodMs, evm.chainId);
		if (row !== null && row.block_number !== null) refs.push({ chain: "evm", tx: row.tx_hash });
	}
	return refs;
}

/** The path of one event over its hour's members, against the anchored root. Null while the hour is not anchored. */
export async function proveCall(deps: FeatureDeps, features: FeatureApi, periodMs: number, eventId: string): Promise<(CallInclusionProof & { count: number }) | null> {
	const anchored = await anchoredHour(deps, periodMs);
	if (anchored === null) return null;
	let leaves = await originalLeaves(deps, features, periodMs);
	// A late event is not among the original members: its path over all members then fails to match, as it should.
	if (!leaves.some((leaf) => leaf.event_id === eventId)) leaves = await store(deps).hourLeaves(periodMs);
	const index = leaves.findIndex((leaf) => leaf.event_id === eventId);
	if (index === -1) throw new Error("the event is not a member of that hour");
	return {
		...merkleProofHex(leaves.map((leaf) => leaf.hash), index),
		eventId,
		periodStartMs: periodMs,
		root: anchored.memo.rootHex,
		count: anchored.memo.count,
		txRefs: await txRefs(deps, periodMs),
	};
}

export type ProofCheck = { verdict: "match" } | { verdict: "mismatch" | "unchecked"; why: string };

/** Body, path and on-chain memo, in that order: only a readable disagreement is a mismatch. */
export async function checkProof(ports: LedgerPorts, deps: FeatureDeps, proof: ProofData): Promise<ProofCheck> {
	const event = await sessionEvent(deps, proof.sessionId, proof.eventId);
	if (event === null) return { verdict: "unchecked", why: "the event could not be read back" };
	const { hash: _stored, ...body } = event;
	if (eventHash(body) !== proof.hash) return { verdict: "mismatch", why: "the event body no longer gives its hash" };
	const anchored = await anchoredHour(deps, proof.periodStartMs);
	if (anchored === null) return { verdict: "unchecked", why: "the anchor row is not readable" };
	if (!verifyMerkleProofAgainstCommitment(proof.hash, proof, { rootHex: anchored.memo.rootHex, count: anchored.memo.count })) {
		return { verdict: "mismatch", why: "the path does not reproduce the anchored root" };
	}
	try {
		const seen = await anchorRpc(ports, deps).transactionMemo(anchored.row.tx_sig, "confirmed");
		if (seen === null) return { verdict: "unchecked", why: "chain-unchecked: the node does not know the transaction" };
		return seen.memo === anchored.row.memo ? { verdict: "match" } : { verdict: "mismatch", why: "the on-chain memo differs from the recorded one" };
	} catch (cause) {
		return { verdict: "unchecked", why: `chain-unchecked: ${describe(cause)}` };
	}
}

const proofInput = z.strictObject({ event_id: zId, session_id: zId, period_start: zHour, repo: zRepo.optional() });
type ProofInput = z.infer<typeof proofInput>;

/** A record's repository is what its readers are scoped by, so it is exactly the events'. */
const repoMismatch = (event: SubstrateEvent, repo: string | undefined): string | null => (event.repo !== (repo ?? null) ? "repo must name the event's repository" : null);

/** Readers of the record's repository (the engine checks their scope); without one, only who could create it. */
const scopeRead = (actor: Actor, record: FeatureRecord): boolean => record.repo !== null || actor.isOperator || actor.surface === record.owner;

export function proofs(ports: LedgerPorts): FeatureModule {
	const supplemented = carry<NonNullable<Awaited<ReturnType<typeof supplementProof>>>>();
	return feature<ProofData>({
		id: "CF-LEDGER-04",
		read: scopeRead,
		create: creation<ProofData, ProofInput>({
			role: "surface",
			input: proofInput,
			key: (input) => `${input.event_id}:${hourIso(Date.parse(input.period_start))}`,
			repo: (input) => input.repo,
			guard: ({ deps, actor, input }) =>
				refusal(async () => {
					const event = await sessionEvent(deps, input.session_id, input.event_id);
					if (event === null) return "no such event in the session";
					const refused = await sessionReadRefusal(deps, actor, input.session_id, event.repo);
					if (refused !== null) return refused;
					const leaves = await store(deps).hourLeaves(Date.parse(input.period_start));
					return leaves.some((leaf) => leaf.event_id === input.event_id) ? repoMismatch(event, input.repo) : "the event is not a member of that hour";
				}),
			data: async ({ deps, input }) => {
				const periodStartMs = Date.parse(input.period_start);
				const leaf = (await store(deps).hourLeaves(periodStartMs)).find((member) => member.event_id === input.event_id);
				if (leaf === undefined) throw new Error("the event left its hour");
				return { eventId: input.event_id, sessionId: input.session_id, hash: leaf.hash, periodStartMs, root: "", index: 0, size: 0, path: [], txRefs: [] };
			},
			effect: async ({ features, record }) => {
				if (await step(features, "CF-LEDGER-04", record.key, ["prove"])) await step(features, "CF-LEDGER-04", record.key, ["verify", "mismatch"]);
			},
		}),
		actions: {
			prove: action<ProofData, unknown>({
				from: ["pending"],
				to: "provable",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) => refusal(async () => ((await anchoredHour(deps, record.data.periodStartMs)) === null ? "the hour is not anchored" : null)),
				data: async ({ deps, features, record }) => {
					const proof = await proveCall(deps, features, record.data.periodStartMs, record.data.eventId);
					if (proof === null) throw new Error("the anchor row is gone");
					const { count: _count, ...found } = proof;
					return { ...record.data, ...found };
				},
				event: "ledger.proof.served",
			}),
			verify: action<ProofData, unknown>({
				from: ["provable"],
				to: "verified",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						const check = await checkProof(ports, deps, record.data);
						return check.verdict === "match" ? null : check.why;
					}),
			}),
			mismatch: action<ProofData, unknown>({
				from: ["provable"],
				to: "mismatched",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => ((await checkProof(ports, deps, record.data)).verdict === "mismatch" ? null : "recomputation shows no difference")),
				event: "ledger.proof.mismatch",
			}),
			explain: action<ProofData, unknown>({
				from: ["mismatched"],
				to: "verified",
				role: "server",
				input: noInput,
				guard: ({ deps, features, record }) =>
					refusal(async () => {
						const found = await supplementProof(deps, features, record.data.periodStartMs, record.data.eventId);
						const event = await sessionEvent(deps, record.data.sessionId, record.data.eventId);
						if (found === null || event === null) return "no supplement root explains it";
						const { hash: _stored, ...body } = event;
						if (eventHash(body) !== record.data.hash) return "the event body no longer gives its hash";
						supplemented.put(record, found);
						return null;
					}),
				data: ({ record }) => {
					const found = supplemented.get(record);
					return { ...record.data, index: found.index, size: found.size, path: found.path, root: found.root, txRefs: [...record.data.txRefs, { chain: "solana-devnet", tx: found.tx }] };
				},
			}),
		},
		queries: {
			proof: query({
				role: "surface",
				input: proofInput,
				run: async ({ deps, features, actor, input }) => {
					const periodMs = Date.parse(input.period_start);
					const event = await sessionEvent(deps, input.session_id, input.event_id);
					if (event === null || repoMismatch(event, input.repo) !== null || (await sessionReadRefusal(deps, actor, input.session_id, event.repo)) !== null) return { status: "not-found" };
					const found = await proveCall(deps, features, periodMs, input.event_id);
					if (found === null) return { status: "pending" };
					const { count: _count, ...proof } = found;
					const check = await checkProof(ports, deps, { ...proof, sessionId: input.session_id, hash: event.hash });
					return { status: "provable", proof, chain: check.verdict === "match" ? "checked" : check.verdict === "unchecked" ? "chain-unchecked" : "mismatch" };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				const { features } = context;
				for (const record of await allRecords(context, "CF-LEDGER-04", { state: ["pending", "provable", "mismatched"] })) {
					if (record.state === "mismatched") await step(features, "CF-LEDGER-04", record.key, ["explain"]);
					else if (record.state === "provable" || (await step(features, "CF-LEDGER-04", record.key, ["prove"]))) await step(features, "CF-LEDGER-04", record.key, ["verify", "mismatch"]);
				}
			},
		},
	});
}

// --- CF-LEDGER-05 ---

export interface HourSession {
	sessionId: string;
	hashes: string[];
	root: string;
	count: number;
	tipHash: string;
}

export const subrootLeaf = (session: Pick<HourSession, "sessionId" | "root" | "count" | "tipHash">): string =>
	sha256Hex(JSON.stringify([session.sessionId, session.root, session.count, session.tipHash]));

export const subrootMemo = (periodMs: number, combinedRoot: string, sessions: number): string => `substrate:subroots:v1:${hourIso(periodMs)}:${combinedRoot}:${sessions}`;

/** Every session's subroot for an hour, in the order the combined root folds them. Events without a session share one bucket. */
export async function hourSessions(deps: FeatureDeps, periodMs: number): Promise<HourSession[]> {
	const greptime = store(deps);
	const leaves = await greptime.hourLeaves(periodMs);
	const owner = new Map<string, string>();
	for (let i = 0; i < leaves.length; i += 500) {
		for (const row of await greptime.eventsByIds(leaves.slice(i, i + 500).map((leaf) => leaf.event_id))) {
			owner.set(String(row["id"]), typeof row["session_id"] === "string" ? row["session_id"] : "");
		}
	}
	const grouped = new Map<string, string[]>();
	for (const leaf of leaves) {
		const session = owner.get(leaf.event_id);
		if (session === undefined) throw new Error(`hour member ${leaf.event_id} has no event row`);
		const hashes = grouped.get(session);
		if (hashes === undefined) grouped.set(session, [leaf.hash]);
		else hashes.push(leaf.hash);
	}
	return [...grouped]
		.sort(([a], [b]) => (a < b ? -1 : 1))
		.map(([sessionId, hashes]) => ({ sessionId, hashes, root: merkleRootHex(hashes), count: hashes.length, tipHash: hashes.at(-1) ?? "" }));
}

export interface SubrootData extends SessionSubroot {
	recomputed: number;
	combinedRoot: string | null;
	proof: { index: number; size: number; path: string[] } | null;
	tx: string | null;
}

const subrootInput = z.strictObject({ session_id: zId, period_start: zHour, repo: zRepo.optional() });
type SubrootInput = z.infer<typeof subrootInput>;

async function subroot(deps: FeatureDeps, sessionId: string, periodMs: number): Promise<HourSession | null> {
	return (await hourSessions(deps, periodMs)).find((session) => session.sessionId === sessionId) ?? null;
}

/** Why the session's events of that hour may not be committed under `repo`, or read by `actor`. */
async function subrootRefusal(deps: FeatureDeps, actor: Actor, session: HourSession, repo: string | undefined): Promise<string | null> {
	const members = new Set(session.hashes);
	const events = (await sessionEvents(deps, session.sessionId)).filter((event) => members.has(event.hash));
	const repos = new Set(events.flatMap((event) => (event.repo === null ? [] : [event.repo])));
	if (repos.size > 1) return "the hour's events belong to more than one repository";
	const derived = [...repos][0] ?? null;
	if (derived !== (repo ?? null)) return "repo must name the session's repository";
	return sessionReadRefusal(deps, actor, session.sessionId, derived);
}

async function rebuilt(deps: FeatureDeps, data: SubrootData): Promise<SubrootData> {
	const found = await subroot(deps, data.sessionId, data.periodStartMs);
	if (found === null) throw new Error("the session has no events in that hour");
	return { ...data, root: found.root, count: found.count, tipHash: found.tipHash };
}

export function subroots(send: (deps: FeatureDeps, memo: string) => Promise<string>): FeatureModule {
	const landed = carry<Pick<SubrootData, "combinedRoot" | "proof" | "tx">>();
	return feature<SubrootData>({
		id: "CF-LEDGER-05",
		read: scopeRead,
		create: creation<SubrootData, SubrootInput>({
			role: "surface",
			input: subrootInput,
			key: (input) => `${short(input.session_id)}:${hourIso(Date.parse(input.period_start))}`,
			repo: (input) => input.repo,
			guard: ({ deps, actor, input }) =>
				refusal(async () => {
					const found = await subroot(deps, input.session_id, Date.parse(input.period_start));
					return found === null ? "the session has no events in that hour" : subrootRefusal(deps, actor, found, input.repo);
				}),
			data: ({ deps, input }) =>
				rebuilt(deps, { sessionId: input.session_id, periodStartMs: Date.parse(input.period_start), root: "", count: 0, tipHash: "", recomputed: 0, combinedRoot: null, proof: null, tx: null }),
		}),
		actions: {
			seal: action<SubrootData, unknown>({
				from: ["accumulating"],
				to: "sealed",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) => (isClosed(record.data.periodStartMs, deps.now().getTime(), INGEST_LAG_MS) ? null : `the hour is open until ${new Date(hourEnd(record.data.periodStartMs)).toISOString()}`),
				data: ({ deps, record }) => rebuilt(deps, record.data),
				event: "ledger.subroot.sealed",
			}),
			reopen: action<SubrootData, unknown>({
				from: ["sealed"],
				to: "accumulating",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						if ((await anchoredHour(deps, record.data.periodStartMs)) !== null) return "the hour is already anchored";
						const found = await subroot(deps, record.data.sessionId, record.data.periodStartMs);
						return found !== null && found.root !== record.data.root ? null : "no late event reached the session";
					}),
				data: async ({ deps, record }) => ({ ...(await rebuilt(deps, record.data)), recomputed: record.data.recomputed + 1 }),
			}),
			anchor: action<SubrootData, unknown>({
				from: ["sealed"],
				to: "anchored",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						const periodMs = record.data.periodStartMs;
						if ((await anchoredHour(deps, periodMs)) === null) return "the hour is not anchored";
						const sessions = await hourSessions(deps, periodMs);
						const index = sessions.findIndex((session) => session.sessionId === record.data.sessionId);
						if (sessions[index]?.root !== record.data.root) return "the session's members changed after sealing";
						const leaves = sessions.map(subrootLeaf);
						const combinedRoot = merkleRootHex(leaves);
						const tx = await send(deps, subrootMemo(periodMs, combinedRoot, sessions.length));
						landed.put(record, { combinedRoot, proof: merkleProofHex(leaves, index), tx });
						return null;
					}),
				data: ({ record }) => ({ ...record.data, ...landed.get(record) }),
			}),
		},
		queries: {
			session: query({
				role: "surface",
				input: subrootInput,
				run: async ({ deps, features, actor, input }) => {
					const periodMs = Date.parse(input.period_start);
					const record = await features.get<SubrootData>("CF-LEDGER-05", `${short(input.session_id)}:${hourIso(periodMs)}`);
					if (record === null || record.repo !== (input.repo ?? null) || (await sessionReadRefusal(deps, actor, input.session_id, record.repo)) !== null) return { status: "not-found" };
					const found = await subroot(deps, input.session_id, periodMs);
					return { status: record.state, subroot: record.data, hashes: found?.hashes ?? [] };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				const { features } = context;
				for (const record of await allRecords(context, "CF-LEDGER-05", { state: ["accumulating", "sealed"] })) {
					if (record.state === "accumulating") {
						if (await step(features, "CF-LEDGER-05", record.key, ["seal"])) await step(features, "CF-LEDGER-05", record.key, ["anchor"]);
					} else await step(features, "CF-LEDGER-05", record.key, ["reopen", "anchor"]);
				}
			},
		},
	});
}
