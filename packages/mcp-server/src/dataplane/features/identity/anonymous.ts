/** CF-IDENTITY-05: proving nothing untokened still calls before anonymous access is turned off. */
import { z } from "zod";
import { action, creation, feature, query, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { beat, BEAT, BEAT_MS, covered, keyOfBeat, message, newest, NO_INPUT, SHORT, WHEN } from "./shared.ts";

export const ANONYMOUS = "CF-IDENTITY-05";
export const QUIET_DAYS = 7;
const DAY = 86_400_000;
/** A blocked gate restarts its window once no untokened call arrived for this long. */
const RESTART_MS = 60 * 60_000;

interface Gate {
	readonly kind: "gate";
	readonly windowStart: string;
	readonly quietWindowDays: number;
	readonly blockers: readonly string[];
	readonly quietSince?: string;
	readonly approvedBy?: string;
	readonly approvedAt?: string;
}
interface Sighting {
	readonly kind: "sight";
	readonly route: string;
	readonly claimedSurface: string;
	readonly calls: number;
	readonly firstSeenAt: string;
	readonly lastSeenAt: string;
}
type Data = Gate | Sighting | z.infer<typeof BEAT>;

const INPUT = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("gate"), windowStart: WHEN, quietWindowDays: z.number().int().min(1).max(90).default(QUIET_DAYS) }),
	z.object({ kind: z.literal("sight"), route: SHORT, claimedSurface: SHORT, calls: z.number().int().min(1), firstSeenAt: WHEN, lastSeenAt: WHEN, sample: SHORT }),
	BEAT,
]);

interface Seen {
	calls: number;
	readonly route: string;
	readonly claimedSurface: string;
	readonly first: string;
	last: string;
}

export class AnonymousCalls {
	private pending = new Map<string, Seen>();

	/** An accepted untokened request. */
	seen(route: string, claimedSurface: string, now: Date): void {
		const bounded = { route: route.slice(0, 128) || "other", claimedSurface: claimedSurface.slice(0, 128) || "none" };
		let key = `${bounded.route}|${bounded.claimedSurface}`;
		// A flood of distinct routes must not grow the buffer without limit.
		if (!this.pending.has(key) && this.pending.size >= 200) key = "other|none";
		const at = now.toISOString();
		const row = this.pending.get(key) ?? { calls: 0, ...(key === "other|none" ? { route: "other", claimedSurface: "none" } : bounded), first: at, last: at };
		row.calls += 1;
		row.last = at;
		this.pending.set(key, row);
	}

	/** Stores what was seen and then the coverage beat; a failed flush keeps the counts and leaves a gap. */
	async flush(context: ServerContext): Promise<boolean> {
		const taken = this.pending;
		this.pending = new Map();
		try {
			for (const [key, row] of taken) {
				const stored = await context.features.create(ANONYMOUS, { kind: "sight", route: row.route, claimedSurface: row.claimedSurface, calls: row.calls, firstSeenAt: row.first, lastSeenAt: row.last, sample: crypto.randomUUID() });
				if (!stored.ok) throw new Error(stored.error);
				taken.delete(key);
			}
			await beat(context, ANONYMOUS);
			return true;
		} catch (cause) {
			for (const [key, row] of taken) {
				const newer = this.pending.get(key);
				if (newer === undefined) this.pending.set(key, row);
				else newer.calls += row.calls;
			}
			process.stderr.write(`[substrate] anonymous calls not recorded: ${message(cause)}\n`);
			return false;
		}
	}
}

async function sightings(context: ServerContext, sinceMs: number): Promise<Sighting[]> {
	const found: Sighting[] = [];
	for await (const record of newest<Sighting>(context, ANONYMOUS, "sight:")) {
		if (Date.parse(record.updatedAt) < sinceMs) break;
		if (Date.parse(record.data.lastSeenAt) > sinceMs) found.push(record.data);
	}
	return found;
}

const routesOf = (found: readonly Sighting[]): string[] => [...new Set(found.map((row) => `${row.route} claimed=${row.claimedSurface}`))].slice(0, 50);

