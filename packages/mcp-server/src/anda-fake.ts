/**
 * The recording Anda (Cognitive Nexus) fake for rehearsal (SPE-45774), mirroring {@link HindsightFake}.
 *
 * Serves the canonical KIP 2.0 wire the plane client speaks over an injected `fetch` and records every
 * request it receives: `GET /` answers `{ name, version }` and `POST /kip` answers the bare KIP response
 * for the request envelope it was given — operations, envelope-level Space, execution idempotency key and
 * `dry_run` option included. Tests prove the client against it instead of a deployment; the live-server
 * suite (planes/anda-live.test.ts) proves the client against the pinned binary itself, and this fake is
 * kept faithful to what that suite pins.
 *
 * The model is the pinned server's, in miniature: spaces exist only when provisioned (the default space
 * always does), an observation lands as an Evidence element, a replayed idempotency key answers the
 * original outcome, evidence refuses revision, `PURGE` is the only forget, and the primer document carries
 * content counts — never the Brain-side settlement counts, so `maintain` rehearses its honest refusal.
 *
 * The call log records bearer *presence*, never the value: a credential must not land in a test log.
 */

export interface AndaRecordedRequest {
	method: string;
	path: string;
	authed: boolean;
	body: unknown;
}

export type AndaFailMode = "http500" | "throw" | "garbage";

function json(body: unknown, status = 200): Response {
	return Response.json(body, { status });
}

/** The quoted fields of a command in order, unescaped; a field runs from one unescaped quote to the next. */
function quotedFields(command: string): string[] {
	const fields: string[] = [];
	let index = 0;
	while (index < command.length) {
		if (command[index] !== '"') {
			index += 1;
			continue;
		}
		index += 1;
		let field = "";
		while (index < command.length && command[index] !== '"') {
			const char = command[index] ?? "";
			if (char === "\\" && index + 1 < command.length) {
				const next = command[index + 1] ?? "";
				index += 2;
				if (next === "n") field += "\n";
				else if (next === "r") field += "\r";
				else field += next;
			} else {
				field += char;
				index += 1;
			}
		}
		index += 1;
		fields.push(field);
	}
	return fields;
}

/** Unescape one raw quoted-field body: a backslash quotes the next character (`n` and `r` name their controls). */
function unescapeRaw(raw: string): string {
	let out = "";
	for (let index = 0; index < raw.length; index += 1) {
		const char = raw[index] ?? "";
		if (char !== "\\" || index + 1 >= raw.length) {
			out += char;
			continue;
		}
		const next = raw[index + 1] ?? "";
		index += 1;
		if (next === "n") out += "\n";
		else if (next === "r") out += "\r";
		else out += next;
	}
	return out;
}

/** The `key: "value"` string pairs of one `{ … }` block, in order. */
function attributeFields(block: string): Record<string, string> {
	const attributes: Record<string, string> = {};
	const pattern = /([A-Za-z_][A-Za-z0-9_]*)\s*:\s*"((?:\\.|[^"\\])*)"/g;
	for (const match of block.matchAll(pattern)) {
		attributes[match[1] ?? ""] = unescapeRaw(match[2] ?? "");
	}
	return attributes;
}

interface FakeElement {
	id: string;
	kind: "evidence" | "concept";
	conceptType: string | null;
	name: string | null;
	attributes: Record<string, string>;
	payload: string | null;
	createdTx: string;
	purged: boolean;
}

interface FakeSpace {
	seq: number;
	evidenceSeq: number;
	conceptSeq: number;
	elements: Map<string, FakeElement>;
	/** Recorded outcomes by envelope idempotency key: a replay answers the original results verbatim. */
	outcomes: Map<string, unknown[]>;
}

interface OpOutcome {
	status: "succeeded" | "failed" | "no_effect";
	result?: unknown;
	error?: { code: string; category: string; message: string };
	receipt?: unknown;
	warnings?: unknown[];
}

const DEFAULT_SPACE = "kip:space:default";

/** The required attributes of the two attention concept types, as the bundled profile declares them. */
const REQUIRED_ATTRIBUTES: Record<string, string[]> = {
	Commitment: ["summary", "status"],
	Watch: ["watch_class", "summary", "condition", "status"],
};

