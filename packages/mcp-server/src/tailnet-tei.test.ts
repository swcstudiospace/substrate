/**
 * The tailnet embedding-plane class (SB-2, SPE-45243): the parse rules
 * of `tailnet-tei-config.ts`, over fixture envs only. Hosts are
 * documentation-range or tailnet-range literals and the key is a
 * fixture; no real endpoint or credential appears here (the store
 * locks scan for exactly that).
 */
import { describe, expect, test } from "bun:test";
import { isTailnetIpv4, parseTailnetTeiConfig, TAILNET_EMBED_DIM, TAILNET_EMBED_MODEL, tailnetToTeiConfig } from "./tailnet-tei-config.ts";

const KEY = "test-key";
const TAILNET_URL = "http://100.64.0.2:8082";

function envOf(vars: Record<string, string>): Record<string, string | undefined> {
	return { ...vars };
}

describe("parseTailnetTeiConfig", () => {
	test("both vars unset or blank is disabled, the quiet state", () => {
		expect(parseTailnetTeiConfig(envOf({}))).toEqual({ ok: false, reason: "disabled" });
		expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: "  ", SUBSTRATE_TEI_TAILNET_API_KEY: " " }))).toEqual({ ok: false, reason: "disabled" });
	});

	test("exactly one of URL and key refuses: the plane never runs half-configured", () => {
		expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: TAILNET_URL }))).toEqual({ ok: false, reason: "refused" });
		expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_API_KEY: KEY }))).toEqual({ ok: false, reason: "refused" });
		expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: TAILNET_URL, SUBSTRATE_TEI_TAILNET_API_KEY: "  " }))).toEqual({ ok: false, reason: "refused" });
	});

	test("an http URL on a tailnet IPv4 literal parses, with trailing slashes trimmed and the key trimmed", () => {
		const result = parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: `${TAILNET_URL}///`, SUBSTRATE_TEI_TAILNET_API_KEY: ` ${KEY} ` }));
		expect(result).toEqual({ ok: true, config: { url: TAILNET_URL, apiKey: KEY } });
	});

	test("an unparsable URL or a scheme other than http/https refuses", () => {
		expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: "not a url", SUBSTRATE_TEI_TAILNET_API_KEY: KEY }))).toEqual({ ok: false, reason: "refused" });
		expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: "ftp://100.64.0.2:8082", SUBSTRATE_TEI_TAILNET_API_KEY: KEY }))).toEqual({ ok: false, reason: "refused" });
	});

	test("http refuses a DNS name and any address outside 100.64.0.0/10", () => {
		for (const url of ["http://standby.example.com:8082", "http://192.168.1.20:8082", "http://10.0.0.9:8082", "http://100.63.255.255:8082", "http://100.128.0.0:8082", "http://127.0.0.1:8082"]) {
			expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: url, SUBSTRATE_TEI_TAILNET_API_KEY: KEY }))).toEqual({ ok: false, reason: "refused" });
		}
	});

	test("http accepts the whole tailnet range, edges included", () => {
		for (const url of ["http://100.64.0.0:8082", "http://100.127.255.255:8082", "http://100.100.100.100:8082"]) {
			expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: url, SUBSTRATE_TEI_TAILNET_API_KEY: KEY })).ok).toBe(true);
		}
	});

	test("https is accepted on any host, tailnet addresses included", () => {
		for (const url of ["https://standby.example.com", "https://100.64.0.2:8082", "https://standby.example.com:8443/tei"]) {
			expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: url, SUBSTRATE_TEI_TAILNET_API_KEY: KEY })).ok).toBe(true);
		}
	});

	test("a loopback host on the local endpoint's port is refused-overlap, under either scheme", () => {
		for (const url of ["https://localhost:8080", "https://127.0.0.1:8080"]) {
			expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: url, SUBSTRATE_TEI_TAILNET_API_KEY: KEY }))).toEqual({ ok: false, reason: "refused-overlap" });
		}
		// Another loopback port is not the local endpoint: https is fine there.
		expect(parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: "https://localhost:8081", SUBSTRATE_TEI_TAILNET_API_KEY: KEY })).ok).toBe(true);
	});

	test("model and dim pins parse; a bad dim pin is absent, never a refusal", () => {
		const pinned = parseTailnetTeiConfig(
			envOf({ SUBSTRATE_TEI_TAILNET_URL: TAILNET_URL, SUBSTRATE_TEI_TAILNET_API_KEY: KEY, SUBSTRATE_TEI_TAILNET_MODEL: "some-model", SUBSTRATE_TEI_TAILNET_DIM: "768" }),
		);
		expect(pinned).toEqual({ ok: true, config: { url: TAILNET_URL, apiKey: KEY, model: "some-model", dim: 768 } });
		const badPin = parseTailnetTeiConfig(envOf({ SUBSTRATE_TEI_TAILNET_URL: TAILNET_URL, SUBSTRATE_TEI_TAILNET_API_KEY: KEY, SUBSTRATE_TEI_TAILNET_DIM: "wide" }));
		expect(badPin).toEqual({ ok: true, config: { url: TAILNET_URL, apiKey: KEY } });
	});
});

describe("isTailnetIpv4", () => {
	test("the CGNAT range only, as an IPv4 literal", () => {
		expect(isTailnetIpv4("100.64.0.0")).toBe(true);
		expect(isTailnetIpv4("100.127.255.255")).toBe(true);
		expect(isTailnetIpv4("100.63.255.255")).toBe(false);
		expect(isTailnetIpv4("100.128.0.0")).toBe(false);
		expect(isTailnetIpv4("99.64.0.1")).toBe(false);
		expect(isTailnetIpv4("standby.example.com")).toBe(false);
		expect(isTailnetIpv4("100.64.0")).toBe(false);
		expect(isTailnetIpv4("100.64.0.256")).toBe(false);
		expect(isTailnetIpv4("::1")).toBe(false);
	});
});

describe("tailnetToTeiConfig: the dimension verdict's pin chain", () => {
	const base = { url: TAILNET_URL, apiKey: KEY };

	test("with no pins anywhere, the discovery constants pin the plane (single-store verdict)", () => {
		const config = tailnetToTeiConfig(base);
		expect(config.model).toBe(TAILNET_EMBED_MODEL);
		expect(config.dim).toBe(TAILNET_EMBED_DIM);
		expect(config.url).toBe(TAILNET_URL);
		expect(config.apiKey).toBe(KEY);
		expect(config.timeoutMs).toBeGreaterThan(0);
		expect(config.batch).toBeGreaterThan(0);
	});

	test("the local plane's pins outrank the constants: one store, one pin", () => {
		const config = tailnetToTeiConfig(base, { model: "local-model", dim: 768 });
		expect(config.model).toBe("local-model");
		expect(config.dim).toBe(768);
	});

	test("the tailnet plane's own pins outrank the local plane's", () => {
		const config = tailnetToTeiConfig({ ...base, model: "tailnet-model", dim: 1024 }, { model: "local-model", dim: 768 });
		expect(config.model).toBe("tailnet-model");
		expect(config.dim).toBe(1024);
	});

	test("a partial chain fills each pin independently", () => {
		const config = tailnetToTeiConfig({ ...base, dim: 512 }, { model: "local-model" });
		expect(config.model).toBe("local-model");
		expect(config.dim).toBe(512);
	});
});
