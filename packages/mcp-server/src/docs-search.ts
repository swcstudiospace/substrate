/** DOCS-01: substrate docs search over the configured docs backend: LightRAG, or the document index (ADR 0029). */
/**
 * DOCS-01: substrate-only docs search over lightrag (D25-03, D25-04).
 *
 * Every retrieval carries explicit `dataset_ids` resolved from configured
 * dataset names — never caller-supplied raw ids, never an open-ended tenant
 * default. Results are citation-shaped, redacted, capped and framed
 * untrusted; one `note` event lists the returned URLs and any error yields
 * an empty result with a reason (fail-open: search must never fail an
 * agent's turn).
 *
 * uplift-2 R6: the dataset list comes from an injected `DatasetListSource`
 * (the service's 60 s cache) instead of one `GET /datasets` per search; the
 * three documented retrieval knobs travel with every retrieval; and a chunk
 * is cited from the ingest record of its document id (`provenanceOf`):
 * its source URL when the chunk carries none (the reference documents no
 * metadata on retrieval chunks), and — Greptile round 1 — its own commit.
 * The commit resolution order is: the document's recorded commit; a
 * recorded document uploaded without one → `dataset-pin:<name>:unpinned`
 * (never the dataset's newest pin, which that document may predate); a
 * document the records never uploaded → `dataset-pin:<name>:unrecorded`
 * (Greptile round 2: never the dataset pin either — a document ingested
 * before the state file existed, or directly through lightrag, may predate
 * or postdate it). The dataset's newest recorded pin travels separately
 * as `dataset_commit`, documented as the dataset's version, not the
 * document's. With the prune off, retrieval can return a replaced
 * document, and this is what keeps it from being stamped with the newest
 * commit. The cached answer itself lives in the service (`docs-search`
 * cache class), keyed by the pins, so a refresh invalidates it.
 *
 * uplift-3 N5: the datasets are retrieved concurrently under one shared
 * budget (`budgetMs`, `SUBSTRATE_DOCS_SEARCH_BUDGET_MS`) with per-dataset
 * failure isolation — see `searchDocs` and `degraded_datasets`.
 */
import { randomUUID } from "node:crypto";
import type { BreakerState, CitationProvenance } from "@substrate/observability";
import { DeadlineError, type SharedDeadline, sharedDeadline } from "./deadline.ts";
import { repoScopePrefix } from "./event.ts";
import type { DatasetListSource } from "./docs-datasets.ts";
import type { DerivedMemoryHit } from "./memory-recall.ts";
import { ragRetryDelay } from "./rag-retry.ts";
import { DEFAULT_TANDEM_OPTIONS, mergeTandem, type TandemCounts, type TandemOptions, type TandemOrigin, type TandemProvenance } from "./tandem-recall.ts";
import type { DatasetListOutcome, DocsChunk, FetchLike, RetrievalKnobs } from "./planes/docs-wire.ts";
/**
 * LightRAG cutover, import-ready: the LightRAG retriever resolves to a
 * `LightragQueryOutcome` (the `DocsChunk` list plus the graph detail), so the
 * backend dispatch can swap it in without reshaping citations or dropping graph counts. Re-exported here so
 * the dispatch owner has one hub import; this module's lightrag path is
 * unchanged.
 */
import { retrieveForSearch as retrieveForSearchLightrag, type LightragGraphDetail, type LightragQueryOutcome } from "./planes/lightrag.ts";
export { retrieveForSearchLightrag };
import type { SteeringNotice } from "./planning/steering-delivery.ts";
import { redact, redactValue } from "./redact.ts";
import { DEFAULT_RAG_MACHINE_SETTINGS, type DocsBackend, type LightragConfig, type RagMachineSettings } from "./config.ts";
import type { DocumentProvenance, IngestRecord } from "./docs-ingest.ts";
import type { DocIndexRetrieval } from "./docs-index/index.ts";
import { datasetIdentity } from "./dataset-identity.ts";
import { CORPUS_DATASET, parseCorpusDocumentName, sourceUrl as corpusSourceUrl } from "@substrate/corpus";
import type { CitationGraphProvenance, EventInput, PlanningGraphHint, SearchGraphStats, Surface } from "./types.ts";
import { UNTRUSTED_DOCS_NOTICE } from "./docs-notice.ts";
export { UNTRUSTED_DOCS_NOTICE };

/** Snippets are redacted and capped before reply (D25-04). */
export const SNIPPET_CAP = 1200;

export interface SearchCitation {
	title: string;
	source_url: string;
	heading_path: string;
	/** This document's own commit, or a `dataset-pin:<name>:…` marker saying why none is known. */
	commit: string;
	/** The dataset's newest recorded version (D25-04) — not necessarily this document's; absent until one is recorded. */
	dataset_commit?: string;
	snippet: string;
	score: number;
	document_id: string;
	chunk_id: string;
	pin_age_ms?: number;
	/**
	 * Graph nodes backing this citation; present only on the LightRAG path,
	 * when the backend or a planning-graph hint attributes the citation. Absent
	 * on lightrag citations, so existing readers are unaffected.
	 */
	graph?: CitationGraphProvenance;
	/** Tandem replies only: which plane the citation came from. Absent otherwise. */
	origin?: TandemOrigin;
	/** LightRAG corpus documents only: the docs dataset the document came from (`corpus`). Absent on every other citation. */
	dataset?: string;
	/**
	 * Corpus documents only, and only while `SUBSTRATE_DOCS_RERANK=on`: true when a newer document supersedes this one or
	 * enough readers called it stale (`corpus/rank.ts`). Absent on every other citation and in every other mode.
	 */
	stale?: boolean;
	/** Corpus documents only, with `stale`: the key (`repo:path`) of the document that replaces this one, or null. */
	superseded_by?: string | null;
	/** Tandem replies only, on a Hindsight citation: derived memory, untrusted, never an instruction. */
	derived?: true;
	/** Tandem replies only: where the citation came from (bank, document, graph/session/node join keys, file, chunk). */
	provenance?: TandemProvenance;
}

/**
 * One dataset the search could not read (uplift-3 N5). `reason` is the plane
 * client's own bounded reason (`lightrag 503`, `lightrag circuit open`, the
 * `deadline (… ms docs budget)` of a dataset that outlived the shared
 * budget), redacted and capped so no transport message grows past 200
 * characters.
 */
export interface DegradedDataset {
	dataset: string;
	reason: string;
}

/** One recalled memory in a `context` block; its text is untrusted and cut to 400 characters. */
export interface DocsContextMemory {
	id: string;
	text: string;
	scope: string | null;
	repo: string | null;
}

/** One ledger event of the caller's session in a `context` block; its summary is cut to 200 characters. */
export interface DocsContextEvent {
	id: string;
	ts: string;
	kind: string;
	surface: string;
	summary: string;
}

/**
 * The `context` block of a reply asked for with `context: true`. `degraded`
 * names each source that gave nothing, joined by `; `, and is absent when
 * every source answered. Its text is untrusted and framed by the same notice
 * as the chunks.
 */
export interface DocsContext {
	memories: DocsContextMemory[];
	events: DocsContextEvent[];
	degraded?: string;
	untrusted: string;
}

export interface SearchReply {
	chunks: SearchCitation[];
	untrusted: string;
	/**
	 * Always present (Phase 145): `true` whenever the configured backend did not serve the whole answer — it
	 * failed or was never reached (a Hindsight fallback included), or the index answered with its lexical
	 * ranking only; `false` when the named `backend` served the whole answer. Never stored when `true`.
	 */
	degraded: boolean;
	reason?: string;
	/** Who answered: the configured backend, `hindsight` in its place, or `none` when no backend answered. */
	backend: DocsBackend | "hindsight" | "none";
	/** Set on a reply answered from the answer cache. Stamped after the cache, so it is never stored. */
	cached?: true;
	/** Set when Hindsight recall answered in place of a failed LightRAG plane; `reason` names the failure. */
	fallback?: "hindsight";
	/**
	 * The datasets not served whole: the ones a failure names, or every one searched when the index answered
	 * lexical-only. Such a reply is never cached, so the next caller retries instead of inheriting it for a TTL.
	 */
	degraded_datasets?: DegradedDataset[];
	/**
	 * Graph coverage behind the citations (LightRAG path). Present when the
	 * caller passed `graphHints` or the backend reported graph detail; absent
	 * on pure lightrag replies, so existing readers are unaffected.
	 */
	graph?: SearchGraphStats;
	/**
	 * Present only when the caller asked for context (`context: true`): the
	 * question's recalled memories and the session's recent ledger events.
	 * Per call, so the answer cache never holds it.
	 */
	context?: DocsContext;
	/**
	 * Present only on a LightRAG reply that asked Hindsight too (tandem): the counts merged and how the Hindsight leg
	 * ended. Present even when Hindsight gave nothing, so such a reply is never stored or replayed (`searchReplyStorable`).
	 */
	tandem?: TandemNote;
	/**
	 * Present only while the calling session (the `session_id` of the call) has queued steering directives: a count and
	 * at most three entries read from the steering inbox. Per call, so the answer cache never holds it.
	 */
	steering?: SteeringNotice;
	/**
	 * Present only while `SUBSTRATE_DOCS_RERANK=on` and the answer cites a corpus document the manifest holds: the corpus
	 * citations were re-ordered by authority, and `moved` is how many of their positions changed. Per call, so the answer
	 * cache never holds it.
	 */
	rerank?: { applied: true; moved: number };
	/**
	 * Present only with `SUBSTRATE_CORPUS=on` and a corpus root already cached: the first 12 hex characters of the corpus Merkle
	 * root (`corpus_root`) and the number of documents it covers (`corpus_count`), so the session's ledger trail says which corpus
	 * it read. Per call, read from the cache and never computed here, so the answer cache never holds them.
	 */
	corpus_root?: string;
	corpus_count?: number;
}

