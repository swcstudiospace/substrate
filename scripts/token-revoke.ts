#!/usr/bin/env bun
/**
 * FR-20.2 break-glass token revocation (SUBSTRATE-186).
 *
 * Writes the same governed revocations file the server reads
 * (`SUBSTRATE_TOKEN_REVOCATIONS_PATH`, default
 * `/var/lib/substrate/token-revocations.json`), so a revocation made here is
 * refused by the running server on the token's next request — no restart.
 * Only the token's SHA-256 digest is stored; the value is never written.
 *
 * Usage:
 *   bun scripts/token-revoke.ts --surface muse --token <value> [--reason <text>]
 *   bun scripts/token-revoke.ts --surface muse --digest <sha256hex>
 *   bun scripts/token-revoke.ts --surface muse --token <value> --expires-at <ISO>
 *   bun scripts/token-revoke.ts --list
 */
import { DEFAULT_TOKEN_REVOCATIONS_PATH, TokenRevocationStore, tokenDigest } from "../packages/mcp-server/src/token-revocations.ts";

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
	const index = args.indexOf(`--${name}`);
	return index >= 0 ? args[index + 1] : undefined;
}

const path = process.env.SUBSTRATE_TOKEN_REVOCATIONS_PATH?.trim() || DEFAULT_TOKEN_REVOCATIONS_PATH;
const store = new TokenRevocationStore(path);

if (args.includes("--list")) {
	console.log(JSON.stringify({ path, entries: store.list() }, null, 2));
	process.exit(0);
}

const surface = flag("surface");
const token = flag("token");
const digest = flag("digest") ?? (token ? tokenDigest(token) : undefined);
if (!surface || !digest || !/^[0-9a-f]{64}$/.test(digest)) {
	console.error("usage: token-revoke.ts --surface <surface> (--token <value> | --digest <sha256hex>) [--reason <text>] [--expires-at <ISO>] | --list");
	process.exit(2);
}
const expiresAt = flag("expires-at");
const entry = store.append({
	digest,
	surface,
	...(expiresAt ? { expires_at: expiresAt } : { revoked_at: new Date().toISOString() }),
	...(flag("reason") ? { reason: flag("reason") } : {}),
});
console.log(JSON.stringify({ ok: true, path, entry }, null, 2));
