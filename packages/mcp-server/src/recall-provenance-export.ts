/**
 * XFD-80 (Phase 136): provenance export for memory recall answers.
 *
 * Each exported source carries plane, id, a commit/file ref when the hit
 * carries one, and the sha256 content hash of its text (the T0 provenance
 * hash shape). The export is bounded by the existing caps discipline — a
 * maximum source count, a maximum field length, and a maximum total byte
 * size — and an oversize export is REFUSED whole (`{ ok: false }`), never
 * truncated into a silently shorter answer.
 */
import { createHash } from "node:crypto";
import { normalizeText } from "./anda/recall-compose.ts";
import { redact } from "./redact.ts";

/** The most sources one export may carry. */
export const RECALL_PROVENANCE_MAX_SOURCES = 50;
/** The longest one plane/id/ref field may be, characters. */
export const RECALL_PROVENANCE_MAX_FIELD_CHARS = 256;
/** The most bytes the serialized export may occupy. */
export const RECALL_PROVENANCE_MAX_BYTES = 16_384;
/** The longest source text hashed before refusal; checked before any redaction/hashing work. */
export const RECALL_PROVENANCE_MAX_TEXT_CHARS = 65_536;

/** One source to export: its plane and id, an optional commit/file ref, and the text hashed. */
export interface RecallSourceRef {
	plane: string;
	id: string;
	/** A commit/file reference (e.g. `abc1234:src/file.ts`) when the hit carries one; omitted otherwise. */
	ref?: string;
	text: string;
}

/** One exported source: plane, id, ref when present, and the sha256 hex of the text. */
export interface RecallProvenanceSource {
	plane: string;
	id: string;
	ref?: string;
	hash: string;
}

/** The export outcome: the sources, or the refusal (oversize or invalid) with its reason. */
export type RecallProvenanceExport =
	| { ok: true; sources: RecallProvenanceSource[]; bytes: number }
	| { ok: false; reason: "oversize" | "invalid"; detail: string };

/** The structural subset of a derived recall hit the export reads. `bank` is optional here: a hit that omits it maps to an invalid source (refused whole), never a default plane. */
export interface ProvenanceableHit {
	bank?: string;
	id: string;
	text: string;
	related?: readonly { commit: string; source_path: string }[];
}

/**
 * The sha256 hex of one source's text — the content hash every exported source carries. Hashes the
 * compose-normalized text (the XFD-77 join key: trim, lowercase, collapse whitespace), so the same
 * memory exported here carries the same hash as its `RecallPlaneProvenance` join key.
 */
export function recallContentHash(text: string): string {
	return createHash("sha256").update(normalizeText(text)).digest("hex");
}

function boundedField(value: string): string | null {
	if (typeof value !== "string") return null;
	const clean = value.trim();
	if (value !== clean) return null; // surrounding whitespace would silently mutate identity; refuse, never trim-accept
	// Identity fields are refused, never rewritten: a value redaction would alter does not round-trip to the plane's real id.
	if (clean === "" || clean.length > RECALL_PROVENANCE_MAX_FIELD_CHARS || redact(clean) !== clean) return null;
	return clean;
}

/**
 * Export the provenance of one memory answer. Refuses (never truncates) when
 * a source is invalid (empty/oversize plane or id), when there are more than
 * {@link RECALL_PROVENANCE_MAX_SOURCES} sources, or when the serialized export
 * exceeds {@link RECALL_PROVENANCE_MAX_BYTES}.
 */
