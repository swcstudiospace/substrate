/**
 * CF-CORE-05 checkpoint anchor backfill queue. A checkpoint's manifest digest is memo'd on devnet by the server's
 * configured signer, through the same solana CLI and RPC helpers as the hourly ledger anchor.
 */
import { createRpc, execFileRunner, parseSignature, transferMemoArgv, AMOUNT_ZERO, type Rpc, type Runner } from "@substrate/ledger";
import { z } from "zod";
import type { AnchorBackfill, IsoTime, Sha256 } from "../../catalogue/core.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { addSeconds, ageSeconds, allLedger, allRecords, Empty, field, Id, isoAt, LEDGER_DOWN, past, Sha256Hex, Short, actionOf } from "./shared.ts";

const ANCHOR = "CF-CORE-05";
const MEMO_PREFIX = "substrate:ckpt:v1:";
const MEMO_RE = /^substrate:ckpt:v1:[0-9a-f]{64}$/;
const SEARCH_PAGES = 5;
const SEARCH_PAGE = 100;
const STUCK_SECONDS = 600;
const MAX_BACKOFF_SECONDS = 3600;

/** The chain as this feature needs it: the client boundary to the configured signer and the devnet RPC. */
export interface AnchorPort {
	/** Why a submission cannot be attempted now, or null. */
	unavailable(): Promise<string | null>;
	/** The signature that already carries `memo`, if the chain has one. Throws when the chain cannot be searched. */
	find(memo: string): Promise<string | null>;
	send(memo: string): Promise<string>;
	/** The slot of a confirmed signature, or null when the node has none yet. Throws when unreadable. */
	slot(signature: string): Promise<number | null>;
}

export type AnchorPortFactory = (deps: FeatureDeps) => AnchorPort;

export function solanaAnchorPort(makeRpc: (url: string) => Rpc = (url) => createRpc({ url, timeoutMs: 8000, attempts: 3, backoffMs: 500 }), runner: Runner = execFileRunner): AnchorPortFactory {
	return (deps) => {
		const solana = deps.config.solana;
		const rpc = () => makeRpc(solana.rpcUrl);
		const signer = (): { pubkey: string; keypairPath: string } => {
			if (solana.pubkey === null || solana.keypairPath === null) throw new Error("no anchor signer is configured");
			return { pubkey: solana.pubkey, keypairPath: solana.keypairPath };
		};
		return {
			async unavailable() {
				if (solana.problem !== null) return solana.problem;
				if (solana.pubkey === null || solana.keypairPath === null) return "no anchor signer is configured";
				try {
					return (await rpc().balance(solana.pubkey)) > 0 ? null : "the anchor signer is not funded";
				} catch {
					return "the RPC is not answering";
				}
			},
			async find(memo) {
				const client = rpc();
				const { pubkey } = signer();
				let before: string | undefined;
				for (let page = 0; page < SEARCH_PAGES; page += 1) {
					const listed = await client.addressMemos(pubkey, SEARCH_PAGE, before, "confirmed");
					// A failed transaction anchored nothing, so its memo does not count.
					for (const entry of listed) if (entry.memo === memo && entry.err === null) return entry.signature;
					before = listed.at(-1)?.signature;
					if (listed.length < SEARCH_PAGE || before === undefined) break;
				}
				return null;
			},
			async send(memo) {
				const { pubkey, keypairPath } = signer();
				const argv = transferMemoArgv({ cli: solana.cli, pubkey, memo, rpcUrl: solana.rpcUrl, keypairPath, amountSol: AMOUNT_ZERO, memoValid: (text) => MEMO_RE.test(text) });
				const sent = await runner(argv);
				if (sent.code !== 0) throw new Error(`the solana transfer exited ${String(sent.code)}`);
				return parseSignature(sent.stdout);
			},
			async slot(signature) {
				const found = await rpc().transactionMemo(signature, "confirmed");
				return found === null || found.err !== null ? null : found.slot;
			},
		};
	};
}

