/**
 * Tests for the XFD milestone audit generator (XFD-99): the committed draft is
 * byte-stable against a fresh render of the catalogue, and the parsers reject
 * malformed shapes instead of rendering guesses.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AUDIT_PATH, openHitlItems, parkedItems, parseCatalogue, readInputs, renderAudit } from "./xfd-milestone-audit.ts";

const ROOT = join(import.meta.dir, "..");

describe("xfd milestone audit", () => {
	test("the committed draft matches a fresh render byte-for-byte", () => {
		const committed = readFileSync(join(ROOT, AUDIT_PATH), "utf8");
		expect(renderAudit(readInputs(ROOT))).toBe(committed);
	});

	test("the real catalogue renders 100 features with Linear coverage counted, not assumed", () => {
		const input = readInputs(ROOT);
		expect(input.catalogue.features).toHaveLength(100);
		expect(input.catalogue.features.filter((feature) => feature.linear !== null)).toHaveLength(47);
		const rendered = renderAudit(input);
		expect(rendered).toContain("| 138 | SWC-680 | 10 | XFD-91");
		expect(rendered).toContain("DRAFT");
		expect(rendered).toContain("not a COMPLETE verdict");
	});

	test("open HITL items exclude answered questions", () => {
		const markdown = [
			"## Appendix B — HITL blocking questions",
			"",
			"- **Q1 Tracker parent.** Text. **Answered 2026-12-21:** done.",
			"- **Q2 Cloud accounts, regions, cost.** Text?",
			"- **Q7 Merge policy conflict.** Text? **Answered 2026-12-21:** done.",
			"- **Q8 Live windows.** Text?",
		].join("\n");
		expect(openHitlItems(markdown)).toEqual([
			{ id: "Q2", title: "Cloud accounts, regions, cost" },
			{ id: "Q8", title: "Live windows" },
		]);
		// An absent appendix fails loudly instead of rendering zero open items.
		expect(() => openHitlItems("# Catalogue\n\n- **Q1 X.** Text?")).toThrow("## Appendix B");
	});

	test("parked items are read only under a Parked heading", () => {
		const summary = [
			"# Phase — SUMMARY",
			"",
			"| XFD-91 | implemented |",
			"",
			"## Parked (HITL / dependencies — do not build here)",
			"",
			"| XFD-98 | local .planning only |",
			"| XFD-100 | MF16 and NF21 owner-held |",
			"",
			"### Notes",
			"",
			"| XFD-101 | after a nested heading |",
			"",
			"## Proof commands",
			"",
			"| XFD-99 | generator test |",
		].join("\n");
		expect(parkedItems("138-quality-gates", summary).map((item) => item.id)).toEqual(["XFD-98", "XFD-100", "XFD-101"]);
	});

	test("parseCatalogue maps a missing linear key to null and rejects malformed features", () => {
		const catalogue = parseCatalogue({
			milestone: "v1.19 (proposed)",
			code: "XFD",
			status: "PROPOSED-PENDING-HITL",
			created: "2026-12-21",
			features: [
				{ id: "XFD-48", phase: 134, group: "g", title: "t", planes: "p", flag: "f", acceptance: "a", proof: "pr" },
			],
			linear: { phases: { "134": "SWC-675" } },
		});
		expect(catalogue.features[0]?.linear).toBeNull();
		expect(catalogue.phaseLinear["134"]).toBe("SWC-675");
		expect(() => parseCatalogue({ features: [{ id: "XFD-01", phase: "129" }] })).toThrow("catalogue.milestone");
		expect(() =>
			parseCatalogue({
				milestone: "v1.19 (proposed)",
				code: "XFD",
				status: "S",
				created: "2026-12-21",
				features: [{ id: "XFD-01", phase: "129", group: "g", title: "t", planes: "p", flag: "f", acceptance: "a", proof: "pr" }],
			}),
		).toThrow("phase must be an integer");
	});
});
