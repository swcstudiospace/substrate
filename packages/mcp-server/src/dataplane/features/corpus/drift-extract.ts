/** CF-CORPUS-01 durable drift findings and CF-CORPUS-02 scheduled extraction audit and re-extraction. */
import { z } from "zod";
import type { CorpusDriftFinding, CorpusExtractionRepair } from "../../catalogue/corpus.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { Empty, RepoName, Sha256Hex } from "../core/shared.ts";
import { activeRow, hostOf, NO_CORPUS, operatorOnly, Path, short } from "./host.ts";

export const DRIFT = "CF-CORPUS-01";
export const REPAIR = "CF-CORPUS-02";

const Finding = z.strictObject({
	field: z.enum(["checksum", "transition-seq"]),
	expectedPrefix: z.string().max(64),
	actualPrefix: z.string().max(64),
});

export interface DriftData {
	readonly repo: string;
	readonly path: string;
	readonly contentSha256: string;
	readonly findings: readonly Pick<CorpusDriftFinding, "field" | "expectedPrefix" | "actualPrefix">[];
	/** The highest header sequence seen on the path: the baseline that survives a restart. */
	readonly seq: number | null;
	readonly detectedAt: string;
	readonly reason?: string;
	readonly decidedBy?: string;
}

const DriftInput = z.strictObject({
	repo: RepoName,
	path: Path,
	contentSha256: Sha256Hex,
	findings: z.array(Finding).min(1).max(8),
	seq: z.number().int().min(0).nullable(),
});
type DriftInput = z.infer<typeof DriftInput>;

export const driftPrefix = (repo: string, path: string): string => `${short(repo, path)}|`;

const drift = feature<DriftData>({
	id: DRIFT,
	read: "surface",
	create: creation<DriftData, DriftInput>({
		role: "server",
		input: DriftInput,
		key: (input) => `${driftPrefix(input.repo, input.path)}${input.contentSha256}`,
		repo: (input) => input.repo,
		data: ({ input, deps }) => ({ ...input, detectedAt: deps.now().toISOString() }),
		event: "corpus.drift.opened",
	}),
	actions: {
		clear: action<DriftData, Record<string, never>>({
			from: ["open"],
			to: "cleared",
			role: "server",
			input: Empty,
			event: "corpus.drift.cleared",
		}),
		accept: action<DriftData, { reason: string }>({
			from: ["open"],
			to: "accepted",
			role: "operator",
			input: z.strictObject({ reason: z.string().min(1).max(2000) }),
			data: ({ record, input, actor }) => ({ ...record.data, reason: input.reason, decidedBy: actor.surface }),
			event: "corpus.drift.accepted",
		}),
		reopen: action<DriftData, DriftInput>({
			from: ["accepted", "cleared"],
			to: "open",
			role: "server",
			input: DriftInput,
			guard: ({ record, input }) =>
				record.state === "accepted" && input.contentSha256 === record.data.contentSha256 ? "this content was accepted" : null,
			data: ({ record, input, deps }) => ({
				repo: record.data.repo,
				path: record.data.path,
				contentSha256: input.contentSha256,
				findings: input.findings,
				seq: Math.max(record.data.seq ?? 0, input.seq ?? 0),
				detectedAt: deps.now().toISOString(),
			}),
			event: "corpus.drift.opened",
		}),
	},
});

/** The stored sequence baseline of a path, for the ingest to judge a regression against after a restart. */
export async function driftBaseline(context: ServerContext, repo: string, path: string): Promise<number | null> {
	const records = await context.features.list<DriftData>(DRIFT, { keyPrefix: driftPrefix(repo, path) });
	let best: number | null = null;
	for (const record of records) if (record.data.seq !== null && (best === null || record.data.seq > best)) best = record.data.seq;
	return best;
}

export interface RepairData extends Pick<CorpusExtractionRepair, "repo" | "path" | "contentSha256" | "reason" | "attempts" | "maxAttempts"> {
	readonly sentAt?: string;
}

const MAX_ATTEMPTS = 3;
const SLICE = 25;

const RepairInput = z.strictObject({ repo: RepoName, path: Path, contentSha256: Sha256Hex, reason: z.enum(["empty-extraction", "degraded-extraction"]) });
type RepairInput = z.infer<typeof RepairInput>;

/** The record's row, only while it is active at the recorded hash. */
async function rowAt(context: ServerContext, data: RepairData) {
	const host = hostOf(context);
	if (host === null) return null;
	const row = await activeRow(host, data.repo, data.path);
	return row !== null && row.sha256 === data.contentSha256 ? { host, row } : null;
}

