/**
 * Runs the CF-STEERING-05 exporter.
 *
 *   bun packages/mcp-server/src/planes/spacetime-exporter-run.ts [--once]
 *
 *   SUBSTRATE_URL                        the server, e.g. its HTTPS origin
 *   SUBSTRATE_TOKEN                      an operator surface token for that server
 *   SUBSTRATE_SPACETIME_CONTROL_DB       the control-plane database
 *   SUBSTRATE_SPACETIME_EXPORTER_TOKEN   an operator identity of the control-plane module
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { dataplaneFeatures, exportRound, spacetimeSeam } from "./spacetime-exporter.ts";

const INTERVAL_MS = 30_000;

function required(name: string): string {
	const value = process.env[name]?.trim() ?? "";
	if (value === "") {
		process.stderr.write(`${name} is required\n`);
		process.exit(2);
	}
	return value;
}

const seam = spacetimeSeam({ database: required("SUBSTRATE_SPACETIME_CONTROL_DB"), token: required("SUBSTRATE_SPACETIME_EXPORTER_TOKEN") });
const client = new Client({ name: "steering-exporter", version: "1.0.0" });
// The SDK's `sessionId` getter does not satisfy its own optional property under `exactOptionalPropertyTypes`.
await client.connect(
	new StreamableHTTPClientTransport(new URL("/mcp", required("SUBSTRATE_URL")), {
		requestInit: { headers: { authorization: `Bearer ${required("SUBSTRATE_TOKEN")}` } },
	}) as Transport,
);
const features = dataplaneFeatures(async (name, args) => {
	const reply = await client.callTool({ name, arguments: args });
	const content: unknown = Array.isArray(reply.content) ? reply.content[0] : undefined;
	if (typeof content === "object" && content !== null && "text" in content && typeof content.text === "string") return content.text;
	throw new Error(`${name} returned no text`);
});

const once = process.argv.includes("--once");
for (;;) {
	try {
		const round = await exportRound(seam, features);
		if (round.exported > 0 || round.failed > 0) process.stdout.write(`${JSON.stringify(round)}\n`);
		if (once) process.exitCode = round.failed > 0 ? 1 : 0;
	} catch (error) {
		process.stderr.write(`export round failed: ${error instanceof Error ? error.message : String(error)}\n`);
		if (once) process.exitCode = 1;
	}
	if (once) break;
	await Bun.sleep(INTERVAL_MS);
}
await client.close();
