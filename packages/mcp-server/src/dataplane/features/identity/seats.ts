/** CF-IDENTITY-10: a guest seat expires, and is reused only once nothing of its previous holder is left. */
import { z } from "zod";
import { planDigest, planEntry } from "../../../governed-forget.ts";
import { isForgetMarker } from "../../../memory-forget.ts";
import { isGuestSurface, type Surface } from "../../../types.ts";
import type { IdentityGuestSeat, IdentityGuestSeatResidue } from "../../catalogue/identity.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { configuredSurface, DIGEST, message, NO_INPUT, SHORT, WHEN } from "./shared.ts";

export const SEAT = "CF-IDENTITY-10";
/** A purge whose process died is run again after this long. */
const STUCK_MS = 10 * 60_000;

export interface Residue {
	readonly memoryEntries: number;
	readonly bankDocuments: number;
}

/** Forgets everything a seat wrote and reports what is still there. Throws when a store cannot be read. */
export type SeatPurge = (context: ServerContext, seat: Surface) => Promise<Residue>;

interface ForgetJob {
	readonly layers: ReadonlyArray<{ readonly reached?: boolean }>;
}

/** Through CF-MEMORY-10, which forgets the index rows and every bank copy and reads them back. */
export const forgetSeat: SeatPurge = async (context, seat) => {
	const { sql, substrate } = context.deps;
	const index = substrate.index;
	if (sql === null || !index) throw new Error("the memory index is not configured");
	let bankDocuments = 0;
	// Superseded rows are never marked forgotten, but their copies must go: page past them by id.
	for (let after = ""; ; ) {
		const rows = (await sql`select id from memory_entries where writer = ${seat} and id > ${after} and coalesce(superseded_by, '') not like 'forgotten:%' order by id limit 50`) as Array<{ id: string }>;
		const ids = rows.map((row) => row.id);
		const last = ids.at(-1);
		if (last === undefined) break;
		after = last;
		const entries = await Promise.all(ids.map(async (id) => planEntry(id, await index.readEntry(id), isForgetMarker)));
		const digest = planDigest(entries);
		const made = await context.features.create("CF-MEMORY-10", { entryIds: ids, planDigest: digest });
		if (!made.ok) throw new Error(made.error);
		const move = made.record.state === "PLANNED" ? "commit" : made.record.state === "INCOMPLETE" ? "retry" : null;
		if (move !== null) {
			const moved = await context.features.act("CF-MEMORY-10", made.record.key, move, move === "commit" ? { planDigest: digest } : {});
			if (!moved.ok) throw new Error(moved.error);
		}
		const job = await context.features.get<ForgetJob>("CF-MEMORY-10", made.record.key);
		if (job?.state !== "COMPLETE") bankDocuments += Math.max(1, job?.data.layers.filter((layer) => layer.reached === false).length ?? 0);
	}
	const [left] = (await sql`select count(*)::int as n from memory_entries where writer = ${seat} and superseded_by is null`) as Array<{ n: number }>;
	return { memoryEntries: left?.n ?? 0, bankDocuments };
};

interface Data extends IdentityGuestSeat {
	readonly tokenDigest: string;
	/** Digests of earlier holders, which must never be assigned again. */
	readonly pastDigests: readonly string[];
	readonly residue?: IdentityGuestSeatResidue;
}

const ASSIGN = z.object({ tenant: z.string().regex(/^[a-z][a-z0-9]{0,23}$/), tokenDigest: DIGEST, expiresAt: WHEN });
type Assign = z.infer<typeof ASSIGN>;
const INPUT = ASSIGN.extend({ seat: SHORT });
const RESIDUE = z.object({ memoryEntries: z.number().int().min(0), bankDocuments: z.number().int().min(0) });

async function isRevoked(context: ServerContext, digest: string): Promise<boolean> {
	return (await context.features.list("CF-IDENTITY-02", { keyPrefix: `${digest}:`, state: "active", limit: 1 })).length > 0;
}

/** Refuses the previous holder's token from here on. */
async function revoke(context: ServerContext, digest: string): Promise<void> {
	if (configuredSurface(context.deps.config, digest) === null || (await isRevoked(context, digest))) return;
	let generation = 1;
	for await (const record of walkRecords(context, "CF-IDENTITY-02", { keyPrefix: `${digest}:` })) {
		if (record.state === "requested") {
			await context.features.act("CF-IDENTITY-02", record.key, "approve");
			return;
		}
		generation += 1;
	}
	const made = await context.features.create("CF-IDENTITY-02", { credentialDigest: digest, generation, reason: "guest seat reclaimed" });
	if (made.ok) await context.features.act("CF-IDENTITY-02", made.record.key, "approve");
}

/** The seats' last known assignments, so an expired seat stays refused while the store cannot be read. */
export class Seats {
	private readonly known = new Map<string, { readonly state: string; readonly expiresAt: string }>();

	/** Whether a guest seat's bearer must be refused: retired, expired or being reclaimed. Seats never recorded here are not. */
	async refuses(context: ServerContext, seat: Surface): Promise<boolean> {
		if (!isGuestSurface(seat)) return false;
		try {
			const [record] = await context.features.list<Data>(SEAT, { keyPrefix: `${seat}:`, limit: 1 });
			if (record === undefined) this.known.delete(seat);
			else this.known.set(seat, { state: record.state, expiresAt: record.data.expiresAt });
		} catch (cause) {
			process.stderr.write(`[substrate] guest seat not readable: ${message(cause)}\n`);
		}
		const held = this.known.get(seat);
		return held !== undefined && (held.state !== "assigned" || context.deps.now().toISOString() >= held.expiresAt);
	}
}

