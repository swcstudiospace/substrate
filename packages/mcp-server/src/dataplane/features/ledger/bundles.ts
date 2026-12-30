/**
 * CF-LEDGER-13 portable proof bundles: a session's receipts, its chain in digests and a proof per anchored receipt.
 */
import { z } from "zod";
import { inChainOrder } from "../../../event.ts";
import { captureOf } from "../../receipts.ts";
import { action, creation, feature, type FeatureApi, type FeatureDeps, type FeatureModule, type FeatureRecord, query } from "../../engine/types.ts";
import { allRecords, anchoredHour, carry, locate, noInput, refusal, sessionEvents, sessionOwner, step, zDigest, zId, zRepo } from "./common.ts";
import { proveCall } from "./proofs.ts";
import { signerList } from "./signed.ts";
import { type Bundle, bundleDigestOf, type ChainEntry, verifyBundle } from "./verify-bundle.ts";

/** The session's chain as it stands: digests for every event, bodies for the receipts. */
async function assemble(deps: FeatureDeps, sessionId: string): Promise<Pick<Bundle, "chain" | "tip" | "count" | "events" | "receipts" | "bundleDigest">> {
	const all = await sessionEvents(deps, sessionId);
	if (all.length > 500) throw new Error("the session is longer than one bundle holds (500 events)");
	const ordered = inChainOrder(all);
	const chain: ChainEntry[] = [];
	const events: Bundle["events"] = [];
	const receipts: Bundle["receipts"] = [];
	for (const event of ordered) {
		const capture = captureOf(event);
		chain.push({ id: event.id, hash: event.hash, prev: event.prev, receipt: capture !== null });
		if (capture === null) continue;
		events.push(event);
		receipts.push({
			eventId: event.id,
			sessionId,
			toolCallId: capture.call_id,
			surface: event.surface,
			tool: capture.tool,
			argsDigest: capture.args_digest,
			resultDigest: capture.result_digest ?? null,
			ts: capture.started_at,
			prev: event.prev,
			hash: event.hash,
		});
	}
	return { chain, tip: chain.at(-1)?.hash ?? "", count: chain.length, events, receipts, bundleDigest: bundleDigestOf(sessionId, chain) };
}

/** Proofs for every receipt that is under an anchored root. */
async function prove(deps: FeatureDeps, features: FeatureApi, data: Bundle): Promise<Bundle> {
	const proofs: Bundle["proofs"] = [];
	const memos = new Map<number, Bundle["memos"][number]>();
	for (const event of data.events) {
		const found = await locate(deps, event.id, [event.ts]);
		if (found === null) continue;
		const anchored = await anchoredHour(deps, found.periodMs);
		const proof = anchored === null ? null : await proveCall(deps, features, found.periodMs, event.id);
		if (anchored === null || proof === null) continue;
		const { count: _count, ...path } = proof;
		proofs.push(path);
		memos.set(found.periodMs, { periodStartMs: found.periodMs, memo: anchored.row.memo, tx: anchored.row.tx_sig });
	}
	return { ...data, proofs, memos: [...memos.values()], signerKeys: signerList(deps).map((signer) => signer.publicKey) };
}

const bundleInput = z.strictObject({ session_id: zId, bundle_digest: zDigest, repo: zRepo.optional() });
type BundleInput = z.infer<typeof bundleInput>;

export function bundles(): FeatureModule {
	const proven = carry<Bundle>();
	const completion = async (deps: FeatureDeps, features: FeatureApi, record: FeatureRecord<Bundle>, complete: boolean): Promise<string | null> => {
		const data = await prove(deps, features, record.data);
		if ((data.proofs.length === data.receipts.length) !== complete) return complete ? "some receipts are in unanchored hours" : "every receipt has a proof";
		proven.put(record, data);
		return null;
	};
	return feature<Bundle>({
		id: "CF-LEDGER-13",
		read: "owner",
		create: creation<Bundle, BundleInput>({
			role: "surface",
			input: bundleInput,
			key: (input) => input.bundle_digest,
			repo: (input) => input.repo,
			guard: ({ deps, actor, input }) =>
				refusal(async () => {
					if (!actor.isOperator && !actor.isServer && (await sessionOwner(deps, input.session_id)) !== actor.surface) return "the session belongs to another surface";
					const built = await assemble(deps, input.session_id);
					if (built.receipts.length === 0) return "the session has no receipts";
					if (built.events.some((event) => event.repo !== null && event.repo !== input.repo)) return "repo must name the session's repository";
					return built.bundleDigest === input.bundle_digest ? null : "the digest is not that of the session's receipts";
				}),
			data: async ({ deps, input }) => ({ ...(await assemble(deps, input.session_id)), sessionId: input.session_id, proofs: [], memos: [], signerKeys: [] }),
			effect: async ({ features, record }) => {
				await step(features, "CF-LEDGER-13", record.key, ["complete", "partial"]);
			},
		}),
		actions: {
			complete: action<Bundle, unknown>({
				from: ["assembling", "partial"],
				to: "complete",
				role: "server",
				input: noInput,
				guard: ({ deps, features, record }) => refusal(() => completion(deps, features, record, true)),
				data: ({ record }) => proven.get(record),
				event: "proof.bundle.exported",
			}),
			partial: action<Bundle, unknown>({
				from: ["assembling"],
				to: "partial",
				role: "server",
				input: noInput,
				guard: ({ deps, features, record }) => refusal(() => completion(deps, features, record, false)),
				data: ({ record }) => proven.get(record),
				event: "proof.bundle.exported",
			}),
			verify: action<Bundle, unknown>({
				from: ["complete"],
				to: "verified",
				role: "owner",
				input: noInput,
				guard: async ({ deps, record }) => {
					const { pubkey } = deps.config.solana;
					const verdict = await verifyBundle(record.data, pubkey === null ? [] : [pubkey], record.data.bundleDigest);
					return verdict.ok ? null : (verdict.problems[0] ?? "the offline check fails");
				},
			}),
		},
		queries: {
			digest: query({
				role: "surface",
				input: z.strictObject({ session_id: zId }),
				run: async ({ deps, input }) => ({ bundleDigest: (await assemble(deps, input.session_id)).bundleDigest }),
			}),
			export: query({
				role: "surface",
				input: z.strictObject({ bundle_digest: zDigest }),
				run: async ({ features, input, actor }) => {
					const record = await features.get<Bundle>("CF-LEDGER-13", input.bundle_digest);
					if (record === null || (!actor.isOperator && !actor.isServer && record.owner !== actor.surface)) return { found: false };
					return { found: true, state: record.state, bundle: record.data };
				},
			}),
		},
		sweep: {
			everySeconds: 600,
			run: async (context) => {
				const { features } = context;
				for (const record of await allRecords(context, "CF-LEDGER-13", { state: ["assembling", "partial"] })) {
					await step(features, "CF-LEDGER-13", record.key, record.state === "partial" ? ["complete"] : ["complete", "partial"]);
				}
			},
		},
	});
}