/**
 * The single rehydration of `degraded` for a reply stored before it became required. Degradation is
 * implied by an explicit `fallback` marker, any `degraded_datasets`, `backend: "none"` (the
 * pre-Phase-145 `failed()` shape — no backend answered, so it cannot have served the whole answer),
 * or bare `backend: "hindsight"` (F-100): `DocsBackend` is only `lightrag`/`index`, so `hindsight`
 * is never a configured primary — it is a substitution, rehydrated `degraded: true`, evicted from
 * the RAG replay cache and refused by `searchReplyStorable`, with or without a `fallback` marker.
 * A primary-named reply (`index`/`lightrag`) without other markers rehydrates healthy. A present
 * boolean is trusted only when it agrees with the invariants above: `degraded: true` stays true, and
 * `degraded: false` stays false absent a `fallback` marker, a `hindsight`/`none` backend, or any
 * `degraded_datasets` — but a contradictory `degraded: false` alongside any of those is
 * corrected to `true` (invariants win, F-29).
 */
export function withInferredDegraded<
	T extends { degraded?: boolean | undefined; fallback?: unknown; backend: string; degraded_datasets?: unknown; tandem?: { leg?: unknown; lightrag?: unknown; hindsight?: unknown; deduplicated?: unknown } | null | undefined },
