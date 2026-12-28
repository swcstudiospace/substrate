/**
 * The Apache Superset plane (v1.19 phase 133, XFD-44): the read-only ops UI over the derived warehouse. The substrate only asks it
 * for its health, its assets, one dataset query and a guest token; it never writes to it, and nothing here reads a ledger or
 * memory row through it.
 *
 * Off (`SUBSTRATE_SUPERSET` unset or anything but `on`) constructs nothing and sends nothing. On needs a URL, a user and a
 * password: boot refuses otherwise, naming the variable and never its value.
 */
import { PlaneArgumentError, PlaneConfigError, PlaneCore, parsePlaneUrl, type PlaneBreakerSettings, type PlaneCallObserver, type PlaneCallResult } from "./plane-kit.ts";

export interface SupersetSettings {
	/** The Superset origin, no trailing slash. */
	url: string;
	username: string;
	password: string;
	/** `SUBSTRATE_SUPERSET_WEBHOOK_SECRET`: the password Superset's alert webhook sends by HTTP Basic. Unset, the route takes a bearer only. */
	webhookSecret?: string;
	/** `SUBSTRATE_SUPERSET_BROWSER_SIGNIN=on`: a browser may open the view with HTTP Basic, a surface token as the password. */
	browserSignIn?: true;
}

/** The settings, or null while the flag is off. Throws {@link PlaneConfigError} naming the variable only. */
export function loadSupersetSettings(env: Record<string, string | undefined>): SupersetSettings | null {
	if (env.SUBSTRATE_SUPERSET?.trim().toLowerCase() !== "on") return null;
	// Credentials are used verbatim: a password (or user) with leading/trailing whitespace is
	// a different credential, and trimming it like a toggle would silently present the wrong one.
	const username = env.SUBSTRATE_SUPERSET_USER ?? "";
	const password = env.SUBSTRATE_SUPERSET_PASSWORD ?? "";
	if (username === "") throw new PlaneConfigError("SUBSTRATE_SUPERSET_USER is required while SUBSTRATE_SUPERSET is on");
	if (password === "") throw new PlaneConfigError("SUBSTRATE_SUPERSET_PASSWORD is required while SUBSTRATE_SUPERSET is on");
	const webhookSecret = env.SUBSTRATE_SUPERSET_WEBHOOK_SECRET ?? "";
	// It travels in the userinfo of a URL, so only characters that need no escaping there.
	if (webhookSecret !== "" && !WEBHOOK_SECRET.test(webhookSecret)) throw new PlaneConfigError("SUBSTRATE_SUPERSET_WEBHOOK_SECRET must be 32 to 128 letters, digits, - or _");
	const browserSignIn = env.SUBSTRATE_SUPERSET_BROWSER_SIGNIN?.trim().toLowerCase() === "on";
	return {
		url: parsePlaneUrl("SUBSTRATE_SUPERSET_URL", env.SUBSTRATE_SUPERSET_URL),
		username,
		password,
		...(webhookSecret === "" ? {} : { webhookSecret }),
		...(browserSignIn ? { browserSignIn } : {}),
	};
}

/** A chart query can take the warehouse a few seconds; the page that waits for it is an operator's. */
export const SUPERSET_DEADLINE_MS = 15_000;
/** The most pages one list reads; a longer list fails the call rather than being cut short. */
const MAX_PAGES = 100;
/** The most dashboards whose charts are fetched at once. */
const CHART_CONCURRENCY = 4;
const SLUG = /^[a-z][a-z0-9-]{0,63}$/;
const WEBHOOK_SECRET = /^[A-Za-z0-9_-]{32,128}$/;

export interface SupersetDatabase {
	name: string;
	backend: string;
	/** Every way Superset could write to the database or let a user type SQL at it. All false on a read-only twin. */
	writable: boolean;
}

export interface SupersetChart {
	name: string;
	/** The dataset's table name, or null when it is one this user may not see. */
	dataset: string | null;
	params: Record<string, unknown>;
}