const repair = feature<RepairData>({
	id: REPAIR,
	read: "surface",
	create: creation<RepairData, RepairInput>({
		role: "server",
		input: RepairInput,
		key: (input) => `${short(input.repo, input.path)}|${input.contentSha256}`,
		repo: (input) => input.repo,
		data: ({ input }) => ({ ...input, attempts: 0, maxAttempts: MAX_ATTEMPTS }),
		event: "corpus.extraction.quarantined",
	}),
	actions: {
		reextract: action<RepairData, Record<string, never>>({
			from: ["quarantined"],
			to: "reextracting",
			role: "server",
			input: Empty,
			async guard(context) {
				const { data } = context.record;
				if (data.attempts >= data.maxAttempts) return "no attempts remain";
				const at = await rowAt(context, data);
				if (at === null) return "the row is no longer active at the recorded hash";
				if (at.row.yieldState !== "quarantined") return "the row is not quarantined";
				return (await at.host.resend(at.row)) === "sent" ? null : "the document could not be sent again";
			},
			data: ({ record, deps }) => ({ ...record.data, attempts: record.data.attempts + 1, sentAt: deps.now().toISOString() }),
		}),
		verify: action<RepairData, Record<string, never>>({
			from: ["reextracting"],
			to: "verified",
			role: "server",
			input: Empty,
			async guard(context) {
				const at = await rowAt(context, context.record.data);
				return at !== null && at.row.yieldState === "verified" ? null : "the row at the recorded hash is not verified";
			},
			event: "corpus.extraction.verified",
		}),
		requarantine: action<RepairData, Record<string, never>>({
			from: ["reextracting"],
			to: "quarantined",
			role: "server",
			input: Empty,
			async guard(context) {
				const at = await rowAt(context, context.record.data);
				return at !== null && at.row.yieldState === "quarantined" ? null : "the probe did not read a bad extraction";
			},
			event: "corpus.extraction.quarantined",
		}),
		exhaust: action<RepairData, Record<string, never>>({
			from: ["quarantined"],
			to: "exhausted",
			role: "server",
			input: Empty,
			guard: ({ record }) => (record.data.attempts >= record.data.maxAttempts ? null : "attempts remain"),
			event: "corpus.extraction.exhausted",
		}),
		grant: action<RepairData, { attempts: number }>({
			from: ["exhausted"],
			to: "quarantined",
			role: "operator",
			input: z.strictObject({ attempts: z.number().int().min(1).max(10) }),
			guard: ({ actor }) => operatorOnly(actor),
			data: ({ record, input }) => ({ ...record.data, maxAttempts: record.data.attempts + input.attempts }),
		}),
		regress: action<RepairData, { reason: RepairInput["reason"] }>({
			from: ["verified"],
			to: "quarantined",
			role: "server",
			input: z.strictObject({ reason: z.enum(["empty-extraction", "degraded-extraction"]) }),
			async guard(context) {
				const at = await rowAt(context, context.record.data);
				return at !== null && at.row.yieldState === "quarantined" ? null : "the same hash is not quarantined";
			},
			data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
			event: "corpus.extraction.quarantined",
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			const host = hostOf(context);
			if (host === null) throw new Error(NO_CORPUS);
			// One probe writes the row's verdict and audit time, so the audit time is the cursor: an unanswered probe moves nothing.
			for (const row of await host.auditSlice(SLICE)) {
				const verdict = await host.probe(row);
				if (verdict.state === "unknown") break;
				const current = await activeRow(host, row.repo, row.path);
				if (current?.sha256 !== row.sha256) continue;
				await host.store.markYield({ repo: row.repo, path: row.path, yieldState: verdict.state, yieldReason: verdict.state === "quarantined" ? verdict.reason : null });
				if (verdict.state !== "quarantined") continue;
				const key = `${short(row.repo, row.path)}|${row.sha256}`;
				const known = await context.features.get<RepairData>(REPAIR, key);
				if (known === null) await context.features.create(REPAIR, { repo: row.repo, path: row.path, contentSha256: row.sha256, reason: verdict.reason });
				else if (known.state === "verified") await context.features.act(REPAIR, key, "regress", { reason: verdict.reason });
			}
			for await (const record of walkRecords<RepairData>(context, REPAIR, { state: ["reextracting", "quarantined"] })) {
				const at = await rowAt(context, record.data);
				if (at === null) continue;
				if (record.state === "quarantined") {
					await context.features.act(REPAIR, record.key, record.data.attempts >= record.data.maxAttempts ? "exhaust" : "reextract", {});
					continue;
				}
				// Only a probe after the re-send sets the row to verified, so one already recorded stands.
				if (at.row.yieldState === "verified") {
					await context.features.act(REPAIR, record.key, "verify", {});
					continue;
				}
				const verdict = await host.probe(at.row);
				if (verdict.state === "unknown") continue;
				// The row may have changed while the probe ran: the old record must not judge the new content.
				const current = await activeRow(host, at.row.repo, at.row.path);
				if (current?.sha256 !== record.data.contentSha256) continue;
				await host.store.markYield({ repo: at.row.repo, path: at.row.path, yieldState: verdict.state, yieldReason: verdict.state === "quarantined" ? verdict.reason : null });
				await context.features.act(REPAIR, record.key, verdict.state === "verified" ? "verify" : "requarantine", {});
			}
		},
	},
});

export const driftExtractModules: readonly FeatureModule[] = [drift, repair];