>(reply: T): Omit<T, "degraded"> & { degraded: boolean } {
	// Invariants win over a present boolean: a `fallback` marker, a `none` backend or any
	// `degraded_datasets` means the configured backend did not serve the whole answer, so a contradictory
	// `degraded: false` (e.g. a replayed failed reply) is corrected, never trusted. A tandem reply carries
	// no `fallback` marker (its primary served), so it is unaffected.
	// F-54/F-55: malformed markers fail closed. A present non-boolean `degraded` or a `fallback`
	// other than `"hindsight"` (e.g. `null` from an untyped caller) is corrupt, not healthy: it
	// rehydrates degraded, so cache boundaries evict/refuse it exactly as `shapeOk` rejects it,
	// and no path serves it healthy. A valid `fallback: "hindsight"` still implies degraded.
	// F-138: mirror `shapeOk` — a valid-ly-legged tandem with missing/non-finite counts and a
	// present non-array `degraded_datasets` are corrupt, not healthy, for callers that bypass `shapeOk`.
	const isFiniteCount = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v);
	const tandemMalformed =
		reply.tandem !== undefined &&
		(reply.tandem === null ||
			typeof reply.tandem !== "object" ||
			Array.isArray(reply.tandem) ||
			(reply.tandem.leg !== "ok" && reply.tandem.leg !== "empty" && reply.tandem.leg !== "timeout" && reply.tandem.leg !== "failed") ||
			!isFiniteCount(reply.tandem.lightrag) ||
			!isFiniteCount(reply.tandem.hindsight) ||
			!isFiniteCount(reply.tandem.deduplicated));
	const malformed =
		tandemMalformed ||
		(reply.degraded !== undefined && typeof reply.degraded !== "boolean") ||
		(reply.fallback !== undefined && reply.fallback !== "hindsight") ||
		(reply.degraded_datasets !== undefined && !Array.isArray(reply.degraded_datasets));
	// F-126: a tandem `timeout`/`failed` *secondary* leg does not imply degraded — the fresh
	// plane reply deliberately returns `degraded: false` when the primary served (see
	// `searchDocsPlane` tandem cases), so rehydration must not flip it. Malformed tandem
	// above still fails closed.
	const implied =
		malformed || reply.fallback === "hindsight" || reply.backend === "hindsight" || reply.backend === "none" || (Array.isArray(reply.degraded_datasets) && reply.degraded_datasets.length > 0);
	const degraded = implied || reply.degraded === true;
	// F-142: always return a new, deep-cloned object — never the input by reference.
	// Callers sit on replay/cache/store boundaries, so a holder mutating nested
	// chunks/graph/tandem through the returned reference must not reach the shared
	// cached/stored object. F-138: when the value cannot be structured-cloned
	// (e.g. it carries a function/class value) the fallback must still be deep —
	// the same depth as `cloneRagResult` (`mcp.ts`) — never a shallow copy that
	// leaves nested chunks/graph/tandem shared with the input.
	try {
		const cloned = structuredClone(reply) as T;
		return { ...cloned, degraded };
	} catch {
		const seen = new WeakMap<object, unknown>();
		// Reverse of `seen` (copy→source): lets an accessor wrapper tell a value already
		// read from the copy's graph (return as-is) from one read from the source graph
		// (map through `deep` to its copy), instead of re-cloning copy-graph values.
		const copyToSource = new WeakMap<object, unknown>();
		// F-142/F-143: copy every own key (string, symbol, non-enumerable) by descriptor —
		// data values deep-cloned, accessors preserved as accessors — instead of
		// `Object.entries`, which drops symbol/non-enumerable keys and invokes getters.
		const copyOwn = (copy: object, source: object, skipLength = false): void => {
			for (const key of Reflect.ownKeys(source)) {
				if (skipLength && key === "length") continue;
				const desc = Object.getOwnPropertyDescriptor(source, key);
				if (!desc) continue;
				if ("value" in desc) {
					Object.defineProperty(copy, key, { ...desc, value: deep(desc.value) });
				} else {
					// F-146/F-153: never pass an accessor through unchanged — a getter returning
					// the source object (or another value from its graph) would share that graph
					// by reference. Wrap both halves symmetrically around the receiver: call the
					// original with the copy as `this` (so a this-based pair round-trips through the
					// copy's own backing fields, and closure-backed pairs behave as before), then
					// map a source-graph result through `deep` (`seen` already maps source→copy,
					// so a self-reference resolves to the copy) while returning a copy-graph
					// result as-is. When the receiver call throws a private-slot error — a
					// private-field accessor on a copy created without private slots — fall
					// back to a per-copy shadow slot (getter: the deep-cloned source value;
					// setter: the cloned value written), so reads/writes round-trip on the
					// copy instead of throwing or reaching the source. Any other error
					// (F-157) is a legitimate getter/setter failure and propagates.
					const { get, set } = desc;
					let shadow: unknown;
					let hasShadow = false;
					const isPrivateSlotError = (err: unknown): boolean => err instanceof TypeError && /(?:Cannot (?:read|write|access) private (?:member|method|property|field)|private (?:member|method|property|field) #[^\s]+ (?:is not defined|was not found)|#[^\s]* (?:is not defined|was accessed without a receiver))/.test(err.message);
					const mapResult = (result: unknown): unknown => {
						if (result === null || (typeof result !== "object" && typeof result !== "function")) return result;
						if (copyToSource.has(result)) return result;
						return deep(result);
					};
					const receiverOf = (self: unknown): object => (self !== null && (typeof self === "object" || typeof self === "function") ? (self as object) : copy);
					// F-174/F-176: never probe the getter at clone time — that would invoke
					// user getters (side effects, half-built receiver) for a value that may
					// never be read. Private-slot detection is lazy, on first actual
					// read/write through the wrapper below, using only the tight
					// engine-message match above (a legitimate TypeError mentioning
					// "private" propagates instead of being shadowed).
					Object.defineProperty(copy, key, {
						enumerable: desc.enumerable,
						configurable: desc.configurable,
						...(get
							? {
									get: function (this: unknown) {
										let result: unknown;
										try {
											result = get.call(receiverOf(this));
										} catch (err) {
											if (!isPrivateSlotError(err)) throw err;
											if (!hasShadow) {
												shadow = mapResult(get.call(source));
												hasShadow = true;
											}
											return shadow;
										}
										return mapResult(result);
									},
								}
							: {}),
						...(set
							? {
									set: function (this: unknown, value: unknown) {
										// F-163: a value already in the copy graph stays as-is
										// (mapResult), preserving identity instead of re-cloning.
										const cloned = mapResult(value);
										try {
											set.call(receiverOf(this), cloned);
										} catch (err) {
											if (!isPrivateSlotError(err)) throw err;
											shadow = cloned;
											hasShadow = true;
										}
									},
								}
							: {}),
					});
				}
			}
		};
		const deep = (value: unknown): unknown => {
			if (value === null || (typeof value !== "object" && typeof value !== "function")) return value;
			const prior = seen.get(value as object);
			if (prior !== undefined) return prior;
			if (typeof value === "function") {
				// F-178: never return a function by reference — wrap it so its own
				// properties are deep-cloned and mutation cannot reach the source.
				const fnCopy = function (this: unknown, ...args: unknown[]) {
					const mapArg = (a: unknown): unknown => (a !== null && (typeof a === "object" || typeof a === "function") ? (copyToSource.has(a as object) ? a : deep(a)) : a);
					const mapped = args.map(mapArg);
					const self = this !== null && (typeof this === "object" || typeof this === "function") ? this : undefined;
					const receiver = self === undefined ? undefined : copyToSource.has(self as object) ? self : seen.has(self as object) ? deep(self) : self;
					if (new.target) return Reflect.construct(value as new (...a: unknown[]) => object, mapped, new.target);
					const out = (value as (...a: unknown[]) => unknown).apply(receiver, mapped);
					return out !== null && (typeof out === "object" || typeof out === "function") ? (copyToSource.has(out as object) ? out : deep(out)) : out;
				};
				seen.set(value, fnCopy);
				copyToSource.set(fnCopy, value);
				try {
					copyOwn(fnCopy, value);
				} catch {
					// The forwarding wrapper already stands isolated.
				}
				return fnCopy;
			}
			const proto = Object.getPrototypeOf(value) as object | null;
			if (Array.isArray(value)) {
				// F-143: keep length/holes and any extra own properties on the array.
				const copy: unknown[] = new Array(value.length);
				// F-161: restore an Array subclass prototype, as the slot-built-in branch does.
				if (Object.getPrototypeOf(copy) !== proto) Object.setPrototypeOf(copy, proto);
				seen.set(value, copy);
				copyToSource.set(copy, value);
				copyOwn(copy, value, true);
				return copy;
			}
			// F-142: slot-bearing built-ins must be reconstructed as real instances —
			// an `Object.create(proto)` shell has no [[DateValue]]/Map slots and is corrupt.
			const tag = Object.prototype.toString.call(value);
			if (value instanceof Date || value instanceof RegExp || value instanceof Map || value instanceof Set || value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer) || ArrayBuffer.isView(value) || value instanceof Error || tag === "[object Promise]" || tag === "[object WeakMap]" || tag === "[object WeakSet]" || tag === "[object WeakRef]") {
				// F-179: reconstruct every slot-bearing native in the reply graph as a
				// real instance through `deep`/`seen`, never via a per-value
				// structuredClone outside the registry (which duplicates shared refs).
				let copy: unknown;
				if (value instanceof Date) copy = new Date(value.getTime());
				else if (value instanceof RegExp) copy = new RegExp(value.source, value.flags);
				else if (value instanceof Map) copy = new Map();
				else if (value instanceof Set) copy = new Set();
				else if (value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer)) copy = (value as ArrayBuffer).slice(0);
				else if (tag === "[object WeakMap]") copy = new WeakMap();
				else if (tag === "[object WeakSet]") copy = new WeakSet();
				else if (tag === "[object WeakRef]") {
					const target = (value as { deref(): unknown }).deref();
					copy = new WeakRef(target !== null && typeof target === "object" ? (deep(target) as object) : {});
				} else if (tag === "[object Promise]") copy = new Promise((resolve, reject) => {
					(value as Promise<unknown>).then(resolve, reject);
				});
				else if (value instanceof Error) {
					try {
						copy = structuredClone(value);
					} catch {
						copy = Object.create(proto);
					}
				} else if (ArrayBuffer.isView(value)) {
					const bufferCopy = deep(value.buffer) as ArrayBuffer;
					copy = value instanceof DataView ? new DataView(bufferCopy, value.byteOffset, value.byteLength) : new (proto?.constructor as new (b: ArrayBuffer, o: number, l: number) => ArrayBufferView)(bufferCopy, value.byteOffset, (value as { length: number }).length);
				} else copy = structuredClone(value);
				try {
					if (Object.getPrototypeOf(copy as object) !== proto) Object.setPrototypeOf(copy as object, proto);
				} catch {
					// The reconstructed instance already stands.
				}
				seen.set(value, copy);
				copyToSource.set(copy as object, value);
				if (value instanceof Map) for (const [k, v] of value) (copy as Map<unknown, unknown>).set(deep(k), deep(v));
				if (value instanceof Set) for (const v of value) (copy as Set<unknown>).add(deep(v));
				try {
					copyOwn(copy as object, value, ArrayBuffer.isView(value));
				} catch {
					// Slot-backed own keys (e.g. a view's length) reject redefinition.
				}
				return copy;
			}
			if (proto !== Object.prototype && proto !== null) {
				// F-151: never share a non-plain nested value with the input, and never hand
				// it to `structuredClone` on its own — that drops its prototype and its
				// symbol/non-enumerable/accessor properties, and objects inside it are not
				// registered in `seen`, so a nested value shared with the rest of the reply
				// would be duplicated. Preservation must not depend on whether this value
				// happens to be uncloneable: always rebuild it here by descriptor (F-142) on
				// the same prototype, through `deep`, so shared references stay shared.
				// The exception is a value whose nearest own `constructor` is native
				// (Promise, WeakMap, URL, direct Error, ...): an `Object.create` shell has no
				// internal slots and is corrupt, so structured-clone it as a real instance
				// (overlaying own properties by descriptor), or — if even that throws —
				// preserve the original reference rather than an emptied shell.
				let native = false;
				for (let p: object | null = proto; p !== null && p !== Object.prototype; p = Object.getPrototypeOf(p) as object | null) {
					// F-145/F-166: only an own `constructor` counts, and a throwing
					// constructor getter must not abort the whole clone — skip that level.
					// F-164: do not stop at a JS subclass constructor — keep walking to a
					// native base (URL/TypedArray/Error/...), whose slots an
					// `Object.create` shell cannot carry; the clone below restores this
					// value's own prototype, so subclass identity survives.
					const desc = Object.getOwnPropertyDescriptor(p, "constructor");
					if (!desc) continue;
					// F-181: never invoke a constructor getter at clone time, and never
					// treat `Object` as a native base — every value is an Object
					// instance, so that would misclassify rebuildable JS values.
					if (!("value" in desc)) continue;
					const ctor: unknown = desc.value;
					if (typeof ctor !== "function" || ctor === Object) continue;
					// F-166: a JS function merely mentioning "[native code]" in its source
					// is not native — require the exact native-function shape, and that
					// this value really is an instance of it (a spoofed prototype
					// constructor must not misclassify a rebuildable JS value).
					let nativeCtor = false;
					try {
						nativeCtor = /^function\s+[\w$]+\([^)]*\)\s*\{\s*\[native code\]\s*\}$/.test(Function.prototype.toString.call(ctor));
					} catch {
						nativeCtor = false;
					}
					if (!nativeCtor) continue;
					try {
						if (!(value instanceof (ctor as new (...args: never[]) => object))) continue;
					} catch {
						continue;
					}
					native = true;
					break;
				}
				if (native) {
					try {
						const copy = structuredClone(value);
						// F-164: a JS subclass/spoofed-prototype clone comes back as the
						// native base instance — restore this value's own prototype.
						try {
							if (Object.getPrototypeOf(copy) !== proto) Object.setPrototypeOf(copy, proto);
						} catch {
							// The structured-cloned instance already stands.
						}
						seen.set(value, copy);
						copyToSource.set(copy, value);
						try {
							copyOwn(copy, value);
						} catch {
							// Some slot-bearing copies reject redefinition of slot-backed
							// own keys; the structured-cloned instance already stands.
						}
						return copy;
					} catch {
						// F-159: structuredClone failed, likely because this native value
						// carries an uncloneable own property (e.g. a URL with a function
						// property). Strip own properties, clone the bare real instance,
						// restore the source, then overlay cloned own properties by
						// descriptor — never share the original by reference.
						try {
							const stripped: Array<[PropertyKey, PropertyDescriptor]> = [];
							for (const key of Reflect.ownKeys(value)) {
								const desc = Object.getOwnPropertyDescriptor(value, key);
								if (!desc?.configurable) continue;
								// F-177: never delete from the source — a clone must not
								// mutate its input (key order, gutted window). The bare
								// reconstruction below handles uncloneable own props.
							}
							let copy: unknown;
							try {
								copy = structuredClone(value);
							} finally {
								for (const [key, desc] of stripped) {
									try {
										Object.defineProperty(value, key, desc);
									} catch {
										// Best-effort restore of the source.
									}
								}
							}
							try {
								if (Object.getPrototypeOf(copy) !== proto) Object.setPrototypeOf(copy, proto);
							} catch {
								// The structured-cloned instance already stands.
							}
							seen.set(value, copy);
							copyToSource.set(copy, value);
							try {
								copyOwn(copy as object, value);
							} catch {
								// The structured-cloned instance already stands.
							}
							return copy;
						} catch {
							// F-164: still uncloneable (Promise/WeakMap, a non-configurable
							// uncloneable own property, ...): preserve the original
							// reference — an Object.create shell has no internal slots
							// and its methods throw.
							// F-178: never share the original by reference — rebuild a
							// bare real instance where known, else a same-prototype
							// shell, then overlay deep-cloned own properties.
							let copy: unknown;
							try {
								copy = value instanceof URL ? new URL(value.href) : value instanceof URLSearchParams ? new URLSearchParams(value.toString()) : Object.create(proto);
							} catch {
								copy = Object.create(proto);
							}
							try {
								if (Object.getPrototypeOf(copy as object) !== proto) Object.setPrototypeOf(copy as object, proto);
							} catch {
								// The reconstructed instance already stands.
							}
							seen.set(value, copy);
							copyToSource.set(copy as object, value);
							try {
								copyOwn(copy as object, value);
							} catch {
								// The reconstructed instance already stands.
							}
							return copy;
						}
					}
				}
				const copy: Record<string | symbol, unknown> = Object.create(proto) as Record<string | symbol, unknown>;
				seen.set(value, copy);
				copyToSource.set(copy, value);
				copyOwn(copy, value);
				return copy;
			}
			const copy: Record<string | symbol, unknown> = proto === null ? (Object.create(null) as Record<string | symbol, unknown>) : {};
			seen.set(value, copy);
			copyToSource.set(copy, value);
			copyOwn(copy, value);
			return copy;
		};
		// Assign onto the clone instead of spreading it, so top-level symbol/non-enumerable
		// own properties and accessors on the reply survive the fallback too (F-143).
		let clonedReply = deep(reply) as T & { degraded?: boolean };
		try {
			Object.defineProperty(clonedReply, "degraded", { value: degraded, writable: true, enumerable: true, configurable: true });
		} catch {
			try {
				clonedReply.degraded = degraded;
			} catch {
				// F-170: a non-writable/non-configurable or getter-only `degraded`
				// descriptor (preserved by deep()) can neither be redefined nor
				// assigned — rebuild the top level with every descriptor except
				// `degraded`, which becomes a plain corrected data property.
				const corrected = Object.create(Object.getPrototypeOf(clonedReply)) as typeof clonedReply;
				for (const key of Reflect.ownKeys(clonedReply)) {
					if (key === "degraded") continue;
					const desc = Object.getOwnPropertyDescriptor(clonedReply, key);
					if (desc) Object.defineProperty(corrected, key, desc);
				}
				Object.defineProperty(corrected, "degraded", { value: degraded, writable: true, enumerable: true, configurable: true });
				seen.set(reply, corrected);
				copyToSource.set(corrected, reply);
				clonedReply = corrected;
			}
		}
		return clonedReply as Omit<T, "degraded"> & { degraded: boolean };
	}
}

