/**
 * `substrate docs doc-refresh`: run one MF14 doc-refresh poll cycle on demand.
 *
 * The operator surface for the phase 114 producer: it builds the corpus ingest adapter
 * ({@link createDocRefreshIngest}), injects it into a Substrate service over a live Greptime client, and runs
 * exactly one cycle through the service's `runDocRefreshPollOnce` — the same cycle the registered job runs on
 * its interval. Nothing is scheduled by default and nothing runs at boot: the command polls once, prints what
 * the cycle saw, and exits.
 *
 * The command refuses unless `SUBSTRATE_ANDA_DOCS=on` (the producer rides that flag; there is no separate
 * switch), and it is invocable only from the substrate CLI, so a library import can never trigger a live poll.
 */
import { readFileSync } from "node:fs";
import { CORPUS_PROTOCOL, DEFAULT_GITHUB_MAX_REPOS, DEFAULT_MAX_BYTES, DEFAULT_MAX_TIER } from "@substrate/corpus";
import { parseArgs, str } from "../args.ts";
import { createCorpusClient } from "../corpus/client.ts";
import { createDocRefreshIngest } from "../corpus/doc-refresh-ingest.ts";
import { DEFAULT_BATCH_BYTES, DEFAULT_BATCH_DOCS, DEFAULT_ROOT } from "../corpus/index.ts";
import { collectInventory } from "../corpus/inventory.ts";

export const DOCS_DOC_REFRESH_USAGE = `usage: substrate docs doc-refresh [--root DIR] [--retry-held]

Polls the Greptime agent-event log once from the durable doc-refresh cursor, refreshes the
docs whose change events are due through the corpus ingest pipeline, and prints the cycle's
outcome. A doc that spends its attempts is held; --retry-held tries the held docs again
instead of polling. Requires SUBSTRATE_ANDA_DOCS=on. Corpus roots come from --root, else
SUBSTRATE_CORPUS_ROOTS (colon-separated), else the default root.
`;

const KNOWN_FLAGS = new Set(["root", "retry-held"]);

export interface DocsDocRefreshDeps {
	/** The corpus endpoint base URL (the docs surface's `--base` / `SUBSTRATE_DOCS_BASE`). */
	url: string;
	/** The bearer token for the corpus endpoint, when the deployment requires one. */
	token?: string | undefined;
	/** The per-request timeout for corpus calls, in milliseconds. */
	timeoutMs: number;
	/** Where operator output goes. Omitted: stdout. */
	out?: ((line: string) => void) | undefined;
	/** Where operator diagnostics go. Omitted: stderr. */
	err?: ((line: string) => void) | undefined;
	/** True only when the substrate CLI dispatched the command; a library caller gets a refusal. */
	invokedFromCli: boolean;
}

function corpusRoots(flagRoot: string | undefined): string[] {
	if (flagRoot !== undefined && flagRoot !== "") return [flagRoot];
	const fromEnv = (process.env.SUBSTRATE_CORPUS_ROOTS ?? "").split(":").filter((root) => root !== "");
	return fromEnv.length > 0 ? fromEnv : [DEFAULT_ROOT];
}

export async function runDocsDocRefresh(argv: string[], deps: DocsDocRefreshDeps): Promise<number> {
	const out = deps.out ?? ((line: string) => process.stdout.write(line));
	const err = deps.err ?? ((line: string) => process.stderr.write(line));
	if (argv.includes("--help") || argv.includes("-h")) {
		out(DOCS_DOC_REFRESH_USAGE);
		return 0;
	}
	if (!deps.invokedFromCli) {
		err("docs doc-refresh runs only from the substrate CLI; refusing an in-process invocation.\n");
		return 2;
	}
	const args = parseArgs(argv);
	const unknown = Object.keys(args).find((key) => !KNOWN_FLAGS.has(key));
	if (unknown !== undefined) {
		err(`unknown flag: --${unknown}\n${DOCS_DOC_REFRESH_USAGE}`);
		return 2;
	}
	const flagRoot = str(args.root);
	const retryHeld = args["retry-held"] !== undefined;
	try {
		const { loadConfig } = await import("../../../mcp-server/src/config.ts");
		const config = loadConfig();
		if (!config.andaCognition.docs) {
			err("[substrate] docs doc-refresh: SUBSTRATE_ANDA_DOCS is off; the producer rides that flag and nothing was polled.\n");
			return 1;
		}
		const roots = corpusRoots(flagRoot);
		const client = createCorpusClient({ url: deps.url, token: deps.token, timeoutMs: deps.timeoutMs });
		const ingest = createDocRefreshIngest({
			client,
			readFile: (path) => readFileSync(path),
			maxBytes: DEFAULT_MAX_BYTES,
			batchDocs: DEFAULT_BATCH_DOCS,
			batchBytes: DEFAULT_BATCH_BYTES,
			scan: async () => {
				const inventory = await collectInventory({
					roots,
					maxTier: DEFAULT_MAX_TIER,
					maxBytes: DEFAULT_MAX_BYTES,
					sources: ["fs"],
					maxRepos: DEFAULT_GITHUB_MAX_REPOS,
				});
				const planned = await client.plan({ protocol: CORPUS_PROTOCOL, entries: inventory.entries, scope: inventory.scope });
				if (!planned.ok) throw new Error(`corpus plan failed: ${planned.error.message}`);
				return { plan: planned.value, inventory };
			},
		});
		const { Substrate } = await import("../../../mcp-server/src/service.ts");
		// No Greptime client is passed: the service builds its own from the config (the store lock keeps the
		// ledger client inside the mcp-server package), and an unconfigured Greptime leaves the producer unwired.
		const substrate = new Substrate(config, { docRefreshIngest: ingest });
		if (retryHeld) {
			const outcomes = await substrate.retryHeldDocRefreshes();
			if (outcomes === null) {
				err("[substrate] docs doc-refresh: the producer is not wired in this service (see the named line above); nothing was retried.\n");
				return 1;
			}
			const stillHeld = outcomes.filter((outcome) => outcome.outcome === "dead-lettered").length;
			out(`doc-refresh: ${outcomes.length} held doc(s) retried, ${outcomes.length - stillHeld} refreshed, ${stillHeld} still held.\n`);
			return stillHeld > 0 ? 1 : 0;
		}
		const outcome = await substrate.runDocRefreshPollOnce();
		if (outcome === null) {
			err("[substrate] docs doc-refresh: the producer is not wired in this service (see the named line above); nothing was polled.\n");
			return 1;
		}
		if (outcome.held) {
			out("doc-refresh: held (the cycle failed; see the line above); the cursor is unchanged.\n");
			return 1;
		}
		out(`doc-refresh: ${outcome.events} event(s) seen, ${outcome.refreshed} refreshed, ${outcome.deadLettered} held; cursor ${outcome.cursor}.\n`);
		return outcome.deadLettered > 0 ? 1 : 0;
	} catch (cause) {
		err(`[substrate] docs doc-refresh failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
		return 1;
	}
}
