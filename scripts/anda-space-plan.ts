#!/usr/bin/env bun
/**
 * XFD-73 (Phase 136): Anda Space provisioning PLAN command — dry-run diff only.
 *
 * Usage: bun scripts/anda-space-plan.ts [--existing=<space,space,...>] [--apply]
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
// Usage validation first: unknown or duplicated flags are exit 2 even alongside --apply.
const existingArgs = args.filter((arg) => arg.startsWith("--existing="));
const unknown = args.filter((arg) => !arg.startsWith("--existing=") && arg !== "--apply");
if (unknown.length > 0 || existingArgs.length > 1) {
	console.error(`usage: bun scripts/anda-space-plan.ts [--existing=<space,space,...>] [--apply]`);
	process.exit(2);
}
if (args.includes("--apply")) {
	const refused = applySpacePlan(planSpaceProvisioning(desiredSpaces(SURFACES), []));
	console.error(`refused: ${refused.reason}`);
	process.exit(2);
}
const existingArg = existingArgs[0];
const existing = (existingArg?.slice("--existing=".length) ?? "")
	.split(",")
	.map((space) => space.trim())
	.filter((space) => space !== "");
const plan = planSpaceProvisioning(desiredSpaces(SURFACES), existing);
for (const entry of plan.entries) {
	if (entry.action === "refuse") console.log(`refuse ${entry.space} (${entry.reason})`);
	else console.log(`${entry.action} ${entry.space}`);
}
console.log(`plan: ${plan.creates} to create, ${plan.existing} exist, ${plan.refused} refused (dry-run; nothing provisioned)`);
process.exit(plan.refused > 0 ? 1 : 0);
