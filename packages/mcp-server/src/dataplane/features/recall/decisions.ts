/** CF-RECALL-14: a decision that could not be sent is sent once a submitter exists, and an unknown send is reconciled first. */
import { assertDevnetRpcUrl, domainDigestHex } from "@substrate/ledger";
import { z } from "zod";
import { decisionKey } from "../../../anda/ledger-decision.ts";
import type { RecallDecisionSettlement, RecallDeferredDecision } from "../../catalogue/recall.ts";
import { action, creation, feature, walkRecords, type ServerContext } from "../../engine/types.ts";
import { msSince, ports } from "./shared.ts";

export const DECISION = "CF-RECALL-14";
/** A send not settled after this long is unknown. */
export const SEND_DEADLINE_MS = 180_000;
/** Past this a transaction with the sent blockhash can no longer land. */
export const BLOCKHASH_WINDOW_MS = 300_000;

export interface DecisionData extends RecallDeferredDecision {
	readonly space: string;
	readonly memo: string;
	readonly sentAt?: string;
	readonly settlement?: RecallDecisionSettlement;
	readonly abandonedReason?: string;
}

/** The submitter when it may send: enforcing, and on devnet. */
function submitter(context: ServerContext) {
	const port = ports(context).ledgerDecisions;
	if (port === undefined || !port.enforcing()) return null;
	try {
		assertDevnetRpcUrl(context.deps.config.solana.rpcUrl);
	} catch {
		return null;
	}
	return port;
}

async function send(context: ServerContext, key: string, memo: string): Promise<void> {
	const port = submitter(context);
	if (port === null) return;
	let signature: string;
	try {
		signature = await port.submit(memo);
	} catch (cause) {
		// Only a refusal made before the CLI ran is known not to have left; anything else is reconciled before a resend.
		const refused = cause instanceof Error && cause.name === "SubmitConfigError";
		await context.features.act(DECISION, key, refused ? "refused" : "timeout");
		return;
	}
	await context.features.act(DECISION, key, "sent", { signature });
}

const settlement = (context: ServerContext, data: DecisionData, signature: string): RecallDecisionSettlement => ({ decisionKey: data.decisionKey, memo: data.memo, signature, checkedAt: context.deps.now().toISOString() });

async function link(context: ServerContext, data: DecisionData): Promise<void> {
	await ports(context).ledgerDecisions?.link({ idempotencyKey: data.decisionKey, payloadDigest: data.payloadDigest, memo: data.memo, txRef: data.settlement?.signature ?? null, at: context.deps.now().toISOString() });
}

export const decisionModule = feature<DecisionData>({
	id: DECISION,
	create: creation({
		role: "server",
		input: z.object({ space: z.string().min(1).max(128), subject: z.string().min(1).max(400), payload: z.string().min(1).max(4000), salience: z.number().min(0).max(1), deferredReason: z.enum(["no-submitter", "submit-failed", "outcome-unknown"]) }),
		key: (input) => decisionKey(input.space, input.subject, domainDigestHex("anda:decision-payload:v1", [input.payload])),
		state: ({ input }) => (input.deferredReason === "outcome-unknown" ? "unknown" : "deferred"),
		data: ({ input, deps }) => {
			const payloadDigest = domainDigestHex("anda:decision-payload:v1", [input.payload]);
			return {
				decisionKey: decisionKey(input.space, input.subject, payloadDigest),
				space: input.space,
				payloadDigest,
				memo: `anda:v1:${payloadDigest}`,
				salience: input.salience,
				deferredReason: input.deferredReason,
				...(input.deferredReason === "outcome-unknown" ? { sentAt: deps.now().toISOString() } : {}),
			};
		},
		event: "recall.decision.deferred",
	}),
	actions: {
		claim: action({
			from: ["deferred"],
			to: "submitting",
			role: "server",
			input: z.object({}),
			guard: (context) => (submitter(context) === null ? "no devnet submitter is enforcing" : null),
			data: ({ record, deps }) => ({ ...record.data, sentAt: deps.now().toISOString() }),
			// The compare-and-swap above is the claim: only its winner runs this.
			effect: async (context) => send(context, context.record.key, context.record.data.memo),
		}),
		sent: action({
			from: ["submitting"],
			to: "ledgered",
			role: "server",
			input: z.object({ signature: z.string().min(1).max(128) }),
			data: (context) => ({ ...context.record.data, settlement: settlement(context, context.record.data, context.input.signature) }),
			effect: async (context) => link(context, context.moved.data),
			event: "recall.decision.ledgered",
		}),
		timeout: action({
			from: ["submitting"],
			to: "unknown",
			role: "server",
			input: z.object({}),
			event: "recall.decision.unknown",
		}),
		refused: action({
			from: ["submitting"],
			to: "deferred",
			role: "server",
			input: z.object({}),
			data: ({ record }) => ({ ...record.data, deferredReason: "submit-failed" }),
			event: "recall.decision.deferred",
		}),
		found: action({
			from: ["unknown"],
			to: "ledgered",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const found = await ports(context).ledgerDecisions?.findMemo(context.record.data.memo);
				return typeof found === "string" ? null : "the memo is not among the signer's transactions";
			},
			data: async (context) => {
				const found = await ports(context).ledgerDecisions?.findMemo(context.record.data.memo);
				if (typeof found !== "string") throw new Error("the memo could not be read back");
				return { ...context.record.data, settlement: settlement(context, context.record.data, found) };
			},
			effect: async (context) => link(context, context.moved.data),
			event: "recall.decision.ledgered",
		}),
		absent: action({
			from: ["unknown"],
			to: "deferred",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const port = ports(context).ledgerDecisions;
				if (port === undefined) return "the chain cannot be read";
				if (msSince(context, context.record.data.sentAt ?? context.record.createdAt) <= BLOCKHASH_WINDOW_MS) return "the send may still land";
				// A failed read rejects, and the decision stays unknown.
				return (await port.findMemo(context.record.data.memo)) === null ? null : "the memo landed";
			},
			event: "recall.decision.deferred",
		}),
		abandon: action({
			from: ["deferred"],
			to: "abandoned",
			role: "operator",
			input: z.object({ reason: z.string().min(1).max(500) }),
			data: ({ record, input }) => ({ ...record.data, abandonedReason: input.reason }),
			event: "recall.decision.abandoned",
		}),
	},
	sweep: {
		everySeconds: 120,
		run: async (context) => {
			for await (const record of walkRecords<DecisionData>(context, DECISION, { state: ["deferred", "submitting", "unknown"] })) {
				if (record.state === "deferred") await context.features.act(DECISION, record.key, "claim");
				else if (record.state === "submitting") {
					if (msSince(context, record.data.sentAt ?? record.updatedAt) > SEND_DEADLINE_MS) await context.features.act(DECISION, record.key, "timeout");
				} else if (!(await context.features.act(DECISION, record.key, "found")).ok) await context.features.act(DECISION, record.key, "absent");
			}
		},
	},
});
