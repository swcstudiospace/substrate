#!/usr/bin/env bun
/**
 * Milestone audit draft generator for v1.19 XFD (phase 138, XFD-99).
 *
 *   bun scripts/xfd-milestone-audit.ts [--check]
 *
 * Reads the machine-readable catalogue
 * (`.planning/issue-programming/cross-resource-fabric-100.json`), the open
 * HITL questions in its Appendix B, and the parked items recorded in phase
 * SUMMARY files, and emits a deterministic draft at
 * `.planning/milestones/v1.19-XFD-MILESTONE-AUDIT.md`: counts per
 * phase/flag/proof, Linear coverage, open HITL items, and parked XFD items.
 * There is no wall-clock timestamp — the only date is the catalogue's own
 * `created` field — and every grouping is sorted, so regenerating from the
 * same inputs is byte-stable (asserted by `xfd-milestone-audit.test.ts`).
 *
 * The draft is never a COMPLETE verdict: open HITL items and parked items
 * are carried explicitly, including the owner-held MF16/NF21 archive
 * decisions (XFD-100), which stay open until the owner closes or waives them.
 */
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const CATALOGUE_JSON_PATH = ".planning/issue-programming/cross-resource-fabric-100.json";
export const CATALOGUE_MD_PATH = ".planning/issue-programming/cross-resource-fabric-100.md";
export const PHASES_DIR = ".planning/phases";
export const AUDIT_PATH = ".planning/milestones/v1.19-XFD-MILESTONE-AUDIT.md";

export interface CatalogueFeature {
	id: string;
	phase: number;
	group: string;
	title: string;
	planes: string;
	flag: string;
	acceptance: string;
	proof: string;
	/** SWC id, or null when no Linear issue exists yet (the JSON omits the key). */
	linear: string | null;
}

export interface Catalogue {
	milestone: string;
	code: string;
	status: string;
	created: string;
	features: CatalogueFeature[];
	/** Phase number (as string) -> phase-issue SWC id. */
	phaseLinear: Readonly<Record<string, string>>;
}

export interface HitlItem {
	id: string;
	title: string;
}

export interface ParkedItem {
	id: string;
	source: string;
	line: string;
}