export function anonymousModule(calls: AnonymousCalls): FeatureModule {
	const quietRefusal = async (context: ServerContext, gate: Gate): Promise<string | null> => {
		const since = context.deps.now().getTime() - gate.quietWindowDays * DAY;
		if (Date.parse(gate.windowStart) > since) return "the quiet window has not passed";
		if ((await sightings(context, since)).length > 0) return "an untokened call was accepted inside the quiet window";
		return (await covered(context, ANONYMOUS, since)) ? null : "the recorder did not cover the whole window";
	};
	const gateOnly = (record: FeatureRecord<Data>): Gate => {
		if (record.data.kind !== "gate") throw new Error("not the retirement gate");
		return record.data;
	};
	const blocked = action<Data, unknown>({
		from: ["observing"],
		to: "blocked",
		role: "server",
		input: NO_INPUT,
		guard: async (context) => ((await sightings(context, Date.parse(gateOnly(context.record).windowStart))).length > 0 ? null : "no untokened call since the window started"),
		data: async (context) => ({ ...gateOnly(context.record), blockers: routesOf(await sightings(context, Date.parse(gateOnly(context.record).windowStart))) }),
		event: "identity.anonymous.seen",
	});
	/** A call after the gate was quiet or approved blocks it again. */
	const regress = (from: "quiet" | "approved") =>
		action<Data, unknown>({
			from: [from],
			to: "blocked",
			role: "server",
			input: NO_INPUT,
			guard: async (context) => {
				const gate = gateOnly(context.record);
				const since = Date.parse((from === "quiet" ? gate.quietSince : gate.approvedAt) ?? gate.windowStart);
				return (await sightings(context, since)).length > 0 ? null : "no untokened call arrived";
			},
			data: async (context) => {
				const gate = gateOnly(context.record);
				const found = await sightings(context, Date.parse(gate.quietSince ?? gate.windowStart));
				return { ...gate, blockers: routesOf(found) };
			},
			event: "identity.anonymous.seen",
		});

	return feature<Data>({
		id: ANONYMOUS,
		read: "surface",
		create: creation<Data, z.infer<typeof INPUT>>({
			role: "server",
			input: INPUT,
			key: (input) => (input.kind === "beat" ? keyOfBeat(input) : input.kind === "gate" ? `gate:${input.windowStart}` : `sight:${input.sample}`),
			data: ({ input }) => {
				if (input.kind === "gate") return { ...input, blockers: [] };
				if (input.kind === "beat") return input;
				const { sample: _sample, ...data } = input;
				return data;
			},
		}),
		actions: {
			block: blocked,
			restart: action<Data, unknown>({
				from: ["blocked"],
				to: "observing",
				role: "server",
				input: NO_INPUT,
				guard: async (context) => ((await sightings(context, context.deps.now().getTime() - RESTART_MS)).length === 0 ? null : "untokened calls are still arriving"),
				data: async (context) => {
					const gate = gateOnly(context.record);
					const found = await sightings(context, Date.parse(gate.windowStart));
					const last = [gate.windowStart, ...found.map((row) => row.lastSeenAt)].sort().at(-1) ?? gate.windowStart;
					return { ...gate, windowStart: last };
				},
			}),
			quiet: action<Data, unknown>({
				from: ["observing"],
				to: "quiet",
				role: "server",
				input: NO_INPUT,
				guard: (context) => quietRefusal(context, gateOnly(context.record)),
				data: ({ record, deps }) => ({ ...gateOnly(record), blockers: [], quietSince: deps.now().toISOString() }),
				event: "identity.anonymous.quiet",
			}),
			disturb: regress("quiet"),
			approve: action<Data, unknown>({
				from: ["quiet"],
				to: "approved",
				role: "operator",
				input: NO_INPUT,
				guard: (context) => quietRefusal(context, gateOnly(context.record)),
				data: ({ record, actor, deps }) => ({ ...gateOnly(record), approvedBy: actor.surface, approvedAt: deps.now().toISOString() }),
				event: "identity.anonymous.approved",
			}),
			retire: action<Data, unknown>({
				from: ["approved"],
				to: "retired",
				role: "server",
				input: NO_INPUT,
				guard: ({ deps }) => (deps.config.allowAnonymous ? "anonymous access is still on" : null),
				event: "identity.anonymous.retired",
			}),
			relapse: regress("approved"),
		},
		queries: {
			blockers: query<unknown>({
				role: "surface",
				input: NO_INPUT,
				run: async (context) => {
					const rows = new Map<string, { route: string; claimedSurface: string; calls: number; firstSeenAt: string; lastSeenAt: string }>();
					for (const seen of await sightings(context, context.deps.now().getTime() - QUIET_DAYS * DAY)) {
						const key = `${seen.route}|${seen.claimedSurface}`;
						const row = rows.get(key);
						if (row === undefined) rows.set(key, { route: seen.route, claimedSurface: seen.claimedSurface, calls: seen.calls, firstSeenAt: seen.firstSeenAt, lastSeenAt: seen.lastSeenAt });
						else {
							row.calls += seen.calls;
							if (seen.firstSeenAt < row.firstSeenAt) row.firstSeenAt = seen.firstSeenAt;
							if (seen.lastSeenAt > row.lastSeenAt) row.lastSeenAt = seen.lastSeenAt;
						}
					}
					return { routes: [...rows.values()] };
				},
			}),
		},
		sweep: {
			everySeconds: BEAT_MS / 2000,
			run: async (context) => {
				if (!(await calls.flush(context))) return;
				let live: FeatureRecord<Data> | undefined;
				let retired = false;
				for await (const record of walkRecords<Data>(context, ANONYMOUS, { keyPrefix: "gate:" })) {
					if (record.state === "retired") retired = true;
					else live = record;
				}
				if (live === undefined) {
					if (!retired && context.deps.config.allowAnonymous) await context.features.create(ANONYMOUS, { kind: "gate", windowStart: context.deps.now().toISOString() });
					return;
				}
				const order: Readonly<Record<string, readonly string[]>> = { observing: ["block", "quiet"], blocked: ["restart"], quiet: ["disturb"], approved: ["relapse", "retire"] };
				for (const step of order[live.state] ?? []) if ((await context.features.act(ANONYMOUS, live.key, step)).ok) return;
			},
		},
	});
}
