/**
 * The Muse tool hook while tool capture is on. Muse strips `SUBSTRATE_*` from a hook's environment, so the url and
 * the token file come from the bundle's `substrate.json`; the call itself is reported as every command hook does.
 */
import { readFileSync } from "node:fs";
import { type HookDeps, readStdin, runHook } from "./tool-capture-hook.ts";

/** The `SUBSTRATE_TOKEN` line of the unit environment file the bundle names, unquoted. */
function tokenFrom(file: string): string | undefined {
	try {
		const line = /^\s*SUBSTRATE_TOKEN=(.*)$/m.exec(readFileSync(file, "utf8"))?.[1]?.trim();
		return line === undefined ? undefined : line.replace(/^(["'])(.*)\1$/, "$2");
	} catch {
		return undefined;
	}
}

/** Reports the call on stdin as the bundle at `config` says to. Never throws. */
export async function runMuseCapture(config: URL, deps: HookDeps & { raw?: string } = {}): Promise<boolean> {
	try {
		const parsed: unknown = JSON.parse(readFileSync(config, "utf8"));
		if (typeof parsed !== "object" || parsed === null || !("url" in parsed) || !("tokenFile" in parsed)) return false;
		const { url, tokenFile } = parsed;
		if (typeof url !== "string" || typeof tokenFile !== "string") return false;
		const env = { ...(deps.env ?? process.env), SUBSTRATE_CAPTURE_TOOLS: "on", SUBSTRATE_URL: url, SUBSTRATE_TOKEN: tokenFrom(tokenFile) };
		return await runHook(deps.raw ?? (await readStdin()), "muse", { cwd: process.cwd(), ...deps, env });
	} catch {
		return false;
	}
}