export class AndaFake {
	readonly requests: AndaRecordedRequest[] = [];
	private readonly spaces = new Map<string, FakeSpace>();
	private failuresLeft = 0;
	private failMode: AndaFailMode = "http500";
	private seedSeq = 0;

	constructor() {
		this.spaces.set(DEFAULT_SPACE, AndaFake.emptySpace());
	}

	private static emptySpace(): FakeSpace {
		return { seq: 0, evidenceSeq: 0, conceptSeq: 0, elements: new Map(), outcomes: new Map() };
	}

	/** Make the next `n` requests fail: a 500, a thrown transport error, or a non-JSON 200. */
	failNext(n: number, mode: AndaFailMode): void {
		this.failuresLeft = n;
		this.failMode = mode;
	}

	/** Provision one space, as the host-side tool does on the real deployment; idempotent. */
	provision(space: string): void {
		if (!this.spaces.has(space)) this.spaces.set(space, AndaFake.emptySpace());
	}

	/** Seed one observation text as an Evidence element in `space` (provisioning it); returns its element id. */
	seed(space: string, text: string): string {
		this.provision(space);
		const fakeSpace = this.spaces.get(space);
		if (fakeSpace === undefined) throw new Error("unreachable: provisioned space missing");
		this.seedSeq += 1;
		return this.addEvidence(fakeSpace, space, text, `seed-${this.seedSeq}`).id;
	}

	/** Seed one Commitment concept in `space` (provisioning it); returns its element id. */
	seedCommitment(space: string, input: { name: string; summary: string; dueAt?: string; status?: string }): string {
		this.provision(space);
		const fakeSpace = this.spaces.get(space);
		if (fakeSpace === undefined) throw new Error("unreachable: provisioned space missing");
		const attributes: Record<string, string> = {
			summary: input.summary,
			status: input.status ?? "pending",
			...(input.dueAt === undefined ? {} : { due_at: input.dueAt }),
		};
		return this.addConcept(fakeSpace, space, "Commitment", input.name, attributes).id;
	}