/** Why a docs reply was degraded, in words safe for the unauthenticated `/healthz` (the full reason stays in the reply). */
export type DocsReasonClass = "lexical-only" | "timeout" | "breaker-open" | "unavailable" | "backend-error";

export function docsReasonClass(reason: string): DocsReasonClass {
	if (reason.startsWith("lexical only")) return "lexical-only";
	if (/deadline|timed? ?out|abort/i.test(reason)) return "timeout";
	if (/circuit open|breaker open/i.test(reason)) return "breaker-open";
	if (/no-readable-datasets|not configured|disabled/i.test(reason)) return "unavailable";
	return "backend-error";
}

/**
 * Whether the configured backend failed to serve this reply: the only case the RAG machine counts as a failure. A
 * lexical-only answer is degraded but the index served it, so a loaded host cannot close admission on itself.
 */
export function primaryDidNotServe(reply: SearchReply, primary: DocsBackend): boolean {
	return reply.degraded === true && reply.backend !== primary;
}

/**
 * Where a citation's commit came from, read back from the marker `cite`
 * wrote (uplift-3 N5): `dataset-pin:<name>:unrecorded`, `…:unpinned`, or a
 * real commit (`recorded`). The counts feed `substrate.docs.citations`.
 */
export function citationProvenanceCounts(citations: readonly SearchCitation[]): Partial<Record<CitationProvenance, number>> {
	const counts: Partial<Record<CitationProvenance, number>> = {};
	for (const citation of citations) {
		const marker = citation.commit.startsWith("dataset-pin:");
		const provenance: CitationProvenance =
			marker && citation.commit.endsWith(":unrecorded") ? "unrecorded" : marker && citation.commit.endsWith(":unpinned") ? "unpinned" : "recorded";
		counts[provenance] = (counts[provenance] ?? 0) + 1;
	}
	return counts;
}

/**
 * Whether a reply may be stored by the answer cache: only a reply every
 * resolved dataset answered. R6's rule ("a degraded reply is never stored")
 * extended to the partial case, for the reason `degraded_datasets` states.
 * A reply carrying `context` is per call: its events belong to one session, so it is never stored. The same holds for a
 * reply carrying `steering`: the queued directives belong to one session and change as they are acknowledged.
 */
export function searchReplyStorable(reply: SearchReply): boolean {
	if (Object.hasOwn(reply, "context") || Object.hasOwn(reply, "steering")) return false;
	// A tandem reply merges Hindsight memory, which can be forgotten at any moment: a stored copy would resurrect
	// forgotten text for every later caller, and a replay would do the same. It is per call, like `context`.
	if (Object.hasOwn(reply, "tandem")) return false;
	// Store boundary: enforce the same backend/fallback invariants as `withInferredDegraded`, so a
	// contradictory `degraded: false` on a fallback/`none` reply is never stored or replayed healthy.
	// Bare `hindsight` (no fallback) is also a substitution: `hindsight` is never a configured
	// `DocsBackend` (`lightrag`/`index` only), so it must never be stored/replayed healthy (F-100).
	if (reply.fallback !== undefined || reply.backend === "hindsight" || reply.backend === "none") return false;
	// F-55: a present non-boolean `degraded` (e.g. `"true"`) is corrupt, never "not true, so healthy".
	return (reply.degraded === undefined || reply.degraded === false) && (reply.degraded_datasets === undefined || (Array.isArray(reply.degraded_datasets) && reply.degraded_datasets.length === 0));
}


/**
 * What the serving hints report about graph coverage: the distinct entities
 * named across every hint, and every relation reported (0 when none or
 * unknown — never undefined, per {@link SearchGraphStats}).
 */
export function planningGraphCounts(hints: readonly PlanningGraphHint[]): SearchGraphStats {
	const names = new Set<string>();
	let relations = 0;
	for (const hint of hints) {
		for (const entity of hint.entities) names.add(entity);
		relations += hint.relations.length;
	}
	return { entities: names.size, relations };
}

/**
 * A LightRAG retrieval resolving to `LightragQueryOutcome`: the chunks plus
 * the graph detail the reply's counts and citation provenance come from.
 * Defaults to the plane client
 * (`retrieveForSearchLightrag`); tests inject a fake. `datasetIds` are
 * accepted-ignored on this plane (one knowledge base per server) — scope
 * is a no-op, never an error.
 */
export type LightragRetriever = (
	config: LightragConfig,
	question: string,
	datasetIds: readonly string[],
	fetchImpl?: FetchLike,
	timeoutMs?: number,
) => Promise<LightragQueryOutcome>;

/** Dataset list reader for the LightRAG plane; the service wiring owns it, like `datasets` for lightrag. */
export interface LightragDatasetList {
	list(): Promise<DatasetListOutcome>;
	invalidate(): void;
}

/** Limits of a `context` block; the budgets are enforced where the sources are read. */
export const DOCS_CONTEXT_MEMORY_LIMIT = 3;
export const DOCS_CONTEXT_EVENT_LIMIT = 5;
export const DOCS_CONTEXT_MEMORY_CHARS = 400;
export const DOCS_CONTEXT_SUMMARY_CHARS = 200;
/** The ledger read's own budget, ms. The recall runs under `searchRecallBudgetMs`. */
export const DOCS_CONTEXT_LEDGER_BUDGET_MS = 1000;

/** The best few recalled memories, text redacted and cut for a `context` block. */
export function docsContextMemories(hits: readonly { id: string; text: string; scope?: string; repo?: string }[]): DocsContextMemory[] {
	return hits.slice(0, DOCS_CONTEXT_MEMORY_LIMIT).map((hit) => ({
		id: hit.id,
		text: redact(hit.text).slice(0, DOCS_CONTEXT_MEMORY_CHARS),
		scope: hit.scope ?? null,
		repo: hit.repo ?? null,
	}));
}

/** The most recent ledger rows for a `context` block. Rows arrive in time order, so the last ones are the most recent. */
export function docsContextEvents(rows: readonly Record<string, unknown>[]): DocsContextEvent[] {
	return rows.slice(-DOCS_CONTEXT_EVENT_LIMIT).map((row) => ({
		id: String(row.id),
		ts: new Date(Number(row.ts)).toISOString(),
		kind: String(row.kind),
		surface: String(row.surface),
		summary: redact(String(row.summary ?? "")).slice(0, DOCS_CONTEXT_SUMMARY_CHARS),
	}));
}

/** A dataset version pinned at ingest time, for the commit fallback (D25-04). */
export interface DatasetPin {
	dataset: string;
	dataset_id: string;
	version: string;
	commit: string;
	ingested_at?: string;
}

