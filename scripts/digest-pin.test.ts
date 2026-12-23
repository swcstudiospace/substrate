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
	"substrate-superset-twin:6.1.0": "2026-12-24: the tag compose builds from infra/superset; never pulled",
};

const PINNED = /@sha256:[0-9a-f]{64}$/;
/** A registry/path/name token carrying a `:tag` or `@digest` — the shape of an image reference. Bare official images (`postgres:16`) have no `/`. */
const IMAGE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]*(?::[0-9]+)?(?:\/[A-Za-z0-9._-]+)*(?:(?::[A-Za-z0-9._-]+)|(?:@[a-z0-9]+:[^\s"']+))?$/;
/** Flags whose value is never an image (paths, mounts, hosts, env): both `--flag=value` and `--flag value` forms are skipped. */
const NON_IMAGE_FLAGS = new Set(["--mount", "--volume", "-v", "--add-host", "--env", "-e", "--label", "-l", "--name", "--network", "--publish", "-p", "--workdir", "-w", "--user", "-u", "--entrypoint", "--env-file", "--hostname", "--dns", "--device", "--tmpfs", "--restart", "--pull", "--health-cmd", "--model-id", "--memory", "-m", "--memory-swap", "--shm-size", "--cpus", "--stop-timeout", "--health-interval", "--health-timeout", "--health-retries", "--health-start-period", "--platform", "--runtime", "--security-opt", "--cap-add", "--cap-drop", "--sysctl", "--ulimit", "--log-opt", "--dns-opt", "--group-add", "--expose", "--cidfile", "--gpus", "--ip", "--ip6", "--mac-address", "--device-cgroup-rule", "--stop-signal", "--attach", "-a", "--storage-opt", "--label-file", "--secret", "--cgroup-parent", "--device-read-bps", "--device-write-bps", "--device-read-iops", "--device-write-iops", "--oom-score-adj", "--blkio-weight", "--blkio-weight-device", "--cpu-period", "--cpu-quota", "--cpu-rt-period", "--cpu-rt-runtime", "--cpu-shares", "-c", "--cpu-count", "--cpu-percent", "--cpuset-cpus", "--cpuset-mems", "--kernel-memory", "--memory-reservation", "--memory-swappiness", "--pids-limit", "--cgroupns", "--ipc", "--pid", "--uts", "--userns", "--log-driver", "--dns-search", "--domainname", "--link", "--network-alias", "--annotation", "--volume-driver"]);

/** Strip surrounding quotes, subshell parentheses and trailing shell separators from one token. */
function cleanToken(token: string): string {
	return token.replace(/^["'(]+/, "").replace(/["')]+$/, "").replace(/[,;]+$/, "");
}

/** Split shell text into tokens honouring single/double quotes: a quoted value containing spaces stays one token, quotes removed. */
function shellTokens(text: string): string[] {
	const tokens: string[] = [];
	let cur = "";
	let quote: string | null = null;
	let has = false;
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i] as string;
		if (quote !== null) {
			if (ch === quote) quote = null;
			else if (ch === "\\" && quote === '"' && i + 1 < text.length) { cur += text[i + 1]; i += 1; }
			else cur += ch;
			has = true;
			continue;
		}
		if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
		if (ch === "\\" && i + 1 < text.length) { cur += text[i + 1]; i += 1; has = true; continue; }
		if (/\s/.test(ch)) { if (has) { tokens.push(cur); cur = ""; has = false; } continue; }
		cur += ch;
		has = true;
	}
	if (has) tokens.push(cur);
	return tokens;
}

/** Index of the first unquoted shell separator (`;`, `|`, `&`) in text, or text length: separators inside quotes (or escaped) are data, not run boundaries. */
function unquotedSeparatorIndex(text: string): number {
	let quote: string | null = null;
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i] as string;
		if (quote !== null) {
			if (ch === "\\" && quote === '"') i += 1;
			else if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'") { quote = ch; continue; }
		if (ch === "\\") { i += 1; continue; }
		if (ch === ";" || ch === "|" || ch === "&") return i;
	}
	return text.length;
}

/** The image reference carried by one raw value, quotes stripped. Any `${VAR}` or `${VAR:-default}` (whole-token or embedded in a larger token) yields `${VAR}` with the default stripped: the environment can supply VAR at runtime, so the `:-default` never proves the pulled image, wherever it sits in the token; only a same-file literal assignment (see `inventoryReferences`) proves it. */
function refFromValue(raw: string): string {
	const value = raw.trim();
	const whole = value.match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]+))?\}$/);
	if (whole?.[1]) return `\${${whole[1]}}`;
	const first = value.split(/\s+/)[0] ?? "";
	if (first.includes("${")) return cleanToken(first.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, "${$1}"));
	return cleanToken(first);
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

