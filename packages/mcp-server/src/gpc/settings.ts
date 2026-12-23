/** `SUBSTRATE_GPC` and the Langfuse trace target (ADR 0028). Pure. */
import { PlaneConfigError } from "../planes/plane-kit.ts";

export type GpcMode = "off" | "shadow" | "enforce";

export interface GpcSettings {
	mode: GpcMode;
	/** Where phase-attempt spans go, or null when the three LANGFUSE_* settings are not all usable. */
	langfuse: { tracesEndpoint: string; headers: Record<string, string> } | null;
	/** Why Langfuse is off although something of it is set; logged once at boot. */
	langfuseProblem: string | null;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function langfuse(env: Record<string, string | undefined>): Pick<GpcSettings, "langfuse" | "langfuseProblem"> {
	const host = env.LANGFUSE_HOST?.trim() ?? "";
	const publicKey = env.LANGFUSE_PUBLIC_KEY?.trim() ?? "";
	const secretKey = env.LANGFUSE_SECRET_KEY?.trim() ?? "";
	if (host === "" && publicKey === "" && secretKey === "") return { langfuse: null, langfuseProblem: null };
	const off = (langfuseProblem: string) => ({ langfuse: null, langfuseProblem });
	if (host === "" || publicKey === "" || secretKey === "") return off("LANGFUSE_HOST, LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY must all be set");
	let url: URL;
	try {
		url = new URL(host);
	} catch {
		return off("LANGFUSE_HOST is not a URL");
	}
	if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) return off("LANGFUSE_HOST must be https, or http on a loopback host");
	if (url.username !== "" || url.password !== "") return off("LANGFUSE_HOST must not carry credentials; use LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY");
	const authorization = `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`;
	// Strip a trailing OTLP endpoint an operator may have pasted into LANGFUSE_HOST, so it is not appended twice.
	const prefix = url.pathname.replace(/\/+$/, "").replace(/\/api\/public\/otel(\/v1\/traces)?$/, "");
	// The OTLP exporter appends /v1/traces to this base.
	return { langfuse: { tracesEndpoint: `${url.origin}${prefix}/api/public/otel`, headers: { authorization } }, langfuseProblem: null };
}

/** Unset is off; anything else refuses boot by name. Enforce needs both stores the gate reads before a transition is accepted. */
export function loadGpcSettings(env: Record<string, string | undefined>): GpcSettings {
	const raw = env.SUBSTRATE_GPC?.trim().toLowerCase() ?? "";
	const mode: GpcMode | null = raw === "" || raw === "off" ? "off" : raw === "shadow" || raw === "enforce" ? raw : null;
	if (mode === null) throw new PlaneConfigError("SUBSTRATE_GPC is not off, shadow or enforce; set one of them, or unset it for off");
	if (mode === "enforce" && !(env.DATABEND_URL?.trim() && env.GREPTIME_URL?.trim())) {
		throw new PlaneConfigError("SUBSTRATE_GPC=enforce requires GREPTIME_URL and DATABEND_URL: the continuum ledger is a required record");
	}
	return { mode, ...langfuse(env) };
}
