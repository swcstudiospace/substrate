/** The two insight pages: the index and one insight's table. No script; every dynamic value is escaped. */
import { escapeHtml } from "@substrate/evidence";
import type { InsightAnswer, InsightSummary } from "./registry.ts";

const STYLE = [
	"body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1a1a1a;background:#fff}",
	"main,header{max-width:80rem;margin:0 auto;padding:1rem}",
	"a{color:#0b4a8f}a:focus-visible,[tabindex]:focus-visible{outline:3px solid #0b4a8f;outline-offset:2px}",
	".skip{position:absolute;left:-999px}.skip:focus{left:1rem;top:1rem;background:#fff;padding:.5rem}",
	".scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}",
	"caption{text-align:left;font-weight:600;padding:.5rem 0}",
	"th,td{border:1px solid #6b6b6b;padding:.35rem .6rem;text-align:left;vertical-align:top}th{background:#ececec}",
	".notice{border-left:.4rem solid #8a4b00;background:#fff4e0;padding:.6rem 1rem}",
].join("");

function page(title: string, body: string): string {
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><a class="skip" href="#main">Skip to content</a><header><nav aria-label="Insights"><a href="/insights">All insights</a></nav><h1>${escapeHtml(title)}</h1></header><main id="main">${body}</main></body></html>`;
}

function table(caption: string, columns: readonly string[], rows: readonly string[]): string {
	const head = columns.map((column) => `<th scope="col">${escapeHtml(column.replaceAll("_", " "))}</th>`).join("");
	return `<div class="scroll" role="region" aria-label="${escapeHtml(caption)}" tabindex="0"><table><caption>${escapeHtml(caption)}</caption><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

export function renderInsightIndex(insights: readonly InsightSummary[]): string {
	if (insights.length === 0) return page("Substrate insights", '<p role="status">No insights are registered.</p>');
	const rows = insights.map(
		(insight) =>
			`<tr><th scope="row"><a href="/insights/${encodeURIComponent(insight.id)}">${escapeHtml(insight.title)}</a></th><td>${escapeHtml(insight.sources.join(", "))}</td><td>${escapeHtml(insight.requires === "operator" ? "operator" : "any surface")}${insight.allowed ? "" : " (not available to you)"}</td></tr>`,
	);
	return page("Substrate insights", table("Available insights", ["insight", "sources", "access"], rows));
}

export function renderInsight(answer: InsightAnswer): string {
	if (!answer.ok) return page("Insight refused", `<p class="notice" role="alert">${escapeHtml(answer.reason)}: ${escapeHtml(answer.problem)}</p>`);
	const notice = answer.state === "ok" ? "" : `<p class="notice" role="status">${answer.state === "partial" ? "Partial" : "Unavailable"}: ${escapeHtml(answer.reason ?? "no reason given")}</p>`;
	const rows = answer.rows.map((row) => `<tr>${answer.columns.map((column) => `<td>${escapeHtml(row[column] ?? "—")}</td>`).join("")}</tr>`);
	const body = rows.length > 0 ? table(answer.title, answer.columns, rows) : answer.state === "unavailable" ? "" : '<p role="status">No rows: there is nothing to report yet.</p>';
	const cut = answer.truncated ? "<p>More rows exist; narrow the request or raise <code>limit</code>.</p>" : "";
	return page(answer.title, `${notice}<p>${escapeHtml(answer.summary)}</p>${body}${cut}<p>Sources: ${escapeHtml(answer.sources.join(", "))}</p>`);
}
