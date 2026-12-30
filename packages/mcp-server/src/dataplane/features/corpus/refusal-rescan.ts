/** CF-CORPUS-04 refused document register and CF-CORPUS-05 retroactive secret rescan of indexed documents. */
import { z } from "zod";
import { findingRules as serverFindingRules } from "../../../docs-ingest.ts";
import { REDACTION_RULES, SKILL_RULE_NAMES } from "../../../redact.ts";
import type { CorpusRefusedDocument, CorpusRescanMatch } from "../../catalogue/corpus.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { Empty, RepoName, Sha256Hex, sha256Sync } from "../core/shared.ts";
import { RULE } from "../identity/runtime-rules.ts";
import { activeRow, hostOf, NO_CORPUS, Note, operatorOnly, Path, Rules, short } from "./host.ts";

export const REFUSAL = "CF-CORPUS-04";
export const RESCAN = "CF-CORPUS-05";

export interface RefusalData extends Pick<CorpusRefusedDocument, "repo" | "path" | "contentSha256" | "reason" | "rules" | "servedSha256" | "seen"> {
	readonly ruling?: "withdraw-served" | "keep-served";
	readonly decidedBy?: string;
	readonly note?: string;
}

const RefusalInput = z.strictObject({
	repo: RepoName,
	path: Path,
	contentSha256: Sha256Hex,
	reason: z.string().min(1).max(128),
	rules: Rules.default([]),
});
type RefusalInput = z.infer<typeof RefusalInput>;

export const refusalPrefix = (repo: string, path: string): string => `${short(repo, path)}|`;

async function servedSha(context: ServerContext, repo: string, path: string): Promise<string | null> {
	const host = hostOf(context);
	if (host === null) return null;
	return (await activeRow(host, repo, path))?.sha256 ?? null;
}

const Ruling = z.strictObject({ note: Note.default("") });

