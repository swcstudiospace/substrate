/** CF-OPERATIONS-16 disk reclaim work orders: proposed from a measurement, approved by an operator, run by the host, rechecked. */
import { z } from "zod";
import type { DiskReclaimOrder } from "../../catalogue/operations.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { DiskReport, Empty, F, hostJob, iso, latestReport, Name, REPORT } from "./shared.ts";

export const APPROVAL_SECONDS = 86_400;

export interface ReclaimResult {
	readonly target: string;
	readonly outcome: "removed" | "skipped";
	readonly reason?: string | undefined;
}

export interface OrderData extends DiskReclaimOrder {
	readonly reportEventId: string;
	readonly approvalExpiresAt: string | null;
	readonly executedAt: string | null;
	readonly results: readonly ReclaimResult[];
}

const latestMeasure = (context: ServerContext, host: string) => latestReport(context.deps, REPORT.disk, DiskReport, (report) => report.host === host);

const OrderInput = z.strictObject({ host: Name, reportEventId: Name });
type OrderInput = z.infer<typeof OrderInput>;
const ResultsInput = z.strictObject({
	results: z.array(z.strictObject({ target: z.string().min(1).max(256), outcome: z.enum(["removed", "skipped"]), reason: z.string().max(400).optional() })).max(64),
});
type ResultsInput = z.infer<typeof ResultsInput>;

const OPEN = ["proposed", "approved", "executed"] as const;

async function shortage(context: ServerContext, input: OrderInput) {
	const found = await latestMeasure(context, input.host);
	return found !== null && found.event.id === input.reportEventId && found.report.freeBytes < found.report.floorBytes ? found.report : null;
}

/** The first measurement taken after the steps ran. */
async function afterExecution(context: ServerContext, data: OrderData) {
	const found = await latestMeasure(context, data.host);
	return found !== null && data.executedAt !== null && found.event.ts > data.executedAt ? found.report : null;
}

const recheck = (to: "verified" | "ineffective") =>
	action<OrderData, Empty>({
		from: ["executed"],
		to,
		role: "server",
		input: Empty,
		event: `operations.disk.${to}`,
		async guard(context) {
			const measured = await afterExecution(context, context.record.data);
			if (measured === null) return "the host has not measured free space since execution";
			return measured.freeBytes > context.record.data.floorBytes === (to === "verified") ? null : `the measurement does not show the order ${to}`;
		},
		async data(context) {
			return { ...context.record.data, freeBytesAfter: (await afterExecution(context, context.record.data))?.freeBytes ?? null };
		},
	});

async function followOrder(context: ServerContext, record: FeatureRecord<OrderData>): Promise<void> {
	if (record.state === "executed") {
		if (!(await context.features.act(F.disk, record.key, "verify", {})).ok) await context.features.act(F.disk, record.key, "ineffective", {});
	} else await context.features.act(F.disk, record.key, "reject", {});
}

const order = feature<OrderData>({
	id: F.disk,
	read: "surface",
	create: creation<OrderData, OrderInput>({
		role: "server",
		input: OrderInput,
		key: (input) => `${input.host}|${input.reportEventId}`,
		/** One open order per host, however many reports see the same shortage. */
		lock: ({ input }) => `operations-disk|${input.host}`,
		async guard(context) {
			if ((await shortage(context, context.input)) === null) return "the latest measurement does not show free space below the floor";
			const open = await context.features.list(F.disk, { keyPrefix: `${context.input.host}|`, state: OPEN, limit: 1 });
			return open.length === 0 ? null : "an order for this host is already open";
		},
		async data(context) {
			const measured = await shortage(context, context.input);
			if (measured === null) throw new Error("the measurement cannot be read");
			return {
				...context.input,
				freeBytesBefore: measured.freeBytes,
				freeBytesAfter: null,
				floorBytes: measured.floorBytes,
				steps: measured.steps,
				approvedBy: null,
				approvalExpiresAt: null,
				executedAt: null,
				results: [],
			};
		},
		event: "operations.disk.proposed",
	}),
	actions: {
		approve: action<OrderData, Empty>({
			from: ["proposed"],
			to: "approved",
			role: "operator",
			input: Empty,
			event: "operations.disk.approved",
			guard: ({ actor }) => (actor.isServer ? "only an operator approves" : null),
			data: (context) => ({ ...context.record.data, approvedBy: context.actor.surface, approvalExpiresAt: iso(context, APPROVAL_SECONDS) }),
		}),
		reject: action<OrderData, Empty>({
			from: ["proposed", "approved"],
			to: "rejected",
			role: "operator",
			input: Empty,
			async guard(context) {
				const { data, state } = context.record;
				if (state === "approved") return data.approvalExpiresAt !== null && iso(context) >= data.approvalExpiresAt ? null : "the approval has not expired";
				if (!context.actor.isServer) return null;
				const measured = (await latestMeasure(context, data.host))?.report;
				return measured !== undefined && measured.freeBytes > data.floorBytes ? null : "free space is still below the floor";
			},
		}),
		execute: action<OrderData, ResultsInput>({
			from: ["approved"],
			to: "executed",
			role: "surface",
			input: ResultsInput,
			event: "operations.disk.executed",
			guard(context) {
				const { data } = context.record;
				if (!hostJob(context.actor)) return "only the host reports execution";
				if (data.approvalExpiresAt === null || iso(context) >= data.approvalExpiresAt) return "the approval has expired";
				const approved = new Set(data.steps.map((step) => step.target));
				const reported = new Set(context.input.results.map((result) => result.target));
				if ([...reported].some((target) => !approved.has(target))) return "a reported target was never approved";
				return reported.size === approved.size ? null : "not every approved target is reported removed or skipped";
			},
			data: (context) => ({ ...context.record.data, results: context.input.results, executedAt: iso(context) }),
		}),
		verify: recheck("verified"),
		ineffective: recheck("ineffective"),
	},
	observe: {
		wants: (event) => event.payload["action"] === REPORT.disk,
		async handle(event, context) {
			const parsed = DiskReport.safeParse(event.payload);
			if (!parsed.success) return;
			const { host } = parsed.data;
			for (const record of await context.features.list<OrderData>(F.disk, { keyPrefix: `${host}|`, state: OPEN })) await followOrder(context, record);
			if (parsed.data.freeBytes < parsed.data.floorBytes) await context.features.create(F.disk, { host, reportEventId: event.id });
		},
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for await (const record of walkRecords<OrderData>(context, F.disk, { state: OPEN })) await followOrder(context, record);
		},
	},
});

export const diskModules: readonly FeatureModule[] = [order];
