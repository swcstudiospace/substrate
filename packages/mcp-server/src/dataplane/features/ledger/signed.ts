/**
 * CF-LEDGER-03 server-signed ingest receipts. The Ed25519 key is derived from each configured handoff key (no new
 * secret), so anyone can verify with the listed public keys and rotation keeps the previous key in the list.
 */
import { createHmac, createPrivateKey, createPublicKey, type KeyObject, sign, verify } from "node:crypto";
import { hourStart } from "@substrate/ledger";
import { z } from "zod";
import { canonicalJson } from "../../../event.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import type { SignedReceipt } from "../../catalogue/ledger.ts";
import { captureOf } from "../../receipts.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, query, writerOf } from "../../engine/types.ts";
import { allRecords, anchoredHour, leafRoot, noInput, refusal, sessionEvent, store, surfaceWriter, zId, zRepo } from "./common.ts";

export interface SignedData extends SignedReceipt {
	sessionId: string;
	publicKey: string;
	/** The surface that wrote the event, the only one its receipt is given to. */
	writer: Surface;
}

/** When the ledger ingested the event: its first ingest record, in ISO-8601; null while none is recorded. */
async function ingestTime(deps: FeatureDeps, eventId: string): Promise<string | null> {
	const ingestedAt = await store(deps).ingestTimeOf(eventId);
	return ingestedAt === null ? null : new Date(ingestedAt).toISOString();
}

const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");

function signingKey(secret: string): { privateKey: KeyObject; publicKey: string } {
	const seed = createHmac("sha256", secret).update("substrate.ingest-receipt.ed25519.v1").digest();
	const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
	return { privateKey, publicKey: createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("hex") };
}

const signedBytes = (receipt: Omit<SignedReceipt, "signature">): Buffer =>
	Buffer.from(canonicalJson(["substrate.ingest.v1", receipt.eventId, receipt.hash, receipt.ingestedAt, receipt.keyId]));

/** Offline check of a signed receipt against a listed public key (hex SPKI). */
export function verifyIngestReceipt(receipt: SignedReceipt, publicKeyHex: string): boolean {
	const key = createPublicKey({ key: Buffer.from(publicKeyHex, "hex"), format: "der", type: "spki" });
	return verify(null, signedBytes(receipt), key, Buffer.from(receipt.signature, "hex"));
}

export function signerList(deps: FeatureDeps): Array<{ keyId: string; publicKey: string; active: boolean }> {
	return [...deps.config.handoffKeys].map(([keyId, secret]) => ({ keyId, publicKey: signingKey(secret).publicKey, active: keyId === deps.config.handoffKeyId }));
}

/** What the anchored hour says about the event: absent from the leaves that give the anchored root proves omission. */
async function hourVerdict(deps: FeatureDeps, periodMs: number, data: SignedData): Promise<"covered" | "omitted" | "unknown"> {
	const anchored = await anchoredHour(deps, periodMs);
	if (anchored === null) return "unknown";
	const leaves = await store(deps).hourLeaves(periodMs);
	const mine = (leaf: { event_id: string; hash: string }): boolean => leaf.event_id === data.eventId && leaf.hash === data.hash;
	if (leaves.length > 0 && leafRoot(leaves) === anchored.memo.rootHex) return leaves.some(mine) ? "covered" : "omitted";
	const without = leaves.filter((leaf) => !mine(leaf));
	return without.length > 0 && without.length < leaves.length && leafRoot(without) === anchored.memo.rootHex ? "omitted" : "unknown";
}

/** The signed time is the ledger's ingest time, so only that hour's root speaks about the event. */
const coverage = (deps: FeatureDeps, data: SignedData): Promise<"covered" | "omitted" | "unknown"> => hourVerdict(deps, hourStart(Date.parse(data.ingestedAt)), data);

const signInput = z.strictObject({ event_id: zId, session_id: zId, key_id: z.string().min(1).max(50), repo: zRepo.optional() });
type SignInput = z.infer<typeof signInput>;

const PREPARED_TTL_MS = 60_000;

