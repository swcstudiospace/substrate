/**
 * CF-LEDGER-11 the Groth16 batch commitment (off unless {@link SnarkPort} is configured; see `snark.ts`) and
 * CF-LEDGER-12 the EVM root registry (off until `RootRegistry.sol` is deployed).
 */
import { assertEvmChain, createEvmRpc, hourIso, isEvmAddress, merkleRootHex } from "@substrate/ledger";
import { z } from "zod";
import { EVM_RPC_TIMEOUT_MS, type EvmAnchorConfig } from "../../../evm-anchor.ts";
import { ANCHOR_LOOKBACK_MS } from "../../../anchor.ts";
import { HTIL_ANSWER_ACTION } from "../../../loop-htil-bus.ts";
import type { RootRegistryEntry, SnarkBatchCommitment } from "../../catalogue/ledger.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type ServerContext, walkLedger, writerOf } from "../../engine/types.ts";
import { allRecords, anchoredHour, carry, type LedgerPorts, noInput, operatorRead, operatorWriter, refusal, short, step, store, zDigest, zHour } from "./common.ts";
import { publicSignals } from "./snark.ts";

export interface SnarkData extends SnarkBatchCommitment {
	circuitVersion: string;
	/** The HITL question whose answer approves or declines the deployment. */
	questionId: string;
}

async function hourHashes(deps: FeatureDeps, periodMs: number): Promise<string[]> {
	const hashes = (await store(deps).hourLeaves(periodMs)).map((leaf) => leaf.hash);
	if (hashes.length === 0) throw new Error("the hour holds no events");
	return hashes;
}

/** The latest answer by an operator other than the batch's proposer, or null while there is none. */
async function approval(deps: FeatureDeps, questionId: string, proposer: string): Promise<"approved" | "declined" | null> {
	for await (const event of walkLedger(deps, { session_id: `htil:${questionId}`, action: HTIL_ANSWER_ACTION })) {
		const writer = writerOf(event);
		if (writer === "server" || writer === proposer || !operatorWriter(deps, writer)) continue;
		return /^\s*(approve|approved|yes)\b/i.test(String(event.payload["answer"])) ? "approved" : "declined";
	}
	return null;
}

/** Puts the deployment question on the HITL bus, or says why it cannot be asked. */
async function ask(deps: FeatureDeps, key: string, data: SnarkData): Promise<string | null> {
	const bus = deps.substrate.index?.htilBus({});
	if (!bus) return "the approval question cannot be asked: there is no HITL bus without an index database";
	await bus.ask({
		question_id: data.questionId,
		project: "substrate",
		graph_id: "ledger",
		header: `Batch proof ${key}`,
		question: `Approve deploying the batch proof ${key}?`,
		options: [{ label: "approve" }, { label: "reject" }],
		severity: "high",
	});
	return null;
}

const batchInput = z.strictObject({ period_start: zHour, circuit_version: z.string().regex(/^(?!\.+$)[A-Za-z0-9._-]{1,50}$/) });
const DISAGREE = "the root pair does not commit to the same leaves";