const refusal = feature<RefusalData>({
	id: REFUSAL,
	read: "surface",
	create: creation<RefusalData, RefusalInput>({
		role: "server",
		input: RefusalInput,
		key: (input) => `${refusalPrefix(input.repo, input.path)}${input.contentSha256}`,
		repo: (input) => input.repo,
		data: async (context) => ({ ...context.input, servedSha256: await servedSha(context, context.input.repo, context.input.path), seen: 1 }),
		event: "corpus.refusal.opened",
	}),
	actions: {
		withdraw: action<RefusalData, z.infer<typeof Ruling>>({
			from: ["refused"],
			to: "withdrawn",
			role: "operator",
			input: Ruling,
			async guard(context) {
				if (operatorOnly(context.actor) !== null) return operatorOnly(context.actor);
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				const { repo, path, servedSha256 } = context.record.data;
				if (servedSha256 === null) return "no version of this document is served";
				const outcome = await host.tombstone(repo, path, servedSha256);
				if (outcome === "changed") return "the served version changed; the newer version stays";
				return outcome === "failed" ? "the served document could not be removed from the plane; try again" : null;
			},
			data: ({ record, input, actor }) => ({ ...record.data, ruling: "withdraw-served", decidedBy: actor.surface, note: input.note, servedSha256: null }),
			event: "corpus.refusal.withdrawn",
		}),
		keep: action<RefusalData, z.infer<typeof Ruling>>({
			from: ["refused"],
			to: "kept",
			role: "operator",
			input: Ruling,
			guard: ({ actor }) => operatorOnly(actor),
			data: ({ record, input, actor }) => ({ ...record.data, ruling: "keep-served", decidedBy: actor.surface, note: input.note }),
		}),
		resolve: action<RefusalData, Record<string, never>>({
			from: ["refused", "withdrawn", "kept"],
			to: "resolved",
			role: "server",
			input: Empty,
			async guard(context) {
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				const { repo, path, servedSha256 } = context.record.data;
				const row = await host.store.rowFor(repo, path);
				if (context.record.state === "withdrawn") return row?.state === "active" ? null : "the manifest has not recorded the path again";
				if (row === null) return servedSha256 === null ? "the manifest has not recorded the path" : null;
				if (row.state !== "active") return servedSha256 === null ? "the manifest has not recorded the path" : null;
				return row.sha256 !== servedSha256 ? null : "the manifest still serves the same version";
			},
			event: "corpus.refusal.resolved",
		}),
		reopen: action<RefusalData, RefusalInput>({
			from: ["kept", "resolved"],
			to: "refused",
			role: "server",
			input: RefusalInput,
			guard: ({ record, input }) =>
				record.state === "kept" && input.contentSha256 === record.data.contentSha256 ? "the older served version was kept for this content" : null,
			data: async (context) => ({
				...context.input,
				servedSha256: await servedSha(context, context.input.repo, context.input.path),
				seen: context.record.data.seen + 1,
			}),
			event: "corpus.refusal.opened",
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for await (const record of walkRecords<RefusalData>(context, REFUSAL, { state: ["refused", "withdrawn", "kept"] })) await context.features.act(REFUSAL, record.key, "resolve", {});
		},
	},
});

/** Records one refusal of the ingest, reopening the path's earlier record when there is one. */
export async function recordRefusal(context: ServerContext, input: RefusalInput): Promise<void> {
	const [known] = await context.features.list<RefusalData>(REFUSAL, { keyPrefix: refusalPrefix(input.repo, input.path), limit: 1 });
	if (known === undefined) await context.features.create(REFUSAL, input);
	else if (known.state === "kept" || known.state === "resolved") await context.features.act(REFUSAL, known.key, "reopen", input);
}

export interface RescanData {
	readonly rulesetDigest: string;
	readonly pass: number;
	readonly cursor: string;
	readonly scanned: number;
	readonly unreadable: number;
	readonly matched: number;
	/** At most {@link MAX_MATCHES}; rule names and paths only. */
	readonly matches: readonly (CorpusRescanMatch & { readonly sha256: string })[];
}

const MAX_MATCHES = 1000;
/** Matches are listed up to this serialized size, under the engine's record cap. */
const MAX_MATCH_BYTES = 200_000;
const ROWS = 100_000;

export interface Ruleset {
	readonly findingRules: (text: string) => string[];
	readonly digest: () => string;
}

export const serverRuleset: Ruleset = {
	findingRules: serverFindingRules,
	digest: () => sha256Sync(JSON.stringify([REDACTION_RULES.map((rule) => [rule.name, rule.pattern.source, rule.pattern.flags]), SKILL_RULE_NAMES])),
};

const Match = z.strictObject({ documentId: z.string().max(200), repo: RepoName, path: Path, sha256: Sha256Hex, rules: Rules });
const Result = z.strictObject({
	rulesetDigest: Sha256Hex,
	cursor: z.string().max(700),
	scanned: z.number().int().min(0),
	unreadable: z.number().int().min(0),
	matched: z.number().int().min(0),
	matches: z.array(Match).max(MAX_MATCHES),
});
type Result = z.infer<typeof Result>;

function rescanModule(ruleset: Ruleset): FeatureModule {
	const RescanInput = z.strictObject({ pass: z.number().int().min(0).max(1000).default(0) });
	type RescanInput = z.infer<typeof RescanInput>;

	/** What the last pass of this process read, so unreadable documents are reported while the rescan cannot finish. */
	let last: Pick<Result, "rulesetDigest" | "scanned" | "unreadable" | "matched"> | null = null;

	/** The active CF-IDENTITY-15 rules, which `redact` applies beside the built-ins: they are part of the ruleset. */
	let runtime = "";
	const current = (): string => (runtime === "" ? ruleset.digest() : sha256Sync(`${ruleset.digest()}\n${runtime}`));
	const refresh = async (context: ServerContext): Promise<void> => {
		const rules: string[] = [];
		for await (const record of walkRecords<{ pattern: string; replacement: string }>(context, RULE, { state: "active" })) rules.push(`${record.data.pattern}\n${record.data.replacement}`);
		runtime = rules.sort().join("\n");
	};

	async function scan(context: ServerContext, digest: string): Promise<Result | "changed" | null> {
		const host = hostOf(context);
		if (host === null) return null;
		const { rows, truncated } = await host.store.activeRows(ROWS);
		let scanned = 0;
		let unreadable = truncated ? 1 : 0;
		let matched = 0;
		let cursor = "";
		let bytes = 0;
		const matches: Result["matches"] = [];
		for (const row of rows) {
			if (row.documentId === null) continue;
			if ((scanned + unreadable) % 100 === 0) {
				await refresh(context);
				if (current() !== digest) return "changed";
			}
			cursor = `${row.repo}:${row.path}`;
			const text = await host.storedText(row);
			if (text === null) {
				unreadable += 1;
				continue;
			}
			scanned += 1;
			const rules = ruleset.findingRules(text);
			if (rules.length === 0) continue;
			matched += 1;
			if (matches.length >= MAX_MATCHES || bytes >= MAX_MATCH_BYTES) continue;
			const match = { documentId: row.documentId, repo: row.repo, path: row.path, sha256: row.sha256, rules };
			bytes += Buffer.byteLength(JSON.stringify(match));
			if (bytes <= MAX_MATCH_BYTES) matches.push(match);
		}
		last = { rulesetDigest: digest, scanned, unreadable, matched };
		return { rulesetDigest: digest, cursor, scanned, unreadable, matched, matches };
	}

	const finish = (to: "clean" | "findings", event: string | undefined) =>
		action<RescanData, Result>({
			from: ["scanning"],
			to,
			role: "server",
			input: Result,
			guard: async (context) => {
				const { record, input } = context;
				await refresh(context);
				if (input.rulesetDigest !== record.data.rulesetDigest || current() !== record.data.rulesetDigest) return "the ruleset changed during the scan";
				if (to === "clean") return input.matched === 0 && input.unreadable === 0 ? null : "unreadable or matching documents remain";
				return input.matched > 0 ? null : "no document matched";
			},
			data: ({ record, input }) => ({ ...record.data, ...input }),
			...(event === undefined ? {} : { event }),
		});

	return feature<RescanData>({
		id: RESCAN,
		// Matches name repositories, paths and the secret rules they hit.
		read: (actor) => actor.isOperator,
		create: creation<RescanData, RescanInput>({
			role: "operator",
			input: RescanInput,
			key: (input) => `${current()}|${input.pass}`,
			data: ({ input }) => ({ rulesetDigest: current(), pass: input.pass, cursor: "", scanned: 0, unreadable: 0, matched: 0, matches: [] }),
		}),
		actions: {
			start: action<RescanData, Record<string, never>>({
				from: ["pending"],
				to: "scanning",
				role: "server",
				input: Empty,
				guard: ({ record }) => (record.data.rulesetDigest === current() ? null : "the ruleset has moved on"),
				event: "corpus.rescan.started",
			}),
			finishClean: finish("clean", undefined),
			finishFindings: finish("findings", "corpus.rescan.matched"),
			restart: action<RescanData, Record<string, never>>({
				from: ["scanning"],
				to: "pending",
				role: "server",
				input: Empty,
				guard: ({ record }) => (record.data.rulesetDigest === current() ? "the ruleset is unchanged" : null),
			}),
			remediate: action<RescanData, Record<string, never>>({
				from: ["findings"],
				to: "remediated",
				role: "server",
				input: Empty,
				async guard(context) {
					const host = hostOf(context);
					if (host === null) return NO_CORPUS;
					const { matches, matched } = context.record.data;
					if (matched > matches.length) return "more documents matched than are listed; a later pass is needed";
					for (const match of matches) {
						const row = await activeRow(host, match.repo, match.path);
						if (row?.sha256 === match.sha256) return "a matched document is still active at its hash";
						if ((await host.plane.lookupDocument(match.documentId)) !== "absent") return "a matched document is not confirmed absent from the index";
					}
					return null;
				},
				event: "corpus.rescan.remediated",
			}),
		},
		queries: {
			progress: query<Record<string, never>>({ role: "operator", input: Empty, run: async () => ({ lastPass: last }) }),
		},
		sweep: {
			everySeconds: 600,
			async run(context) {
				if (hostOf(context) === null) throw new Error(NO_CORPUS);
				await refresh(context);
				const digest = current();
				const completed = await context.features.list(RESCAN, { keyPrefix: `${digest}|`, state: ["clean", "findings", "remediated"], limit: 1 });
				if (completed.length === 0) await context.features.create(RESCAN, { pass: 0 });
				for await (const record of walkRecords<RescanData>(context, RESCAN, { state: ["pending", "scanning", "findings"] })) {
					if (record.state === "findings") {
						await context.features.act(RESCAN, record.key, "remediate", {});
						continue;
					}
					if (record.data.rulesetDigest !== digest) {
						if (record.state === "scanning") await context.features.act(RESCAN, record.key, "restart", {});
						continue;
					}
					if (record.state === "pending" && !(await context.features.act(RESCAN, record.key, "start", {})).ok) continue;
					const result = await scan(context, digest);
					if (result === "changed") await context.features.act(RESCAN, record.key, "restart", {});
					else if (result !== null && (result.matched > 0 || result.unreadable === 0)) await context.features.act(RESCAN, record.key, result.matched > 0 ? "finishFindings" : "finishClean", result);
				}
			},
		},
	});
}

export function refusalRescanModules(ruleset: Ruleset = serverRuleset): readonly FeatureModule[] {
	return [refusal, rescanModule(ruleset)];
}
