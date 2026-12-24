/**
 * A deterministic stand-in for the embedding service, for the document index's tests: a bag-of-words vector, so two texts that
 * share words are near each other. It loads no model and opens no socket. No production module imports it.
 */
import { createHash } from "node:crypto";
import type { DocEmbedder } from "./index.ts";
import { DOC_INDEX_DIMENSIONS } from "./store.ts";

export function fakeVector(text: string): Float32Array {
	const vector = new Float32Array(DOC_INDEX_DIMENSIONS);
	for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
		const slot = createHash("sha256").update(word).digest().readUInt32BE(0) % DOC_INDEX_DIMENSIONS;
		vector[slot] = (vector[slot] ?? 0) + 1;
	}
	return vector;
}

/** The fake, with every text it was asked for, in order. */
export function fakeEmbedder(): DocEmbedder & { texts: string[] } {
	const texts: string[] = [];
	return {
		texts,
		async embed(asked) {
			texts.push(...asked);
			return { ok: true, model: "fake-bow", vectors: asked.map(fakeVector) };
		},
	};
}
