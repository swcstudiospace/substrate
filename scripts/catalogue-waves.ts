#!/usr/bin/env bun
/**
 * The Plane projection of the catalogue's delivery waves (CDP-165-04). Offline: it prints the arguments of
 * `plane_sync_plan` for one wave, to be sent when the owner approves that wave.
 *
 *   bun scripts/catalogue-waves.ts            the waves and their features
 *   bun scripts/catalogue-waves.ts <wave>     one JSON payload per line for wave <wave> (from 1)
 *
 * Every wave is written under the same plan key and each issue is keyed by its feature id, so sending a wave
 * again, or after the waves have been re-planned, updates the same issues. Exits 1 without printing a payload
 * when a catalogue status claims more than the code and evidence show (CDP-165-03).
 */
import { auditStatus } from "../packages/mcp-server/src/dataplane/catalogue/audit.ts";
import { FEATURES } from "../packages/mcp-server/src/dataplane/catalogue/index.ts";
import type { FeatureSpec } from "../packages/mcp-server/src/dataplane/catalogue/spec.ts";
import { planWaves } from "../packages/mcp-server/src/dataplane/catalogue/waves.ts";
import { FEATURE_MODULES } from "../packages/mcp-server/src/dataplane/engine/registry.ts";

const PLAN_KEY = "cdp-v123";
/** The most issues one `plane_sync_plan` call takes. */
const MAX_ISSUES = 200;
const PRIORITY = { P0: "urgent", P1: "high", P2: "medium" } as const;
const COLUMN = { catalogued: "unstarted", specified: "unstarted", built: "started", verified: "completed" } as const;

const all: readonly FeatureSpec<Record<string, unknown>>[] = FEATURES;
const specs = new Map<string, FeatureSpec<Record<string, unknown>>>(all.map((spec) => [spec.id, spec]));

export interface PlanIssue {
	readonly key: string;
	readonly title: string;
	readonly description: string;
	readonly priority: (typeof PRIORITY)[keyof typeof PRIORITY];
	readonly column: (typeof COLUMN)[keyof typeof COLUMN];
}

export interface PlanPayload {
	readonly key: string;
	readonly issues: readonly PlanIssue[];
}

/** Features with code: a registered module here, or sqlite-stored and so implemented in the swarm repository. */
export function implementedFeatures(): ReadonlySet<string> {
	return new Set([...FEATURE_MODULES.map((module) => module.id), ...FEATURES.filter((spec) => spec.store.startsWith("sqlite:")).map((spec) => spec.id)]);
}

function issueOf(spec: FeatureSpec<Record<string, unknown>>, wave: number): PlanIssue {
	const dependsOn = spec.dependsOn.length === 0 ? "nothing" : spec.dependsOn.join(", ");
	return {
		key: `${PLAN_KEY}-${spec.id}`,
		title: `${spec.id} ${spec.name}`,
		description: `${spec.problem}\n\nWave ${wave}. ${spec.priority}. Depends on ${dependsOn}. Status: ${spec.status}.\n\n${spec.acceptance.map((line) => `- ${line}`).join("\n")}`,
		priority: PRIORITY[spec.priority],
		column: COLUMN[spec.status],
	};
}

/** The `plane_sync_plan` calls for wave `wave` (from 1), each within the tool's issue limit. */
export function wavePayloads(wave: number): PlanPayload[] {
	const waves = planWaves(FEATURES);
	const ids = waves[wave - 1];
	if (ids === undefined) throw new RangeError(`no wave ${wave}: there are waves 1 to ${waves.length}`);
	const issues = ids.flatMap((id) => {
		const spec = specs.get(id);
		return spec === undefined ? [] : [issueOf(spec, wave)];
	});
	return Array.from({ length: Math.ceil(issues.length / MAX_ISSUES) }, (_, at) => ({ key: PLAN_KEY, issues: issues.slice(at * MAX_ISSUES, (at + 1) * MAX_ISSUES) }));
}

if (import.meta.main) {
	const problems = auditStatus(FEATURES, implementedFeatures());
	const arg = process.argv[2];
	if (problems.length > 0) {
		console.error(problems.join("\n"));
		process.exitCode = 1;
	} else if (arg === undefined) {
		for (const [at, ids] of planWaves(FEATURES).entries()) console.log(`wave ${at + 1} (${ids.length}): ${ids.join(" ")}`);
	} else {
		for (const payload of wavePayloads(Number(arg))) console.log(JSON.stringify(payload));
	}
}
