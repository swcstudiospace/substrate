/**
 * The two Superset routes (v1.19 phase 133, XFD-48 and XFD-49). Both answer 404 while `SUBSTRATE_SUPERSET` is off, and both need
 * the same bearer as the rest of the API: an untokened caller is refused even on a server that lets untokened callers in, because
 * a guest token must be issued to somebody.
 *
 *   POST /superset/alert              a fired Superset alert, as its webhook sends it
 *   GET  /superset/view?dashboard=…   an ops dashboard, as an HTML page
 */
import type { SupersetPlane } from "../planes/superset.ts";
import type { SupersetAlertBridge, SupersetAlertOutcome } from "./alert-bridge.ts";
import { supersetRoleFor, type SupersetRole } from "./roles.ts";

/** The dashboards in `infra/superset/assets/dashboards`, and so the only ones a view may name. */
export const OPS_DASHBOARDS: Readonly<Record<string, string>> = { "fabric-health": "Fabric health", "recall-latency": "Recall latency", ledger: "Ledger" };

export interface RouteAnswer {
	status: number;
	contentType: string;
	body: string;
	headers?: Record<string, string>;
}

export interface SupersetDoor {
	/** Null while the flag is off. */
	plane: Pick<SupersetPlane, "guestView"> | null;
	alerts: Pick<SupersetAlertBridge, "deliver">;
}

const json = (status: number, value: unknown): RouteAnswer => ({ status, contentType: "application/json", body: JSON.stringify(value) });
const OFF = json(404, { error: "Superset is off", reason: "superset-off" });
const NO_IDENTITY = json(401, { error: "the Superset routes need an authenticated surface", reason: "unauthenticated" });
const NOT_OPERATOR = json(403, { error: "the Superset view is operator-only", reason: "operator-required" });

/** The caller the routes decide on, judged here rather than trusting how the caller was built:
 * no surface, an empty one, or the `anonymous` of an open server is unauthenticated. The alert
 * route then needs no more than that authenticated surface (its only holder on the twin host is
 * a webhook proxy, which must not carry an operator bearer); the view additionally needs the
 * operator role {@link supersetRoleFor} maps an operator surface to. */
function routeCaller(caller: { surface: string | null; isOperator?: boolean | undefined }, requireOperator: boolean): { surface: string; role: SupersetRole } | RouteAnswer {
	if (caller.surface === null || caller.surface === "" || caller.surface === "anonymous") return NO_IDENTITY;
	const role = supersetRoleFor({ surface: caller.surface, isOperator: caller.isOperator ?? false });
	if (requireOperator && role !== "substrate_operator") return NOT_OPERATOR;
	return { surface: caller.surface, role };
}

/** Superset gives up on a 4xx and tries a 5xx again, so only a publish that may yet succeed is a 5xx. */
const ALERT_STATUS: Readonly<Record<SupersetAlertOutcome, number>> = { published: 202, repeat: 200, malformed: 400, "nats-off": 409, "not-published": 503 };

export async function alertRoute(door: SupersetDoor, caller: { surface: string | null; isOperator?: boolean | undefined }, readBody: () => Promise<string>): Promise<RouteAnswer> {
	if (door.plane === null) return OFF;
	const who = routeCaller(caller, false);
	if ("status" in who) return who;
	const outcome = await door.alerts.deliver(await readBody());
	return json(ALERT_STATUS[outcome], { outcome });
}

