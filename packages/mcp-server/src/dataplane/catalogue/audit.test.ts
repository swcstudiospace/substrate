import { describe, expect, test } from "bun:test";
import { auditStatus } from "./audit.ts";

const implemented: ReadonlySet<string> = new Set(["CF-CORE-01"]);

describe("catalogue status audit", () => {
	test("an entry marked verified without evidence fails", () => {
		const entry = [{ id: "CF-CORE-01", status: "verified" }] as const;
		const failed = ["CF-CORE-01: verified without a test or proof"];
		expect(auditStatus(entry, implemented, [])).toEqual(failed);
		expect(auditStatus(entry, implemented, [{ feature: "CF-CORE-01", test: " " }])).toEqual(failed);
		expect(auditStatus(entry, implemented, [{ feature: "CF-CORE-01", test: "a lease expires" }])).toEqual([]);
		expect(auditStatus(entry, implemented, [{ feature: "CF-CORE-01", proof: "journal line" }])).toEqual([]);
	});

	test("built or verified without code fails; an unbuilt entry claims nothing", () => {
		const entries = [
			{ id: "CF-CORE-02", status: "built" },
			{ id: "CF-CORE-03", status: "catalogued" },
			{ id: "CF-CORE-04", status: "verified" },
		] as const;
		expect(auditStatus(entries, implemented, [{ feature: "CF-CORE-04", proof: "journal line" }])).toEqual(["CF-CORE-02: built without code", "CF-CORE-04: verified without code"]);
	});
});