export interface AuditInput {
	catalogue: Catalogue;
	openHitl: HitlItem[];
	parked: ParkedItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reqString(record: Record<string, unknown>, key: string, where: string): string {
	const value = record[key];
	if (typeof value !== "string" || value.length === 0) throw new Error(`${where}.${key} must be a non-empty string`);
	return value;
}

/** Validate and reshape the catalogue JSON; the optional `linear` key maps to null. */
export function parseCatalogue(raw: unknown): Catalogue {
	if (!isRecord(raw)) throw new Error("catalogue must be a JSON object");
	const milestone = reqString(raw, "milestone", "catalogue");
	const code = reqString(raw, "code", "catalogue");
	const status = reqString(raw, "status", "catalogue");
	const created = reqString(raw, "created", "catalogue");
	const rawFeatures = raw.features;
	if (!Array.isArray(rawFeatures)) throw new Error("catalogue.features must be an array");
	const features: CatalogueFeature[] = rawFeatures.map((entry, index) => {
		const where = `catalogue.features[${index}]`;
		if (!isRecord(entry)) throw new Error(`${where} must be an object`);
		const phase = entry.phase;
		if (typeof phase !== "number" || !Number.isInteger(phase)) throw new Error(`${where}.phase must be an integer`);
		const linear = entry.linear;
		if (linear !== undefined && typeof linear !== "string") throw new Error(`${where}.linear must be a string when present`);
		return {
			id: reqString(entry, "id", where),
			phase,
			group: reqString(entry, "group", where),
			title: reqString(entry, "title", where),
			planes: reqString(entry, "planes", where),
			flag: reqString(entry, "flag", where),
			acceptance: reqString(entry, "acceptance", where),
			proof: reqString(entry, "proof", where),
			linear: linear ?? null,
		};
	});
	const phaseLinear: Record<string, string> = {};
	const linearBlock = raw.linear;
	if (isRecord(linearBlock) && isRecord(linearBlock.phases)) {
		for (const [phase, id] of Object.entries(linearBlock.phases)) {
			if (typeof id === "string") phaseLinear[phase] = id;
		}
	}
	return { milestone, code, status, created, features, phaseLinear };
}

/** Open HITL questions: Appendix B items with no `**Answered` marker. */
export function openHitlItems(catalogueMarkdown: string): HitlItem[] {
	const appendixStart = catalogueMarkdown.indexOf("## Appendix B");
	if (appendixStart < 0) throw new Error("catalogue markdown has no '## Appendix B' heading");
	const appendix = catalogueMarkdown.slice(appendixStart);
	const items: HitlItem[] = [];
	for (const line of appendix.split("\n")) {
		const match = /^-\s+\*\*(Q\d+)\s+([^.]+)\./.exec(line);
		if (match === null) continue;
		if (line.includes("**Answered")) continue;
		items.push({ id: match[1] ?? "", title: match[2] ?? "" });
	}
	return items.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Parked XFD items recorded in a phase SUMMARY: table rows under a heading
 * containing "Parked", up to the next heading. `source` is the phase dir name.
 */
export function parkedItems(source: string, summaryText: string): ParkedItem[] {
	const items: ParkedItem[] = [];
	let inParked = false;
	let parkedLevel = 0;
	for (const rawLine of summaryText.split("\n")) {
		const line = rawLine.trim();
		const heading = /^(#{1,6})\s/.exec(line);
		if (heading !== null) {
			const level = heading[1]?.length ?? 0;
			// A deeper sub-heading inside the parked section does not end it;
			// only a heading at the parked heading's level or above does.
			if (inParked && level > parkedLevel) continue;
			inParked = /parked/i.test(line);
			parkedLevel = level;
			continue;
		}
		if (!inParked) continue;
		const match = /^\|\s*(XFD-\d+)\b/.exec(line);
		if (match !== null) items.push({ id: match[1] ?? "", source, line });
	}
	return items;
}

function countBy(features: CatalogueFeature[], key: (feature: CatalogueFeature) => string): { name: string; count: number }[] {
	const counts = new Map<string, number>();
	for (const feature of features) counts.set(key(feature), (counts.get(key(feature)) ?? 0) + 1);
	return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
}

function escapeCell(text: string): string {
	return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** Render the audit draft. Pure and deterministic: all groupings sorted. */
export function renderAudit(input: AuditInput): string {
	const { catalogue, openHitl, parked } = input;
	const features = catalogue.features;
	const withLinear = features.filter((feature) => feature.linear !== null).length;
	const phases = [...new Set(features.map((feature) => feature.phase))].sort((a, b) => a - b);
	const carried = [...new Set(parked.flatMap((item) => [...item.line.matchAll(/\b(?:MF16|NF21)\b/g)].map((match) => match[0])))].sort();
	const lines: string[] = [
		`# ${catalogue.milestone} ${catalogue.code} milestone audit — DRAFT`,
		"",
		"Generated by `bun scripts/xfd-milestone-audit.ts` from the catalogue JSON; do not edit by hand.",
		`Catalogue status: ${catalogue.status} (catalogue created ${catalogue.created}).`,
		`This draft is not a COMPLETE verdict: ${openHitl.length} open HITL item(s) and ${parked.length} parked XFD item(s) are carried explicitly below.`,
		"",
		"## Counts",
		"",
		`- Features: ${features.length}`,
		`- With a Linear issue: ${withLinear}; without: ${features.length - withLinear} (absent from the JSON is treated as null, never as an error)`,
		`- Phases: ${phases.length} (${phases[0]}-${phases[phases.length - 1]})`,
		"",
		"### Per phase",
		"",
		"| Phase | Phase Linear | Features | IDs |",
		"|---|---|---|---|",
	];
	for (const phase of phases) {
		const inPhase = features.filter((feature) => feature.phase === phase);
		const phaseLinearId = catalogue.phaseLinear[String(phase)] ?? "—";
		lines.push(`| ${phase} | ${phaseLinearId} | ${inPhase.length} | ${inPhase.map((feature) => feature.id).join(", ")} |`);
	}
	lines.push("", "### Per flag", "", "| Flag | Features |", "|---|---|");
	for (const row of countBy(features, (feature) => feature.flag)) lines.push(`| ${escapeCell(row.name)} | ${row.count} |`);
	lines.push("", "### Per proof", "", "| Proof | Features |", "|---|---|");
	for (const row of countBy(features, (feature) => feature.proof)) lines.push(`| ${escapeCell(row.name)} | ${row.count} |`);
	lines.push("", "## Open HITL items", "");
	if (openHitl.length === 0) lines.push("- none");
	for (const item of openHitl) lines.push(`- **${item.id} ${escapeCell(item.title)}**`);
	lines.push("", "## Parked XFD items (recorded in phase SUMMARYs)", "");
	if (parked.length === 0) lines.push("- none recorded in any phase SUMMARY");
	for (const item of parked) lines.push(`- \`${item.source}\` ${escapeCell(item.line)}`);
	lines.push("", "## Carried open decisions", "");
	if (carried.length === 0) {
		lines.push("- none");
	} else {
		lines.push(
			`- ${carried.join(", ")}: owner-held archive decisions (XFD-100). Archives stay held until the owner closes or waives each condition; this draft never claims COMPLETE over them.`,
		);
	}
	lines.push("");
	return lines.join("\n");
}

export const USAGE = `Usage: bun scripts/xfd-milestone-audit.ts [--check]

Write (default) or, with --check, only verify .planning/milestones/v1.19-XFD-MILESTONE-AUDIT.md
against a fresh render of .planning/issue-programming/cross-resource-fabric-100.json.
`;

export function readInputs(root: string): AuditInput {
	const catalogue = parseCatalogue(JSON.parse(readFileSync(join(root, CATALOGUE_JSON_PATH), "utf8")) as unknown);
	const openHitl = openHitlItems(readFileSync(join(root, CATALOGUE_MD_PATH), "utf8"));
	const phasesRoot = join(root, PHASES_DIR);
	const parked: ParkedItem[] = [];
	if (existsSync(phasesRoot)) {
		for (const dir of readdirSync(phasesRoot).sort()) {
			const summaryPath = join(phasesRoot, dir, "SUMMARY.md");
			if (!existsSync(summaryPath)) continue;
			parked.push(...parkedItems(dir, readFileSync(summaryPath, "utf8")));
		}
	}
	parked.sort((a, b) => `${a.source} ${a.id}`.localeCompare(`${b.source} ${b.id}`));
	return { catalogue, openHitl, parked };
}

export function main(argv: readonly string[] = process.argv.slice(2), root: string = join(import.meta.dir, "..")): number {
	if (argv.includes("--help") || argv.includes("-h")) {
		process.stdout.write(USAGE);
		return 0;
	}
	const check = argv.includes("--check");
	const unknown = argv.filter((arg) => arg !== "--check");
	if (unknown.length > 0) {
		process.stderr.write(`unknown option ${unknown[0]}\n${USAGE}`);
		return 2;
	}
	const rendered = renderAudit(readInputs(root));
	const target = join(root, AUDIT_PATH);
	if (check) {
		const committed = existsSync(target) ? readFileSync(target, "utf8") : null;
		if (committed === rendered) {
			process.stdout.write(`${AUDIT_PATH} matches the catalogue render\n`);
			return 0;
		}
		process.stderr.write(`${AUDIT_PATH} differs from the catalogue render; run bun scripts/xfd-milestone-audit.ts\n`);
		return 1;
	}
	const tmp = `${target}.tmp`;
	writeFileSync(tmp, rendered);
	renameSync(tmp, target);
	process.stdout.write(`wrote ${AUDIT_PATH}\n`);
	return 0;
}

if (import.meta.main) process.exit(main());