	/** A `fetch` over this fake, for injection into the plane client. */
	readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
		const method = (init?.method ?? "GET").toUpperCase();
		let body: unknown = null;
		if (typeof init?.body === "string" && init.body.length > 0) {
			try {
				body = JSON.parse(init.body);
			} catch {
				body = init.body;
			}
		}
		const headers = new Headers(init?.headers);
		this.requests.push({ method, path: url.pathname, authed: headers.has("authorization"), body });
		if (this.failuresLeft > 0) {
			this.failuresLeft -= 1;
			if (this.failMode === "throw") throw new Error("injected transport failure");
			if (this.failMode === "garbage") return new Response("not json", { status: 200, headers: { "content-type": "text/plain" } });
			return json({ error: "injected failure" }, 500);
		}
		if (method === "GET" && url.pathname === "/") {
			return json({ name: "anda_cognitive_nexus_server", version: "fake-0" });
		}
		if (method === "POST" && url.pathname === "/kip") return this.kip(body);
		return json({ error: "not found" }, 404);
	};

	private addEvidence(fakeSpace: FakeSpace, space: string, payload: string, clientKey: string): FakeElement {
		fakeSpace.seq += 1;
		fakeSpace.evidenceSeq += 1;
		const element: FakeElement = {
			id: `E-${fakeSpace.evidenceSeq}`,
			kind: "evidence",
			conceptType: null,
			name: null,
			attributes: { evidence_class: "observation", client_key: clientKey },
			payload,
			createdTx: `${space}#${fakeSpace.seq}`,
			purged: false,
		};
		fakeSpace.elements.set(element.id, element);
		return element;
	}

	private addConcept(
		fakeSpace: FakeSpace,
		space: string,
		conceptType: string,
		name: string,
		attributes: Record<string, string>,
	): FakeElement {
		fakeSpace.seq += 1;
		fakeSpace.conceptSeq += 1;
		const element: FakeElement = {
			id: `C-${fakeSpace.conceptSeq}`,
			kind: "concept",
			conceptType,
			name,
			attributes: { ...attributes },
			payload: null,
			createdTx: `${space}#${fakeSpace.seq}`,
			purged: false,
		};
		fakeSpace.elements.set(element.id, element);
		return element;
	}

	private receipt(fakeSpace: FakeSpace, space: string, byOp: Record<string, number>): unknown {
		return {
			status: "committed",
			tx_id: `${space}#${fakeSpace.seq}`,
			space_id: space,
			space_seq: fakeSpace.seq,
			change_summary: { by_op: byOp, elements: Object.values(byOp).reduce((sum, n) => sum + n, 0) },
		};
	}

	private elementView(element: FakeElement, space: string): Record<string, unknown> {
		return {
			id: element.id,
			kind: element.kind,
			...(element.name === null ? {} : { name: element.name }),
			attributes: { ...element.attributes },
			...(element.payload === null ? {} : { payload: { inline: element.payload } }),
			space_id: space,
			_system: { created_tx: element.createdTx },
		};
	}

	private kip(body: unknown): Response {
		const envelope =
			body !== null && typeof body === "object" && "params" in body ? (body as { params: unknown }).params : null;
		const params = envelope !== null && typeof envelope === "object" ? (envelope as Record<string, unknown>) : null;
		const operations = params !== null && Array.isArray(params.operations) ? params.operations : null;
		if (params === null || operations === null) {
			return json(
				{
					kip: "2.0",
					status: "failed",
					results: [],
					error: { code: "InvalidRequest", category: "syntax", message: "params is not a KIP 2.0 request envelope" },
				},
				400,
			);
		}
		const spaceSelector = params.space !== null && typeof params.space === "object" ? (params.space as { id?: unknown }).id : undefined;
		const space = typeof spaceSelector === "string" ? spaceSelector : DEFAULT_SPACE;
		const execution = params.execution !== null && typeof params.execution === "object" ? (params.execution as { idempotency_key?: unknown }) : {};
		const idempotencyKey = typeof execution.idempotency_key === "string" ? execution.idempotency_key : null;
		const options = params.options !== null && typeof params.options === "object" ? (params.options as { dry_run?: unknown }) : {};
		const dryRun = options.dry_run === true;

		const fakeSpace = this.spaces.get(space);
		if (fakeSpace === undefined) {
			const error = {
				code: "NotFoundOrNotVisible",
				category: "data",
				message: `MemorySpace "${space}" does not exist in this Nexus, or policy hides it`,
			};
			return json(
				{
					kip: "2.0",
					status: "failed",
					results: operations.map(() => ({ status: "failed", error })),
					error,
				},
				404,
			);
		}

		if (idempotencyKey !== null) {
			const recorded = fakeSpace.outcomes.get(idempotencyKey);
			if (recorded !== undefined) {
				return json({ kip: "2.0", status: "succeeded", results: structuredClone(recorded) }, 200);
			}
		}

		const results: Record<string, unknown>[] = [];
		for (const rawOp of operations) {
			const op = rawOp !== null && typeof rawOp === "object" ? (rawOp as { language?: unknown; command?: unknown }) : {};
			const command = typeof op.command === "string" ? op.command : "";
			const outcome = this.run(fakeSpace, space, command, dryRun);
			results.push({
				status: outcome.status,
				...(outcome.result === undefined ? {} : { result: outcome.result }),
				...(outcome.error === undefined ? {} : { error: outcome.error }),
				...(outcome.receipt === undefined ? {} : { receipt: outcome.receipt }),
				...(outcome.warnings === undefined ? {} : { warnings: outcome.warnings }),
			});
		}
		if (idempotencyKey !== null && results.every((result) => result.status !== "failed")) {
			fakeSpace.outcomes.set(idempotencyKey, structuredClone(results));
		}
		const failed = results.filter((result) => result.status === "failed");
		const status = failed.length === 0 ? "succeeded" : failed.length === results.length ? "failed" : "partial";
		const httpStatus =
			failed.length === 0
				? 200
				: failed.some((result) => (result.error as { code?: string } | undefined)?.code === "NotFoundOrNotVisible")
					? 404
					: failed.some((result) => (result.error as { code?: string } | undefined)?.code === "EvidenceCorrectionRequired")
						? 409
						: status === "partial"
							? 207
							: 400;
		return json({ kip: "2.0", status, results }, httpStatus);
	}

	/** One command against one space. The grammar is the subset the plane constructs, plus the raw commands tests send. */
	private run(fakeSpace: FakeSpace, space: string, command: string, dryRun: boolean): OpOutcome {
		const fields = quotedFields(command);

		if (command.startsWith("LIST SPACES")) {
			return {
				status: "succeeded",
				result: [...this.spaces.entries()].map(([id, entry]) => ({
					id,
					name: id === DEFAULT_SPACE ? "Default MemorySpace" : `Substrate memory space ${id}`,
					schema_environment_version: 1,
					seq: entry.seq,
				})),
			};
		}

		if (command.startsWith("DESCRIBE PRIMER")) {
			const live = [...fakeSpace.elements.values()].filter((element) => !element.purged);
			return {
				status: "succeeded",
				result: {
					space: { id: space },
					contents: {
						activity: 0,
						assertion: 0,
						concept: live.filter((element) => element.kind === "concept").length,
						evidence: live.filter((element) => element.kind === "evidence").length,
						proposition: 0,
					},
				},
			};
		}

		if (command.startsWith("SEARCH CONCEPT") || command.startsWith("SEARCH EVIDENCE")) {
			const kind = command.startsWith("SEARCH CONCEPT") ? "concept" : "evidence";
			const query = fields[0] ?? "";
			const limitMatch = /LIMIT (\d+)/.exec(command);
			const limit = limitMatch === null ? undefined : Number(limitMatch[1]);
			const tokens = query.toLowerCase().split(/\s+/).filter((token) => token !== "");
			const hits: Record<string, unknown>[] = [];
			for (const element of fakeSpace.elements.values()) {
				if (element.purged || element.kind !== kind) continue;
				const text =
					element.kind === "evidence"
						? (element.payload ?? "")
						: [element.name ?? "", ...Object.values(element.attributes)].join(" ");
				const lowered = text.toLowerCase();
				const matched = tokens.filter((token) => lowered.includes(token)).length;
				if (tokens.length === 0 || matched === 0) continue;
				hits.push({
					id: element.id,
					kind: element.kind,
					score: tokens.length === 0 ? 0 : matched / tokens.length,
					snippet: text.slice(0, 120),
					element: this.elementView(element, space),
				});
			}
			hits.sort((a, b) => Number(b.score) - Number(a.score));
			return { status: "succeeded", result: { hits: limit === undefined ? hits : hits.slice(0, limit), exhaustive: true } };
		}

		if (command.startsWith("CREATE EVIDENCE")) {
			const [clientKey = "", , payload = ""] = fields;
			if (dryRun) return { status: "no_effect", result: { changes: [], handles: {} } };
			const element = this.addEvidence(fakeSpace, space, payload, clientKey);
			return {
				status: "succeeded",
				result: { changes: [{ id: element.id, kind: "evidence", op: "create" }], handles: { e: element.id } },
				receipt: this.receipt(fakeSpace, space, { create: 1 }),
			};
		}

		if (command.startsWith("CREATE CONCEPT")) {
			const [conceptType = "", name = ""] = fields;
			const attributes = attributeFields(command.slice(command.indexOf("SET ATTRIBUTES")));
			const required = REQUIRED_ATTRIBUTES[conceptType] ?? [];
			const missing = required.filter((key) => attributes[key] === undefined);
			if (missing.length > 0) {
				return {
					status: "failed",
					error: {
						code: "ConstraintViolation",
						category: "schema",
						message: missing.map((key) => `attributes.${key}: the schema declares this field required`).join("; "),
					},
				};
			}
			if (dryRun) return { status: "no_effect", result: { changes: [], handles: {} } };
			const element = this.addConcept(fakeSpace, space, conceptType, name, attributes);
			return {
				status: "succeeded",
				result: { changes: [{ id: element.id, kind: "concept", op: "create" }], handles: { c: element.id } },
				receipt: this.receipt(fakeSpace, space, { create: 1 }),
			};
		}

		if (command.startsWith("UPDATE")) {
			const id = fields[0] ?? "";
			const element = fakeSpace.elements.get(id);
			if (element === undefined || element.purged) {
				return {
					status: "failed",
					error: {
						code: "NotFoundOrNotVisible",
						category: "data",
						message: `${id} does not exist in this Nexus, or policy hides it`,
					},
				};
			}
			if (element.kind === "evidence") {
				return {
					status: "failed",
					error: {
						code: "EvidenceCorrectionRequired",
						category: "epistemic",
						message: `SET ATTRIBUTES would rewrite what ${id} observed; wrong Evidence is corrected with new Evidence, never rewritten`,
					},
				};
			}
			if (dryRun) return { status: "no_effect", result: { changes: [], handles: {} } };
			Object.assign(element.attributes, attributeFields(command.slice(command.indexOf("SET ATTRIBUTES"))));
			fakeSpace.seq += 1;
			return {
				status: "succeeded",
				result: { changes: [{ id: element.id, kind: "concept", op: "update" }], handles: {} },
				receipt: this.receipt(fakeSpace, space, { update: 1 }),
			};
		}

		if (command.startsWith("PURGE")) {
			const id = fields[0] ?? "";
			const element = fakeSpace.elements.get(id);
			if (element === undefined || element.purged) {
				return {
					status: "failed",
					error: {
						code: "NotFoundOrNotVisible",
						category: "data",
						message: `${id} does not exist in this Nexus, or policy hides it`,
					},
				};
			}
			if (dryRun) {
				if (element.purged) return { status: "no_effect", result: { changes: [], handles: {} } };
				return {
					status: "no_effect",
					result: { changes: [], handles: {} },
					warnings: [`PURGE would erase ${id} and every recorded version of it`],
				};
			}
			element.purged = true;
			fakeSpace.seq += 1;
			return {
				status: "succeeded",
				result: { changes: [{ id: element.id, kind: element.kind, op: "purge" }], handles: {} },
				receipt: this.receipt(fakeSpace, space, { purge: 1 }),
			};
		}

		if (command.startsWith("FIND")) {
			// The point read, as the pinned server answers it: the matcher's kind must be the id's kind,
			// and a missing or purged element is an empty result.
			const point = /\?x (EVIDENCE|CONCEPT) \{id: "([^"]*)"\}/.exec(command);
			if (point !== null) {
				const kind = point[1] === "EVIDENCE" ? "evidence" : "concept";
				const element = fakeSpace.elements.get(point[2] ?? "");
				if (element === undefined || element.purged) return { status: "succeeded", result: [] };
				if (element.kind !== kind) {
					return {
						status: "failed",
						error: { code: "StructuralReferenceInvalid", category: "data", message: `${element.id} names a ${element.kind} where a ${kind} was required` },
					};
				}
				return { status: "succeeded", result: [this.elementView(element, space)] };
			}
			const typeMatch = /\{type: "([^"]+)"\}/.exec(command);
			const conceptType = typeMatch?.[1] ?? "";
			const views: Record<string, unknown>[] = [];
			for (const element of fakeSpace.elements.values()) {
				if (element.purged || element.kind !== "concept" || element.conceptType !== conceptType) continue;
				views.push(this.elementView(element, space));
			}
			// Rows are projection tuples, as the pinned server answers them: the element first, then
			// the projected field values — name is a field; summary and due_at are attributes, and
			// attribute slots project as null.
			const projection = /^FIND\(([^)]*)\)/.exec(command)?.[1] ?? "";
			if (!projection.includes(",")) return { status: "succeeded", result: views };
			return {
				status: "succeeded",
				result: views.map((view) => [view, typeof view.name === "string" ? view.name : null, null, null]),
			};
		}

		if (command.startsWith("EXPORT CAPSULE")) {
			return {
				status: "failed",
				error: {
					code: "NotFoundOrNotVisible",
					category: "data",
					message: "no Proposition in this Space matches the capsule target",
				},
			};
		}

		return {
			status: "failed",
			error: { code: "InvalidSyntax", category: "syntax", message: `unknown command: ${command.slice(0, 40)}` },
		};
	}
}