export function snarkBatches(ports: LedgerPorts): FeatureModule {
	const committed = carry<Pick<SnarkData, "poseidonRoot" | "sha256Root" | "count">>();
	const stored = carry<string>();
	const OFF = "the Poseidon batch proof is off: no prover or verifier is configured";

	/** Whether the stored proof verifies on devnet; throws while it cannot be asked. */
	const verifies = async (deps: FeatureDeps, data: SnarkData): Promise<boolean> => {
		const blobs = ports.blobs(deps);
		if (ports.snark === null || blobs === null) throw new Error(OFF);
		const proof = await blobs.get(data.proofRef?.slice("blob:sha256:".length) ?? "");
		if (proof === null) throw new Error("the proof artefact is missing");
		const { problem, rpcUrl, pubkey } = deps.config.solana;
		if (problem !== null || pubkey === null) throw new Error(problem ?? "SOLANA_ANCHOR_PUBKEY is not set");
		return ports.snark.verifyOnDevnet({ proof, poseidonRoot: data.poseidonRoot, sha256Root: data.sha256Root, count: data.count, circuitVersion: data.circuitVersion, rpcUrl, payer: pubkey });
	};

	return feature<SnarkData>({
		id: "CF-LEDGER-11",
		read: operatorRead,
		create: creation<SnarkData, z.infer<typeof batchInput>>({
			role: "operator",
			input: batchInput,
			key: (input) => `${hourIso(Date.parse(input.period_start))}:${input.circuit_version}`,
			guard: ({ input }) => (ports.snark === null ? OFF : ports.snark.ready(input.circuit_version)),
			data: ({ input }) => ({ periodStartMs: Date.parse(input.period_start), circuitVersion: input.circuit_version, questionId: `ledger-snark-${short(`${hourIso(Date.parse(input.period_start))}:${input.circuit_version}`)}`, poseidonRoot: "", sha256Root: "", count: 0, proofRef: null }),
		}),
		actions: {
			commit: action<SnarkData, unknown>({
				from: ["proposed"],
				to: "committed",
				role: "operator",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						if (ports.snark === null) return OFF;
						const hashes = await hourHashes(deps, record.data.periodStartMs);
						committed.put(record, { poseidonRoot: await ports.snark.poseidonRoot(hashes, record.data.circuitVersion), sha256Root: merkleRootHex(hashes), count: hashes.length });
						return ask(deps, record.key, record.data);
					}),
				data: ({ record }) => ({ ...record.data, ...committed.get(record) }),
				event: "proof.batch.committed",
			}),
			prove: action<SnarkData, unknown>({
				from: ["committed"],
				to: "proved",
				role: "operator",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						const blobs = ports.blobs(deps);
						if (ports.snark === null || blobs === null) return OFF;
						const hashes = await hourHashes(deps, record.data.periodStartMs);
						if (merkleRootHex(hashes) !== record.data.sha256Root || hashes.length !== record.data.count) return DISAGREE;
						const proved = await ports.snark.prove(hashes, record.data.circuitVersion);
						if (proved.publicSignals.join() !== publicSignals(record.data).join()) return DISAGREE;
						stored.put(record, await blobs.put(proved.proof));
						return null;
					}),
				data: ({ record }) => ({ ...record.data, proofRef: `blob:sha256:${stored.get(record)}` }),
			}),
			verify: action<SnarkData, unknown>({
				from: ["proved"],
				to: "verified",
				role: "operator",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						if ((await approval(deps, record.data.questionId, record.owner)) !== "approved") return "no second operator has approved the deployment";
						return (await verifies(deps, record.data)) ? null : "the devnet verifier refuses the proof";
					}),
				event: "proof.batch.verified",
			}),
			decline: action<SnarkData, unknown>({
				from: ["committed"],
				to: "rejected",
				role: "operator",
				input: noInput,
				guard: ({ deps, record }) => refusal(async () => ((await approval(deps, record.data.questionId, record.owner)) === "declined" ? null : "the spike has not been declined")),
			}),
			reject: action<SnarkData, unknown>({
				from: ["proved"],
				to: "rejected",
				role: "operator",
				input: noInput,
				guard: ({ deps, record }) => refusal(async () => ((await verifies(deps, record.data)) ? "the proof verifies" : null)),
			}),
		},
	});
}

// --- CF-LEDGER-12 ---

const STORE = "store(uint64,bytes32)";
const ROOTS = "roots(uint64)(bytes32)";
const UNSET = `0x${"0".repeat(64)}`;

export interface RegistryData extends RootRegistryEntry {
	/** The operator who approved the contract's deployment; entries the server derives carry it on. */
	approvedBy: string | null;
}

const entryInput = z.strictObject({
	chain_id: z.number().int().min(1),
	contract: z.string().refine(isEvmAddress, "a 0x address").transform((value) => value.toLowerCase()),
	period_start: zHour,
});
type EntryInput = z.infer<typeof entryInput>;
const offeredInput = z.strictObject({ root: zDigest });

const seconds = (periodMs: number): string => String(periodMs / 1000);