export function exportRecallProvenance(sources: readonly RecallSourceRef[]): RecallProvenanceExport {
	if (!Array.isArray(sources)) {
		return { ok: false, reason: "invalid", detail: "sources must be an array" };
	}
	// Empty stays a successful empty export ({ ok: true, sources: [] }): the shipped contract a no-hit recall with export_provenance:true relies on; refusing it would break those callers.
	if (sources.length > RECALL_PROVENANCE_MAX_SOURCES) {
		return { ok: false, reason: "oversize", detail: `${sources.length} sources exceed the ${RECALL_PROVENANCE_MAX_SOURCES} cap` };
	}
	const out: RecallProvenanceSource[] = [];
	for (const source of sources) {
		if (source === null || typeof source !== "object") {
			return { ok: false, reason: "invalid", detail: "every source must be an object with plane, id and text" };
		}
		// Bound text before any redaction/hashing work so a huge text cannot force unbounded CPU/memory.
		if (typeof source.text === "string" && source.text.length > RECALL_PROVENANCE_MAX_TEXT_CHARS) {
			return { ok: false, reason: "oversize", detail: `source text exceeds the ${RECALL_PROVENANCE_MAX_TEXT_CHARS} char cap` };
		}
		if (typeof source.plane !== "string") {
			return { ok: false, reason: "invalid", detail: "invalid plane: source plane must be a string" };
		}
		if (typeof source.id !== "string") {
			return { ok: false, reason: "invalid", detail: "invalid id: source id must be a string" };
		}
		if (source.ref !== undefined && typeof source.ref !== "string") {
			return { ok: false, reason: "invalid", detail: "invalid ref: source ref must be a string" };
		}
		const plane = boundedField(source.plane);
		if (plane === null) {
			return { ok: false, reason: "invalid", detail: "invalid plane: source plane is empty, oversize, whitespace-padded or redaction-altering" };
		}
		const id = boundedField(source.id);
		if (id === null) {
			return { ok: false, reason: "invalid", detail: "invalid id: source id is empty, oversize, whitespace-padded or redaction-altering" };
		}
		if (typeof source.text !== "string") {
			return { ok: false, reason: "invalid", detail: "invalid text: every source needs non-empty text to hash that redaction would not alter" };
		}
		const redactedText = redact(source.text);
		if (redactedText.trim() === "" || redactedText !== source.text) {
			// Secret-bearing text is refused whole: hashing it would emit a deterministic hash enabling offline confirmation.
			return { ok: false, reason: "invalid", detail: "invalid text: every source needs non-empty text to hash that redaction would not alter" };
		}
		// A blank ref is absent (callers always emit the field, empty when unknown); only an overlong or redaction-altering ref refuses.
		const rawRef = source.ref ?? "";
		const refText = rawRef.trim();
		if ((refText !== "" && rawRef !== refText) || refText.length > RECALL_PROVENANCE_MAX_FIELD_CHARS || redact(refText) !== refText) {
			return { ok: false, reason: "invalid", detail: "invalid ref: source ref exceeds the field cap, is whitespace-padded or redaction-altering" };
		}
		const cleanRef: string | undefined = refText === "" ? undefined : refText;
		out.push({ plane, id, ...(cleanRef !== undefined ? { ref: cleanRef } : {}), hash: recallContentHash(source.text) });
	}
	const bytes = new TextEncoder().encode(JSON.stringify(out)).byteLength;
	if (bytes > RECALL_PROVENANCE_MAX_BYTES) {
		return { ok: false, reason: "oversize", detail: `${bytes} bytes exceed the ${RECALL_PROVENANCE_MAX_BYTES} cap` };
	}
	return { ok: true, sources: out, bytes };
}

/**
 * A recall reply with its provenance export attached, or unchanged when the caller did not ask for one (XFD-80).
 *
 * Every hit is exported or the export refuses whole: a hit whose bank/id/text is missing, empty or
 * whitespace-only (including the synthesized invalid refs `recallRefsOfHits` mints for malformed hits)
 * makes {@link exportRecallProvenance} return `ok: false`, never a silently partial `ok: true` — clients
 * must be able to distinguish a full provenance export from an incomplete one.
 */