export async function viewRoute(door: SupersetDoor, caller: { surface: string | null; isOperator?: boolean | undefined }, dashboard: string | null, nonce: string): Promise<RouteAnswer> {
	if (door.plane === null) return OFF;
	const who = routeCaller(caller, true);
	if ("status" in who) return who;
	const title = dashboard !== null && Object.hasOwn(OPS_DASHBOARDS, dashboard) ? OPS_DASHBOARDS[dashboard] : undefined;
	if (dashboard === null || title === undefined) return json(400, { error: `dashboard must be one of ${Object.keys(OPS_DASHBOARDS).join(", ")}` });
	const view = await door.plane.guestView(dashboard, who.surface);
	if (!view.ok) return json(503, { error: "Superset did not answer", reason: view.outcome === "failed" ? view.reason : view.outcome });
	const origin = embedOrigin(view.value.embedUrl);
	if (origin === null) return json(503, { error: "Superset did not answer", reason: "error" });
	return {
		status: 200,
		contentType: "text/html; charset=utf-8",
		body: renderView({ title, embedUrl: view.value.embedUrl, token: view.value.token, nonce }),
		headers: {
			"cache-control": "no-store",
			"content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-src ${origin}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
			// Superset checks the framing page's origin against the dashboard's allowed domains.
			"referrer-policy": "strict-origin",
			"x-content-type-options": "nosniff",
		},
	};
}

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * The origin of an http(s) embed URL, else null. Escaping alone cannot stop a `javascript:`/`data:` iframe src (the URL
 * parser strips leading space and tab, so matching the scheme textually would miss spellings), so the scheme is checked on the
 * parsed URL, whose origin — unlike the raw string — can hold no quote, space or control character.
 */
const embedOrigin = (embedUrl: string): string | null => {
	try {
		const url = new URL(embedUrl);
		return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
	} catch {
		return null;
	}
};
/** A JSON literal that cannot close the script element it sits in. */
const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

/** Seconds a view stays live: under the guest token's five minutes, so it is announced before the charts start to fail. */
export const VIEW_LIFETIME_S = 270;

/**
 * The page: a heading, a status line and the framed dashboard. The status line is a polite live region that exists from the start,
 * so a screen reader hears each change and focus never moves. The script hands the guest token to the frame over a message port,
 * addressed to Superset's origin alone (the handshake of Superset's own embedding SDK).
 */
export function renderView(view: { title: string; embedUrl: string; token: string; nonce: string }): string {
	const title = escapeHtml(view.title);
	const nonce = escapeHtml(view.nonce);
	// Canonical href, not the raw string: URL serialization percent-encodes quotes, spaces and controls, and a non-http(s)
	// scheme (`javascript:`, `data:`) is refused outright however it is spelled.
	const embed = new URL(view.embedUrl);
	if (embed.protocol !== "http:" && embed.protocol !== "https:") throw new Error("embedUrl must be an http(s) URL");
	const embedUrl = escapeHtml(embed.href);
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} – Substrate</title>
<style nonce="${nonce}">
:root { color-scheme: light dark; }
body { margin: 0; display: grid; grid-template-rows: auto auto 1fr; min-height: 100vh; font: 1rem/1.5 system-ui, sans-serif; }
h1, p { margin: 0; padding: 0.5rem 1rem; }
h1 { font-size: 1.25rem; }
iframe { width: 100%; height: 100%; min-height: 40rem; border: 0; }
</style>
</head>
<body>
<h1>${title}</h1>
<p id="status" role="status" aria-live="polite">Loading the dashboard.</p>
<iframe id="view" title="${title} dashboard" src="${embedUrl}" sandbox="allow-same-origin allow-scripts"></iframe>
<script nonce="${nonce}">
const status = document.getElementById("status");
const frame = document.getElementById("view");
const say = (text) => { if (status.textContent !== text) status.textContent = text; };
const slow = setTimeout(() => say("The dashboard has not loaded. Superset may be unavailable."), 20000);
frame.addEventListener("load", () => {
	const channel = new MessageChannel();
	frame.contentWindow.postMessage({ type: "__embedded_comms__", handshake: "port transfer" }, ${scriptJson(embed.origin)}, [channel.port2]);
	// Superset's embedded app answers this once it runs; an error page in the frame never does.
	channel.port1.onmessage = () => { clearTimeout(slow); say("The dashboard is open."); };
	channel.port1.postMessage({ switchboardAction: "emit", method: "guestToken", args: { guestToken: ${scriptJson(view.token)} } });
	channel.port1.postMessage({ switchboardAction: "get", method: "getScrollSize", messageId: "1", args: {} });
}, { once: true });
setTimeout(() => { frame.remove(); say("This view has ended. Open it again to see current numbers."); }, ${VIEW_LIFETIME_S * 1000});
</script>
</body>
</html>
`;
}
