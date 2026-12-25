/**
 * Data-plane endpoint classifier (Phase 48, D48-a).
 *
 * Pins each class for representative URLs, the loopback rule for every plane,
 * the allow list match on host and port, and the malformed-entry error, which
 * names SUBSTRATE_DB_PROXY_ALLOW and never echoes the entry.
 */
import { describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { loadConfig } from "./config.ts";
import { type DbPlane, type EndpointClass, classifyEndpoint, cloudEndpoint, hasEndpointTarget, parseCloudSuffixes, parseProxyAllow, pgRedirectTargetsLoopback } from "./db-endpoints.ts";

const PLANES: readonly DbPlane[] = ["greptime", "postgres", "dragonfly"];
const NONE = parseProxyAllow(undefined);
const LISTED = parseProxyAllow("example.test:5432");

function parseMessage(raw: string): string {
	let message = "";
	try {
		parseProxyAllow(raw);
	} catch (error) {
		message = error instanceof Error ? error.message : String(error);
	}
	return message;
}

describe("classifyEndpoint", () => {
	test("produces each class for a representative URL", () => {
		expect(classifyEndpoint("postgres", "postgres://127.0.0.1:5432/substrate", NONE)).toBe("loopback");
		expect(classifyEndpoint("postgres", "postgres://example.test:5432/substrate", LISTED)).toBe("proxy");
		expect(classifyEndpoint("postgres", "postgres://other.example.test:5432/substrate", LISTED)).toBe("direct");
	});

	test("an unparseable URL is direct", () => {
		for (const plane of PLANES) {
			for (const url of ["not a url", "postgres://", "localhost:5432", "http://exa mple.test:80/", "://no-scheme"]) {
				expect(classifyEndpoint(plane, url, LISTED)).toBe("direct");
			}
		}
	});

	test("an undefined or empty URL is direct for every plane", () => {
		for (const plane of PLANES) {
			expect(classifyEndpoint(plane, undefined, LISTED)).toBe("direct");
			expect(classifyEndpoint(plane, "", LISTED)).toBe("direct");
		}
	});

	test("a loopback URL is loopback for every plane, whatever the scheme", () => {
		const urls = [
			"http://localhost:4000",
			"https://127.0.0.2:4000/v1",
			"postgres://127.10.0.1:5432/substrate",
			"redis://[::1]:6379",
			"rediss://LOCALHOST:6379",
			"redis://localhost.:6379",
			"postgresql://[0:0:0:0:0:0:0:1]:5432/substrate",
		];
		for (const plane of PLANES) {
			for (const url of urls) {
				expect(classifyEndpoint(plane, url, NONE)).toBe("loopback");
			}
		}
	});

	test("an allowlisted host and port is proxy, and the same host on another port is direct", () => {
		const allow = parseProxyAllow("Example.TEST:5432, example.test:443");
		expect(classifyEndpoint("postgres", "postgres://EXAMPLE.test:5432/substrate", allow)).toBe("proxy");
		expect(classifyEndpoint("postgres", "postgres://example.test:6432/substrate", allow)).toBe("direct");
		expect(classifyEndpoint("greptime", "https://example.test", allow)).toBe("proxy");
		expect(classifyEndpoint("greptime", "https://example.test:8443", allow)).toBe("direct");
		expect(classifyEndpoint("dragonfly", "rediss://example.test:6379", allow)).toBe("direct");
	});

	test("the scheme does not decide the class", () => {
		expect(classifyEndpoint("dragonfly", "http://example.test:5432", LISTED)).toBe("proxy");
		expect(classifyEndpoint("greptime", "rediss://127.0.0.1:4000", NONE)).toBe("loopback");
	});

	test("an empty allow set classifies every remote endpoint as direct", () => {
		for (const plane of PLANES) {
			expect(classifyEndpoint(plane, "postgres://example.test:5432/substrate", NONE)).toBe("direct");
		}
	});
});

describe("classifyEndpoint for the report-only planes", () => {
	test("a targetless URL fails loudly instead of inventing direct egress", () => {
		for (const plane of ["hindsight", "lightrag"] as const) {
			for (const url of [undefined, "", "not a url", "custom://example.test", "file:///etc/hosts", "http://example.test:999999999"]) {
				expect(() => classifyEndpoint(plane, url, LISTED)).toThrow("no classifiable host:port target");
			}
		}
		// A null cast by a caller is targetless too: the report-only planes still refuse, never `direct`.
		expect(() => classifyEndpoint("hindsight", null as never, LISTED)).toThrow("no classifiable host:port target");
		expect(() => classifyEndpoint("lightrag", null as never, LISTED)).toThrow("no classifiable host:port target");
		// Enforce-checked planes keep their fail-closed `direct` for the same URLs.
		expect(classifyEndpoint("postgres", "not a url", LISTED)).toBe("direct");
		// A null cast on enforce planes keeps the fail-closed `direct` classification rather than crashing boot/config loading.
		expect(classifyEndpoint("postgres", null as never, LISTED)).toBe("direct");
		expect(classifyEndpoint("greptime", null as never, LISTED)).toBe("direct");
		expect(classifyEndpoint("dragonfly", null as never, LISTED)).toBe("direct");
	});
});

describe("hasEndpointTarget", () => {
	test("covers exactly the classify fallback cases: empty/unparseable/hostless/portless have no target", () => {
		expect(hasEndpointTarget("http://host")).toBe(true);
		expect(hasEndpointTarget("https://example.test:8443")).toBe(true);
		expect(hasEndpointTarget("postgres://example.test/db")).toBe(true);
		for (const url of ["", "not a url", "://no-scheme", "custom://host", "file:///etc/hosts"]) {
			expect(hasEndpointTarget(url)).toBe(false);
		}
		expect(hasEndpointTarget(undefined)).toBe(false);
	});

	test("a bare-host URL yields a target in every scheme branch with a default port", () => {
		// Every DEFAULT_PORTS branch, no explicit port: http/https are the schemes actually
		// configured for the report-only hindsight/lightrag classes in config.ts; the rest
		// pin the data-plane branches the same guard would rely on.
		for (const url of ["http://example.test", "https://example.test", "postgres://example.test/db", "postgresql://example.test/db", "redis://example.test", "rediss://example.test"]) {
			expect(hasEndpointTarget(url)).toBe(true);
		}
		// Bare-host classification uses the scheme default port (proxy match) or direct/loopback.
		const allow = parseProxyAllow("example.test:80, example.test:443, example.test:5432");
		expect(classifyEndpoint("greptime", "http://example.test", allow)).toBe("proxy");
		expect(classifyEndpoint("greptime", "https://example.test", allow)).toBe("proxy");
		expect(classifyEndpoint("postgres", "postgres://example.test/db", allow)).toBe("proxy");
		expect(classifyEndpoint("greptime", "http://other.test", allow)).toBe("direct");
		expect(classifyEndpoint("greptime", "https://127.0.0.1", allow)).toBe("loopback");
		// The report-only hindsight/lightrag classes in config.ts classify bare-host http/https URLs via the same DEFAULT_PORTS (http 80, https 443).
		expect(classifyEndpoint("hindsight", "http://example.test", allow)).toBe("proxy");
		expect(classifyEndpoint("lightrag", "https://example.test", allow)).toBe("proxy");
		expect(classifyEndpoint("hindsight", "http://127.0.0.1", allow)).toBe("loopback");
		expect(classifyEndpoint("lightrag", "https://other.test", allow)).toBe("direct");
		// Bare-host postgres/redis-style URLs are classifiable for the report-only planes too:
		// the guard and the classifier agree, so boot never throws for them.
		expect(classifyEndpoint("hindsight", "postgres://example.test/db", allow)).toBe("proxy");
		expect(classifyEndpoint("lightrag", "redis://example.test", parseProxyAllow("example.test:6379"))).toBe("proxy");
		// A host-only URL whose scheme has no default port has no target: report-only callers
		// leave it unset (unknown egress) rather than inventing direct-internet for it.
		expect(hasEndpointTarget("custom://example.test")).toBe(false);
		expect(hasEndpointTarget("custom://127.0.0.1")).toBe(false);
	});
});

describe("parseProxyAllow", () => {
	test("undefined and empty values parse to an empty set", () => {
		expect(parseProxyAllow(undefined).size).toBe(0);
		expect(parseProxyAllow("").size).toBe(0);
		expect(parseProxyAllow("   ").size).toBe(0);
	});

	test("entries are trimmed, the host is lowercased and the key is host:port", () => {
		const allow = parseProxyAllow(" Example.TEST:5432 , other.example.test:06379 ");
		expect([...allow].sort()).toEqual(["example.test:5432", "other.example.test:6379"]);
	});

	test("a malformed entry throws an error that names the variable and not the entry", () => {
		const malformed = [
			"zq-marker.example.test",
			"zq-marker.example.test:0",
			"zq-marker.example.test:65536",
			"zq-marker.example.test:port",
			"https://zq-marker.example.test:5432",
			"zq-marker.example.test:5432/path",
			"zq-marker.example.test:5432@user",
		];
		for (const entry of malformed) {
			const message = parseMessage(`example.test:5432,${entry}`);
			expect(message).toContain("SUBSTRATE_DB_PROXY_ALLOW");
			expect(message).toContain("entry 2");
			expect(message).not.toContain("zq-marker");
			expect(message).not.toContain(entry);
		}
	});

	test("an empty entry between commas is malformed and named by index", () => {
		const message = parseMessage("example.test:5432,,other.example.test:5432");
		expect(message).toContain("SUBSTRATE_DB_PROXY_ALLOW");
		expect(message).toContain("entry 2");
	});
});

describe("the cloud-tls class (XFD-21)", () => {
	const CLOUD = parseCloudSuffixes("db.example.test, .Other.example");

	test("classification matrix: TLS under a listed suffix is cloud-tls, plaintext there is refused, everything else is unchanged", () => {
		const matrix: [DbPlane | "databend", string, "tls" | "plaintext" | null, EndpointClass][] = [
			["postgres", "postgres://u:p@a.db.example.test:5432/x?sslmode=require", "tls", "cloud-tls"],
			["postgres", "postgresql://a.db.example.test/x?sslmode=verify-ca", "tls", "cloud-tls"],
			["postgres", "postgres://A.DB.example.test./x?sslmode=verify-full", "tls", "cloud-tls"],
			["postgres", "postgres://a.db.example.test/x", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmode=prefer", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmode=disable", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmode=require&sslmode=disable", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmode=require&ssl-mode=disable", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?ssl-mode=verify-full", "tls", "cloud-tls"],
			["postgres", "postgres://a.db.example.test/x?ssl_mode=verify-full", "tls", "cloud-tls"],
			["postgres", "postgres://a.db.example.test/x?SSLMODE=require", "tls", "cloud-tls"],
			["postgres", "postgres://a.db.example.test/x?sslmode=VERIFY-FULL", "tls", "cloud-tls"],
			["postgres", "postgres://a.db.example.test/x?sslmode=verify-full&sslmode=verify-full", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?ssl--mode=require", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?s_s_l_m_o_d_e=require", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmode_=require", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmod-e=require", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmode=require&host=elsewhere.test", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmode=require&ssl=disable", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmode=verify-full&tls=disable", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?sslmode=verify-full&SSL=require", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?%74ls=prefer&sslmode=verify-full", "plaintext", "direct"],
			["postgres", "postgres://a.db.example.test/x?ssl=require", "plaintext", "direct"],
			["dragonfly", "rediss://db.example.test:6385", "tls", "cloud-tls"],
			["dragonfly", "redis://db.example.test:6385", "plaintext", "direct"],
			["databend", "https://t.other.example", "tls", "cloud-tls"],
			["databend", "http://t.other.example", "plaintext", "direct"],
			["greptime", "https://g.other.example", "tls", "cloud-tls"],
			// Not under a listed suffix, though the text looks close.
			["databend", "https://notdb.example.test", null, "direct"],
			["databend", "https://db.example.test.evil.test", null, "direct"],
			["databend", "https://evil.test/db.example.test", null, "direct"],
			["databend", "https://db.example.test@evil.test", null, "direct"],
			// Loopback keeps its rule, TLS or not.
			["postgres", "postgres://127.0.0.1/x", null, "loopback"],
			["dragonfly", "rediss://localhost:6379", null, "loopback"],
			["postgres", "not a url", null, "direct"],
		];
		for (const [plane, url, cloud, endpointClass] of matrix) {
			expect({ url, cloud: cloudEndpoint(url, CLOUD), endpointClass: classifyEndpoint(plane, url, NONE, CLOUD) }).toEqual({ url, cloud, endpointClass });
		}
	});

	test("a multi-host or %2c authority still matches a listed cloud suffix as plaintext (F-1/F-6)", () => {
		expect(cloudEndpoint("postgres://a.db.example.test,127.0.0.1/db", CLOUD)).toBe("plaintext");
		expect(cloudEndpoint("postgres://127.0.0.1%2ca.db.example.test/db", CLOUD)).toBe("plaintext");
		expect(cloudEndpoint("postgres://127.0.0.1,evil.other.test/db", CLOUD)).toBeNull();
	});

	test("a Postgres redirect is exempt from boot refusal only when its target is provably loopback (F-23)", () => {
		expect(pgRedirectTargetsLoopback("postgres://127.0.0.1/db?hostaddr=127.0.0.1")).toBe(true);
		expect(pgRedirectTargetsLoopback("postgres://127.0.0.1/db?host=localhost")).toBe(true);
		expect(pgRedirectTargetsLoopback("postgres://127.0.0.1/db?port=9999")).toBe(true);
		expect(pgRedirectTargetsLoopback("postgres://127.0.0.1/db?hostaddr=a.db.example.test")).toBe(false);
		expect(pgRedirectTargetsLoopback("postgres://127.0.0.1/db?host=127.0.0.1&service=x")).toBe(false);
		expect(pgRedirectTargetsLoopback("postgres://elsewhere.test/db?port=9999")).toBe(false);
	});

	test("a Postgres host redirect is not loopback, and a cloud hostaddr is plaintext cloud", () => {
		const redirected = "postgres://127.0.0.1/db?hostaddr=a.db.example.test&sslmode=disable";
		expect(cloudEndpoint(redirected, CLOUD)).toBe("plaintext");
		expect(classifyEndpoint("postgres", redirected, NONE, CLOUD)).toBe("direct");
		expect(classifyEndpoint("postgres", "postgres://127.0.0.1/db?host=elsewhere.test", NONE, CLOUD)).toBe("direct");
		expect(classifyEndpoint("postgres", "postgres://127.0.0.1/db?port=9999", NONE, CLOUD)).toBe("direct");
		expect(classifyEndpoint("postgres", "postgres://127.0.0.1/db?service=x", NONE, CLOUD)).toBe("direct");
	});

	test("the proxy list cannot turn a plaintext cloud URL into an accepted one", () => {
		expect(classifyEndpoint("dragonfly", "redis://a.db.example.test:6379", parseProxyAllow("a.db.example.test:6379"), CLOUD)).toBe("direct");
	});

	test("with no suffix listed no URL is cloud-tls", () => {
		for (const raw of [undefined, "", "  "]) expect(parseCloudSuffixes(raw)).toEqual([]);
		expect(classifyEndpoint("dragonfly", "rediss://a.db.example.test:6379", NONE)).toBe("direct");
	});

	test("a malformed suffix is named by position, never by text", () => {
		for (const bad of ["com", "*.zq-marker.test", "https://zq-marker.test", "zq-marker.test:443", "10.0.0.1", "zq_marker.test", ""]) {
			let message = "";
			try {
				parseCloudSuffixes(`db.example.test,${bad}`);
			} catch (error) {
				message = error instanceof Error ? error.message : "";
			}
			expect({ bad, message }).toEqual({ bad, message: "SUBSTRATE_DB_CLOUD_SUFFIXES: entry 2 is not a domain suffix of at least two labels" });
		}
	});
});

describe("the PGSERVICE refusal (config.ts)", () => {
	test("a Postgres service env refuses an authoritative store only once a cloud suffix is listed", () => {
		const pg = "postgres://127.0.0.1:5432/substrate";
		for (const service of [{ PGSERVICE: "svc" }, { PGSERVICEFILE: "svc.ini" }]) {
			expect(() => loadConfig({ SUBSTRATE_PG_URL: pg, SUBSTRATE_DB_CLOUD_SUFFIXES: "db.example.test", ...service })).toThrow("Postgres service file");
			// With no suffix listed nothing changes, so a stray libpq service env var cannot refuse an existing boot.
			expect(loadConfig({ SUBSTRATE_PG_URL: pg, ...service })).toBeDefined();
		}
	});
});

describe("the runtime's Postgres client agrees with the TLS check", () => {
	const options = (query: string) => new SQL(`postgres://u:p@db.example.test:5432/x${query}`).options as unknown as { sslMode: number; hostname: string };

	test("every accepted sslmode spelling is read as verify-full", () => {
		const verifyFull = options("?sslmode=verify-full").sslMode;
		expect(verifyFull).not.toBe(options("?sslmode=require").sslMode);
		for (const query of ["?ssl-mode=verify-full", "?ssl_mode=verify-full", "?SSLMODE=verify-full", "?sslmode=VERIFY-FULL"]) {
			expect(options(query).sslMode).toBe(verifyFull);
		}
	});

	test("a later ssl or tls overrides sslmode, which is why the check refuses both", () => {
		const disabled = options("?sslmode=disable").sslMode;
		for (const query of ["?sslmode=verify-full&ssl=disable", "?sslmode=verify-full&tls=disable", "?sslmode=require&SSL=false"]) {
			expect(options(query).sslMode).toBe(disabled);
		}
	});

	test("a host query parameter does not retarget a loopback URL", () => {
		expect((new SQL("postgres://u:p@127.0.0.1:5432/x?host=db.example.test").options as unknown as { hostname: string }).hostname).toBe("127.0.0.1");
	});
});