export function signedReceipts(): FeatureModule {
	let unsigned = 0;
	/** What one create's guard proved about the event, for its own data step: bounded and short-lived. */
	const prepared = new Map<string, { event: SubstrateEvent; ingestedAt: string; at: number }>();
	const preparedKey = (input: SignInput): string => `${input.session_id}:${input.event_id}:${input.key_id}`;
	return feature<SignedData>({
		id: "CF-LEDGER-03",
		read: (actor, record) => actor.isOperator || actor.surface === record.data.writer,
		create: creation<SignedData, SignInput>({
			role: "surface",
			input: signInput,
			key: (input) => `${input.event_id}:${input.key_id}`,
			repo: (input) => input.repo,
			guard: ({ deps, actor, input }) =>
				refusal(async () => {
					if (deps.config.handoffKeyId === null) {
						unsigned += 1;
						return "no signing key is configured: the event is stored unsigned";
					}
					if (input.key_id !== deps.config.handoffKeyId) return "key_id is not the active signing key";
					const event = await sessionEvent(deps, input.session_id, input.event_id);
					if (event === null) return "the ledger has not accepted this event";
					if (event.repo !== null && event.repo !== input.repo) return "repo must name the event's repository";
					const writer = surfaceWriter(writerOf(event));
					if (writer === null) return "the event's writer is not proven";
					if (!actor.isServer && writer !== actor.surface) return "only the event's writer is given its receipt";
					const ingestedAt = await ingestTime(deps, event.id);
					if (ingestedAt === null) return "the ledger has not recorded when it ingested this event";
					const key = preparedKey(input);
					if (prepared.size >= 256 && !prepared.has(key)) {
						const oldest = prepared.keys().next().value;
						if (oldest !== undefined) prepared.delete(oldest);
					}
					prepared.set(key, { event, ingestedAt, at: deps.now().getTime() });
					return null;
				}),
			data: async ({ deps, input }) => {
				const key = preparedKey(input);
				const held = prepared.get(key);
				if (held !== undefined) prepared.delete(key);
				const age = held === undefined ? Number.POSITIVE_INFINITY : deps.now().getTime() - held.at;
				const usable = held !== undefined && age >= 0 && age < PREPARED_TTL_MS && held.event.session_id === input.session_id ? held : undefined;
				const event = usable?.event ?? (await sessionEvent(deps, input.session_id, input.event_id));
				const secret = deps.config.handoffKeys.get(input.key_id);
				const writer = event === null ? null : surfaceWriter(writerOf(event));
				const ingestedAt = usable?.ingestedAt ?? (event === null ? null : await ingestTime(deps, event.id));
				if (event === null || writer === null || ingestedAt === null || secret === undefined) throw new Error("the event or its signing key is gone");
				const { privateKey, publicKey } = signingKey(secret);
				const receipt = { eventId: event.id, hash: event.hash, ingestedAt, keyId: input.key_id };
				return { ...receipt, signature: sign(null, signedBytes(receipt), privateKey).toString("hex"), sessionId: input.session_id, publicKey, writer };
			},
			event: "ledger.receipt.signed",
		}),
		actions: {
			cover: action<SignedData, unknown>({
				from: ["issued"],
				to: "covered",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) => refusal(async () => ((await coverage(deps, record.data)) === "covered" ? null : "the event is not under an anchored root")),
			}),
			break: action<SignedData, unknown>({
				from: ["issued"],
				to: "broken",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) => refusal(async () => ((await coverage(deps, record.data)) === "omitted" ? null : "no anchored root omits the event")),
				event: "ledger.receipt.broken",
			}),
		},
		queries: {
			signers: query({ role: "surface", input: noInput, run: async ({ deps }) => signerList(deps) }),
			counts: query({ role: "surface", input: noInput, run: async () => ({ unsigned }) }),
			verify: query({
				role: "surface",
				input: z.strictObject({ key: z.string().min(1).max(256) }),
				run: async ({ deps, features, input }) => {
					const record = await features.get<SignedData>("CF-LEDGER-03", input.key);
					if (record === null) return { found: false };
					const listed = signerList(deps).find((signer) => signer.publicKey === record.data.publicKey);
					return { found: true, listed: listed !== undefined, signatureValid: verifyIngestReceipt(record.data, record.data.publicKey), state: record.state };
				},
			}),
		},
		observe: {
			wants: (event) => event.session_id !== null && captureOf(event) !== null && surfaceWriter(writerOf(event)) !== null,
			handle: async (event, context) => {
				const keyId = context.deps.config.handoffKeyId;
				if (keyId === null) {
					unsigned += 1;
					return;
				}
				await context.features.create("CF-LEDGER-03", { event_id: event.id, session_id: event.session_id, key_id: keyId, ...(event.repo === null ? {} : { repo: event.repo }) });
			},
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				const { deps, features } = context;
				const anchored = new Map<number, boolean>();
				for (const record of await allRecords<SignedData>(context, "CF-LEDGER-03", { state: "issued" })) {
					const hour = hourStart(Date.parse(record.data.ingestedAt));
					let isAnchored = anchored.get(hour);
					if (isAnchored === undefined) {
						isAnchored = (await anchoredHour(deps, hour)) !== null;
						anchored.set(hour, isAnchored);
					}
					if (!isAnchored) continue;
					if (!(await features.act("CF-LEDGER-03", record.key, "cover")).ok) await features.act("CF-LEDGER-03", record.key, "break");
				}
			},
		},
	});
}
