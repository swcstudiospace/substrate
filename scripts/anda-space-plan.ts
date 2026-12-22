#!/usr/bin/env bun
/**
 * XFD-73 (Phase 136): Anda Space provisioning PLAN command — dry-run diff only.
 *
 * Usage: bun scripts/anda-space-plan.ts [--existing=<space,space,...> | --existing <space,space,...>] [--apply]
 *
 * Prints the create/exists/refuse diff for the desired spaces
 * (`sub-<surface>` for every substrate surface, plus `sub-shared`) against the
 * existing spaces named by --existing (comma-separated; empty when omitted).
 * `--apply` is refused: the apply path is absent by design — provisioning is
 * an operator action outside this codebase, and this command never provisions.
 * Exit 0 = plan printed, 1 = refused entries present, 2 = usage/apply refused.
 */
import { applySpacePlan, planSpaceProvisioning, desiredSpaces } from "../packages/mcp-server/src/anda/space-plan.ts";
import { SURFACES } from "../packages/mcp-server/src/types.ts";

const args = Bun.argv.slice(2);
const usage = (): never => {
	console.error(`usage: bun scripts/anda-space-plan.ts [--existing=<space,space,...>] [--apply]`);
	process.exit(2);
};
let existingValue: string | undefined;
let apply = false;
for (let i = 0; i < args.length; i++) {
	const arg = args[i] ?? "";
	if (arg === "--apply") {
		if (apply) usage();
		apply = true;
	} else if (arg.startsWith("--existing=")) {
		if (existingValue !== undefined) usage();
		existingValue = arg.slice("--existing=".length);
	} else if (arg === "--existing") {
		const next = args[i + 1];
		if (existingValue !== undefined || next === undefined || next.startsWith("--")) usage();
		existingValue = args[++i] ?? "";
	} else usage();
}
if (apply) {
	const refused = applySpacePlan(planSpaceProvisioning(desiredSpaces(SURFACES), []));
	console.error(`refused: ${refused.reason}`);
	process.exit(2);
}
if (existingValue !== undefined && (existingValue.trim() === "" || existingValue.split(",").some((part) => part.trim() === ""))) usage();
const existing = (existingValue ?? "").split(",").map((space) => space.trim()).filter((space) => space !== "");
// Control/whitespace in a name would forge extra plan lines in logs; refuse at usage instead of printing it.
if (existing.some((space) => /[\s\p{Cc}]/u.test(space))) usage();
const safe = (value: string): string => value.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, (c) => `\\u${c.codePointAt(0)?.toString(16).padStart(4, "0")}`);
const plan = planSpaceProvisioning(desiredSpaces(SURFACES), existing);
for (const entry of plan.entries) {
	if (entry.action === "refuse") console.log(`refuse ${safe(entry.space)} (${safe(entry.reason)})`);
	else console.log(`${entry.action} ${safe(entry.space)}`);
}
console.log(`plan: ${plan.creates} to create, ${plan.existing} exist, ${plan.refused} refused (dry-run; nothing provisioned)`);
process.exit(plan.refused > 0 ? 1 : 0);
