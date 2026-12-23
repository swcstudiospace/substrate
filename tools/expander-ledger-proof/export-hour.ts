/**
 * Writes one anchored hour as the prover's input: the hour's member event hashes, exactly as the anchor job reads them
 * (`GreptimeClient.hourLeaves`), and their RFC 6962 root, which must equal the root in that hour's devnet memo.
 *
 *   GREPTIME_URL=… GREPTIME_USER=… GREPTIME_PASSWORD=… bun tools/expander-ledger-proof/export-hour.ts 2026-12-20T00:00:00.000Z > hour.json
 *
 * Read-only.
 */
import { merkleRootHex } from "../../packages/ledger/src/merkle.ts";
import { GreptimeClient } from "../../packages/mcp-server/src/greptime.ts";

const hour = process.argv[2];
const url = process.env.GREPTIME_URL?.replace(/\/+$/, "");
if (hour === undefined || Number.isNaN(Date.parse(hour)) || url === undefined) {
	console.error("usage: GREPTIME_URL=… bun export-hour.ts <hour-start ISO time>");
	process.exit(2);
}
const client = new GreptimeClient({ url, user: process.env.GREPTIME_USER, password: process.env.GREPTIME_PASSWORD, db: process.env.GREPTIME_DB || "public" });
const leaves = (await client.hourLeaves(Date.parse(hour))).map((leaf) => leaf.hash);
console.log(JSON.stringify({ hour, count: leaves.length, root: merkleRootHex(leaves), leaves }));