export function rootRegistry(ports: LedgerPorts): FeatureModule {
	const registered = carry<Pick<RegistryData, "root" | "txHash">>();
	const approvals = carry<string>();

	/** Chain B's configuration, after the endpoint has proven to be the expected testnet. */
	const chain = async (deps: FeatureDeps, chainId: number): Promise<EvmAnchorConfig> => {
		const config = deps.config.evmAnchor;
		if (config === null || config.problem !== null || config.genesisHash === null) throw new Error(config?.problem ?? "the EVM leg is off (SUBSTRATE_EVM_ANCHOR)");
		if (config.chainId !== chainId) throw new Error(`chain id ${chainId} is not the configured chain`);
		await assertEvmChain(createEvmRpc({ url: config.rpcUrl, timeoutMs: EVM_RPC_TIMEOUT_MS, fetchImpl: ports.fetch }), { chainId: config.chainId, genesisHash: config.genesisHash });
		return config;
	};
	const cast = async (config: EvmAnchorConfig, args: readonly string[]): Promise<string> => {
		const run = await ports.runner([config.cast, ...args, "--rpc-url", config.rpcUrl]);
		if (run.code !== 0) throw new Error(`cast ${args[0] ?? ""} exited ${String(run.code)}`);
		return run.stdout.trim();
	};
	const onChain = async (config: EvmAnchorConfig, data: RegistryData): Promise<string> => (await cast(config, ["call", data.contract, ROOTS, seconds(data.periodStartMs)])).toLowerCase();

	/** A root that disagrees before the entry is registered has no state to move to, so it is logged and recorded. */
	const alarm = async (deps: FeatureDeps, data: RegistryData, problem: string): Promise<void> => {
		ports.log(`[substrate] root registry conflict for hour ${hourIso(data.periodStartMs)}: ${problem}`);
		await deps.substrate.emit(
			{
				surface: "substrate",
				kind: "warning",
				summary: `root registry conflict for hour ${hourIso(data.periodStartMs)}`,
				session_id: "root-registry",
				idempotency_key: `registry-conflict:${data.chainId}:${data.contract}:${data.periodStartMs}`,
				action: "anchor.registry.conflict",
				payload: { action: "anchor.registry.conflict", chain_id: data.chainId, contract: data.contract, period_start: hourIso(data.periodStartMs), reason: problem },
			},
			{ writer: "server" },
		);
	};

	const advance = async (context: ServerContext, key: string, state: string): Promise<void> => {
		if (state === "deployed") await context.features.act("CF-LEDGER-12", key, "register");
		if (state !== "registered") return;
		const record = await context.features.get<RegistryData>("CF-LEDGER-12", key);
		const anchored = record === null ? null : await anchoredHour(context.deps, record.data.periodStartMs);
		if (record === null || anchored === null || anchored.memo.rootHex === record.data.root) return;
		const outcome = await context.features.act("CF-LEDGER-12", key, "conflict", { root: anchored.memo.rootHex });
		if (outcome.ok) ports.log(`[substrate] root registry conflict for hour ${hourIso(record.data.periodStartMs)}: the recorded root changed`);
	};

	return feature<RegistryData>({
		id: "CF-LEDGER-12",
		read: operatorRead,
		create: creation<RegistryData, EntryInput>({
			role: "operator",
			input: entryInput,
			key: (input) => `${input.chain_id}:${input.contract}:${hourIso(Date.parse(input.period_start))}`,
			data: ({ input }) => ({ chainId: input.chain_id, contract: input.contract, periodStartMs: Date.parse(input.period_start), root: "", txHash: null, approvedBy: null }),
		}),
		actions: {
			deploy: action<RegistryData, unknown>({
				from: ["proposed"],
				to: "deployed",
				role: "operator",
				input: noInput,
				guard: ({ deps, features, record, actor }) =>
					refusal(async () => {
						let approver: string = actor.surface;
						if (actor.isServer) {
							const known = await allRecords<RegistryData>({ deps, features }, "CF-LEDGER-12", { keyPrefix: `${record.data.chainId}:${record.data.contract}:` });
							const approved = known.find((entry) => entry.data.approvedBy !== null)?.data.approvedBy;
							if (approved === undefined || approved === null) return "no operator has approved this contract";
							approver = approved;
						}
						const config = await chain(deps, record.data.chainId);
						if ((await cast(config, ["code", record.data.contract])).replace(/^0x/, "") === "") return "no contract is deployed at that address";
						const signer = (await cast(config, ["call", record.data.contract, "signer()(address)"])).toLowerCase();
						if (signer !== config.addresses[0]) return "the contract's signer is not the configured anchor signer";
						approvals.put(record, approver);
						return null;
					}),
				data: ({ record }) => ({ ...record.data, approvedBy: approvals.get(record) }),
			}),
			register: action<RegistryData, unknown>({
				from: ["deployed"],
				to: "registered",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						const anchored = await anchoredHour(deps, record.data.periodStartMs);
						if (anchored === null) return "the hour is not anchored";
						const config = await chain(deps, record.data.chainId);
						const root = `0x${anchored.memo.rootHex}`;
						let current = await onChain(config, record.data);
						let txHash: string | null = null;
						if (current === UNSET) {
							const { keystorePath, passwordFile } = config;
							if (keystorePath === null || passwordFile === null) return "the anchor signer's keystore is not configured";
							const sent: unknown = JSON.parse(
								await cast(config, ["send", record.data.contract, STORE, seconds(record.data.periodStartMs), root, "--chain", String(config.chainId), "--keystore", keystorePath, "--password-file", passwordFile, "--json"]),
							);
							const receipt = z.object({ transactionHash: z.string(), status: z.string() }).parse(sent);
							if (Number(receipt.status) !== 1) return "the store transaction reverted";
							txHash = receipt.transactionHash;
							current = await onChain(config, record.data);
						}
						if (current !== root) {
							await alarm(deps, record.data, "the contract holds another root for this period");
							return "the contract holds another root for this period";
						}
						registered.put(record, { root: anchored.memo.rootHex, txHash });
						return null;
					}),
				data: ({ record }) => ({ ...record.data, ...registered.get(record) }),
				event: "anchor.registry.stored",
			}),
			conflict: action<RegistryData, z.infer<typeof offeredInput>>({
				from: ["registered"],
				to: "conflicting",
				role: "server",
				input: offeredInput,
				guard: ({ deps, record, input }) =>
					refusal(async () => {
						if (input.root === record.data.root) return "that is the registered root";
						const config = await chain(deps, record.data.chainId);
						const signer = config.addresses[0] ?? "";
						// A simulation: the contract itself must reject the other root.
						const run = await ports.runner([config.cast, "call", record.data.contract, STORE, seconds(record.data.periodStartMs), `0x${input.root}`, "--from", signer, "--rpc-url", config.rpcUrl]);
						return run.code !== 0 && /revert/i.test(run.stderr) ? null : "the contract did not reject the root";
					}),
				event: "anchor.registry.conflict",
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				const config = context.deps.config.evmAnchor;
				if (config === null || config.problem !== null) return;
				const records = await allRecords<RegistryData>(context, "CF-LEDGER-12");
				// A contract an operator approved takes every newly anchored hour.
				const contracts = new Set(records.filter((entry) => entry.data.approvedBy !== null && entry.data.chainId === config.chainId).map((entry) => entry.data.contract));
				if (contracts.size > 0) {
					const now = context.deps.now().getTime();
					// From the newest hour each contract has, so hours anchored after an outage are not skipped.
					let since = now - ANCHOR_LOOKBACK_MS;
					for (const contract of contracts) {
						const newest = records.reduce((found, entry) => (entry.data.contract === contract ? Math.max(found, entry.data.periodStartMs) : found), 0);
						since = Math.min(since, newest);
					}
					for (const row of await store(context.deps).anchorsBetween(since, now)) {
						for (const contract of contracts) {
							const input = { chain_id: config.chainId, contract, period_start: hourIso(Date.parse(row.period_start)) };
							const made = await context.features.create<RegistryData>("CF-LEDGER-12", input);
							if (made.ok && made.record.state === "proposed") await step(context.features, "CF-LEDGER-12", made.record.key, ["deploy"]);
						}
					}
				}
				for (const state of ["deployed", "registered"]) {
					for (const record of await allRecords(context, "CF-LEDGER-12", { state })) await advance(context, record.key, record.state);
				}
			},
		},
	});
}
