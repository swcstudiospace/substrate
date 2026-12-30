/**
 * HTTP Basic for the two callers that cannot send a bearer (XFD-48, XFD-49). Each is off until its variable is set, and each
 * applies to one method and path.
 *
 *   POST /superset/alert  Superset's webhook can only carry credentials in its URL, which its HTTP client turns into Basic. The
 *                         secret is its own: it opens this route and nothing else.
 *   GET  /superset/view   A browser asks its user for a password. That password is a surface token, judged exactly as a bearer.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { SupersetSettings } from "../planes/superset.ts";

export const SUPERSET_WEBHOOK_USER = "superset";
/** The caller the alert route sees for a delivery the secret admitted. */
export const SUPERSET_WEBHOOK_SURFACE = "superset-webhook";
export const BASIC_CHALLENGE = 'Basic realm="substrate", charset="UTF-8"';

type SignIn = Pick<SupersetSettings, "webhookSecret" | "browserSignIn"> | null;

function basicCredentials(authorization: string | undefined): { user: string; password: string } | null {
	const encoded = /^Basic +([A-Za-z0-9+/]+={0,2}) *$/i.exec(authorization ?? "")?.[1];
	if (encoded === undefined) return null;
	const decoded = Buffer.from(encoded, "base64").toString("utf8");
	const colon = decoded.indexOf(":");
	return colon < 0 ? null : { user: decoded.slice(0, colon), password: decoded.slice(colon + 1) };
}

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

export function isSupersetWebhook(settings: SignIn, method: string | undefined, pathname: string, authorization: string | undefined): boolean {
	const secret = settings?.webhookSecret;
	if (secret === undefined || method !== "POST" || pathname !== "/superset/alert") return false;
	const offered = basicCredentials(authorization);
	return offered !== null && offered.user === SUPERSET_WEBHOOK_USER && timingSafeEqual(digest(offered.password), digest(secret));
}

/** Whether a refused request should ask the browser for a password. */
export const offersBrowserSignIn = (settings: SignIn, method: string | undefined, pathname: string): boolean => settings?.browserSignIn === true && method === "GET" && pathname === "/superset/view";

/** The `Authorization` the server judges: on the view, a browser's Basic password read as a bearer token. */
export function effectiveAuthorization(settings: SignIn, method: string | undefined, pathname: string, authorization: string | undefined): string | null {
	const offered = offersBrowserSignIn(settings, method, pathname) ? basicCredentials(authorization) : null;
	return offered === null ? (authorization ?? null) : `Bearer ${offered.password}`;
}
