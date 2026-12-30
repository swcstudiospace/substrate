/**
 * CF-THREADS-11: who was invited to each thread. Only a `pending` record is invited, so a person removed in Delta is not invited to that
 * thread again. `room` is the Delta thread id. Delta offers no member list, so nothing here observes a removal: `drift` waits for one.
 */
import { z } from "zod";
import type { RoomMembership } from "../../../catalogue/threads.ts";
import { action, creation, feature, walkRecords } from "../../../engine/types.ts";
import { emptySchema, idSchema } from "./shared.ts";

export const MEMBERSHIP = "CF-THREADS-11";

export function membershipKey(room: string, invitee: string): string {
	return `${room}|${invitee}`;
}

export type MembershipData = RoomMembership;

export const membershipModule = feature<MembershipData>({
	id: MEMBERSHIP,
	create: creation({
		role: "server",
		input: z.object({ room: idSchema, invitee: z.string().min(3).max(320) }),
		key: (input) => membershipKey(input.room, input.invitee),
		guard: ({ input, deps }) => (deps.config.deltaRooms.invitees.includes(input.invitee) ? null : "not in the configured invitee list"),
		data: ({ input }): MembershipData => ({ room: input.room, invitee: input.invitee, desired: "member", observed: "unknown", changedBy: "config" }),
	}),
	actions: {
		join: action<MembershipData, { status: "invited" | "already_member" }>({
			from: ["pending"],
			to: "in-sync",
			role: "server",
			input: z.object({ status: z.enum(["invited", "already_member"]) }),
			data: ({ record }) => ({ ...record.data, observed: "member" }),
			event: "room.member.changed",
		}),
		drift: action<MembershipData, { members: string[] }>({
			from: ["in-sync"],
			to: "drifted",
			role: "server",
			input: z.object({ members: z.array(z.string().max(320)).max(1000) }),
			guard: ({ record, input }) => (input.members.includes(record.data.invitee) ? "Delta still shows the person" : null),
			data: ({ record }) => ({ ...record.data, observed: "removed" }),
			event: "room.member.changed",
		}),
		confirm: action<MembershipData, Record<string, never>>({
			from: ["drifted"],
			to: "removed",
			role: "operator",
			input: emptySchema,
			data: ({ record, actor }) => ({ ...record.data, desired: "removed", changedBy: actor.surface }),
			event: "room.member.changed",
		}),
		restore: action<MembershipData, Record<string, never>>({
			from: ["drifted"],
			to: "pending",
			role: "operator",
			input: emptySchema,
			data: ({ record, actor }) => ({ ...record.data, desired: "member", observed: "unknown", changedBy: actor.surface }),
			event: "room.member.changed",
		}),
		drop: action<MembershipData, Record<string, never>>({
			from: ["in-sync"],
			to: "removed",
			role: "server",
			input: emptySchema,
			guard: ({ record, deps }) => (deps.config.deltaRooms.invitees.includes(record.data.invitee) ? "the configuration still invites the person" : null),
			data: ({ record }) => ({ ...record.data, desired: "removed", changedBy: "config" }),
			event: "room.member.changed",
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			const { features, deps } = context;
			for await (const record of walkRecords<MembershipData>(context, MEMBERSHIP, { state: "in-sync" })) {
				if (!deps.config.deltaRooms.invitees.includes(record.data.invitee)) await features.act(MEMBERSHIP, record.key, "drop");
			}
		},
	},
});