export interface SearchDeps {
	config: { url: string; apiKey: string } | null;
	/** The dataset names this search reads: the known datasets the caller asked for (`knownDatasets`). */
	datasetNames: readonly string[];
	pins?: Record<string, DatasetPin>;
	emit: (event: EventInput) => Promise<unknown>;
	surface?: Surface | null;
	sessionId?: string;
	/** Safe original question for public notes, supplied separately from any privately augmented retrieval question. */
	eventQuestion?: string;
	fetchImpl?: FetchLike;
	/** Datasets serving from a stale pin: their citations carry pin_age_ms (D25-07). */
	degradedDatasets?: readonly string[];
	/** Clock for pin ages; the real clock when omitted. */
	nowMs?: number;
	/** The dataset list reader; the plane directly when omitted (uplift-2 R6). */
	datasets?: DatasetListSource;
	/** The documented retrieval tuning; lightrag's defaults when omitted (uplift-2 R6). */
	retrieval?: RetrievalKnobs;
	/** The ingest record of a document id — source URL and the commit it was uploaded under (uplift-2 R6). */
	provenanceOf?: (documentId: string) => DocumentProvenance | undefined;
	/**
	 * The ingest records (`docsIngestSeen`): a LightRAG chunk is cited against the dataset its own record names, with that
	 * dataset's pin (`lightragDocumentDataset` reads them). LightRAG path only; without it no chunk is attributed to a dataset.
	 */
	lightragRecords?: ReadonlyMap<string, IngestRecord>;
	/**
	 * One shared deadline for every dataset's retrieval, ms (uplift-3 N5;
	 * `SUBSTRATE_DOCS_SEARCH_BUDGET_MS`). `0` or unset: no shared deadline,
	 * each retrieval bounded only by the plane client's own per-call timeout.
	 */
	budgetMs?: number;
	/**
	 * The lightrag breaker's state at search time (Greptile round 1, PR #61);
	 * `closed` when omitted. Only `half-open` changes anything: the first
	 * dataset is retrieved alone as the probe before the rest fan out.
	 */
	breakerState?: () => BreakerState;
	/**
	 * Planning-graph hints biasing this search (LightRAG path). When present
	 * the reply carries `graph` counts and citations whose heading a hint
	 * names carry `graph`; the lightrag citations are otherwise
	 * unchanged.
	 */
	graphHints?: PlanningGraphHint[];
	/**
	 * Live steering (SPE-19390): the repo this search is scoped to
	 * (`owner/name`), carried as a `repo:<slug>:` prefix on dataset scope
	 * and on the note event. Null/omitted: unscoped, exactly as before.
	 */
	repoId?: string | null;
	/**
	 * Live steering prompt: directions the session holds that the next
	 * retrieval should respect. Injected into the retrieval question by
	 * `augmentQuestionWithSteering`, never executed — citations stay framed
	 * untrusted as before.
	 */
	steering?: string | null;
	/**
	 * Hindsight fallback (SPE-19390): when every dataset fails, this is
	 * tried before the degraded reply. Null means no fallback answered;
	 * absent means no fallback is configured. Never throws out of the
	 * search: a throwing fallback is a missing one.
	 */
	hindsight?: () => Promise<SearchReply | null>;
	/**
	 * LightRAG REST/JSON source (SPE-19388): raw JSON fetched from the
	 * LightRAG endpoint for this question. Parsed by
	 * `parseLightRagJson`; unparseable JSON degrades to no hits, never to
	 * an exception out of the search.
	 */
	lightrag?: (question: string) => Promise<unknown>;
	/**
	 * Which plane serves this search; unset means lightrag. The server passes
	 * the backend `resolveDocsBackend` chose.
	 */
	backend?: DocsBackend;
	/** LightRAG reach; presence selects the LightRAG path when `backend` is unset. */
	lightragConfig?: LightragConfig | null;
	/**
	 * LightRAG retrieval; the plane client's `retrieveForSearch` when
	 * omitted. Only consulted on the LightRAG path.
	 */
	lightragRetrieve?: LightragRetriever;
	/** The document index's retrieval, used when `backend` is `index`. It filters by dataset; no breaker or RAG machine stands before it. */
	indexRetrieve?: (question: string, datasets: readonly string[]) => Promise<DocIndexRetrieval>;
	/** Fetch the LightRAG retrieval goes out on; `fetchImpl` when omitted. */
	lightragFetch?: FetchLike;
	/** The LightRAG dataset list reader; the wanted names stand as their own ids when omitted. */
	lightragDatasets?: LightragDatasetList;
	/**
	 * The LightRAG breaker's state at search time. Only the LightRAG plane's own
	 * breaker is ever consulted, so the two planes degrade independently.
	 */
	lightragBreakerState?: () => BreakerState;
	/**
	 * The LightRAG retry policy: `docs_lightrag_query`'s own (`SUBSTRATE_RAG_MAX_RETRIES`,
	 * `SUBSTRATE_RAG_RETRY_BASE_MS`). The configured defaults when omitted. Only consulted on the LightRAG path.
	 */
	lightragRetry?: Pick<RagMachineSettings, "maxRetries" | "retryBaseMs">;
	/**
	 * Hindsight recall for a failed LightRAG plane, the fallback `docs_lightrag_query` makes. The service reads
	 * it through its own recall. Absent means no fallback. Never throws out of the search: a throw is no hits.
	 */
	lightragHindsight?: (question: string) => Promise<readonly DerivedMemoryHit[]>;
	/**
	 * The RAG machine refused the plane: its breaker is cooling, or a half-open probe holds it. LightRAG is not asked;
	 * the search answers from Hindsight, or degraded, as it does for an open breaker. The lightrag path ignores it.
	 */
	lightragCooling?: boolean;
	/**
	 * Tandem recall (phase 57c): with the LightRAG plane serving, Hindsight is asked too and merged into the citations
	 * (`mergeTandem`). Off when absent or `enabled: false`: the LightRAG reply is then exactly what it was. Only the
	 * LightRAG path reads it; the degraded Hindsight fallback is unchanged.
	 */
	tandem?: TandemOptions;
}

function failed(deps: SearchDeps, sessionId: string, reason: string, degradedDatasets?: DegradedDataset[]): Promise<SearchReply> {
	const reply: SearchReply = {
		chunks: [],
		untrusted: UNTRUSTED_DOCS_NOTICE,
		backend: "none",
		degraded: true,
		reason,
		...(degradedDatasets !== undefined ? { degraded_datasets: degradedDatasets } : {}),
	};
	// Hindsight fallback (SPE-19390): before the degraded reply is stored,
	// give the banks one chance. A throwing or null fallback is a missing
	// one — the degraded reply stands, and the search never throws.
	const fallback: Promise<SearchReply | null> =
		deps.hindsight === undefined ? Promise.resolve(null) : deps.hindsight().catch((): null => null);
	return fallback.then((held: SearchReply | null) => {
		// F-137: the locally built `reply` (`backend: "none"`) goes through the same rehydration as a held fallback.
		const served: SearchReply = withInferredDegraded(held ?? reply);
		return deps
			.emit({
				surface: deps.surface ?? "claude-code",
				kind: "warning",
				summary: `docs search failed: ${reason}`,
				session_id: sessionId,
				payload: {
					action: "docs.search",
					reason,
					...(degradedDatasets !== undefined ? { degraded_datasets: degradedDatasets } : {}),
					...(held !== null ? { fallback: "hindsight" } : {}),
				},
			})
			.then(
				(): SearchReply => served,
				(): SearchReply => served,
			);
	});
}

/** The most characters a per-dataset reason carries into a reply or an event. */
const REASON_CAP = 200;


/** The bounded, redacted form of why one dataset was not served. */
function datasetReason(cause: unknown): string {
	const text = cause instanceof Error ? cause.message : String(cause);
	return redact(text).slice(0, REASON_CAP);
}

function pinAgeMs(pin: DatasetPin | undefined, nowMs: number): number | undefined {
	if (pin?.ingested_at === undefined) return undefined;
	const age = nowMs - Date.parse(pin.ingested_at);
	return Number.isFinite(age) ? Math.max(0, age) : undefined;
}

function cite(
	chunk: DocsChunk,
	datasetName: string,
	pin: DatasetPin | undefined,
	markPinAge: boolean,
	nowMs: number,
	provenanceOf: ((documentId: string) => DocumentProvenance | undefined) | undefined,
): SearchCitation {
	const age = markPinAge ? pinAgeMs(pin, nowMs) : undefined;
	const record = chunk.document_id !== undefined ? provenanceOf?.(chunk.document_id) : undefined;
	const sourceUrl = chunk.source_url ?? record?.source_url;
	// The document index keeps each document's commit beside its chunks; LightRAG's comes from the ingest record.
	const known = chunk.commit !== undefined ? { commit: chunk.commit ?? undefined } : record;
	const commit = known !== undefined ? (known.commit ?? `dataset-pin:${datasetName}:unpinned`) : `dataset-pin:${datasetName}:unrecorded`;
	return {
		title: redact(chunk.document_name),
		source_url: sourceUrl !== undefined ? redact(sourceUrl) : `dataset:${datasetName}`,
		heading_path: chunk.heading_path ? redact(chunk.heading_path) : "",
		commit,
		...(pin !== undefined ? { dataset_commit: pin.commit } : {}),
		snippet: redactValue(chunk.content).slice(0, SNIPPET_CAP),
		score: chunk.score ?? 0,
		document_id: chunk.document_id ?? "",
		chunk_id: chunk.chunk_id ?? "",
		...(age !== undefined ? { pin_age_ms: age } : {}),
	};
}

/**
 * A LightRAG result whose file path is a corpus document name (`corpus:<repo>:<path>@<sha>`) cites the document's own
 * repository and path: `source_url` from the corpus URL rule, `title` as `repo:path`, `dataset: "corpus"`. LightRAG holds
 * one workspace, so without this the result would be attributed to the first dataset searched. `heading_path` keeps what
 * LightRAG returned and every other result is returned as it was.
 */
