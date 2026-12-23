/** A plane's transport error reaches logs and health: a credential in it must not survive. */
import { describe, expect, test } from "bun:test";
import { probeHealth } from "./hindsight.ts";

const SECRET = ["ghp", "_", "Q".repeat(36)].join("");

describe("plane errors are redacted", () => {
	test("an unreachable Hindsight reports the failure without the credential in it", async () => {
		const result = await probeHealth({ url: "http://127.0.0.1:1", apiKey: "k", bankPrefix: "sub-" }, async () => {
			throw new Error(`connect failed: token ${SECRET} refused`);
		});
		expect(result.ok).toBe(false);
		expect(JSON.stringify(result)).not.toContain(SECRET);
	});
});