export interface SupersetDashboard {
	slug: string;
	title: string;
	charts: SupersetChart[];
}

export interface GuestView {
	/** Good for five minutes, for one dashboard, with the aggregate role. */
	token: string;
	embedUrl: string;
}

/** The Superset surface the plane needs. The live HTTP adapter and a test fake both implement it. */
export interface SupersetPort {
	probe(): Promise<void>;
	databases(): Promise<SupersetDatabase[]>;
	datasets(): Promise<string[]>;
	dashboards(): Promise<SupersetDashboard[]>;
	/** Rows one capped query over a dataset returned. */
	datasetRows(dataset: string): Promise<number>;
	guestView(dashboard: string, username: string): Promise<GuestView>;
}

type Json = Record<string, unknown>;

function record(value: unknown): Json {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("superset answered an unexpected shape");
	return value as Json;
}
const text = (value: unknown): string => {
	if (typeof value !== "string") throw new Error("superset answered an unexpected shape");
	return value;
};
const rows = (value: unknown): Json[] => {
	if (!Array.isArray(value)) throw new Error("superset answered an unexpected shape");
	return value.map(record);
};

/**
 * The live HTTP adapter. Each method signs in afresh, so no token outlives the call that needed it, and `deadlineMs` bounds the
 * whole method: sign-in, every page and every follow-up request share one signal.
 */
