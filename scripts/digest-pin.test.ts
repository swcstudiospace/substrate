/**
 * Digest-pin inventory (phase 137, XFD-87): every prod/twin container image
 * reference under `infra/` — plus the install script the units cite as their
 * parity source — is either pinned by digest (`@sha256:<64 hex>`, the
 * Databend precedent in `infra/vps/substrate-prod-databend.service`) or a
 * dated exception below. A digest is never invented here: an exception stays
 * until an operator records the live digest in the unit, at which point the
 * reference is pinned and its exception deleted.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");

/** Image references with neither a recorded digest nor a dated exception fail this suite. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
	"docker.dragonflydb.io/dragonflydb/dragonfly:v2.1": "2026-12-22: no digest recorded in repo; pin from the live container when recorded",
	"ghcr.io/huggingface/text-embeddings-inference:1.5.0-cpu": "2026-12-22: no digest recorded in repo; pin from the live container when recorded",
	"ghcr.io/hkuds/lightrag:v1.5.7": "2026-12-22: no digest recorded in repo; pin from the live container when recorded",
	"timescale/timescaledb:2.15.3-pg16": "2026-12-22: no digest recorded in repo; pin from the live container when recorded",
	"greptime/greptimedb:v1.1.4": "2026-12-22: no digest recorded in repo; pin from the live container when recorded",
	"hindsight-api:0.9.1": "2026-12-22: no digest recorded in repo; pin from the live container when recorded",
	"linuxserver/webtop:ubuntu-xfce": "2026-12-22: desktop image, --pull never; no digest recorded in repo",
	"node:24-bookworm-slim": "2026-12-22: sandbox base image built locally; no digest recorded in repo",
};

const PINNED = /@sha256:[0-9a-f]{64}$/;
/** A registry/path/name token carrying a `:tag` or `@digest` — the shape of an image reference. Bare official images (`postgres:16`) have no `/`. */
const IMAGE_TOKEN = /^[a-z0-9][a-z0-9._-]*(?::[0-9]+)?(?:\/[a-z0-9._-]+)*(?:(?::[A-Za-z0-9._-]+)|(?:@[^\s"']+))?$/;

/** Strip surrounding quotes and trailing shell separators from one token. */
function cleanToken(token: string): string {
	return token.replace(/^["']+/, "").replace(/["']+$/, "").replace(/[,;]+$/, "");
}

/** The image reference carried by one raw value: a `${VAR:-default}` yields its default, quotes are stripped. */
function refFromValue(raw: string): string {
	const value = raw.trim();
	const templated = value.match(/^\$\{[A-Za-z_][A-Za-z0-9_]*(?::-([^}]+))?\}$/) ?? value.match(/:-([^}\s"']+)/);
	if (templated?.[1]) return cleanToken(templated[1]);
	return cleanToken(value.split(/\s+/)[0] ?? "");
}

function filesUnder(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) out.push(...filesUnder(path));
		else out.push(path);
	}
	return out;
}

/** Image references in one file's text: `docker run` tokens, `*_IMAGE=` assignments, YAML `image:` values and `FROM` lines. Backslash-continued lines are joined first, and quoted tokens keep their contents. */
export function imageReferences(text: string): string[] {
	const refs = new Set<string>();
	const logical = text.replace(/\\\r?\n/g, " ");
	for (const rawLine of logical.split("\n")) {
		const line = rawLine.trim();
		if (line.startsWith("#") || line.startsWith("//")) continue;
		const dockerRun = line.match(/\bdocker\s+run\b(.*)$/);
		if (dockerRun?.[1]) {
			for (const token of dockerRun[1].split(/\s+/)) {
				const ref = cleanToken(token);
				if (IMAGE_TOKEN.test(ref) && /[@:]/.test(ref.split("/").pop() ?? "") && !/:\d+:\d+/.test(ref) && !/^\d+\.\d+\.\d+\.\d+:/.test(ref)) refs.add(ref);
			}
		}
		const assignment = line.match(/^[A-Z0-9_]*IMAGE\s*[:=]\s*(.+)$/);
		if (assignment?.[1]) {
			const ref = refFromValue(assignment[1]);
			if (ref && !ref.startsWith("$")) refs.add(ref);
		}
		const yamlImage = line.match(/^(?:-\s*)?image:\s*(.+)$/);
		if (yamlImage?.[1]) {
			const ref = refFromValue(yamlImage[1]);
			if (ref && !ref.startsWith("$")) refs.add(ref);
		}
		const from = line.match(/^FROM\s+(\S+)/);
		if (from?.[1]) refs.add(cleanToken(from[1]));
	}
	return [...refs].filter((ref) => ref !== "");
}

const SCANNED = [
	...filesUnder(join(ROOT, "infra")).filter((path) => {
		const base = path.split("/").pop() ?? "";
		return (
			/\.(service|sh|ya?ml|env)(\.|$)/.test(path) ||
			/(^|\/)Dockerfile(\.|$)/.test(path) ||
			base.startsWith(".env") ||
			base.includes(".env.") ||
			base.includes("compose")
		);
	}),
	join(ROOT, "scripts/substrate-install.sh"),
];

describe("digest-pin inventory (XFD-87)", () => {
	test("the scan reaches the Databend precedent and the units that cite it", () => {
		const all = SCANNED.flatMap((path) => imageReferences(readFileSync(path, "utf8")));
		expect(all).toContain("datafuselabs/databend@sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8");
		expect(all.length).toBeGreaterThan(5);
	});

	test("every prod/twin image reference is digest-pinned or a dated exception", () => {
		const offenders: string[] = [];
		for (const path of SCANNED) {
			for (const ref of imageReferences(readFileSync(path, "utf8"))) {
				if (!PINNED.test(ref) && !(ref in EXCEPTIONS)) offenders.push(`${relative(ROOT, path)}: ${ref}`);
			}
		}
		expect(offenders).toEqual([]);
	});

	test("every exception is dated and still names a reference the scan finds (no stale rows)", () => {
		const found = new Set(SCANNED.flatMap((path) => imageReferences(readFileSync(path, "utf8"))));
		for (const [ref, why] of Object.entries(EXCEPTIONS)) {
			expect(found.has(ref)).toBe(true);
			expect(why).toMatch(/^\d{4}-\d{2}-\d{2}:/);
		}
	});
});
