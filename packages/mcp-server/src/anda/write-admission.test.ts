import { describe, expect, test } from "bun:test";
import type { EmbeddingResult } from "../embed.ts";
import type { Trust } from "../types.ts";
import {
	ADMIT_AT_OR_ABOVE,
	type AdmissionPorts,
	decideAdmission,
	judgeWrite,
	memoryDedupeClusters,
	memoryNearKey,
	parseWriteAdmissionMode,
	REJECT_BELOW,
	SOURCE_TRUST,
	sourceTrust,
	UNKNOWN_SOURCE_TRUST,
} from "./write-admission.ts";

const UNAVAILABLE: EmbeddingResult = { ok: false, reason: "unavailable" };

/** A key for text that has one. The tests only pass text that normalises to something. */
function keyOf(text: string): string {
	const key = memoryNearKey(text);
	if (key === null) throw new Error(`no key for ${text}`);
	return key;
}

function embedded(...vectors: number[][]): EmbeddingResult {
	return { ok: true, vectors: vectors.map((values) => new Float32Array(values)), model: "pinned", dim: 2, plane: "local" };
}

/** Ports whose index holds `texts` and whose TEI door answers `embed`. */
function portsWith(texts: readonly string[], embed: AdmissionPorts["embed"] = async () => UNAVAILABLE): AdmissionPorts {
	return { candidates: async () => texts, embed };
}

const NEW_FACT = { text: "ship the lease fix", kind: "fact", scope: "graph:ut-1", trust: undefined } as const;

describe("parseWriteAdmissionMode", () => {
	test("shadow and enforce are read case- and space-insensitively; anything else, blank included, is off", () => {
		expect(parseWriteAdmissionMode(" Shadow ")).toBe("shadow");
		expect(parseWriteAdmissionMode("ENFORCE")).toBe("enforce");
		expect(parseWriteAdmissionMode("on")).toBe("off");
		expect(parseWriteAdmissionMode("")).toBe("off");
		expect(parseWriteAdmissionMode(undefined)).toBe("off");
	});
});

describe("the decision thresholds", () => {
	test("a score below the reject line is reject, at or above the admit line is admit, and between them is defer", () => {
		expect(decideAdmission(REJECT_BELOW - 0.001)).toBe("reject");
		expect(decideAdmission(REJECT_BELOW)).toBe("defer");
		expect(decideAdmission(ADMIT_AT_OR_ABOVE - 0.001)).toBe("defer");
		expect(decideAdmission(ADMIT_AT_OR_ABOVE)).toBe("admit");
	});
});

describe("source trust", () => {
	test("a source kind outside the table gets the lowest trust, below every listed kind", () => {
		const listed = Object.values(SOURCE_TRUST);
		expect(sourceTrust("made-up-kind")).toBe(UNKNOWN_SOURCE_TRUST);
		for (const trust of listed) expect(UNKNOWN_SOURCE_TRUST).toBeLessThan(trust);
	});

	test("an unknown source is not admitted on its trust alone", async () => {
		const record = await judgeWrite({ ...NEW_FACT, trust: "made-up-kind" as Trust }, portsWith([]), "enforce");
		expect(record.trust).toBe(UNKNOWN_SOURCE_TRUST);
		expect(record.decision).not.toBe("admit");
	});
});