export function seatModule(purge: SeatPurge): FeatureModule {
	const reclaim = async (context: ServerContext, record: FeatureRecord<Data>): Promise<void> => {
		let residue: Residue;
		try {
			await revoke(context, record.data.tokenDigest);
			residue = await purge(context, record.data.seat as Surface);
		} catch (cause) {
			process.stderr.write(`[substrate] seat ${record.data.seat} not purged: ${message(cause)}\n`);
			residue = { memoryEntries: -1, bankDocuments: -1 };
		}
		const unread = residue.memoryEntries < 0;
		const counts = unread ? { memoryEntries: 0, bankDocuments: 0 } : residue;
		const clean = !unread && counts.memoryEntries === 0 && counts.bankDocuments === 0;
		if (clean && (await context.features.act(SEAT, record.key, "clean", counts)).ok) return;
		await context.features.act(SEAT, record.key, "block", counts);
	};
	const residueOf = (record: FeatureRecord<Data>, input: Residue, context: ServerContext): Data => ({
		...record.data,
		residue: { seat: record.data.seat, generation: record.data.generation, ...input, checkedAt: context.deps.now().toISOString() },
	});
	const assignable = (context: ServerContext, seat: string, input: Assign): string | null => {
		if (configuredSurface(context.deps.config, input.tokenDigest) !== seat) return "the token digest is not configured for that seat";
		return input.expiresAt > context.deps.now().toISOString() ? null : "the agreement has already expired";
	};

	return feature<Data>({
		id: SEAT,
		read: (actor) => actor.isOperator,
		create: creation<Data, z.infer<typeof INPUT>>({
			role: "operator",
			input: INPUT,
			key: (input) => `${input.seat}:1`,
			guard: (context) => (isGuestSurface(context.input.seat) ? assignable(context, context.input.seat, context.input) : "not a guest seat"),
			conflict: ({ record, input }) =>
				record.data.tenant === input.tenant && record.data.tokenDigest === input.tokenDigest && record.data.expiresAt === input.expiresAt ? null : "the seat is already recorded with another assignment",
			data: ({ input }) => ({ ...input, generation: 1, pastDigests: [] }),
			event: "identity.seat.assigned",
		}),
		actions: {
			expire: action<Data, unknown>({
				from: ["assigned"],
				to: "expired",
				role: "surface",
				input: NO_INPUT,
				guard: ({ actor, record, deps }) => {
					if (actor.isOperator) return null;
					if (!actor.isServer) return "only an operator retires a seat";
					return deps.now().toISOString() >= record.data.expiresAt ? null : "the agreement has not expired";
				},
				event: "identity.seat.expired",
			}),
			reclaim: action<Data, unknown>({
				from: ["expired"],
				to: "purging",
				role: "operator",
				input: NO_INPUT,
				effect: (context) => reclaim(context, context.moved),
			}),
			clean: action<Data, Residue>({
				from: ["purging"],
				to: "clean",
				role: "server",
				input: RESIDUE,
				guard: async (context) => {
					if (context.input.memoryEntries !== 0 || context.input.bankDocuments !== 0) return "residue remains";
					const digest = context.record.data.tokenDigest;
					return configuredSurface(context.deps.config, digest) === null || (await isRevoked(context, digest)) ? null : "the old token digest is not revoked";
				},
				data: (context) => residueOf(context.record, context.input, context),
				event: "identity.seat.cleaned",
			}),
			block: action<Data, Residue>({
				from: ["purging"],
				to: "blocked",
				role: "server",
				input: RESIDUE,
				data: (context) => residueOf(context.record, context.input, context),
				event: "identity.seat.blocked",
			}),
			retry: action<Data, unknown>({
				from: ["blocked"],
				to: "purging",
				role: "operator",
				input: NO_INPUT,
				effect: (context) => reclaim(context, context.moved),
			}),
			assign: action<Data, Assign>({
				from: ["clean"],
				to: "assigned",
				role: "operator",
				input: ASSIGN,
				guard: async (context) => {
					const { record, input } = context;
					if (input.tokenDigest === record.data.tokenDigest || record.data.pastDigests.includes(input.tokenDigest)) return "a new token is required";
					if (await isRevoked(context, input.tokenDigest)) return "that token digest is revoked";
					return assignable(context, record.data.seat, input);
				},
				data: ({ record, input }) => ({
					seat: record.data.seat,
					generation: record.data.generation + 1,
					...input,
					pastDigests: [...record.data.pastDigests, record.data.tokenDigest],
				}),
				event: "identity.seat.assigned",
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for await (const record of walkRecords<Data>(context, SEAT, { state: ["assigned", "purging"] })) {
					if (record.state === "assigned") await context.features.act(SEAT, record.key, "expire");
					else if (context.deps.now().getTime() - Date.parse(record.updatedAt) >= STUCK_MS) await reclaim(context, record);
				}
			},
		},
	});
}
