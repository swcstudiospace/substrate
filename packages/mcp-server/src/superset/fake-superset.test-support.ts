/** A Superset over HTTP that keeps the parts of its API contract the client depends on: sign-in, the CSRF token with its cookie, and the read routes. */
export interface FakeSuperset {
	url: string;
	/** `METHOD path` of every request, in order. */
	requests: string[];
	/** The bodies of the guest tokens asked for. */
	guests: unknown[];
	settings: { url: string; username: string; password: string };
	stop(): void;
}

export interface FakeSupersetData {
	databases?: Record<string, unknown>[];
	datasets?: string[];
	dashboards?: { slug: string; title: string; charts: { name: string; dataset: string; params: Record<string, unknown> }[] }[];
	rows?: number;
	down?: boolean;
}

export const READ_ONLY_DATABASE = { database_name: "substrate_warehouse", backend: "databend", allow_dml: false, allow_ctas: false, allow_cvas: false, allow_file_upload: false, expose_in_sqllab: false };

export function fakeSuperset(data: FakeSupersetData = {}): FakeSuperset {
	const requests: string[] = [];
	const guests: unknown[] = [];
	const datasets = data.datasets ?? ["wh_v_sync_lag", "wh_v_anchor_trend"];
	const dashboards = data.dashboards ?? [];
	const reply = (value: unknown, headers: Record<string, string> = {}): Response => Response.json(value, { headers });
	const paged = (all: readonly unknown[], req: Request): unknown => {
		const q = new URL(req.url).searchParams.get("q") ?? "";
		const page = Number(/page:(\d+)/.exec(q)?.[1] ?? 0);
		const size = Number(/page_size:(\d+)/.exec(q)?.[1] ?? 100);
		return { result: all.slice(page * size, (page + 1) * size), count: all.length };
	};
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req) {
			const { pathname } = new URL(req.url);
			requests.push(`${req.method} ${pathname}`);
			if (data.down === true) return new Response("SELECT secret FROM wh_events", { status: 500 });
			if (pathname === "/health") return new Response("OK");
			if (pathname === "/api/v1/security/login") {
				const body = (await req.json()) as { username?: string; password?: string };
				return body.username === "svc" && body.password === "pw" ? reply({ access_token: "access" }) : new Response("no", { status: 401 });
			}
			if (req.headers.get("authorization") !== "Bearer access") return new Response("no", { status: 401 });
			if (pathname === "/api/v1/security/csrf_token/") return reply({ result: "csrf" }, { "set-cookie": "session=s1; Path=/; HttpOnly" });
			if (req.method === "POST" && (req.headers.get("x-csrftoken") !== "csrf" || req.headers.get("cookie") !== "session=s1")) return new Response("CSRF", { status: 400 });
			if (pathname === "/api/v1/database/") return reply(paged(data.databases ?? [READ_ONLY_DATABASE], req));
			if (pathname === "/api/v1/dataset/") return reply(paged(datasets.map((name, i) => ({ id: i + 1, table_name: name })), req));
			if (pathname === "/api/v1/dashboard/") return reply(paged(dashboards.map((d, i) => ({ id: i + 1, slug: d.slug, dashboard_title: d.title })), req));
			const charts = /^\/api\/v1\/dashboard\/(\d+)\/charts$/.exec(pathname);
			if (charts !== null) return reply({ result: (dashboards[Number(charts[1]) - 1]?.charts ?? []).map((c) => ({ slice_name: c.name, form_data: { ...c.params, slice_id: 9, datasource: `${datasets.indexOf(c.dataset) + 1}__table` } })) });
			if (/^\/api\/v1\/dashboard\/[a-z-]+\/embedded$/.test(pathname)) return reply({ result: { uuid: "d30fae7b-0c2a-438c-89de-73a268d11962" } });
			if (pathname === "/api/v1/security/guest_token/") {
				guests.push(await req.json());
				return reply({ token: "guest-</script>-token" });
			}
			if (pathname === "/api/v1/chart/data") return reply({ result: [{ data: [{ n: data.rows ?? 23 }] }] });
			return new Response("no", { status: 404 });
		},
	});
	const url = `http://127.0.0.1:${server.port}`;
	return { url, requests, guests, settings: { url, username: "svc", password: "pw" }, stop: () => void server.stop(true) };
}
