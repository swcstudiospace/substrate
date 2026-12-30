/** CF-MEMORY-17 cross-store conflict detection and CF-MEMORY-18 its adjudication queue. */
import { z } from "zod";
import { htilEventInput } from "../../../../loop-htil-bus.ts";
import { deleteDocument } from "../../../../planes/hindsight.ts";
import { MEMORY_KINDS, type Surface } from "../../../../types.ts";
import { action, creation, feature, query, type ActionContext, type Actor, type FeatureRecord, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { isPrivateScope } from "../early/shared.ts";
import { claimKeyOf, readClaims, type ClaimRef, type StoredClaim } from "./claims.ts";
import { shortHash, type LatePorts } from "./shared.ts";

const DETECT = "CF-MEMORY-17";
const CASE = "CF-MEMORY-18";
export const RULING_DEADLINE_MS = 24 * 3_600_000;

const claimRef = z.object({ scope: z.string().min(1).max(200), kind: z.enum(MEMORY_KINDS), subject: z.string().min(1).max(200) });
const storedClaim = z.object({
	claimKey: z.string().max(500),
	system: z.enum(["hindsight", "anda", "claude-mem", "index"]),
	ref: z.string().max(300),
	textSha256: z.string().length(64),
	assertedAt: z.string().max(40),
	writer: z.string().max(64).nullable(),
});

interface DetectionData extends ClaimRef {
	readonly claims: readonly StoredClaim[];
}

interface CaseData extends DetectionData {
	readonly claimKey: string;
	readonly assignee: string | null;
	readonly deadline: string;
	readonly ruling: "keep" | "supersede" | "coexist" | null;
	readonly winnerRef: string | null;
	/** The CF-MEMORY-17 record the ruling answers; it stays CONFIRMED until the ruling is applied. */
	readonly detection: string;
}

const hashes = (claims: readonly StoredClaim[]): Set<string> => new Set(claims.map((claim) => claim.textSha256));
const caseKey = (ref: ClaimRef, claims: readonly StoredClaim[]): string => `${shortHash(claimKeyOf(ref))}|${shortHash([...hashes(claims)].sort().join())}`;
const authored = (data: DetectionData, surface: string): boolean => data.claims.some((claim) => claim.writer === surface);
/** A claim in a shared scope is every reviewer's to read; a private one only its authors' and an operator's. */
const mayRead = (actor: Actor, record: FeatureRecord<DetectionData>): boolean => actor.isOperator || !isPrivateScope(record.data.scope) || authored(record.data, actor.surface);

/** Claim keys with a confirmed conflict no ruling has been applied to yet. */
export async function contestedClaims(context: Pick<ServerContext, "features" | "deps">): Promise<Set<string>> {
	return new Set((await allRecords<DetectionData>(context, DETECT, { state: "CONFIRMED" })).map((record) => claimKeyOf(record.data)));
}

export function conflictModules(ports: LatePorts) {
	/** Which of a record's disagreeing versions a re-read still finds, and whether every store it cites answered. */
	async function reread(context: ServerContext, data: DetectionData) {
		const read = await readClaims(ports, context.deps, data);
		const now = hashes(read.claims);
		const remaining = [...hashes(data.claims)].filter((hash) => now.has(hash)).length;
		const blind = data.claims.some((claim) => read.unchecked.includes(claim.system));
		return { remaining, blind };
	}

	const detection = feature<DetectionData>({
		id: DETECT,
		read: mayRead,
		create: creation({
			role: "server",
			input: claimRef.extend({ claims: z.array(storedClaim).min(2).max(50) }),
			key: (input) => caseKey(input, input.claims),
			data: ({ input }) => input,
		}),
		actions: {
			suspect: action<DetectionData, unknown>({
				from: ["CLEAR"],
				to: "SUSPECTED",
				role: "server",
				input: z.unknown(),
				guard: ({ record }) => (hashes(record.data.claims).size >= 2 ? null : "the stores agree"),
				event: "memory.conflict.suspected",
			}),
			confirm: action<DetectionData, unknown>({
				from: ["SUSPECTED"],
				to: "CONFIRMED",
				role: "server",
				input: z.unknown(),
				guard: async (context) => {
					const found = await reread(context, context.record.data);
					return found.remaining >= 2 ? null : "both versions are not in force on re-read";
				},
				effect: async (context) => {
					const data = context.record.data;
					const claimKey = claimKeyOf(data);
					const ruled = await context.features.list<CaseData>(CASE, { state: "RULED", keyPrefix: `${shortHash(claimKey)}|`, limit: 1 });
					const prior = ruled[0];
					if (prior !== undefined) {
						const reopened = await context.features.act(CASE, prior.key, "reopen", { claims: data.claims, detection: context.record.key });
						// Nothing the standing ruling has not already judged.
						if (!reopened.ok) await context.features.act(DETECT, context.record.key, "resolve");
					} else await context.features.create(CASE, { caseId: context.record.key, scope: data.scope, kind: data.kind, subject: data.subject, claims: data.claims });
				},
				event: "memory.conflict.confirmed",
			}),
			clear: action<DetectionData, unknown>({
				from: ["SUSPECTED"],
				to: "CLEAR",
				role: "server",
				input: z.unknown(),
				guard: async (context) => {
					const found = await reread(context, context.record.data);
					if (found.blind) return "a store that holds one side could not be read";
					return found.remaining < 2 ? null : "neither side is superseded";
				},
			}),
			resolve: action<DetectionData, unknown>({
				from: ["CONFIRMED"],
				to: "RESOLVED",
				role: "server",
				input: z.unknown(),
				guard: async ({ record, features }) => {
					const cases = await features.list(CASE, { state: "RULED", keyPrefix: `${record.key.split("|")[0] ?? ""}|`, limit: 1 });
					return cases.length > 0 ? null : "no ruling has been applied";
				},
			}),
		},
		queries: {
			/** One detection pass over one claim key. */
			pass: query({
				role: "surface",
				input: claimRef,
				run: async (context) => {
					const read = await readClaims(ports, context.deps, context.input);
					const report = { claims: read.claims, unchecked: read.unchecked };
					if (hashes(read.claims).size < 2) return { ...report, case: null };
					const created = await context.features.create<DetectionData>(DETECT, { ...context.input, claims: read.claims.slice(0, 50) });
					if (!created.ok) return { ...report, case: null, problem: created.error };
					const key = created.record.key;
					if (created.record.state === "CLEAR") await context.features.act(DETECT, key, "suspect");
					const confirmed = await context.features.act(DETECT, key, "confirm");
					if (!confirmed.ok) await context.features.act(DETECT, key, "clear");
					const current = await context.features.get(DETECT, key);
					return { ...report, case: current !== null && current.state !== "CLEAR" ? { key, state: current.state } : null };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for (const record of await allRecords(context, DETECT, { state: "SUSPECTED" })) {
					if (!(await context.features.act(DETECT, record.key, "confirm")).ok) await context.features.act(DETECT, record.key, "clear");
				}
			},
		},
	});

	/** Put an overdue case in front of an operator. The bus keeps one open question per shape, so a repeat pages nobody twice. */
	async function page(context: ServerContext, record: FeatureRecord<CaseData>): Promise<void> {
		const bus = context.deps.substrate.index?.htilBus({
			emit: async (event) => {
				await context.deps.substrate.emit?.(htilEventInput("substrate", event));
			},
		});
		if (bus === undefined) throw new Error("the HTIL bus lives in the index, which is not configured");
		await bus.ask({
			project: "continuum-memory",
			graph_id: `memory-conflict-${record.key.replace("|", "-")}`,
			header: "Memory conflict",
			question: `The contradiction on ${record.data.subject.slice(0, 120)} (case ${record.key.slice(0, 8)}) is past its ruling deadline. Who rules?`,
			options: [{ label: "take the case" }],
			severity: "critical",
			blocking: false,
		});
	}

	const overdue = (data: CaseData, now: Date): boolean => now.getTime() > Date.parse(data.deadline);

	const assign = (context: ActionContext<CaseData, unknown>): CaseData => ({
		...context.record.data,
		assignee: context.actor.surface,
		deadline: new Date(context.deps.now().getTime() + RULING_DEADLINE_MS).toISOString(),
	});
	const notAuthor = (context: ActionContext<CaseData, unknown>): string | null => (authored(context.record.data, context.actor.surface) ? "an author cannot rule on its own claim" : null);

	/** Removes what a supersede ruling lost. Safe to repeat; throws until every loser is confirmed gone. */
	async function applyRuling(context: ServerContext, data: CaseData, surface: Surface): Promise<void> {
		if (data.ruling !== "supersede") return;
		const winner = data.claims.find((claim) => claim.ref === data.winnerRef);
		if (winner === undefined) return;
		const losers = data.claims.filter((claim) => claim.textSha256 !== winner.textSha256);
		const entries = losers.filter((claim) => claim.system === "index" || claim.system === "claude-mem").map((claim) => claim.ref);
		if (entries.length > 0) {
			const report = await context.deps.substrate.memoryForget({ reason: "operator", entry_ids: [...new Set(entries)].sort(), actor: "agent" }, { surface });
			if (report.plane_pending > 0) throw new Error(`${report.plane_pending} losing documents are still to delete`);
		}
		const hindsight = ports.hindsight();
		for (const claim of losers) {
			if (claim.system === "hindsight") {
				const slash = claim.ref.indexOf("/");
				if (hindsight === null) throw new Error("Hindsight is not configured; the losing document stays");
				const deleted = await deleteDocument(hindsight, claim.ref.slice(0, slash), claim.ref.slice(slash + 1), ports.fetchImpl);
				if (!deleted.ok && deleted.error.kind !== "not-found") throw new Error(deleted.error.message);
			} else if (claim.system === "anda") {
				const hash = claim.ref.indexOf("#");
				const forgotten = await context.deps.substrate.andaPort?.().forget({ space: claim.ref.slice(0, hash), assertionId: claim.ref.slice(hash + 1), dryRun: false });
				if (forgotten?.ok !== true) throw new Error("the nexus did not forget the losing assertion");
			}
		}
	}

	/** Applies a recorded ruling, then resolves its detection; a throw leaves it CONFIRMED for the sweep to retry. */
	async function settle(context: ServerContext, data: CaseData, surface: Surface): Promise<void> {
		await applyRuling(context, data, surface);
		await context.features.act(DETECT, data.detection, "resolve");
	}

	const adjudication = feature<CaseData>({
		id: CASE,
		read: mayRead,
		create: creation({
			role: "server",
			input: claimRef.extend({ caseId: z.string().min(1).max(100), claims: z.array(storedClaim).min(2).max(50) }),
			key: (input) => input.caseId,
			guard: async ({ input, features }) => ((await features.get(DETECT, input.caseId))?.state === "CONFIRMED" ? null : "the conflict is not confirmed"),
			data: ({ input: { caseId, ...input }, deps }) => ({
				...input,
				detection: caseId,
				claimKey: claimKeyOf(input),
				assignee: null,
				deadline: new Date(deps.now().getTime() + RULING_DEADLINE_MS).toISOString(),
				ruling: null,
				winnerRef: null,
			}),
		}),
		actions: {
			take: action<CaseData, unknown>({ from: ["OPEN"], to: "ASSIGNED", role: "surface", input: z.unknown(), guard: notAuthor, data: assign }),
			takeEscalated: action<CaseData, unknown>({ from: ["ESCALATED"], to: "ASSIGNED", role: "operator", input: z.unknown(), guard: notAuthor, data: assign }),
			rule: action<CaseData, { ruling: "keep" | "supersede" | "coexist"; winnerRef?: string | undefined; version: number }>({
				from: ["ASSIGNED"],
				to: "RULED",
				role: "surface",
				input: z.object({ ruling: z.enum(["keep", "supersede", "coexist"]), winnerRef: z.string().max(300).optional(), version: z.number().int() }),
				guard: (context) => {
					const { record, input, actor, deps } = context;
					if (actor.surface !== record.data.assignee) return "only the assigned reviewer rules";
					// Superseding forgets the losing memory, which is governed forgetting: operator only, and only while it is on.
					if (input.ruling === "supersede" && !actor.isOperator) return "only an operator rules supersede: it forgets the losing memory";
					if (input.ruling === "supersede" && !deps.config.governedForget) return "governed forgetting is off (SUBSTRATE_GOVERNED_FORGET): a supersede ruling cannot forget";
					if (input.version !== record.version) return "the case changed since it was read";
					if (input.ruling === "supersede" && !record.data.claims.some((claim) => claim.ref === input.winnerRef)) return "a supersede ruling names the winning ref";
					return notAuthor(context);
				},
				data: ({ record, input }) => ({ ...record.data, ruling: input.ruling, winnerRef: input.winnerRef ?? null }),
				effect: (context) => settle(context, context.moved.data, context.actor.surface),
				event: "memory.conflict.ruled",
			}),
			escalate: action<CaseData, unknown>({
				from: ["ASSIGNED"],
				to: "ESCALATED",
				role: "server",
				input: z.unknown(),
				guard: ({ record, deps }) => (overdue(record.data, deps.now()) ? null : "the deadline has not passed"),
				effect: (context) => page(context, context.moved),
			}),
			reopen: action<CaseData, { claims: StoredClaim[]; detection: string }>({
				from: ["RULED"],
				to: "OPEN",
				role: "server",
				input: z.object({ claims: z.array(storedClaim).min(1).max(50), detection: z.string().min(1).max(100) }),
				guard: ({ record, input }) => {
					const known = hashes(record.data.claims);
					return input.claims.some((claim) => !known.has(claim.textSha256)) ? null : "no new claim touches the key";
				},
				data: ({ record, input, deps }) => ({ ...record.data, claims: input.claims, detection: input.detection, assignee: null, ruling: null, winnerRef: null, deadline: new Date(deps.now().getTime() + RULING_DEADLINE_MS).toISOString() }),
			}),
		},
		queries: {
			/** Claims on a key with no applied ruling are served marked contested. */
			contested: query({
				role: "surface",
				input: claimRef,
				run: async (context) => {
					const claimKey = claimKeyOf(context.input);
					const cases = await allRecords(context, CASE, { state: ["OPEN", "ASSIGNED", "ESCALATED"], keyPrefix: `${shortHash(claimKey)}|` });
					return { contested: cases.length > 0 || (await contestedClaims(context)).has(claimKey), cases: cases.map((record) => record.key) };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for (const record of await allRecords<CaseData>(context, CASE, { state: "RULED" })) {
					const { assignee, detection: ruled } = record.data;
					if (assignee === null || (await context.features.get(DETECT, ruled))?.state !== "CONFIRMED") continue;
					// One store that is still down must not stop the rest; the next sweep tries it again.
					await settle(context, record.data, assignee as Surface).catch(() => undefined);
				}
				for (const record of await allRecords<CaseData>(context, CASE, { state: ["OPEN", "ASSIGNED", "ESCALATED"] })) {
					if (!overdue(record.data, context.deps.now())) continue;
					if (record.state === "ASSIGNED") await context.features.act(CASE, record.key, "escalate");
					else await page(context, record);
				}
			},
		},
	});
	return [detection, adjudication];
}
