/**
 * The recall suites as an operator run (KB Module Programme Wave 2):
 *
 *   bun packages/mcp-server/src/corpus/recall-suites-run.ts [--project <name>] [--json]
 *
 * Runs the per-project ground-truth suites against the live docs plane and prints one line per
 * probe. Exits 0 only when every selected suite passes; exits 1 when any probe fails (an empty
 * corpus and a degraded extraction both fail, by design); exits 2 on a usage error. This is the
 * acceptance gate at the end of an ingestion run — see docs/runbooks/kb-ingestion.md.
 */
import { lightragFromEnv } from "../config.ts";
import { RECALL_SUITES, runRecallSuite } from "./recall-suites.ts";

function exitUsage(message: string): never {
	process.stderr.write(`recall-suites: ${message}\n`);
	process.exit(2);
}

const args = process.argv.slice(2);
const projects: string[] = [];
let asJson = false;
for (let i = 0; i < args.length; i++) {
	if (args[i] === "--project") {
		const raw = args[++i];
		if (raw === undefined || raw === "") exitUsage("--project needs a project name");
		projects.push(raw);
	} else if (args[i] === "--json") {
		asJson = true;
	} else {
		exitUsage(`unknown argument ${args[i]}`);
	}
}

const lightrag = lightragFromEnv(process.env);
if (lightrag === null) exitUsage("LIGHTRAG_URL is not set");

const selected = projects.length === 0 ? RECALL_SUITES : RECALL_SUITES.filter((suite) => projects.includes(suite.project));
if (selected.length === 0) exitUsage(`no suite matches: ${projects.join(", ")}`);

let allPass = true;
for (const suite of selected) {
	const result = await runRecallSuite(lightrag, suite);
	allPass &&= result.pass;
	if (asJson) {
		process.stdout.write(`${JSON.stringify(result)}\n`);
	} else {
		for (const probe of result.probes) {
			const detail = probe.pass ? "pass" : `FAIL ${probe.failures.join(",")}${probe.missing.length > 0 ? ` missing=${probe.missing.join("|")}` : ""}${probe.reason !== null ? ` reason=${probe.reason}` : ""}`;
			process.stdout.write(`recall-suites: ${result.project}/${probe.id}: ${detail}\n`);
		}
		process.stdout.write(`recall-suites: ${result.project}: ${result.pass ? "PASS" : "FAIL"}\n`);
	}
}
process.exit(allPass ? 0 : 1);
