/** The one templated REST route, `/insights/<id>`: route policy, admission and metrics all key it as `/insights/:id`. */
export const INSIGHT_ROUTE = "/insights/:id";

export const routeKey = (pathname: string): string => (pathname.startsWith("/insights/") ? INSIGHT_ROUTE : pathname);

/** The id a `/insights/<id>` path names, or null when its tail is not one slug. */
export function insightIdOf(pathname: string): string | null {
	return /^\/insights\/([a-z0-9-]{1,64})$/.exec(pathname)?.[1] ?? null;
}