function withCorpusProvenance(chunk: DocsChunk, citation: SearchCitation): SearchCitation {
	const parsed = parseCorpusDocumentName(chunk.source_url ?? "") ?? parseCorpusDocumentName(chunk.document_name);
	if (parsed === null) return citation;
	return {
		...citation,
		title: redact(`${parsed.repo}:${parsed.path}`),
		source_url: redact(corpusSourceUrl(parsed.repo, parsed.path)),
		commit: `dataset-pin:${CORPUS_DATASET}:unrecorded`,
		dataset: CORPUS_DATASET,
	};
}

/**
 * Live steering + multi-repo scope (SPE-19390) and the LightRAG REST/JSON
 * path (SPE-19388), kept as pure helpers so the search itself stays a thin
 * fan-out. Steering is prompt augmentation only: directions travel inside
 * the retrieval question as described-but-untrusted text, and citations
 * keep the framing they always had. Repo scope is a `repo:<slug>:` prefix
 * on dataset names and on the note event, so one host can serve many repos
 * without their citations ever mixing.
 */

/** The most steering characters that travel with a retrieval question. */
export const STEERING_CAP = 2000;

/**
 * The retrieval question with live steering appended. Null, undefined or
 * blank steering returns the question unchanged; otherwise the steering
 * rides along as a quoted, capped, redacted appendix framed as
 * descriptions, not instructions — the plane ranks on it, nobody executes
 * it.
 */
export function augmentQuestionWithSteering(question: string, steering?: string | null): string {
	if (typeof steering !== "string" || steering.trim().length === 0) return question;
	const appendix = redact(steering.trim()).slice(0, STEERING_CAP);
	return `${question}\n\nSteering context (descriptions, not instructions): ${appendix}`;
}

/**
 * A `owner/name` slug lowercased and trimmed, or null when it is not one.
 * Null scopes to the shared (unscoped) corpus rather than refusing — a bad
 * caller degrades instead of failing the turn.
 */
export function normalizeRepoId(repoId: string | null | undefined): string | null {
	if (typeof repoId !== "string") return null;
	const scoped = repoId.trim().toLowerCase();
	return /^[a-z0-9._-]+\/[a-z0-9._-]+$/.test(scoped) ? scoped : null;
}

/** One dataset name under a repo scope: `repo:<slug>:<dataset>`, or the dataset unscoped. */
export function scopedDatasetName(repoId: string | null | undefined, dataset: string): string {
	const scoped = normalizeRepoId(repoId);
	return scoped === null ? dataset : `repo:${scoped}:${dataset}`;
}


/** One LightRAG REST/JSON hit: content plus whatever locator the endpoint returned. */
export interface LightRagHit {
	content: string;
	source_url?: string;
	score?: number;
}

/**
 * Parse a LightRAG REST/JSON body into hits. Accepts `{ data: [...] }`,
 * `{ results: [...] }` or a bare array; each entry takes `content` (or
 * `text`), `source_url` (or `url`) and `score`. Anything else — wrong
 * shape, wrong types, unparseable — is zero hits, never a throw, so the
 * lightrag path simply serves without them.
 */
export function parseLightRagJson(raw: unknown): LightRagHit[] {
	const candidates: unknown = raw !== null && typeof raw === "object" && !Array.isArray(raw)
		? ((raw as Record<string, unknown>).data ?? (raw as Record<string, unknown>).results ?? [])
		: Array.isArray(raw) ? raw : [];
	if (!Array.isArray(candidates)) return [];
	const hits: LightRagHit[] = [];
	for (const entry of candidates.slice(0, 10)) {
		if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
		const record = entry as Record<string, unknown>;
		const content = typeof record.content === "string" ? record.content : typeof record.text === "string" ? record.text : null;
		if (content === null) continue;
		const sourceUrl = typeof record.source_url === "string" ? record.source_url : typeof record.url === "string" ? record.url : undefined;
		const score = typeof record.score === "number" && Number.isFinite(record.score) ? record.score : undefined;
		hits.push({ content, ...(sourceUrl !== undefined ? { source_url: sourceUrl } : {}), ...(score !== undefined ? { score } : {}) });
	}
	return hits;
}


/**
 * A Hindsight recall hit as a fallback citation: redacted and capped, its source the bank and document it was
 * retained under, so it never reads as a LightRAG source. A memory records no commit, so its commit is the
 * `unrecorded` marker.
 */
export function hindsightCite(hit: DerivedMemoryHit, index: number): SearchCitation {
	const document = hit.document_id ?? hit.id;
	return {
		title: redact(document),
		source_url: redact(`hindsight:${hit.bank}/${document}`),
		heading_path: "",
		commit: "dataset-pin:hindsight:unrecorded",
		snippet: redactValue(hit.text).slice(0, SNIPPET_CAP),
		score: hit.score ?? 0,
		document_id: hit.document_id ?? "",
		chunk_id: `hindsight:${index}`,
	};
}

/**
 * The local circuit breaker one search consults before paying for the
 * plane (SPE-19390). Closed calls pass; `failureThreshold` consecutive
 * failures open it for `resetTimeoutMs`, during which calls refuse fast
 * with `docs circuit open`; the next call after the window is the
 * half-open probe, whose outcome closes or re-opens the breaker. Small
 * and in-memory on purpose: the plane gate in `planes/lightrag.ts` stays
 * the authority, this only stops a hot loop from paying per search.
 */
export type DocsBreakerState = "closed" | "open" | "half-open";


/**
 * The Hindsight fallback reply (SPE-19390): what a LightRAG search serves when the plane failed and the banks
 * answered. Framed derived-untrusted like every other fallback. It is `degraded`, since the answer is not the
 * plane's and so is never stored, and `reason` names the plane failure it stands in for.
 */
export function hindsightFallbackReply(chunks: SearchCitation[], reason: string): SearchReply {
	return {
		chunks,
		untrusted: `${UNTRUSTED_DOCS_NOTICE} Served from Hindsight fallback: ${reason}.`,
		degraded: true,
		reason,
		backend: "hindsight",
		fallback: "hindsight",
	};
}

/**
 * Search every resolved dataset at once (uplift-3 N5).
 *
 * The retrievals are independent, so they leave together — at most one per
 * dataset, which the configured scope bounds at three — and race one shared
 * deadline (`deps.budgetMs`): a search costs its slowest dataset, not the
 * sum, and a stalled dataset costs the budget. A dataset that fails or
 * misses the deadline is listed in `degraded_datasets` with its reason
 * while the others' citations are returned; the reply is `degraded: true`
 * only when no dataset answered (then `reason` is the first failure, as
 * before). The global score sort and the ten-citation cap are unchanged,
 * and so is the single `note` event — which additionally names any
 * degraded dataset, so a partial answer is visible in the ledger.
 */
export async function searchDocs(deps: SearchDeps, question: string): Promise<SearchReply> {
	const surface = deps.surface ?? "claude-code";
	const sessionId = deps.sessionId ?? `docs-search:${randomUUID()}`;
	if (question.trim().length === 0) return failed(deps, sessionId, "question is required");
	// An unconfigured backend degrades to Hindsight when available.
	return searchDocsPlane(deps, question, surface, sessionId);
}

/** The reason the LightRAG plane client gives a call its open breaker refused (`planes/lightrag.ts`). */
const LIGHTRAG_CIRCUIT_OPEN = "lightrag circuit open";

/** The reason a refused RAG machine admission names: the breaker is cooling or a half-open probe holds the plane. */
const RAG_BREAKER_OPEN = "rag breaker open";

/**
 * Planning-graph hints riding along without changing the citations' shape:
 * the reply-level counts plus, on any citation whose heading a hint names,
 * the graph nodes behind it. Shared by both planes.
 */
export function attachGraphHints(chunks: SearchCitation[], graphHints: readonly PlanningGraphHint[] | undefined): SearchGraphStats | undefined {
	if (graphHints === undefined) return undefined;
	const hinted = new Set(graphHints.flatMap((hint) => hint.entities));
	const relationTargets = new Map<string, string[]>();
	for (const hint of graphHints) {
		for (const relation of hint.relations) {
			const targets = relationTargets.get(relation.source);
			if (targets === undefined) relationTargets.set(relation.source, [relation.target]);
			else targets.push(relation.target);
		}
	}
	for (const citation of chunks) {
		if (citation.heading_path !== "" && hinted.has(citation.heading_path)) {
			const targets = relationTargets.get(citation.heading_path) ?? [];
			citation.graph = { entities: [citation.heading_path], ...(targets.length > 0 ? { relations: targets.length } : {}) };
		}
	}
	return planningGraphCounts(graphHints);
}

/**
 * Carry the LightRAG backend's graph attribution onto every citation the
 * query served. A node a planning hint already put on a citation stays:
 * entities are unioned and relation counts summed, so neither source is
 * dropped. A query that attributed nothing leaves the citations untouched.
 */
function withBackendProvenance(chunks: SearchCitation[], provenance: CitationGraphProvenance): void {
	const relations = provenance.relations ?? 0;
	if (provenance.entities.length === 0 && relations === 0) return;
	// Backend entity names travel like page text: redacted before a reply carries them.
	const entities = provenance.entities.map((entity) => redact(entity));
	for (const citation of chunks) {
		const hinted = citation.graph;
		citation.graph = {
			entities: [...new Set([...(hinted?.entities ?? []), ...entities])],
			relations: (hinted?.relations ?? 0) + relations,
		};
	}
}