export function createSupersetPort(settings: SupersetSettings, fetchImpl: typeof fetch = fetch, deadlineMs = SUPERSET_DEADLINE_MS): SupersetPort {
	const PAGE_SIZE = 100;
	async function send(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
		const response = await fetchImpl(`${settings.url}${path}`, { ...init, signal });
		// The status only: an error body can quote a statement or a connection string.
		if (!response.ok) throw new Error(`superset ${response.status}`);
		return response;
	}
	async function signIn(): Promise<{ get(path: string): Promise<Json>; post(path: string, body: Json): Promise<Json> }> {
		const signal = AbortSignal.timeout(deadlineMs);
		const answer = await send("/api/v1/security/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: settings.username, password: settings.password, provider: "db", refresh: false }) }, signal);
		const authorization = `Bearer ${text(record(await answer.json()).access_token)}`;
		return {
			get: async (path) => record(await (await send(path, { headers: { authorization } }, signal)).json()),
			post: async (path, body) => {
				// A write method needs the CSRF token and the session cookie it was issued with.
				const issued = await send("/api/v1/security/csrf_token/", { headers: { authorization } }, signal);
				const cookie = issued.headers.getSetCookie().map((entry) => entry.split(";")[0]).join("; ");
				const headers = { authorization, cookie, referer: settings.url, "x-csrftoken": text(record(await issued.json()).result), "content-type": "application/json" };
				return record(await (await send(path, { method: "POST", headers, body: JSON.stringify(body) }, signal)).json());
			},
		};
	}
	const listAll = async (session: { get(path: string): Promise<Json> }, path: string): Promise<Json[]> => {
		const all: Json[] = [];
		let previous = "";
		for (let page = 0; page < MAX_PAGES; page++) {
			const answer = await session.get(`${path}?q=(page:${page},page_size:${PAGE_SIZE})`);
			const batch = rows(answer.result);
			if (batch.length === 0) return all;
			const signature = JSON.stringify(batch);
			if (signature === previous) return all;
			previous = signature;
			all.push(...batch);
			const count = typeof answer.count === "number" && Number.isFinite(answer.count) ? answer.count : null;
			if (count !== null ? all.length >= count : batch.length < PAGE_SIZE) return all;
		}
		throw new Error(`superset list exceeds ${MAX_PAGES} pages`);
	};
	const datasetIds = async (session: { get(path: string): Promise<Json> }): Promise<Map<string, string>> => new Map((await listAll(session, "/api/v1/dataset/")).map((row) => [String(row.id), text(row.table_name)]));

	return {
		probe: async () => void (await send("/health", {}, AbortSignal.timeout(deadlineMs))),
		async databases() {
			const session = await signIn();
			return (await listAll(session, "/api/v1/database/")).map((row) => ({
				name: text(row.database_name),
				backend: text(row.backend),
				// A flag Superset does not report counts as set: only a plain false is read-only.
				writable: ["allow_dml", "allow_ctas", "allow_cvas", "allow_file_upload", "expose_in_sqllab"].some((flag) => row[flag] !== false),
			}));
		},
		async datasets() {
			return [...(await datasetIds(await signIn())).values()];
		},
		async dashboards() {
			const session = await signIn();
			const names = await datasetIds(session);
			const found = await listAll(session, "/api/v1/dashboard/");
			const load = async (row: Json): Promise<SupersetDashboard> => ({
				slug: typeof row.slug === "string" ? row.slug : `id-${String(row.id)}`,
				title: text(row.dashboard_title),
				charts: rows((await session.get(`/api/v1/dashboard/${encodeURIComponent(String(row.id))}/charts`)).result).map((chart) => {
					const params = record(chart.form_data);
					return { name: text(chart.slice_name), dataset: names.get(String(params.datasource).split("__")[0] ?? "") ?? null, params };
				}),
			});
			const dashboards: SupersetDashboard[] = [];
			for (let start = 0; start < found.length; start += CHART_CONCURRENCY) {
				dashboards.push(...(await Promise.all(found.slice(start, start + CHART_CONCURRENCY).map(load))));
			}
			return dashboards;
		},
		async datasetRows(dataset) {
			const session = await signIn();
			const id = [...(await datasetIds(session))].find(([, name]) => name === dataset)?.[0];
			if (id === undefined) throw new Error("superset has no such dataset");
			const answer = await session.post("/api/v1/chart/data", { datasource: { id: Number(id), type: "table" }, queries: [{ columns: [], metrics: [{ expressionType: "SQL", sqlExpression: "count(*)", label: "n" }], row_limit: 1 }], result_format: "json", result_type: "results", force: true });
			const n = Number(rows(rows(answer.result)[0]?.data)[0]?.n);
			if (!Number.isFinite(n)) throw new Error("superset answered an unexpected shape");
			return n;
		},
		async guestView(dashboard, username) {
			const session = await signIn();
			const uuid = text(record((await session.get(`/api/v1/dashboard/${dashboard}/embedded`)).result).uuid);
			const issued = await session.post("/api/v1/security/guest_token/", { user: { username }, resources: [{ type: "dashboard", id: uuid }], rls: [] });
			return { token: text(issued.token), embedUrl: `${settings.url}/embedded/${encodeURIComponent(uuid)}` };
		},
	};
}

export interface SupersetPlaneOptions {
	port: SupersetPort;
	deadlineMs?: number | undefined;
	breaker?: PlaneBreakerSettings | undefined;
	now?: (() => number) | undefined;
	observe?: PlaneCallObserver | undefined;
}

/** The one door the server uses. It exists only while the flag is on; every call is bounded, behind a breaker, and never rejects. */
export class SupersetPlane extends PlaneCore {
	private readonly port: SupersetPort;

	constructor(options: SupersetPlaneOptions) {
		super({ name: "superset", mode: "enforce", probePort: () => options.port.probe(), closePort: async () => {}, deadlineMs: options.deadlineMs ?? SUPERSET_DEADLINE_MS, breaker: options.breaker, now: options.now, observe: options.observe });
		this.port = options.port;
	}

	/** A guest token for one dashboard, in the caller's name. The caller must already have been authenticated. */
	async guestView(dashboard: string, username: string): Promise<PlaneCallResult<GuestView>> {
		if (!SLUG.test(dashboard)) throw new PlaneArgumentError("Superset dashboard must be a slug");
		if (username === "") throw new PlaneArgumentError("Superset guest view needs a principal");
		return this.run(() => this.port.guestView(dashboard, username), undefined, "guest.token");
	}
}