describe("novelty from the index and TEI", () => {
	test("text with no standing neighbour is novel and admitted, with no embedding call", async () => {
		let embedCalls = 0;
		const ports = portsWith([], async () => {
			embedCalls++;
			return UNAVAILABLE;
		});
		const record = await judgeWrite(NEW_FACT, ports, "enforce");
		expect(record).toEqual({ mode: "enforce", decision: "admit", score: 0.4, novelty: 1, salience: 0.8, trust: 0.5, reason: "no-candidates" });
		expect(embedCalls).toBe(0);
	});

	test("an exact duplicate by normalised text scores zero and is rejected, with no embedding call", async () => {
		let embedCalls = 0;
		const ports = portsWith(["Ship the LEASE fix."], async () => {
			embedCalls++;
			return UNAVAILABLE;
		});
		const record = await judgeWrite(NEW_FACT, ports, "enforce");
		expect(record.decision).toBe("reject");
		expect(record.score).toBe(0);
		expect(record.reason).toBe("exact-duplicate");
		expect(embedCalls).toBe(0);
	});

	test("a near duplicate by TEI cosine similarity scores low and is rejected", async () => {
		const near = embedded([1, 0], [0.9999, 0.0141]);
		const record = await judgeWrite(NEW_FACT, portsWith(["ship the lease fix today"], async () => near), "enforce");
		expect(record.decision).toBe("reject");
		expect(record.novelty).toBeLessThan(0.01);
	});

	test("a distinct text whose neighbour is orthogonal in TEI space is novel and admitted", async () => {
		const apart = embedded([1, 0], [0, 1]);
		const record = await judgeWrite(NEW_FACT, portsWith(["the cache is cold after deploy"], async () => apart), "enforce");
		expect(record.decision).toBe("admit");
		expect(record.novelty).toBe(1);
	});

	test("a TEI failure is a defer with no score, never an admit or a reject", async () => {
		const record = await judgeWrite(NEW_FACT, portsWith(["the cache is cold after deploy"]), "enforce");
		expect(record).toEqual({ mode: "enforce", decision: "defer", score: null, novelty: null, salience: 0.8, trust: 0.5, reason: "novelty.embed-unavailable" });
	});

	test("a TEI call that throws is a defer", async () => {
		const ports = portsWith(["the cache is cold after deploy"], async () => {
			throw new Error("connection reset");
		});
		const record = await judgeWrite(NEW_FACT, ports, "shadow");
		expect(record.decision).toBe("defer");
		expect(record.reason).toBe("novelty.embed-unavailable");
	});

	test("a TEI call past its deadline is a defer", async () => {
		const never = Promise.withResolvers<EmbeddingResult>();
		const record = await judgeWrite(NEW_FACT, portsWith(["the cache is cold after deploy"], () => never.promise), "enforce");
		expect(record.decision).toBe("defer");
		expect(record.reason).toBe("novelty.embed-unavailable");
	});

	test("an index search that fails is a defer, and TEI is not asked", async () => {
		let embedCalls = 0;
		const ports: AdmissionPorts = {
			candidates: async () => {
				throw new Error("statement timeout");
			},
			embed: async () => {
				embedCalls++;
				return UNAVAILABLE;
			},
		};
		const record = await judgeWrite(NEW_FACT, ports, "enforce");
		expect(record.decision).toBe("defer");
		expect(record.reason).toBe("novelty.search-unavailable");
		expect(embedCalls).toBe(0);
	});

	test("a vector set that does not line up with the texts is a defer", async () => {
		const short = embedded([1, 0]);
		const record = await judgeWrite(NEW_FACT, portsWith(["the cache is cold after deploy"], async () => short), "enforce");
		expect(record.decision).toBe("defer");
		expect(record.reason).toBe("novelty.embed-mismatch");
	});

	test("text with no ASCII to search by is a defer, and the index is never asked for everything", async () => {
		let searched = 0;
		const ports: AdmissionPorts = {
			candidates: async () => {
				searched++;
				return [];
			},
			embed: async () => UNAVAILABLE,
		};
		const record = await judgeWrite({ ...NEW_FACT, text: "日本語のメモ" }, ports, "enforce");
		expect(record.decision).toBe("defer");
		expect(record.reason).toBe("novelty.unsearchable");
		expect(searched).toBe(0);
	});
});

describe("memoryNearKey and the dedupe report (MF25)", () => {
	test("identical content keys the same, whatever its case, punctuation and spacing", () => {
		expect(keyOf("Use the  Index!")).toBe(keyOf("use the index"));
	});

	test("distinct content keys apart", () => {
		expect(keyOf("use the index")).not.toBe(keyOf("use the cache"));
	});

	test("text with no ASCII to normalise to has no key", () => {
		expect(memoryNearKey("日本語のメモ")).toBeNull();
	});

	test("identical content clusters together, and distinct content does not", () => {
		const rows = [
			{ entry_id: "mem_a", content_hash: "h1", near_key: keyOf("Deploy on Friday.") },
			{ entry_id: "mem_b", content_hash: "h2", near_key: keyOf("deploy on friday") },
			{ entry_id: "mem_c", content_hash: "h3", near_key: keyOf("Never deploy on Friday") },
		];
		expect(memoryDedupeClusters(rows)).toEqual([{ near_key: keyOf("deploy on friday"), entry_ids: ["mem_a", "mem_b"], content_hashes: ["h1", "h2"] }]);
	});

	test("the same text under two scopes is one cluster with two content hashes", () => {
		const rows = [
			{ entry_id: "mem_b", content_hash: "h9", near_key: keyOf("use the index") },
			{ entry_id: "mem_a", content_hash: "h4", near_key: keyOf("use the index") },
		];
		expect(memoryDedupeClusters(rows)).toEqual([{ near_key: keyOf("use the index"), entry_ids: ["mem_a", "mem_b"], content_hashes: ["h4", "h9"] }]);
	});

	test("an entry with no near-duplicate is left out of the report", () => {
		expect(memoryDedupeClusters([{ entry_id: "mem_a", content_hash: "h1", near_key: keyOf("only one of these") }])).toEqual([]);
	});
});