export function withProvenanceExport<R extends { results: readonly ProvenanceableHit[] }>(reply: R, wanted: boolean): R & { provenance_export?: RecallProvenanceExport } {
	if (!wanted) return reply;
	const candidate = reply as unknown as { state?: unknown; items?: readonly AsOfProvenanceableItem[]; results?: readonly ProvenanceableHit[] };
	// Guard on success only: a reply carrying a state is an as-of reply, and only an answered one is augmented — a refusal (rejected/refused/unavailable) passes through unchanged, even if it happens to carry items or results.
	if ("state" in candidate) {
		if (candidate.state !== "answered") return reply;
		return withAsOfProvenanceExport(reply as unknown as { items: readonly AsOfProvenanceableItem[] }, wanted) as unknown as R & { provenance_export?: RecallProvenanceExport };
	}
	// Live replies carry no state: only a results array is a success to augment; anything else is left unchanged rather than gaining a synthetic export on an error reply.
	if (!Array.isArray(candidate.results)) return reply;
	return { ...reply, provenance_export: exportRecallProvenance(recallRefsOfHits(reply.results)) };
}

/** The structural subset of an as-of answered item the export reads: the plane its candidate was searched on, its id and its text. */
export interface AsOfProvenanceableItem {
	plane?: string;
	id: string;
	text: string;
}

/**
 * An `answered` as-of reply with its provenance export attached (F-1). The plane is read from the item,
 * never fabricated here: the as-of search stamps the plane it actually searched (`index`, its candidate
 * source) onto each item, and an item carrying no plane (or a malformed id/text) refuses the export
 * whole via an invalid source, so provenance can never misattribute a source plane. Non-answered as-of
 * replies never reach here.
 */
export function withAsOfProvenanceExport<R extends { items: readonly AsOfProvenanceableItem[] }>(reply: R, wanted: boolean): R & { provenance_export?: RecallProvenanceExport } {
	if (!wanted) return reply;
	// Never augment a refusal: a reply naming a non-answered state passes through unchanged.
	if ("state" in reply && (reply as unknown as { state?: unknown }).state !== "answered") return reply;
	if (!Array.isArray(reply.items)) return { ...reply, provenance_export: exportRecallProvenance([{ plane: "", id: "", text: "" }]) };
	const refs: RecallSourceRef[] = reply.items.map((item) =>
		item !== null && typeof item === "object" && typeof item.id === "string" && typeof item.text === "string"
			? { plane: typeof item.plane === "string" ? item.plane : "", id: item.id, text: item.text }
			: { plane: "", id: "", text: "" },
	);
	return { ...reply, provenance_export: exportRecallProvenance(refs) };
}

/** The export inputs for derived recall hits: plane is the bank, the ref is the first related commit/file when present. */
export function recallRefsOfHits(hits: readonly ProvenanceableHit[]): RecallSourceRef[] {
	if (!Array.isArray(hits)) return [{ plane: "", id: "", text: "" }];
	return hits.map((hit) => {
		// Fail closed like `exportRecallProvenance`: a malformed hit becomes an invalid source the exporter refuses whole, never a throw or an `undefined:undefined` ref.
		if (hit === null || typeof hit !== "object" || typeof hit.bank !== "string" || typeof hit.id !== "string" || typeof hit.text !== "string") {
			return { plane: "", id: "", text: "" };
		}
		if (hit.related !== undefined && !Array.isArray(hit.related)) {
			return { plane: "", id: "", text: "" };
		}
		const related = Array.isArray(hit.related) ? hit.related[0] : undefined;
		if (related !== undefined && (related === null || typeof related !== "object" || typeof related.commit !== "string" || typeof related.source_path !== "string" || related.commit.trim() === "" || related.source_path.trim() === "" || related.commit !== related.commit.trim() || related.source_path !== related.source_path.trim())) {
			// Whitespace-padded commit/path fail closed like a padded ref in the exporter: never trim-repair identity.
			return { plane: "", id: "", text: "" };
		}
		return {
			plane: hit.bank,
			id: hit.id,
			text: hit.text,
			...(related !== undefined ? { ref: `${related.commit}:${related.source_path}` } : {}),
		};
	});
}