/** Markdown link destinations in `text`, read over the whole text (backslash-continued lines joined first) so a destination wrapping across lines still yields its full target. Whitespace inside the parentheses is link wrapping, not data, so it is removed before the destination (and any title) is read. */
export function splitMarkdownLinks(text: string): string[] {
	const joined = text.replace(/\\\r?\n/g, " ");
	const links: string[] = [];
	for (const match of joined.matchAll(/\]\(\s*([^)]*?)\s*\)/gs)) {
		const raw = (match[1] ?? "").replace(/\s+/g, "");
		const dest = raw.startsWith("<") ? (raw.match(/^<([^>]+)>/)?.[1] ?? raw) : (raw.split(/["']/)[0] ?? "");
		if (dest) links.push(dest);
	}
	return links;
}

/** Image references in one file's text: `docker run` tokens, `*_IMAGE=` assignments, YAML `image:` values and `FROM` lines. Backslash-continued lines are joined first, and quoted tokens keep their contents. */
export function imageReferences(text: string): string[] {
	const refs = new Set<string>();
	const assignments: Array<{ name: string; ref: string; fallback: string | undefined }> = [];
	const dockerImageVars = new Set<string>();
	const noteImageVar = (value: string) => {
		for (const m of refFromValue(value).matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) if (m[1]) dockerImageVars.add(m[1]);
	};
	const logical = text.replace(/\\\r?\n/g, " ");
	// Bundled textbook supplementary files are inventoried like images: a wrapped markdown
	// link to one must enter the pin inventory (and fail unpinned), never slip past per-line.
	for (const link of splitMarkdownLinks(text)) if (link.includes("DataFiles/Supplementary/")) refs.add(link);
	for (const rawLine of logical.split("\n")) {
		const line = rawLine.trim();
		if (line.startsWith("#") || line.startsWith("//")) continue;
		for (const dockerRun of line.matchAll(/\bdocker\s+(?:container\s+)?run\b/g)) {
			// Each `docker run` on a chained line (`;`, `&&`, `||`, `|`, single `&`) is its own run: its first positional is its image, even when bare.
			const rest = line.slice(dockerRun.index + dockerRun[0].length);
			const segment = rest.slice(0, unquotedSeparatorIndex(rest));
			let seenPositional = false;
			const tokens = shellTokens(segment);
			for (let i = 0; i < tokens.length; i += 1) {
				const raw = cleanToken(tokens[i] as string);
				if (NON_IMAGE_FLAGS.has(raw.split("=")[0] as string)) { if (!raw.includes("=")) i += 1; continue; }
				// `--image` forms are read before the `=` filter below, which would otherwise drop `--image=ref`.
				const imageFlag = raw.match(/^--image=(.+)$/);
				if (imageFlag?.[1]) { refs.add(refFromValue(imageFlag[1])); noteImageVar(imageFlag[1]); continue; }
				if (raw === "--image") {
					const next = tokens[i + 1];
					if (next !== undefined) { refs.add(refFromValue(cleanToken(next))); noteImageVar(cleanToken(next)); }
					i += 1;
					continue;
				}
				// Remaining flags are boolean (`--rm`, `-d`), `--flag=value`, or attached shorthand (`-p8080:80`, `-eFOO=bar`): neither consumes the first-positional slot nor the next token. Value-taking flags are in NON_IMAGE_FLAGS above.
				if (raw === "--" || raw.startsWith("--") || /^-[A-Za-z]/.test(raw)) continue;
				if (raw.startsWith("/") || raw.startsWith(".") || raw.includes("=") || raw.includes(",")) { seenPositional = true; continue; }
				const ref = raw;
				if (/\$(?:\{|[A-Za-z_])/.test(ref)) { refs.add(refFromValue(ref)); noteImageVar(ref); seenPositional = true; continue; }
				// The first positional token is the image even when bare (`docker run myimage`); later
				// tokens are command arguments and keep the stricter `/` or `:tag`/`@digest` shape.
				// Every positional consumes the slot, whether or not it matches the image shape.
				const firstPositional = !seenPositional;
				seenPositional = true;
				if (IMAGE_TOKEN.test(ref) && !/:\d+:\d+/.test(ref) && !/^[a-z0-9][a-z0-9._-]*:\d+$/.test(ref) && (firstPositional || /[@:]/.test(ref.split("/").pop() ?? "") || ref.includes("/"))) { refs.add(ref); }
			}
		}
		// A variable named for an image may hold any image-shaped or variable value. Any other variable is
		// scanned for an image-shaped value (tagged, or an untagged slash path), so `PAYLOAD=attacker/image`
		// and `PAYLOAD=myimage:1.0` cannot slip past; host:port values and dotted file/model paths are not images.
		const assignment = line.match(/^(?:(?:ARG|ENV)\s+|export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*[:=]\s*(.+)$/);
		if (assignment?.[1] && assignment[2]) {
			const ref = refFromValue(assignment[2]);
			const fallback = cleanToken(shellTokens(assignment[2])[0] ?? assignment[2]).match(/^\$\{[A-Za-z_][A-Za-z0-9_]*:-([^}\s"']+)\}$/)?.[1];
			assignments.push({ name: assignment[1], ref, fallback });
			// `NAME="${NAME:-literal}"` ships `literal` unless the operator overrides it, so the literal is inventoried too: the gate checks what the repo installs by default. An image-named variable inventories its untagged literal too (`IMAGE="${IMAGE:-myreg/app}"`); a non-image name needs a tagged slash path, so file/model defaults stay out.
			if (fallback && IMAGE_TOKEN.test(fallback) && !/:\d+:\d+/.test(fallback) && !/^[a-z0-9][a-z0-9._-]*:\d+$/.test(fallback) && (/image/i.test(assignment[1]) || (/[:@]/.test(fallback.split("/").pop() ?? "") && fallback.includes("/")))) refs.add(fallback);
			const tagged = IMAGE_TOKEN.test(ref) && /[:@]/.test(ref.split("/").pop() ?? "");
			const namedForImage = /image/i.test(assignment[1]) && !/^\$[({]/.test(ref) && (ref.startsWith("$") || /\$(?:\{|[A-Za-z_])/.test(ref) || (IMAGE_TOKEN.test(ref) && (ref.includes("/") || tagged)));
			const passedThrough = /image/i.test(assignment[1]) && /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(ref);
			const imageShaped = IMAGE_TOKEN.test(ref) && !/:\d+:\d+/.test(ref) && !/^[a-z0-9][a-z0-9._-]*:\d+$/.test(ref) && (tagged || (ref.includes("/") && /^[A-Z][A-Z0-9_]*$/.test(assignment[1]) && !(ref.split("/").pop() ?? "").includes(".")));
			if (ref && !ref.startsWith("/") && !ref.startsWith(".") && (namedForImage || passedThrough || imageShaped)) refs.add(ref);
		}
		const yamlImage = line.match(/^(?:-\s*)?image:\s*(.+)$/);
		if (yamlImage?.[1]) {
			const ref = refFromValue(yamlImage[1]);
			if (ref) refs.add(ref);
			noteImageVar(yamlImage[1]);
		}
		const from = line.match(/^FROM\s+(.+)$/i);
		if (from?.[1]) {
			const parts = shellTokens(from[1]);
			for (let i = 0; i < parts.length; i += 1) {
				const token = cleanToken(parts[i] as string);
				if (token.startsWith("--")) { if (!token.includes("=")) i += 1; continue; }
				if (token) { refs.add(refFromValue(token)); noteImageVar(token); }
				break;
			}
		}
	}
	// A variable used as the `docker run` image is inventoried at its literal assignment, in any image shape
	// (bare, untagged slash, or tagged without a slash), even when the name does not say "image".
	// Passthroughs resolve transitively (`payload=attacker/image` -> `image_var=${payload}` -> `docker run $image_var`).
	for (let changed = true; changed; ) {
		changed = false;
		for (const { name, ref } of assignments) {
			if (!dockerImageVars.has(name)) continue;
			for (const m of ref.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) {
				if (m[1] && !dockerImageVars.has(m[1])) { dockerImageVars.add(m[1]); changed = true; }
			}
		}
	}
	for (const { name, ref, fallback } of assignments) {
		if (!dockerImageVars.has(name)) continue;
		if (fallback && IMAGE_TOKEN.test(fallback) && !/:\d+:\d+/.test(fallback) && !/^[a-z0-9][a-z0-9._-]*:\d+$/.test(fallback)) refs.add(fallback);
		if (!ref || ref.startsWith("/") || ref.startsWith(".") || ref.startsWith("$") || ref.startsWith("-")) continue;
		if (/\$(?:\{|[A-Za-z_])/.test(ref)) { refs.add(refFromValue(ref)); continue; }
		if (!IMAGE_TOKEN.test(ref) || /:\d+:\d+/.test(ref) || /^[a-z0-9][a-z0-9._-]*:\d+$/.test(ref)) continue;
		refs.add(ref);
	}
	return [...refs].filter((ref) => ref !== "");
}

/** A bare `$NAME` whose literal is assigned in the same file is already inventoried through that assignment. */
function inventoryReferences(text: string): string[] {
	return imageReferences(text).filter((ref) => {
		const name = ref.match(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/)?.[1];
		return name === undefined || !new RegExp(`^\\s*(?:(?:ARG|ENV)\\s+|export\\s+)?${name}\\s*[:=]`, "m").test(text);
	});
}

/** The infra files that can name an image (units, scripts, YAML, env, Dockerfiles, compose) plus the installer. */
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

/** The exact exception set at phase 137. Exceptions only shrink: adding one requires editing this baseline in the same change, so a new unpinned reference cannot slip in by appending to EXCEPTIONS alone. */
const EXPECTED_EXCEPTIONS: readonly string[] = [
	"docker.dragonflydb.io/dragonflydb/dragonfly:v2.1",
	"ghcr.io/hkuds/lightrag:v1.5.7",
	"ghcr.io/huggingface/text-embeddings-inference:1.5.0-cpu",
	"greptime/greptimedb:v1.1.4",
	"hindsight-api:0.9.1",
	"linuxserver/webtop:ubuntu-xfce",
	"node:24-bookworm-slim",
	"substrate-superset-twin:6.1.0",
	"timescale/timescaledb:2.15.3-pg16",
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
			for (const ref of inventoryReferences(readFileSync(path, "utf8"))) {
				if (!PINNED.test(ref) && !Object.hasOwn(EXCEPTIONS, ref)) offenders.push(`${relative(ROOT, path)}: ${ref}`);
			}
		}
		expect(offenders).toEqual([]);
	});

	test("every exception is dated and still names a reference the scan finds (no stale rows)", () => {
		const found = new Set(SCANNED.flatMap((path) => inventoryReferences(readFileSync(path, "utf8"))));
		for (const [ref, why] of Object.entries(EXCEPTIONS)) {
			expect(found.has(ref)).toBe(true);
			expect(PINNED.test(ref)).toBe(false);
			expect(why).toMatch(/^\d{4}-\d{2}-\d{2}:/);
		}
		// Exceptions only shrink: the set is pinned to the baseline above, and every unpinned reference found is exactly that set.
		expect(Object.keys(EXCEPTIONS).sort()).toEqual([...EXPECTED_EXCEPTIONS].sort());
		expect([...found].filter((ref) => !PINNED.test(ref)).sort()).toEqual(Object.keys(EXCEPTIONS).sort());
	});

	test("docker run tokenisation keeps quoted values together and reads the attached --image= form", () => {
		const refs = imageReferences('docker run --env "GREETING=hello world" --image=unpinned.example/app:1.0 "quoted.example/img:2"');
		expect(refs).toContain("unpinned.example/app:1.0");
		expect(refs).toContain("quoted.example/img:2");
		expect(refs).not.toContain("world");
		expect(refs.some((ref) => ref.includes(" "))).toBe(false);
	});

	test("docker run scan includes an unpinned IP:port-registry image but not a bare host:port", () => {
		const refs = imageReferences("docker run 10.0.0.1:5000/app:v1 10.0.0.1:5000");
		expect(refs).toContain("10.0.0.1:5000/app:v1");
		expect(refs).not.toContain("10.0.0.1:5000");
	});

	test("docker run scan skips mount/volume path values and reads uppercase registry paths", () => {
		const refs = imageReferences("docker run --mount type=bind,source=/host/path,target=/app --volume /data:/data:ro --add-host app localhost:5000 MyReg.Example/App:v1 /bin/sh");
		expect(refs).toContain("MyReg.Example/App:v1");
		expect(refs.some((r) => r.includes("/host/path") || r.includes("/data:") || r.includes("/bin/sh") || r.includes("localhost"))).toBe(false);
	});

	test("docker run scan excludes a bare host:port non-image argument", () => {
		const refs = imageReferences("docker run --add-host app localhost:5000 myregistry:5000 example/app:v1");
		expect(refs).toContain("example/app:v1");
		expect(refs).not.toContain("localhost:5000");
		expect(refs).not.toContain("myregistry:5000");
	});

	test("an image routed through a variable without a default is scanned, not dropped", () => {
		expect(imageReferences('image: "${SOME_IMAGE}"')).toContain("${SOME_IMAGE}");
		expect(imageReferences('SOME_IMAGE="${SOME_IMAGE}"')).toContain("${SOME_IMAGE}");
	});

	test("docker run records untagged and variable images, assignment prefixes and FROM flags are scanned", () => {
		expect(imageReferences("docker run myreg/app")).toContain("myreg/app");
		expect(imageReferences("docker run $IMAGE")).toContain("$IMAGE");
		expect(imageReferences("docker run --image $IMAGE")).toContain("$IMAGE");
		expect(imageReferences("docker run --image=${IMAGE:-myreg/app:1}")).toContain("${IMAGE}");
		expect(imageReferences("ARG IMAGE=myreg/app:1")).toContain("myreg/app:1");
		expect(imageReferences("export APP_IMAGE=myreg/app:1")).toContain("myreg/app:1");
		expect(imageReferences("image_name=myreg/app:1")).toContain("myreg/app:1");
		const from = imageReferences("FROM --platform=linux/amd64 img:tag AS base");
		expect(from).toContain("img:tag");
		expect(from).not.toContain("--platform=linux/amd64");
	});

	test("a bare single-component docker run image and a non-image-named payload assignment are scanned", () => {
		expect(imageReferences("docker run myimage")).toContain("myimage");
		const payload = imageReferences("PAYLOAD=attacker/image:tag\ndocker run ${PAYLOAD:-pinned.example/app@sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8}");
		expect(payload).toContain("attacker/image:tag");
	});

	test("boolean and --flag=value prefixes and separate --platform do not hide a bare image", () => {
		expect(imageReferences("docker run --rm myimage")).toContain("myimage");
		expect(imageReferences("docker run --platform=linux/amd64 myimage")).toContain("myimage");
		const separate = imageReferences("docker run --platform linux/amd64 myimage");
		expect(separate).toContain("myimage");
		expect(separate).not.toContain("linux/amd64");
	});

	test("a second docker run chained on one logical line is scanned as its own run, bare image included", () => {
		const pin = "847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8";
		expect(imageReferences(`docker run pinned@sha256:${pin}; docker run evilbare`)).toContain("evilbare");
		expect(imageReferences("true && docker run evilbare")).toContain("evilbare");
		expect(imageReferences(`docker run pinned@sha256:${pin} && docker run evilbare --rm`)).toContain("evilbare");
		expect(imageReferences(`docker run pinned@sha256:${pin} & docker run evilbare`)).toContain("evilbare");
		expect(imageReferences("(docker run evilbare)")).toContain("evilbare");
		expect(imageReferences(`(docker run pinned@sha256:${pin})`)).toContain(`pinned@sha256:${pin}`);
	});

	test("a payload variable without a slash or a tag is inventoried at its assignment", () => {
		expect(imageReferences("PAYLOAD=attacker/image")).toContain("attacker/image");
		expect(imageReferences("PAYLOAD=myimage:1.0")).toContain("myimage:1.0");
		const viaRun = imageReferences("PAYLOAD=attacker/image\ndocker run ${PAYLOAD:-pinned.example/app@sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8}");
		expect(viaRun).toContain("attacker/image");
	});

	test("a templated default embedded in a larger token never proves the image, and a lowercase YAML-routed payload is inventoried", () => {
		const pin = "847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8";
		expect(imageReferences(`docker run \${PAYLOAD:-pinned@sha256:${pin}}/x`)).toContain(`\${PAYLOAD}/x`);
		expect(imageReferences(`docker run registry/\${PAYLOAD:-pinned@sha256:${pin}}`)).toContain("registry/${PAYLOAD}");
		expect(imageReferences(`payload=attacker/image\nimage: \${payload:-pinned@sha256:${pin}}`)).toContain("attacker/image");
	});

	test("an installer default is inventoried, so an unpinned one cannot hide behind an override variable", () => {
		expect(imageReferences(`TIMESCALE_IMAGE="\${TIMESCALE_IMAGE:-timescale/timescaledb:2.15.3-pg16}"`)).toContain("timescale/timescaledb:2.15.3-pg16");
		expect(imageReferences(`INDEX_IMAGE="\${INDEX_IMAGE:-hindsight-api:0.9.1}"`)).toContain("hindsight-api:0.9.1");
		expect(imageReferences(`ADDR="\${ADDR:-127.0.0.1:5432}"`)).not.toContain("127.0.0.1:5432");
	});

	test("a systemd template unit name is not an image reference", () => {
		expect(imageReferences("OnFailure=substrate-alert@%n.service")).toEqual([]);
		expect(imageReferences("PAYLOAD=attacker/image@sha256:abc")).toContain("attacker/image@sha256:abc");
	});

	test("an untagged self-default and a transitive lowercase passthrough are inventoried", () => {
		expect(imageReferences('IMAGE="${IMAGE:-myreg/app}"')).toContain("myreg/app");
		expect(imageReferences("payload=attacker/image\nimage_var=${payload}\ndocker run ${image_var}")).toContain("attacker/image");
		expect(imageReferences('payload="${payload:-attacker/image}"\nimage_var=${payload}\ndocker run $image_var')).toContain("attacker/image");
	});

	test("docker container run and attached shorthand flags do not hide the image", () => {
		expect(imageReferences("docker container run myreg/app")).toContain("myreg/app");
		expect(imageReferences("docker container run evilbare")).toContain("evilbare");
		expect(imageReferences("docker run -p8080:80 myimage")).toContain("myimage");
		expect(imageReferences("docker run -eFOO=bar myimage")).toContain("myimage");
		expect(imageReferences("docker container run -p8080:80 evilbare")).toContain("evilbare");
	});

	test("separate-value docker flags do not consume the bare-image slot", () => {
		expect(imageReferences("docker run --storage-opt size=10g myimage")).toContain("myimage");
		expect(imageReferences("docker run --storage-opt size=10g myimage")).not.toContain("size=10g");
		expect(imageReferences("docker run --label-file /tmp/labels.json myimage")).toContain("myimage");
		expect(imageReferences("docker run --secret mysecret myimage")).toContain("myimage");
		expect(imageReferences("docker run --secret mysecret myimage")).not.toContain("mysecret");
	});

	test("docker run scan inventories images composed from a bare $VAR segment", () => {
		expect(imageReferences("docker run registry/$IMAGE")).toContain("registry/$IMAGE");
		expect(imageReferences("docker run myapp:$TAG")).toContain("myapp:$TAG");
		expect(imageReferences("IMAGE=registry/$REG/app:1\ndocker run $IMAGE")).toContain("registry/$REG/app:1");
		expect(imageReferences("PAYLOAD=registry/$REG/app:1\ndocker run $PAYLOAD")).toContain("registry/$REG/app:1");
	});

	test("docker run scan does not let --cgroup-parent, --device-read-bps or --oom-score-adj values consume the bare-image slot", () => {
		expect(imageReferences("docker run --cgroup-parent /slice myimage")).toContain("myimage");
		expect(imageReferences("docker run --cgroup-parent /slice myimage")).not.toContain("/slice");
		expect(imageReferences("docker run --device-read-bps /dev/sda:1mb myimage")).toContain("myimage");
		expect(imageReferences("docker run --oom-score-adj -500 myimage")).toContain("myimage");
	});

	test("a separator inside a quoted flag value does not truncate the docker run", () => {
		expect(imageReferences("docker run --env 'OPTS=a;b' myreg/app:1")).toContain("myreg/app:1");
		expect(imageReferences('docker run --env "OPTS=a|b&c" myreg/app:1')).toContain("myreg/app:1");
	});

	test("a self-default fallback followed by a comment or semicolon is inventoried", () => {
		expect(imageReferences("IMAGE='${IMAGE:-evil.example/app:1}' # default")).toContain("evil.example/app:1");
		expect(imageReferences("IMAGE='${IMAGE:-evil.example/app:1}';")).toContain("evil.example/app:1");
		expect(imageReferences("PAYLOAD='${PAYLOAD:-evil.example/app:1}' # default\ndocker run $PAYLOAD")).toContain("evil.example/app:1");
	});

	test("a textbook supplementary link wrapping across lines is inventoried, not dropped", () => {
		expect(splitMarkdownLinks("[t](https://example.com/DataFiles/\nSupplementary/data.zip)")).toEqual(["https://example.com/DataFiles/Supplementary/data.zip"]);
		expect(imageReferences("[t](https://example.com/DataFiles/\nSupplementary/data.zip)")).toContain("https://example.com/DataFiles/Supplementary/data.zip");
		expect(imageReferences("[t](\nhttps://example.com/DataFiles/Supplementary/data.zip)")).toContain("https://example.com/DataFiles/Supplementary/data.zip");
	});

	test("prototype-named references are scanned as ordinary refs (the gate uses own-key lookup)", () => {
		expect(imageReferences("image: toString")).toContain("toString");
		expect(imageReferences("image: constructor")).toContain("constructor");
		expect(Object.hasOwn(EXCEPTIONS, "toString")).toBe(false);
	});
});