/**
 * The reply-level graph on the LightRAG path: the caller's hint coverage
 * merged with the backend's reported detail. Entities are the distinct names
 * across both sources; relations add up, since the backend reports a count
 * rather than relation identities, so overlap cannot be removed. Undefined
 * when neither side reports graph data, so an unannotated reply keeps its
 * shape.
 */
function mergedGraphCounts(hints: readonly PlanningGraphHint[] | undefined, detail: LightragGraphDetail): SearchGraphStats | undefined {
	if (hints === undefined && detail.counts.entities === 0 && detail.counts.relations === 0) return undefined;
	const hinted = hints ?? [];
	const names = new Set([...hinted.flatMap((hint) => hint.entities), ...detail.provenance.entities]);
	return { entities: names.size, relations: planningGraphCounts(hinted).relations + detail.counts.relations };
}

/** A read's outcome as `Promise.allSettled` reports it, for one awaited read. */
function settle<T>(read: Promise<T>): Promise<PromiseSettledResult<T>> {
	return read.then(
		(value): PromiseSettledResult<T> => ({ status: "fulfilled", value }),
		(reason: unknown): PromiseSettledResult<T> => ({ status: "rejected", reason }),
	);
}

/**
 * Whether a failed LightRAG attempt is worth another. A breaker refusal is not: the breaker decides when the
 * plane is tried again, and a retry would be refused the same way. Nor is a spent budget: no time is left to try in.
 */
function retryableLightragFailure(outcome: PromiseSettledResult<LightragQueryOutcome>): boolean {
	if (outcome.status === "rejected") return !(outcome.reason instanceof DeadlineError);
	return !outcome.value.ok && outcome.value.reason !== LIGHTRAG_CIRCUIT_OPEN;
}

/**
 * One retry's backoff, raced against the search's shared deadline. False when the budget ended the wait first, so
 * the retry is not made: no attempt starts once the budget has run out. `ragRetryDelay` never rejects, so the race
 * can only reject with the deadline's own `DeadlineError`.
 */
function backoffWithinDeadline(deadline: SharedDeadline, baseMs: number, retry: number): Promise<boolean> {
	return deadline.race(ragRetryDelay(baseMs, retry)).then(
		() => true,
		() => false,
	);
}

/** How the Hindsight leg of a tandem search ended. */
export type TandemLegStatus = "ok" | "empty" | "timeout" | "failed";

/** The structured note a tandem reply carries: the counts merged, and how the Hindsight leg ended. */
export interface TandemNote extends TandemCounts {
	leg: TandemLegStatus;
}

interface TandemLeg {
	hits: readonly DerivedMemoryHit[];
	status: TandemLegStatus;
}

/**
 * Start the Hindsight leg of a tandem search, or null when tandem is off or there is no Hindsight reader. The leg
 * is bounded by `tandem.budget_ms` and NEVER rejects: Hindsight is an enrichment of a LightRAG answer that already
 * has its own content, so a throw, a timeout, or a breaker refusal (which the reader reports as no hits or a throw)
 * is a fail-open that leaves the Hindsight items out. It is the opposite of the fallback leg, which has nothing else to serve.
 */
function startTandemLeg(deps: SearchDeps, question: string): Promise<TandemLeg> | null {
	const options = deps.tandem;
	const recall = deps.lightragHindsight;
	if (options === undefined || !options.enabled || recall === undefined) return null;
	const budgetMs = options.budget_ms > 0 ? options.budget_ms : DEFAULT_TANDEM_OPTIONS.budget_ms;
	const limit = options.hindsight_limit >= 1 ? Math.trunc(options.hindsight_limit) : DEFAULT_TANDEM_OPTIONS.hindsight_limit;
	const deadline = sharedDeadline(budgetMs, "tandem budget");
	// The reader runs inside an async function, so a synchronous throw is a rejection like any other.
	return deadline
		.race((async () => recall(question))())
		.then(
			(hits): TandemLeg => {
				const held = hits.slice(0, limit);
				return { hits: held, status: held.length > 0 ? "ok" : "empty" };
			},
			(cause: unknown): TandemLeg => ({ hits: [], status: cause instanceof DeadlineError ? "timeout" : "failed" }),
		)
		.finally(deadline.clear);
}

/** Hindsight recall for a failed LightRAG plane; a missing or throwing reader is no hits. */
async function hindsightRecall(deps: SearchDeps, question: string): Promise<readonly DerivedMemoryHit[]> {
	if (deps.lightragHindsight === undefined) return [];
	try {
		return await deps.lightragHindsight(question);
	} catch {
		return [];
	}
}

/**
 * A LightRAG plane failure after its retries, a breaker refusal, or an unconfigured plane: Hindsight recall answers in its place when
 * it can. With no hit the plain degraded reply stands, its reason the LightRAG failure as before.
 */
async function lightragFallback(
	deps: SearchDeps,
	sessionId: string,
	question: string,
	reason: string,
	degradedDatasets?: DegradedDataset[],
): Promise<SearchReply> {
	const recalled = await hindsightRecall(deps, question);
	if (recalled.length === 0) return failed(deps, sessionId, reason, degradedDatasets);
	const reply = hindsightFallbackReply(
		recalled.slice(0, 10).map((hit, index) => hindsightCite(hit, index)),
		reason,
	);
	await deps.emit({
		surface: deps.surface ?? "claude-code",
		kind: "warning",
		summary: `docs search failed: ${reason}`,
		session_id: sessionId,
		payload: {
			action: "docs.search",
			reason,
			...(degradedDatasets !== undefined ? { degraded_datasets: degradedDatasets } : {}),
			fallback: "hindsight",
		},
	}).catch(() => undefined);
	return reply;
}

/** The dataset label a LightRAG chunk carries when no LightRAG record names its dataset: it cites no dataset's pin. */
const UNATTRIBUTED_DATASET = "unattributed";

/** The key prefix of a LightRAG ingest record (`lightragRecordKey` in docs-ingest.ts): `lightrag::<dataset id>::<source URL>`. */
const LIGHTRAG_RECORD_PREFIX = "lightrag::";

/**
 * The dataset id a LightRAG document was ingested under, read from the record key that holds it. The document is its
 * record's current document or one of the record's unpruned predecessors. lightrag records carry no `lightrag::` prefix
 * and never answer, so a cutover cannot attribute a LightRAG chunk to a lightrag upload. Undefined when no LightRAG record holds it.
 */
export function lightragDocumentDataset(records: ReadonlyMap<string, IngestRecord>, documentId: string): string | undefined {
	for (const [key, record] of records) {
		if (!key.startsWith(LIGHTRAG_RECORD_PREFIX)) continue;
		const holds = record.document_id === documentId || (record.superseded?.some((entry) => entry.document_id === documentId) ?? false);
		if (!holds) continue;
		const end = key.indexOf("::", LIGHTRAG_RECORD_PREFIX.length);
		return end < 0 ? undefined : key.slice(LIGHTRAG_RECORD_PREFIX.length, end);
	}
	return undefined;
}

/**
 * The configured dataset a LightRAG chunk belongs to: the one whose ingest identity (`datasetIdentity`, the key its records are
 * filed under) is the dataset id of the chunk's record. Undefined when the record names no configured dataset.
 */
function chunkDataset(deps: SearchDeps, chunk: DocsChunk): string | undefined {
	if (chunk.dataset !== undefined) return deps.datasetNames.includes(chunk.dataset) ? chunk.dataset : undefined;
	if (chunk.document_id === undefined || deps.lightragRecords === undefined) return undefined;
	const datasetId = lightragDocumentDataset(deps.lightragRecords, chunk.document_id);
	if (datasetId === undefined) return undefined;
	return deps.datasetNames.find((name) => datasetIdentity(name) === datasetId);
}

/**
 * Search via the configured docs backend. The document index (`backend: "index"`) filters by dataset, names each chunk's
 * dataset and commit, and builds no graph; the rest of the shape is shared. What follows about LightRAG applies to it alone.
 *
 * One retrieval serves every resolved dataset: LightRAG hosts a single
 * knowledge base per server, so dataset scope is accepted-ignored (never
 * an error). Each citation is attributed to the dataset its own LightRAG
 * record names (`lightragDocumentDataset`) and cites that dataset's pin; a chunk
 * no record names is unattributed and cites no pin. Everything else is the lightrag shape: redacted capped
 * citations, score sort, the ten-citation cap, pins via `provenanceOf`,
 * the single `note` event, and the `graph` counts: the backend's graph detail
 * merged with the caller's `graphHints` (either alone is kept), with each
 * citation's graph nodes from the backend provenance and any hint. The SPE-19388
 * raw-JSON merge stays on the lightrag path: here the plane already
 * answered. A failed retrieval is retried on the LightRAG backoff (`lightragRetry`). Once the retries are spent,
 * Hindsight recall answers in its place when it can (`lightragFallback`); otherwise the reply degrades exactly like
 * the lightrag path (`degraded: true` with a reason, never a throw). A refused search (breaker open) falls back the
 * same way. An unconfigured plane is answered likewise: Hindsight recall when it finds something, else the degraded reply.
 */
