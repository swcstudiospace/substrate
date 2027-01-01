/** CF-IDENTITY-15: redaction patterns added at run time, proven on fixtures and a shadow window before they rewrite anything. */
import { z } from "zod";
import { REDACTED, redactSkillContent } from "../../../redact.ts";
import type { IdentityRedactionRuleProposal } from "../../catalogue/identity.ts";
import { action, creation, feature, walkLedger, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { configuredOperator, digestOf, message, NO_INPUT } from "./shared.ts";

export const RULE = "CF-IDENTITY-15";
export const SHADOW_MS = 24 * 60 * 60_000;
/** A rule that would rewrite more than this share of ordinary events destroys text. */
export const MAX_MATCH_SHARE = 0.2;
const SCAN_BOUND_MS = 50;
const SHADOW_EVENTS = 2_000;
/** A `{n,m}` spread past this backtracks like an unbounded repeat. */
const LARGE_SPREAD = 32;
/** The most ways the optional parts, small ranges and alternatives may multiply into. */
const MAX_CHOICES = 64;

interface Data extends IdentityRedactionRuleProposal {
	readonly proposedBy: string;
	readonly passed: boolean;
	readonly reason: string | null;
	readonly worstScanMs: number;
	readonly shadowAt?: string;
	readonly scanned?: number;
	readonly matched?: number;
}

const INPUT = z.object({
	ruleName: z.string().regex(/^[a-z][a-z0-9-]{1,47}$/),
	pattern: z.string().min(4).max(200),
	replacement: z.string().max(40).default(REDACTED),
	fixtures: z.array(z.object({ text: z.string().min(1).max(500), matches: z.boolean() })).min(2).max(20),
});

/**
 * Why a pattern's shape can backtrack too far, or null: a repeated group holding a repeat or an alternative, a
 * backreference, a second unbounded or large repeat, or optional parts that multiply past {@link MAX_CHOICES}. A rule
 * runs synchronously over every text, so what passes is at worst quadratic in the text.
 */
export function backtrackingRisk(pattern: string): string | null {
	const groups: boolean[] = [];
	let unbounded = 0;
	let choices = 1;
	let inClass = false;
	const varies = (): void => {
		if (groups.length > 0) groups[groups.length - 1] = true;
	};
	for (let at = 0; at < pattern.length; at += 1) {
		const char = pattern[at];
		if (char === "\\") {
			if (/^[1-9k]$/.test(pattern[at + 1] ?? "")) return "backreferences are not allowed";
			at += 1;
		} else if (inClass) inClass = char !== "]";
		else if (char === "[") inClass = true;
		else if (char === "(") {
			groups.push(false);
			// The `?` of `(?:`, `(?=` or `(?<name>` is not a quantifier.
			if (pattern[at + 1] === "?") at += 1;
		} else if (char === ")") {
			const varied = groups.pop() === true;
			const repeated = /^(?:[*+]|\{\d+(?:,\d*)?\})/.test(pattern.slice(at + 1));
			if (varied && repeated) return "a repeated group holding a repeat or alternative can backtrack exponentially";
			if (varied) varies();
		} else if (char === "|") {
			choices *= 2;
			varies();
		} else {
			const quantifier = /^(?:[*+?]|\{(\d+)(,(\d*))?\})/.exec(pattern.slice(at));
			if (quantifier === null) continue;
			const [text, low, comma, high] = quantifier;
			let spread = Number.POSITIVE_INFINITY;
			if (text === "?") spread = 1;
			else if (low !== undefined && comma === undefined) spread = 0;
			else if (low !== undefined && high !== "") spread = Number(high) - Number(low);
			if (spread > LARGE_SPREAD) unbounded += 1;
			else choices *= spread + 1;
			if (spread > 0) varies();
			// A lazy `?` belongs to this quantifier.
			at += text.length - (pattern[at + text.length] === "?" ? 0 : 1);
		}
	}
	if (unbounded > 1) return "more than one unbounded or large repeat";
	return choices > MAX_CHOICES ? "too many optional parts and alternatives" : null;
}

/** Scans growing adversarial inputs, stopping at the first that passes the time bound. */
function worstScan(regex: RegExp, fixtures: Data["fixtures"]): number {
	// The pattern's own characters too: fixtures need not hold the run that makes it backtrack.
	const literals = new Set(regex.source.replace(/\\.|[^A-Za-z0-9 _-]/g, ""));
	const seeds = ["a", "a ", "0", "a.", "_-", ...literals, ...fixtures.filter((fixture) => fixture.matches).map((fixture) => fixture.text.slice(0, 40))];
	let worst = 0;
	for (const size of [100, 1_000, 10_000, 50_000]) {
		for (const seed of seeds) {
			const input = `${seed.repeat(Math.ceil(size / seed.length)).slice(0, size)}!`;
			const started = performance.now();
			regex.lastIndex = 0;
			input.replace(regex, "");
			worst = Math.max(worst, performance.now() - started);
			if (worst > SCAN_BOUND_MS) return worst;
		}
	}
	return worst;
}

function evaluate(input: z.infer<typeof INPUT>): { passed: boolean; reason: string | null; worstScanMs: number } {
	const fail = (reason: string, worstScanMs = 0) => ({ passed: false, reason, worstScanMs });
	const risk = backtrackingRisk(input.pattern);
	if (risk !== null) return fail(risk);
	let regex: RegExp;
	try {
		regex = new RegExp(input.pattern, "g");
	} catch {
		return fail("the pattern does not compile");
	}
	if (regex.test("")) return fail("the pattern matches the empty string");
	const wrong = input.fixtures.findIndex((fixture) => {
		regex.lastIndex = 0;
		return regex.test(fixture.text) !== fixture.matches;
	});
	if (wrong >= 0) return fail(`fixture ${wrong + 1} does not behave as stated`);
	const worstScanMs = worstScan(regex, input.fixtures);
	return worstScanMs > SCAN_BOUND_MS ? fail("the scan bound is exceeded", worstScanMs) : { passed: true, reason: null, worstScanMs };
}

/** The share of recent ledger summaries the pattern would have rewritten since shadowing began. */
async function shadowScan(context: ServerContext, data: Data): Promise<{ scanned: number; matched: number; share: number }> {
	const regex = new RegExp(data.pattern);
	let scanned = 0;
	let matched = 0;
	for await (const event of walkLedger(context.deps, data.shadowAt === undefined ? {} : { since: data.shadowAt }, SHADOW_EVENTS)) {
		if (event.session_id?.startsWith("dataplane:") === true) continue;
		scanned += 1;
		if (regex.test(event.summary)) matched += 1;
	}
	return { scanned, matched, share: scanned === 0 ? 0 : matched / scanned };
}

/** The active rules this process applies. They only add redaction, and the last loaded set survives a database outage. */
export class RuntimeRules {
	private rules: ReadonlyArray<{ readonly regex: RegExp; readonly replacement: string }> = [];

	async refresh(context: ServerContext): Promise<void> {
		try {
			const next = [];
			for await (const record of walkRecords<Data>(context, RULE, { state: "active" })) {
				const replacement = record.data.replacement;
				next.push({ regex: new RegExp(record.data.pattern, "g"), replacement });
			}
			this.rules = next;
		} catch (cause) {
			process.stderr.write(`[substrate] redaction rules not reloaded, keeping ${this.rules.length}: ${message(cause)}\n`);
		}
	}

	/** The loaded rules over a text: the pass `redact()` runs after the built-ins. */
	apply(text: string): string {
		let out = text;
		for (const { regex, replacement } of this.rules) out = out.replace(regex, () => replacement);
		return out;
	}
}

export function runtimeRulesModule(rules: RuntimeRules): FeatureModule {
	return feature<Data>({
		id: RULE,
		read: "surface",
		create: creation<Data, z.infer<typeof INPUT>>({
			role: "surface",
			input: INPUT,
			key: (input) => `${input.ruleName}:${digestOf(input.pattern)}`,
			guard: ({ input }) =>
				input.fixtures.some((fixture) => redactSkillContent(fixture.text).findings.length > 0) ? "a fixture is caught by a built-in high-confidence rule; use a synthetic one" : null,
			// Judged here, on the fixtures as sent: stored text passes the built-in redactor.
			data: ({ input, actor }) => ({ ...input, ...evaluate(input), proposedBy: actor.surface }),
			event: "identity.redaction.proposed",
			effect: async ({ features, record }) => {
				await features.act(RULE, record.key, record.data.passed ? "shadow" : "reject");
			},
		}),
		actions: {
			shadow: action<Data, unknown>({
				from: ["proposed"],
				to: "shadow",
				role: "server",
				input: NO_INPUT,
				guard: ({ record }) => (record.data.passed ? null : (record.data.reason ?? "the proposal did not pass")),
				data: ({ record, deps }) => ({ ...record.data, shadowAt: deps.now().toISOString() }),
			}),
			reject: action<Data, unknown>({
				from: ["proposed"],
				to: "rejected",
				role: "server",
				input: NO_INPUT,
				guard: ({ record }) => (record.data.passed ? "the proposal passed" : null),
			}),
			activate: action<Data, unknown>({
				from: ["shadow"],
				to: "active",
				role: "peer",
				input: NO_INPUT,
				guard: async (context) => {
					const data = context.record.data;
					if (!configuredOperator(context.deps.config, context.actor)) return "only a configured operator activates a rule";
					if (context.deps.now().getTime() - Date.parse(data.shadowAt ?? "") < SHADOW_MS) return "the shadow window has not passed";
					const { share } = await shadowScan(context, data);
					return share > MAX_MATCH_SHARE ? "the rule would rewrite too much ordinary text" : null;
				},
				data: async (context) => {
					const { scanned, matched } = await shadowScan(context, context.record.data);
					return { ...context.record.data, scanned, matched };
				},
				effect: (context) => rules.refresh(context),
				event: "identity.redaction.activated",
			}),
			refuse: action<Data, unknown>({
				from: ["shadow"],
				to: "rejected",
				role: "surface",
				input: NO_INPUT,
				guard: async (context) => {
					if (!configuredOperator(context.deps.config, context.actor)) return "only a configured operator rejects a rule";
					return (await shadowScan(context, context.record.data)).share > MAX_MATCH_SHARE ? null : "its match share does not show it destroys ordinary text";
				},
				data: async (context) => {
					const { scanned, matched } = await shadowScan(context, context.record.data);
					return { ...context.record.data, scanned, matched };
				},
			}),
			retire: action<Data, unknown>({
				from: ["active"],
				to: "retired",
				role: "surface",
				input: NO_INPUT,
				guard: ({ actor, record, deps }) => {
					if (!actor.isServer) {
						if (!configuredOperator(deps.config, actor)) return "only an operator retires a rule";
						return actor.surface === record.owner ? "the proposer may not retire its own rule" : null;
					}
					// Built-ins only: `redact` also runs the runtime rules, so every rule would cover its own fixtures.
					const covered = record.data.fixtures.every((fixture) => !fixture.matches || redactSkillContent(fixture.text).text !== fixture.text);
					return covered ? null : "no built-in rule covers its fixtures";
				},
				effect: (context) => rules.refresh(context),
				event: "identity.redaction.retired",
			}),
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for await (const record of walkRecords(context, RULE, { state: ["active", "shadow"] })) {
					await context.features.act(RULE, record.key, record.state === "active" ? "retire" : "refuse");
				}
				await rules.refresh(context);
			},
		},
	});
}
