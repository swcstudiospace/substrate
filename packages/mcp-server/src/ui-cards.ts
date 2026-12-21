/**
 * Inline stream cards for substrate feature usage (Substrate 50, Omp UI programme).
 *
 * Omp has no substrate-side native component API: extensions are trusted Python callables on a hook seam
 * (Omega-Prime `docs/build-aesthetics.md` § Extension contract), and tool results render inline in the stream.
 * The card contract is therefore additive markdown: a tool reply may carry a `card` string (rendered by Omp
 * where the JSON result appears) beside its structured fields. Cards so far: loop health (UI2) and the
 * steering receipt trail (UI1); budget, verdict, precedent, failure, diff-risk, replay, dependency,
 * programme and subgraph cards (UI3–UI11) follow the same shape in their own slices.
 *
 * Pure: formatting only. `SUBSTRATE_UI_CARDS=on` makes replies carry cards; off is byte-identical.
 */
import type { LoopHealth } from "./loop-health.ts";
import type { MessageReceipt, ReceiptKind } from "./steering-messaging.ts";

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
	return singleLine(value).replace(/`/g, "'").replace(/</g, "‹").replace(/>/g, "›");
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


/** Session ids are long; the card shows a prefix. */
const shortSession = (sessionId: string): string => (sessionId.length <= 14 ? sessionId : `${sessionId.slice(0, 12)}…`);

/** The steering card (LSS receipt trail): who steered whom, and how far the directive got. Stages without evidence read as pending; the terminal outcome is applied or declined when recorded. Safe for transcript display: ids, kinds and times only. */
export function steeringReceiptCard(receipt: MessageReceipt): string {
	const at = new Map(receipt.receipts.map((entry) => [entry.kind, entry.at] as const));
	const stage = (kind: ReceiptKind): string => (at.has(kind) ? `✓ ${plainText(at.get(kind))}` : "— pending");
	const outcome = at.has("applied") ? `applied ✓ ${plainText(at.get("applied"))}` : at.has("declined") ? `declined ✓ ${plainText(at.get("declined"))}` : "outcome pending";
	const lines = [
		`**Steering** · ${plainText(receipt.kind)} · \`${codeSpan(receipt.from_surface)}/${codeSpan(shortSession(receipt.from_session))}\` → \`${codeSpan(receipt.to_surface)}/${codeSpan(shortSession(receipt.to_session))}\``,
		"",
		`- queued: ${stage("queued")} · delivered: ${stage("delivered")} · read: ${stage("read")}`,
		`- outcome: ${outcome}`,
	];
	if (receipt.repo) lines.push(`- repo: \`${codeSpan(receipt.repo)}\``);
	return lines.join("\n");
}
