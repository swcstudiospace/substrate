/** The live Superset adapter's bounds, against an in-process fake of its HTTP API. */
import { describe, expect, test } from "bun:test";
import { createSupersetPort, type SupersetSettings } from "./superset.ts";

const SETTINGS: SupersetSettings = { url: "http://superset.test", username: "reader", password: "placeholder" };

function fakeFetch(answer: (path: string, page: number, signal: AbortSignal | null) => Promise<unknown>): typeof fetch {
	const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const url = new URL(String(input));
		if (url.pathname === "/api/v1/security/login") return Response.json({ access_token: "t" });
		const page = Number(/page:(\d+)/.exec(url.searchParams.get("q") ?? "")?.[1] ?? 0);
		return Response.json(await answer(url.pathname, page, init?.signal ?? null));
	};
	return Object.assign(impl, { preconnect: fetch.preconnect });
}

describe("createSupersetPort bounds", () => {
	test("a list that never ends fails instead of paging forever", async () => {
		let pages = 0;
		const port = createSupersetPort(
			SETTINGS,
			fakeFetch(async (_path, page) => {
				pages += 1;
				return { result: [{ id: page, table_name: `t${page}` }], count: 1_000_000 };
			}),
		);
		await expect(port.datasets()).rejects.toThrow("superset list exceeds 100 pages");
		expect(pages).toBe(100);
	});

	test("chart reads run at most four at a time and keep dashboard order", async () => {
		let running = 0;
		let peak = 0;
		const found = Array.from({ length: 10 }, (_, id) => ({ id, slug: `d${id}`, dashboard_title: `D${id}` }));
		const port = createSupersetPort(
			SETTINGS,
			fakeFetch(async (path) => {
				if (path === "/api/v1/dataset/") return { result: [], count: 0 };
				if (path === "/api/v1/dashboard/") return { result: found, count: found.length };
				running += 1;
				peak = Math.max(peak, running);
				// Every call of the batch has started by the time the macrotask queue turns.
				const turn = Promise.withResolvers<void>();
				setImmediate(turn.resolve);
				await turn.promise;
				running -= 1;
				return { result: [] };
			}),
		);
		const dashboards = await port.dashboards();
		expect(dashboards.map((dashboard) => dashboard.slug)).toEqual(found.map((row) => row.slug));
		expect(peak).toBe(4);
	});

	test("sign-in and every page share one deadline", async () => {
		const signals = new Set<AbortSignal | null>();
		const port = createSupersetPort(
			SETTINGS,
			fakeFetch(async (_path, page, signal) => {
				signals.add(signal);
				return { result: [{ id: page, table_name: `t${page}` }], count: 3 };
			}),
		);
		expect(await port.datasets()).toEqual(["t0", "t1", "t2"]);
		expect(signals.size).toBe(1);
	});
});
