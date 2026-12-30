import { z } from "zod";
import { action, creation, feature, query, walkRecords } from "../../engine/types.ts";
import { activeConfinement } from "./policy-epochs.ts";
import { isoIn, keyOf, passed, sessionIdSchema, sweepDue, textSchema } from "./shared.ts";

export interface EgressTicketData {
	readonly sessionId: string;
	readonly host: string;
	readonly port: number;
	readonly purpose: string;
	readonly decideBy: string;
	readonly until: string | null;
	readonly by: string | null;
}

const ID = "CF-REALM-04";
const hostSchema = z.string().regex(/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/);
const portSchema = z.number().int().min(1).max(65_535);

/** A ceiling entry is a host, or `*.suffix` for its subdomains. */
function covers(pattern: string, host: string): boolean {
	return pattern.startsWith("*.") ? host.endsWith(pattern.slice(1)) : pattern === host;
}

export const egressTickets = feature<EgressTicketData>({
	id: ID,
	// An approver decides on the host and purpose, so must read them.
	read: "surface",
	create: creation({
		role: "surface",
		input: z.strictObject({
			sessionId: sessionIdSchema,
			host: hostSchema,
			port: portSchema,
			purpose: textSchema,
			ordinal: z.number().int().min(1),
			decideSeconds: z.number().int().min(1).max(86_400).default(900),
		}),
		key: (input) => keyOf(input.sessionId, input.host, input.port, input.ordinal),
		data: ({ input, deps }) => ({
			sessionId: input.sessionId,
			host: input.host,
			port: input.port,
			purpose: input.purpose,
			decideBy: isoIn(deps.now(), input.decideSeconds),
			until: null,
			by: null,
		}),
		event: "realm.egress.requested",
	}),
	actions: {
		grant: action<EgressTicketData, { seconds: number }>({
			from: ["requested"],
			to: "granted",
			role: "peer",
			input: z.strictObject({ seconds: z.number().int().min(1).max(86_400) }),
			guard: async (context) => {
				const { record, input, deps } = context;
				if (passed(record.data.decideBy, deps.now())) return "the request has expired";
				const ceiling = (await activeConfinement(context))?.egressCeiling;
				if (ceiling === undefined) return "no active policy epoch declares an egress ceiling";
				if (!ceiling.hosts.some((pattern) => covers(pattern, record.data.host))) return `${record.data.host} is above the policy ceiling`;
				return input.seconds > ceiling.maxSeconds ? `the policy allows at most ${String(ceiling.maxSeconds)} seconds` : null;
			},
			data: ({ record, input, actor, deps }) => ({ ...record.data, until: isoIn(deps.now(), input.seconds), by: actor.surface }),
			event: "realm.egress.granted",
		}),
		deny: action<EgressTicketData, Record<string, never>>({
			from: ["requested"],
			to: "denied",
			role: "peer",
			input: z.strictObject({}),
			data: ({ record, actor }) => ({ ...record.data, by: actor.surface }),
		}),
		revoke: action<EgressTicketData, Record<string, never>>({
			from: ["granted"],
			to: "revoked",
			role: "peer",
			input: z.strictObject({}),
			guard: ({ record, actor }) => (actor.isOperator || actor.surface === record.data.by ? null : "only the approver or an operator withdraws a grant"),
			data: ({ record, actor }) => ({ ...record.data, by: actor.surface }),
		}),
		expire: action<EgressTicketData, Record<string, never>>({
			from: ["requested", "granted"],
			to: "expired",
			role: "server",
			input: z.strictObject({}),
			guard: ({ record, deps }) => (passed(record.data.until ?? record.data.decideBy, deps.now()) ? null : "the deadline has not passed"),
		}),
	},
	queries: {
		/**
		 * The grants in force for a session, and which of the connections it names must be cut. A daemon rebuilds its
		 * rules from this: an expired grant is absent whether or not the sweep has run.
		 */
		enforce: query<{ sessionId: string; connections: { host: string; port: number }[] }>({
			role: "surface",
			input: z.strictObject({
				sessionId: sessionIdSchema,
				connections: z.array(z.strictObject({ host: hostSchema, port: portSchema })).max(1024).default([]),
			}),
			run: async (context) => {
				const { input, deps } = context;
				const now = deps.now();
				const records = await Array.fromAsync(walkRecords<EgressTicketData>(context, ID, { keyPrefix: `${input.sessionId}:` }));
				const live = records.filter((r) => r.state === "granted" && r.data.sessionId === input.sessionId && r.data.until !== null && !passed(r.data.until, now));
				const allows = live.map((r) => ({ host: r.data.host, port: r.data.port, until: r.data.until, key: r.key }));
				// Only destinations a ticket once opened are cut here; the daemon's static allow list is its own.
				const cut = input.connections.filter(
					(c) =>
						!allows.some((a) => a.host === c.host && a.port === c.port) &&
						records.some((r) => r.data.host === c.host && r.data.port === c.port && (r.state === "revoked" || r.state === "expired" || r.state === "granted")),
				);
				return { allows, cut };
			},
		}),
	},
	sweep: {
		everySeconds: 10,
		run: (context) => sweepDue<EgressTicketData>(context, ID, ["requested", "granted"], "expire", (data, now) => passed(data.until ?? data.decideBy, now)),
	},
});