export interface AnchorData extends Pick<AnchorBackfill, "checkpointId" | "manifestDigest" | "attempts"> {
	readonly cluster: "devnet";
	readonly signature?: string;
	readonly slot?: number;
	readonly retryAt?: IsoTime;
	readonly submittedAt?: IsoTime;
	readonly closedWhy?: string;
}

const AnchorInput = z.strictObject({ checkpointId: Id, manifestDigest: Sha256Hex, cluster: z.literal("devnet").default("devnet") });
type AnchorInput = z.infer<typeof AnchorInput>;

const memoOf = (data: AnchorData): string => `${MEMO_PREFIX}${data.manifestDigest}`;

async function checkpointDigests(context: ServerContext): Promise<Map<string, string> | null> {
	const events = await allLedger(context, { action: "session.checkpoint" });
	if (events === null) return null;
	const digests = new Map<string, string>();
	for (const event of events) {
		const id = field(event, "ckpt_id");
		const digest = field(event, "manifest_sha256");
		if (actionOf(event) === "session.checkpoint" && id !== null && digest !== null && !digests.has(id)) digests.set(id, digest);
	}
	return digests;
}

export function anchorModules(ports: AnchorPortFactory = solanaAnchorPort()): readonly FeatureModule[] {
	/** Sends (or adopts an existing memo) and records what the chain says. */
	const submit = async (context: ServerContext, key: string): Promise<void> => {
		const record = await context.features.get<AnchorData>(ANCHOR, key);
		if (record === null || record.state !== "submitting") return;
		const port = ports(context.deps);
		let signature: string | null = null;
		try {
			signature = (await port.find(memoOf(record.data))) ?? (await port.send(memoOf(record.data)));
		} catch {
			signature = null;
		}
		await settle(context, key, signature);
	};
	const settle = async (context: ServerContext, key: string, signature: string | null): Promise<void> => {
		if (signature === null) {
			await context.features.act(ANCHOR, key, "defer", {});
			return;
		}
		const confirmed = await context.features.act(ANCHOR, key, "confirm", { signature });
		if (!confirmed.ok) await context.features.act(ANCHOR, key, "defer", { signature });
	};
	const chainMemo = async (context: ServerContext & { record: FeatureRecord<AnchorData> }): Promise<{ error: string } | { signature: string | null }> => {
		const { data } = context.record;
		if (data.retryAt !== undefined && !past(context, data.retryAt)) return { error: "the backoff has not elapsed" };
		const port = ports(context.deps);
		const down = await port.unavailable();
		if (down !== null) return { error: down };
		try {
			const found = await port.find(memoOf(data));
			if (found !== null) return { signature: found };
			return { signature: data.signature !== undefined && (await port.slot(data.signature)) !== null ? data.signature : null };
		} catch {
			return { error: "the chain cannot be searched, so nothing is submitted" };
		}
	};
	const resubmitted = (context: ServerContext & { record: FeatureRecord<AnchorData> }): AnchorData => {
		const { retryAt: _r, ...rest } = context.record.data;
		return { ...rest, attempts: rest.attempts + 1, submittedAt: isoAt(context.deps.now()) };
	};
	const anchor = feature<AnchorData>({
		id: ANCHOR,
		read: "surface",
		create: creation<AnchorData, AnchorInput>({
			role: "surface",
			input: AnchorInput,
			key: (input) => `${input.manifestDigest}|${input.cluster}`,
			async guard(context) {
				const digests = await checkpointDigests(context);
				if (digests === null) return LEDGER_DOWN;
				return digests.get(context.input.checkpointId) === context.input.manifestDigest ? null : "no recorded checkpoint has this id and manifest digest";
			},
			data: ({ input }) => ({ checkpointId: input.checkpointId, manifestDigest: input.manifestDigest as Sha256, attempts: 0, cluster: input.cluster }),
		}),
		actions: {
			submit: action<AnchorData, Record<string, never>>({
				from: ["pending"],
				to: "submitting",
				role: "operator",
				input: Empty,
				guard: (context) => ports(context.deps).unavailable(),
				data: resubmitted,
				effect: (context) => submit(context, context.moved.key),
			}),
			retry: action<AnchorData, Record<string, never>>({
				from: ["deferred"],
				to: "submitting",
				role: "operator",
				input: Empty,
				async guard(context) {
					const chain = await chainMemo(context);
					if ("error" in chain) return chain.error;
					return chain.signature === null ? null : "the chain already holds this memo; adopt it instead of submitting";
				},
				data: resubmitted,
				effect: (context) => submit(context, context.moved.key),
			}),
			adopt: action<AnchorData, Record<string, never>>({
				from: ["deferred"],
				to: "submitting",
				role: "operator",
				input: Empty,
				async guard(context) {
					const chain = await chainMemo(context);
					if ("error" in chain) return chain.error;
					return chain.signature === null ? "the chain holds no memo for this digest" : null;
				},
				data: resubmitted,
				async effect(context) {
					const chain = await chainMemo({ ...context, record: context.moved });
					await settle(context, context.moved.key, "signature" in chain ? chain.signature : null);
				},
			}),
			confirm: action<AnchorData, { signature: string }>({
				from: ["submitting"],
				to: "anchored",
				role: "server",
				input: z.strictObject({ signature: Short }),
				event: "core.anchor.confirmed",
				async guard(context) {
					try {
						return (await ports(context.deps).slot(context.input.signature)) === null ? "no slot has been observed" : null;
					} catch {
						return "the RPC is not answering";
					}
				},
				async data(context) {
					const slot = await ports(context.deps).slot(context.input.signature);
					return { ...context.record.data, signature: context.input.signature, ...(slot === null ? {} : { slot }) };
				},
			}),
			defer: action<AnchorData, { signature?: string | undefined }>({
				from: ["submitting"],
				to: "deferred",
				role: "server",
				input: z.strictObject({ signature: Short.optional() }),
				event: "core.anchor.deferred",
				async guard(context) {
					const signature = context.input.signature ?? context.record.data.signature;
					if (signature === undefined) return null;
					try {
						return (await ports(context.deps).slot(signature)) === null ? null : "a slot was observed";
					} catch {
						return null;
					}
				},
				data(context) {
					const { record, input } = context;
					const backoff = Math.min(MAX_BACKOFF_SECONDS, 60 * 2 ** Math.min(10, record.data.attempts));
					return { ...record.data, retryAt: addSeconds(context.deps.now(), backoff), ...(input.signature === undefined ? {} : { signature: input.signature }) };
				},
			}),
			abandon: action<AnchorData, { why: string }>({
				from: ["deferred"],
				to: "abandoned",
				role: "operator",
				input: z.strictObject({ why: Short }),
				data: ({ record, input }) => ({ ...record.data, closedWhy: input.why }),
			}),
		},
		queries: {
			gaps: query<Record<string, never>>({
				role: "surface",
				input: Empty,
				async run(context) {
					const records = await allRecords<AnchorData>(context, ANCHOR);
					const open = records.filter((record) => record.state !== "anchored");
					const digests = await checkpointDigests(context);
					if (digests === null) return { queued: open.length, unqueued: null, total: null };
					const queued = new Set(records.map((record) => record.data.manifestDigest as string));
					const unqueued = [...new Set(digests.values())].filter((digest) => !queued.has(digest)).length;
					return { queued: open.length, unqueued, total: open.length + unqueued };
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			async run(context) {
				const records = await allRecords<AnchorData>(context, ANCHOR, { state: ["pending", "submitting", "deferred"] });
				for (const record of records) {
					if (record.state === "pending") await context.features.act(ANCHOR, record.key, "submit", {});
					else if (record.state === "deferred") {
						const retried = await context.features.act(ANCHOR, record.key, "retry", {});
						if (!retried.ok) await context.features.act(ANCHOR, record.key, "adopt", {});
					} else if (record.data.submittedAt !== undefined && ageSeconds(context, record.data.submittedAt) > STUCK_SECONDS) {
						// The submitter died between the move and its result: look before anything is sent again.
						let found: string | null = null;
						try {
							found = await ports(context.deps).find(memoOf(record.data));
						} catch {
							continue;
						}
						await settle(context, record.key, found);
					}
				}
			},
		},
	});
	return [anchor];
}
