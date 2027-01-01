/**
 * The watcher's half of the digest obligation (CF-CORPUS-06): claim each owed digest of the synced repositories, build it
 * and post it. A claim another host holds is skipped. Never throws: an obligation left open stays owed.
 */
import type { RepoDigest } from "@substrate/corpus";

export interface DigestDueDeps {
	/** The substrate's base URL, without a trailing slash. */
	url: string;
	token: string | undefined;
	/** Names this host in the claim. */
	claimant: string;
	/** The digests of the named repositories' checkouts. */
	collect: (repos: readonly string[]) => readonly RepoDigest[];
	post: (digests: readonly RepoDigest[]) => Promise<unknown>;
	fetchImpl?: typeof fetch | undefined;
	timeoutMs?: number | undefined;
}

const FEATURE = "CF-CORPUS-06";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One stateless `tools/call` to `/mcp`; the tool's JSON reply, or null. */
async function call(deps: DigestDueDeps, name: string, args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
	try {
		const response = await (deps.fetchImpl ?? fetch)(`${deps.url}/mcp`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				...(deps.token === undefined ? {} : { authorization: `Bearer ${deps.token}` }),
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
			signal: AbortSignal.timeout(deps.timeoutMs ?? 5000),
		});
		const text = await response.text();
		const data = text.split("\n").find((line) => line.startsWith("data:"));
		const envelope: unknown = JSON.parse(data === undefined ? text : data.slice(5));
		const result = isRecord(envelope) ? envelope["result"] : null;
		const content = isRecord(result) && Array.isArray(result["content"]) ? (result["content"][0] as unknown) : null;
		const reply: unknown = isRecord(content) && typeof content["text"] === "string" ? JSON.parse(content["text"]) : null;
		return isRecord(reply) ? reply : null;
	} catch {
		return null;
	}
}

export async function settleDigestDues(deps: DigestDueDeps, repos: readonly string[]): Promise<void> {
	const claimed: string[] = [];
	for (const repo of repos) {
		const listed = await call(deps, "dataplane_get", { feature: FEATURE, repo, state: ["owed", "overdue"] });
		const records = listed !== null && Array.isArray(listed["records"]) ? (listed["records"] as unknown[]) : [];
		for (const record of records) {
			if (!isRecord(record) || typeof record["key"] !== "string") continue;
			const reply = await call(deps, "dataplane_act", { feature: FEATURE, action: "claim", key: record["key"], input: { claimant: deps.claimant } });
			if (reply?.["ok"] === true && reply["replayed"] !== true && !claimed.includes(repo)) claimed.push(repo);
		}
	}
	if (claimed.length === 0) return;
	try {
		await deps.post(deps.collect(claimed));
	} catch {
		// The claim lapses and the obligation is owed again.
	}
}
