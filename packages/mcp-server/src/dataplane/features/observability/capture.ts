/** CF-OBSERVABILITY-05: capture completeness. What a harness says it did, against the receipts the ledger holds. */
import { z } from "zod";
import type { ObsCaptureGap, ObsDropRecord } from "../../catalogue/observability.ts";
import { parseToolCallCapture, TOOL_RECEIPT_ACTION } from "../../contracts.ts";
import { action, creation, feature, query, walkRecords, type ActionContext, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { HISTORY_MAX, ID, LEDGER_DOWN, LEDGER_PAGE, NO_INPUT, actionOf, foreignSession, numeric, readAll, readLedger, recordKey } from "./shared.ts";

const CAPTURE = "CF-OBSERVABILITY-05";
const IDLE_MS = 15 * 60 * 1000;
/** A receipt ledgered this long after its call started was buffered on the host. */
const OFFLINE_MS = 10 * 60 * 1000;
const MAX_PAGES = 100;

export interface CaptureData {
	readonly sessionId: string;
	readonly watermark: number;
	/** Absent when the harness keeps no counter: the session is then unverifiable. */
	readonly harnessCalls?: number;
	readonly lastSeq?: number;
	readonly receipts: number;
	readonly missing: number;
	readonly gaps: readonly ObsCaptureGap[];
}

const captureCreate = z.object({
	sessionId: ID,
	watermark: z.number().int().min(0),
	harnessCalls: z.number().int().min(0).max(1_000_000).optional(),
	lastSeq: z.number().int().min(0).max(1_000_000).optional(),
});

interface Receipt {
	readonly seq: number | null;
	readonly lateMs: number;
}

interface Row {
	readonly action: string | undefined;
	readonly payload: Record<string, unknown>;
	readonly ts: string;
}

/** Every tool call event of the session, paging past one ledger read; null when it cannot be read whole. */
async function toolRows(deps: FeatureDeps, sessionId: string): Promise<Row[] | null> {
	const first = await readLedger(deps, { session_id: sessionId, kind: "tool.call" });
	if (first === null) return null;
	if (first.length < LEDGER_PAGE) return first.map((event) => ({ action: actionOf(event), payload: event.payload, ts: event.ts }));
	const rows: Row[] = [];
	let after: string | undefined;
	for (let page = 0; page < MAX_PAGES; page++) {
		const reply = await deps.substrate.queryEvents({ session_id: sessionId, kind: "tool.call", order: "asc", limit: LEDGER_PAGE, include_payload: true, ...(after === undefined ? {} : { after }) });
		if (reply.error !== undefined) return null;
		for (const event of reply.events) {
			const payload = event.payload ?? {};
			rows.push({ action: typeof payload["action"] === "string" ? payload["action"] : undefined, payload, ts: event.ts });
		}
		if (!reply.truncated || reply.next_cursor === undefined) return rows;
		after = reply.next_cursor;
	}
	return null;
}

async function receiptsOf(deps: FeatureDeps, sessionId: string): Promise<Receipt[] | null> {
	const rows = await toolRows(deps, sessionId);
	if (rows === null) return null;
	const calls = new Map<string, Receipt>();
	for (const row of rows) {
		if (row.action !== TOOL_RECEIPT_ACTION) continue;
		const parsed = parseToolCallCapture(row.payload);
		if (!parsed.ok) continue;
		const seq = numeric(row.payload, "call_seq") ?? null;
		calls.set(parsed.value.call_id, { seq, lateMs: Date.parse(row.ts) - Date.parse(parsed.value.started_at) });
	}
	return [...calls.values()];
}

/** Sequence ranges from 1 to `last` that no receipt carries. */
export function missingRanges(present: ReadonlySet<number>, last: number): Array<{ fromSeq: number; toSeq: number }> {
	const ranges: Array<{ fromSeq: number; toSeq: number }> = [];
	let open: { fromSeq: number; toSeq: number } | null = null;
	for (let seq = 1; seq <= last; seq++) {
		if (present.has(seq)) {
			open = null;
		} else if (open === null) {
			open = { fromSeq: seq, toSeq: seq };
			ranges.push(open);
		} else {
			open.toSeq = seq;
		}
	}
	return ranges;
}

async function causeOf(context: ServerContext, sessionId: string, receipts: readonly Receipt[]): Promise<ObsCaptureGap["cause"]> {
	const times = ((await readAll(context.deps, { session_id: sessionId }, HISTORY_MAX))?.events ?? []).map((event) => Date.parse(event.ts));
	// Newest first: the ends of the session.
	const to = times[0];
	const from = times.at(-1);
	if (from !== undefined && to !== undefined) {
		for await (const { data } of walkRecords<ObsDropRecord & { readonly windowSeconds: number }>(context, "CF-OBSERVABILITY-06", { keyPrefix: "tool-receipts:" })) {
			if (Date.parse(data.window) <= to && Date.parse(data.window) + data.windowSeconds * 1000 >= from) return "queue_drop";
		}
	}
	if (receipts.length === 0) return "hook_missing";
	return receipts.some((receipt) => receipt.lateMs > OFFLINE_MS) ? "offline" : "unknown";
}

interface Reconciliation {
	readonly receipts: number;
	readonly missing: number;
	readonly gaps: readonly ObsCaptureGap[];
}

/** A string is why nothing can be concluded. */
async function reconcile(context: ServerContext, data: CaptureData): Promise<Reconciliation | string> {
	if (data.harnessCalls === undefined && data.lastSeq === undefined) return "unverifiable: the harness sent no call counter";
	const receipts = await receiptsOf(context.deps, data.sessionId);
	if (receipts === null) return LEDGER_DOWN;
	const present = new Set(receipts.flatMap((receipt) => receipt.seq ?? []));
	const last = data.lastSeq ?? (present.size > 0 ? (data.harnessCalls ?? 0) : 0);
	const ranges = missingRanges(present, present.size === receipts.length ? last : 0);
	const short = Math.max(0, (data.harnessCalls ?? 0) - receipts.length);
	const unlisted = ranges.reduce((sum, range) => sum + range.toSeq - range.fromSeq + 1, 0);
	const missing = Math.max(short, unlisted);
	if (missing === 0) return { receipts: receipts.length, missing, gaps: [] };
	const cause = await causeOf(context, data.sessionId, receipts);
	// Receipts that carry no position leave only the count: the range is the tail the count is short by.
	const listed = ranges.length > 0 ? ranges : [{ fromSeq: receipts.length + 1, toSeq: receipts.length + missing }];
	return { receipts: receipts.length, missing, gaps: listed.slice(0, 100).map((range) => ({ sessionId: data.sessionId, ...range, cause })) };
}

type Context = ActionContext<CaptureData, unknown>;

const settled = async (context: Context): Promise<string | null> => {
	const result = await reconcile(context, context.record.data);
	if (typeof result === "string") return result;
	return result.missing === 0 ? null : `${result.missing} calls have no receipt`;
};

const reconciled = async (context: Context): Promise<CaptureData> => {
	const result = await reconcile(context, context.record.data);
	return typeof result === "string" ? context.record.data : { ...context.record.data, ...result };
};

const captureModule = feature<CaptureData>({
	id: CAPTURE,
	create: creation({
		role: "surface",
		input: captureCreate,
		key: (input) => recordKey(input.sessionId, input.watermark),
		guard: ({ deps, actor, input }) => foreignSession(deps, actor, input.sessionId),
		data: ({ input }) => ({
			sessionId: input.sessionId,
			watermark: input.watermark,
			receipts: 0,
			missing: 0,
			gaps: [],
			...(input.harnessCalls === undefined ? {} : { harnessCalls: input.harnessCalls }),
			...(input.lastSeq === undefined ? {} : { lastSeq: input.lastSeq }),
		}),
	}),
	actions: {
		reconcile: action({
			from: ["open"],
			to: "reconciling",
			role: "owner",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const events = await readLedger(context.deps, { session_id: context.record.data.sessionId });
				if (events === null) return LEDGER_DOWN;
				if (events.some((event) => event.kind === "session.end")) return null;
				const last = events.length > 0 ? Math.max(...events.map((event) => Date.parse(event.ts))) : Date.parse(context.record.createdAt);
				return context.deps.now().getTime() - last >= IDLE_MS ? null : "the session is still active";
			},
		}),
		complete: action({ from: ["reconciling"], to: "complete", role: "owner", input: NO_INPUT, guard: settled, data: reconciled }),
		gap: action({
			from: ["reconciling"],
			to: "gapped",
			role: "owner",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const result = await reconcile(context, context.record.data);
				if (typeof result === "string") return result;
				return result.missing > 0 ? null : "no sequence range is missing";
			},
			data: reconciled,
			event: "alert.capture.gap",
		}),
		close: action({ from: ["gapped"], to: "complete", role: "owner", input: NO_INPUT, guard: settled, data: reconciled }),
	},
	queries: {
		report: query({
			role: "surface",
			input: z.object({ key: z.string().min(1).max(256) }),
			run: async (context) => {
				const record = await context.features.get<CaptureData>(CAPTURE, context.input.key);
				if (record === null) return { status: "unknown" };
				const verifiable = record.data.harnessCalls !== undefined || record.data.lastSeq !== undefined;
				return { status: verifiable ? record.state : "unverifiable", receipts: record.data.receipts, missing: record.data.missing, gaps: record.data.gaps };
			},
		}),
	},
	observe: {
		wants: (event) => event.kind === "session.end" && event.session_id !== null,
		handle: async (event, context) => {
			const sessionId = event.session_id ?? "";
			for (const record of await context.features.list<CaptureData>(CAPTURE, { state: "open", keyPrefix: `${sessionId}:` })) {
				await advance(context, record.key);
			}
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for (const record of await context.features.list(CAPTURE, { state: ["open", "reconciling", "gapped"], limit: 100 })) await advance(context, record.key);
		},
	},
});

/** Moves one audit as far as the ledger allows. */
async function advance(context: ServerContext, key: string): Promise<void> {
	await context.features.act(CAPTURE, key, "reconcile");
	const closed = await context.features.act(CAPTURE, key, "close");
	if (closed.ok) return;
	if (!(await context.features.act(CAPTURE, key, "complete")).ok) await context.features.act(CAPTURE, key, "gap");
}

export const CAPTURE_MODULES: readonly FeatureModule[] = [captureModule];
