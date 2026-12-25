/** `substrate insights [id]`, a terminal client of the insight routes: prints what `GET /insights` (the catalogue) and `GET /insights/:id` (one insight) answer; docs/insights.md.
 * It reads nothing itself; the server decides what the surface's token may see. Exit 0 done, 1 refused, unreachable or switched off, 2 usage.
 */
import { parseArgs, str } from "./args.ts";

export const INSIGHTS_USAGE = "usage: substrate insights [id] [--repo owner/name] [--limit N] [--scope S] [--ref R] [--graph-id G] [--pr-url U] [--surface S] [--json]\n";

export interface InsightsDeps {
	/** One authenticated GET against the server as `surface`; null when it did not answer. */
	get: (path: string, surface: string) => Promise<Response | null>;
	out: (text: string) => void;
	err: (text: string) => void;
}

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const fieldsList = (value: unknown): Fields[] | null => (Array.isArray(value) && value.every(isFields) ? value : null);


const ARGS: Readonly<Record<string, string>> = { repo: "repo", limit: "limit", scope: "scope", ref: "ref", "graph-id": "graph_id", "pr-url": "pr_url" };

/** Server text is data: no control or format character (escape sequences, bidirectional overrides) reaches the terminal. */
const plain = (value: unknown): string => String(value).replace(/[\p{Cc}\p{Cf}]+/gu, " ");

/** `JSON.stringify` escapes C0 controls only; the rest are escaped the same way, so the JSON keeps its values. */
const escaped = (json: string): string => json.replace(/[\u007f-\u009f\p{Cf}]/gu, (found) => Array.from({ length: found.length }, (_, i) => `\\u${found.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""));

function renderTable(columns: readonly string[], rows: ReadonlyArray<Record<string, unknown>>): string {
	const cells = [columns.map(plain), ...rows.map((row) => columns.map((column) => plain(row[column] ?? "-").slice(0, 60)))];
	const widths = columns.map((_, i) => Math.max(...cells.map((line) => line[i]?.length ?? 0)));
	return cells.map((line) => line.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join("  ").trimEnd()).join("\n");
}

export async function runInsights(argv: string[], deps: InsightsDeps): Promise<number> {
	const id = argv[0]?.startsWith("--") === false ? argv[0] : undefined;
	const args = parseArgs(id === undefined ? argv : argv.slice(1));
	if (args["help"] === true || id === "help") {
		deps.out(INSIGHTS_USAGE);
		return 0;
	}
	const query = new URLSearchParams();
	for (const [flag, name] of Object.entries(ARGS)) {
		const value = str(args[flag]);
		if (value !== undefined) query.set(name, value);
	}
	if (id !== undefined && !/^[a-z0-9-]+$/.test(id)) {
		deps.err(INSIGHTS_USAGE);
		return 2;
	}
	const path = id === undefined ? "/insights" : `/insights/${id}${query.size === 0 ? "" : `?${query}`}`;
	const response = await deps.get(path, str(args["surface"]) ?? "claude-code");
	if (response === null) {
		deps.err("insights: the substrate did not answer\n");
		return 1;
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch {
		body = null;
	}
	const reply = isFields(body) ? body : {};
	if (!response.ok) {
		const { reason, problem } = reply;
		if (typeof reason === "string") deps.err(`insights: ${plain(reason)}${typeof problem === "string" ? `: ${plain(problem)}` : ""}\n`);
		else deps.err(response.status === 404 ? "insights: the server has insights off (SUBSTRATE_INSIGHTS)\n" : `insights: the server answered ${response.status}\n`);
		return 1;
	}
	if (args["json"] === true) {
		deps.out(`${escaped(JSON.stringify(body, null, 2))}\n`);
		return 0;
	}
	if (id === undefined) {
		const insights = fieldsList(reply["insights"]);
		if (insights === null) {
			deps.err("insights: unreadable reply\n");
			return 1;
		}
		deps.out(`${renderTable(["id", "title", "requires", "allowed"], insights)}\n`);
		return 0;
	}
	const { title, state, reason, columns, summary, truncated } = reply;
	const rows = fieldsList(reply["rows"]);
	if (rows === null || !Array.isArray(columns) || !columns.every((column) => typeof column === "string")) {
		deps.err("insights: unreadable reply\n");
		return 1;
	}
	deps.out(`${plain(title)} [${plain(state)}]\n${plain(summary)}\n`);
	if (typeof reason === "string") deps.out(`${plain(reason)}\n`);
	deps.out(rows.length === 0 ? "(no rows)\n" : `\n${renderTable(columns, rows)}\n`);
	if (truncated === true) deps.out("(more rows exist; raise --limit)\n");
	return 0;
}
