/** A plane's transport error reaches logs and health: a credential in it must not survive. */
import { describe, expect, test } from "bun:test";
import { DeadLetterStore } from "../event-dead-letter.ts";
import { stderrCause } from "../server.ts";
import { DocRefresher } from "./doc-refresh.ts";
import { probeHealth } from "./hindsight.ts";
import { pollParseStatus, type FetchLike } from "./lightrag.ts";

const SECRET = ["ghp", "_", "Q".repeat(36)].join("");
const PLAIN = { url: "http://lightrag.test" };
const DOC = { dataset_id: "ds", document_id: "trk-1" };
const NO_WAIT = { maxPolls: 1, intervalMs: 0 };

function jsonFetch(body: unknown): FetchLike {
	return async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("plane errors are redacted", () => {
	test("an unreachable Hindsight reports the failure without the credential in it", async () => {
		const result = await probeHealth({ url: "http://127.0.0.1:1", apiKey: "k", bankPrefix: "sub-" }, async () => {
			throw new Error(`connect failed: token ${SECRET} refused`);
		});
		expect(result.ok).toBe(false);
		expect(JSON.stringify(result)).not.toContain(SECRET);
	});

	test("an unreachable LightRAG reports the failure without the credential in it (lightrag unreachable())", async () => {
		const outcome = await pollParseStatus(PLAIN, DOC, async () => {
			throw new Error(`connect failed: token ${SECRET} refused`);
		}, NO_WAIT);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("expected a failure");
		expect(outcome.reason).toStartWith("lightrag unreachable:");
		expect(JSON.stringify(outcome)).not.toContain(SECRET);
	});

	test("a failed LightRAG pipeline reports the failure without the credential in it (lightrag readPipeline())", async () => {
		const outcome = await pollParseStatus(PLAIN, DOC, jsonFetch({ data: { status: "failed", message: `parser crashed: token ${SECRET}` } }), NO_WAIT);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("expected a failure");
		expect(JSON.stringify(outcome)).not.toContain(SECRET);
	});

	test("a fenced LightRAG pipeline reports the failure without the credential in it (lightrag readPipeline() recovery)", async () => {
		const outcome = await pollParseStatus(
			PLAIN,
			DOC,
			jsonFetch({ busy: false, recovery_required: true, recovery_message: `workspace fenced: token ${SECRET}` }),
			NO_WAIT,
		);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("expected a failure");
		expect(JSON.stringify(outcome)).not.toContain(SECRET);
	});

	test("a dead-lettered doc refresh carries the failure without the credential in it (doc-refresh reasonOf())", async () => {
		const deadLetter = new DeadLetterStore();
		const refresher = new DocRefresher({
			ingest: async () => {
				throw new Error(`lightrag ingest unavailable: token ${SECRET}`);
			},
			deadLetter,
			maxAttempts: 1,
			sleep: async () => undefined,
		});
		const outcome = await refresher.refreshDoc("a.md", 42);
		expect(outcome.outcome).toBe("dead-lettered");
		const records = deadLetter.records();
		expect(records).toHaveLength(1);
		expect(JSON.stringify(records)).not.toContain(SECRET);
	});

	test("a caught server cause is one flattened, capped stderr line without the credential in it (server stderrCause())", () => {
		const line = stderrCause(new Error(`boom: token ${SECRET} refused\nforged log line`));
		expect(line).not.toContain(SECRET);
		expect(line).not.toContain("\n");
		expect(line.length).toBeLessThanOrEqual(200);
		// Not just CR/LF: ESC (ANSI), BEL, DEL/C1, U+2028/U+2029 and bidi/format controls (U+202A-U+202E, U+2066-U+2069, other Cf) must not survive into the stderr line either.
		const controls = [0x1b, 0x07, 0x7f, 0x85, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069, 0x200e, 0x2060, 0xfeff, 0x00ad];
		const hostile = stderrCause(new Error(`boom${String.fromCharCode(0x1b)}[31mred${String.fromCharCode(0x07, 0x7f, 0x85, 0x2028, 0x202a, 0x202e, 0x2066, 0x2069, 0x200e, 0x2060, 0xfeff, 0x00ad)}forged${String.fromCharCode(0x2029)}line`));
		for (const code of controls) expect(hostile).not.toContain(String.fromCharCode(code));
		expect(hostile).toContain("red");
	});
});
