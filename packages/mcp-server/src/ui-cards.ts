/**
 * Inline stream cards for substrate feature usage (Substrate 50, Omp UI programme).
 *
 * Omp has no substrate-side native component API: extensions are trusted Python callables on a hook seam
 * (Omega-Prime `docs/build-aesthetics.md` § Extension contract), and tool results render inline in the stream.
 * The card contract is therefore additive markdown: a tool reply may carry a `card` string (rendered by Omp
 * where the JSON result appears) beside its structured fields. This module formats the first card, loop health
 * (UI2); steering, budget, verdict, precedent, failure, diff-risk, replay, dependency, programme and subgraph
 * cards (UI1/UI3–UI11) follow the same shape in their own slices.
 *
 * Pure: formatting only. `SUBSTRATE_UI_CARDS=on` makes replies carry cards; off is byte-identical.
 */
import type { LoopHealth } from "./loop-health.ts";

/** `SUBSTRATE_UI_CARDS`: `on` adds markdown `card` fields to participating replies; anything else is off. */
export function uiCardsFromEnv(raw: string | undefined): boolean {
	return (raw?.trim().toLowerCase() ?? "") === "on";
}

/**
 * Collapses control characters (including newlines) to spaces, so a value can never inject
 * a fake card line. Markdown metacharacters that could break out of their span or inject
 * rendered markup (emphasis, links/images, HTML) are backslash-escaped; backticks are
 * replaced outright, since a backslash does not escape them inside a code span.
 */
function singleLine(value: unknown): string {
	let out = "";
	for (const ch of String(value ?? "")) {
		const code = ch.codePointAt(0) ?? 0;
		out += code < 0x20 || code === 0x7f ? " " : ch;
	}
	return out;
}

function plainText(value: unknown): string {
	return singleLine(value)
		.replace(/([\\*_~[\]<#])/g, "\\$1")
		.replace(/`/g, "'");
}

function codeSpan(value: unknown): string {
	return singleLine(value).replace(/`/g, "'");
}

/** The loop-health card: convergence state, halt advice, and the totals that explain it. Safe for transcript display: ids and counts only, never payload text. */
export function loopHealthCard(health: LoopHealth): string {
	const { totals } = health;
	const lines = [
		`**Loop health** · \`${codeSpan(health.graph_id)}\` · ${plainText(health.convergence)}`,
		"",
		`- Nodes landed: ${totals.landed}/${totals.nodes} · executions: ${totals.executions} · reworks: ${totals.reworks} · blocks: ${totals.blocks}`,
		`- Gate pass rate: ${totals.gate_pass_rate === null ? "no review outcome yet" : `${Math.round(totals.gate_pass_rate * 100)}%`}`,
	];
	if (health.halt.advised) {
		lines.push(`- **Halt advised**${health.halt.node_id ? ` at \`${codeSpan(health.halt.node_id)}\`` : ""}${health.halt.reason ? `: ${plainText(health.halt.reason)}` : ""}`);
	}
	return lines.join("\n");
}