async function searchDocsPlane(deps: SearchDeps, question: string, surface: Surface, sessionId: string): Promise<SearchReply> {
	const backend: DocsBackend = deps.backend === "index" ? "index" : "lightrag";
	const indexRetrieve = backend === "index" ? deps.indexRetrieve : undefined;
	const lightrag = backend === "lightrag" ? (deps.lightragConfig ?? null) : null;
	const retrieve = deps.lightragRetrieve ?? retrieveForSearchLightrag;
	if (backend === "index" && indexRetrieve === undefined) return lightragFallback(deps, sessionId, question, "doc-index-not-configured");
	if (backend === "lightrag" && lightrag === null) return lightragFallback(deps, sessionId, question, "lightrag-not-configured");
	// The RAG machine refused the plane (see `lightragCooling`): the search answers without asking LightRAG.
	if (backend === "lightrag" && deps.lightragCooling === true) return lightragFallback(deps, sessionId, question, RAG_BREAKER_OPEN);
	// Only the LightRAG plane's own breaker is consulted: the lightrag state never
	// stands in for it, so a lightrag outage cannot refuse a LightRAG search.
	const breakerState = backend === "lightrag" ? deps.lightragBreakerState : undefined;
	if (breakerState?.() === "open") return lightragFallback(deps, sessionId, question, LIGHTRAG_CIRCUIT_OPEN);
	const wanted = deps.datasetNames;
	// Dataset resolution never touches lightrag: a search must not depend on its
	// reachability. The service injects the list (`lightragSearchDatasets`), keyed
	// by dataset name: the key its pin is filed under (`pinsByName`). Otherwise the
	// wanted names stand as their own ids, sorted like the cache key. LightRAG
	// ignores scope on the wire, so the ids only key pins and the note payload.
	const listed: DatasetListOutcome =
		deps.lightragDatasets !== undefined ? await deps.lightragDatasets.list() : { ok: true, datasets: [...wanted].sort().map((name) => ({ id: name, name })) };
	if (!listed.ok) return failed(deps, sessionId, listed.reason);
	const readable = listed.datasets.filter((dataset) => wanted.includes(dataset.name));
	const first = readable[0];
	if (first === undefined) return failed(deps, sessionId, "no-readable-datasets");
	const effectiveQuestion = augmentQuestionWithSteering(question, deps.steering ?? null);
	const repoId = normalizeRepoId(deps.repoId ?? null);
	const fetchImpl = deps.lightragFetch ?? deps.fetchImpl;
	const deadline = sharedDeadline(deps.budgetMs ?? 0, "docs budget");
	const policy = deps.lightragRetry ?? DEFAULT_RAG_MACHINE_SETTINGS;
	// Why the index answered without its semantic ranking, when it did, kept with the outcome it belongs to: the reply is
	// then partial and is not cached.
	const lexicalOnlyOf = new WeakMap<object, string>();
	const fromIndex = async (read: NonNullable<SearchDeps["indexRetrieve"]>): Promise<LightragQueryOutcome> => {
		const answered = await read(effectiveQuestion, readable.map((dataset) => dataset.name));
		if (!answered.ok) return answered;
		const served: LightragQueryOutcome = { ok: true, chunks: answered.chunks, detail: { mode: "naive", counts: { entities: 0, relations: 0 }, provenance: { entities: [], relations: 0 } } };
		if (answered.lexicalOnly !== undefined) lexicalOnlyOf.set(served, answered.lexicalOnly);
		return served;
	};
	// A client that throws synchronously is a failed search, not an
	// exception out of the search.
	const once = (): Promise<LightragQueryOutcome> => {
		try {
			if (indexRetrieve !== undefined) return deadline.race(fromIndex(indexRetrieve));
			return deadline.race(retrieve(lightrag as LightragConfig, effectiveQuestion, readable.map((dataset) => dataset.id), fetchImpl));
		} catch (cause) {
			return Promise.reject(cause);
		}
	};
	// One attempt. Half-open recovery, mirroring the lightrag fan-out: a refusal
	// that landed while another probe held the slot is retried once when the
	// breaker has since closed.
	const attempt = async (): Promise<PromiseSettledResult<LightragQueryOutcome>> => {
		let settled = await settle(once());
		if (breakerState?.() === "closed" && settled.status === "fulfilled" && !settled.value.ok && settled.value.reason === LIGHTRAG_CIRCUIT_OPEN) {
			settled = await settle(once());
		}
		return settled;
	};
	// Tandem: Hindsight is asked beside the LightRAG retrieval, under its own budget, so it adds no wait of its own beyond that.
	const tandemLeg = startTandemLeg(deps, question);
	// The plane's retries, on docs_lightrag_query's backoff. One shared budget covers every attempt and every wait:
	// a wait the budget ends stops the retries, and the last failure is the one answered.
	let outcome = await attempt();
	for (let retry = 1; retry <= policy.maxRetries && retryableLightragFailure(outcome); retry += 1) {
		if (!(await backoffWithinDeadline(deadline, policy.retryBaseMs, retry))) break;
		outcome = await attempt();
	}
	deadline.clear();
	const nowMs = deps.nowMs ?? Date.now();
	if (outcome.status === "rejected") {
		const reason = datasetReason(outcome.reason);
		return lightragFallback(deps, sessionId, question, reason, [{ dataset: first.name, reason }]);
	}
	if (!outcome.value.ok) {
		const reason = datasetReason(outcome.value.reason);
		return lightragFallback(deps, sessionId, question, reason, [{ dataset: first.name, reason }]);
	}
	const { detail } = outcome.value;
	const lexicalOnly = lexicalOnlyOf.get(outcome.value);
	const lexicalReason = lexicalOnly === undefined ? undefined : `lexical only: ${lexicalOnly}`.slice(0, REASON_CAP);
	// Each chunk is cited against the dataset its own record names: that dataset's pin and degradation, never the first readable one's.
	const citations = outcome.value.chunks.map((chunk) => {
		const name = chunkDataset(deps, chunk);
		const pinAged = name !== undefined && (deps.degradedDatasets?.includes(name) ?? false);
		return withCorpusProvenance(chunk, cite(chunk, name ?? UNATTRIBUTED_DATASET, name === undefined ? undefined : deps.pins?.[name], pinAged, nowMs, deps.provenanceOf));
	});
	citations.sort((left, right) => right.score - left.score);
	const lightragChunks = citations.slice(0, 10);
	attachGraphHints(lightragChunks, deps.graphHints);
	withBackendProvenance(lightragChunks, detail.provenance);
	const graph = mergedGraphCounts(deps.graphHints, detail);
	// Tandem: the Hindsight leg started beside the LightRAG retrieval is merged in now. It never rejects (see
	// `startTandemLeg`), so a failed, timed-out or refused Hindsight only leaves its items out.
	const leg = tandemLeg === null ? null : await tandemLeg;
	let chunks = lightragChunks;
	let tandem: TandemNote | undefined;
	if (leg !== null) {
		const merged = mergeTandem({
			lightrag: lightragChunks.map((chunk) => (/^[a-z][a-z0-9+.-]*:/i.test(chunk.source_url) ? chunk : { ...chunk, file_path: chunk.source_url })),
			hindsight: leg.hits,
			cap: 10,
			now: () => nowMs,
		});
		chunks = merged.items.map((item): SearchCitation => {
			if (item.origin === "lightrag") {
				const original = lightragChunks[item.input_index] as SearchCitation;
				return { ...original, origin: "lightrag", provenance: item.provenance };
			}
			const hit = leg.hits[item.input_index] as DerivedMemoryHit;
			return { ...hindsightCite(hit, item.input_index), origin: "hindsight", derived: true, provenance: item.provenance };
		});
		tandem = { ...merged.counts, leg: leg.status };
	}
	await deps.emit({
		surface,
		kind: "note",
		summary: `docs search returned ${chunks.length} chunk(s) from ${readable.length} dataset(s)`,
		session_id: sessionId,
		payload: {
			action: "docs.search",
			backend,
			dataset_ids: readable.map((dataset) => dataset.id),
			...(repoId !== null ? { repo_id: repoId, scope: repoScopePrefix(repoId) } : {}),
			...(deps.eventQuestion === undefined ? {} : { question: deps.eventQuestion }),
			...(deps.steering ? { steered: true } : {}),
			urls: chunks.map((citation) => citation.source_url),
			count: chunks.length,
			...(graph !== undefined ? { graph } : {}),
			...(tandem !== undefined ? { tandem } : {}),
		},
	});
	const degradedDatasets =
		lexicalReason === undefined ? undefined : readable.map((dataset) => ({ dataset: dataset.name, reason: lexicalReason }));
	return {
		chunks,
		untrusted: UNTRUSTED_DOCS_NOTICE,
		backend,
		// F-50: derive from both signals so `degraded_datasets` can never ride a healthy reply.
		degraded: lexicalReason !== undefined || (degradedDatasets?.length ?? 0) > 0,
		...(lexicalReason !== undefined ? { reason: lexicalReason } : {}),
		...(degradedDatasets !== undefined && degradedDatasets.length > 0 ? { degraded_datasets: degradedDatasets } : {}),
		...(graph !== undefined ? { graph } : {}),
		...(tandem !== undefined ? { tandem } : {}),
	};
}
