/**
 * The recording Anda (Cognitive Nexus) fake for rehearsal (SPE-45774), mirroring {@link HindsightFake}.
 *
 * Serves the KIP JSON-RPC surface the plane client speaks over an injected `fetch` and records every request
 * it receives: `GET /` answers the health shape and `POST /kip` answers one `execute_kip` command at a time.
 * Tests prove the client against it instead of a deployment.
 *
 * Observations live in memory as plain texts per space; assertion ids are the idempotency keys observations
 * were formed under, tracked in parallel so `UPDATE` / `DELETE` can find their text. Output lines escape
 * backslash, CR and LF so one stored text stays one line on the wire.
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

/** Escape one stored text for a one-per-line output: backslash first, then CR and LF. */
function escapeLine(text: string): string {
	return text.replaceAll("\\", "\\\\").replaceAll("\r", "\\r").replaceAll("\n", "\\n");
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

export class AndaFake {
	readonly requests: AndaRecordedRequest[] = [];
	/** Observed texts by space, in observation order. Tests may seed or read it directly. */
	readonly texts = new Map<string, string[]>();
	/** Assertion ids by space, parallel to {@link texts}: entry `i` names text `i`. */
	readonly ids = new Map<string, string[]>();
	/** Successful `UPDATE` count, reported as corrections by `DESCRIBE PRIMER`. */
	revisions = 0;
	/** Successful `DELETE` count, reported as archived by `DESCRIBE PRIMER`. */
	deletions = 0;

	private failuresLeft = 0;
	private failMode: AndaFailMode = "http500";

	/** Make the next `n` requests fail: a 500, a thrown transport error, or a non-JSON 200. */
	failNext(n: number, mode: AndaFailMode): void {
		this.failuresLeft = n;
		this.failMode = mode;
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
			return json({ version: "fake-0", spaces: [...this.texts.keys()] });
		}
		if (method === "POST" && url.pathname === "/kip") return this.kip(body);
		return json({ error: "not found" }, 404);
	};

	/** Seed one text directly under an assertion id. */
	seed(space: string, id: string, text: string): void {
		this.spaceTexts(space).push(text);
		this.spaceIds(space).push(id);
	}

	private spaceTexts(space: string): string[] {
		let texts = this.texts.get(space);
		if (texts === undefined) {
			texts = [];
			this.texts.set(space, texts);
		}
		return texts;
	}

	private spaceIds(space: string): string[] {
		let ids = this.ids.get(space);
		if (ids === undefined) {
			ids = [];
			this.ids.set(space, ids);
		}
		return ids;
	}

	private kip(body: unknown): Response {
		const envelope = body !== null && typeof body === "object" ? body : {};
		const id = "id" in envelope && typeof envelope.id === "number" ? envelope.id : 0;
		const params: unknown = "params" in envelope ? envelope.params : null;
		const command =
			params !== null && typeof params === "object" && "command" in params && typeof params.command === "string"
				? params.command
				: null;
		if (command === null) return json({ jsonrpc: "2.0", id, error: { code: -32602, message: "missing command" } });
		const scoped = /^IN SPACE "([^"]+)"\s+([\s\S]+)$/.exec(command);
		const space = scoped?.[1] ?? "default";
		const inner = scoped?.[2] ?? command;
		const output = this.run(space, inner);
		if (output === null) return json({ jsonrpc: "2.0", id, error: { code: -32601, message: "unknown command" } });
		return json({ jsonrpc: "2.0", id, result: { output } });
	}

	/** One inner command against one space; null when the fake knows no such verb. */
	private run(space: string, inner: string): string | null {
		const fields = quotedFields(inner);
		if (inner.startsWith("DESCRIBE PRIMER")) {
			const texts = this.texts.get(space) ?? [];
			const due = texts.filter((text) => text.toLowerCase().includes("commitment")).length;
			return [
				"primer fake-0",
				`space ${space}`,
				`formed_since_last: ${texts.length}`,
				`corrections: ${this.revisions}`,
				`commitments_due: ${due}`,
				`archived: ${this.deletions}`,
			].join("\n");
		}
		if (inner.startsWith("UPSERT CONCEPT")) {
			const [key = "", , text = ""] = fields;
			const ids = this.spaceIds(space);
			if (ids.includes(key)) return `receipt "${escapeLine(key)}" formed 0`;
			this.spaceTexts(space).push(text);
			ids.push(key);
			return `receipt "${escapeLine(key)}" formed 1`;
		}
		if (inner.startsWith("SEARCH")) {
			const tokens = (fields[0] ?? "").toLowerCase().split(/\s+/).filter((token) => token !== "");
			const texts = this.texts.get(space) ?? [];
			return texts
				.filter((text) => tokens.every((token) => text.toLowerCase().includes(token)))
				.map(escapeLine)
				.join("\n");
		}
		if (inner.startsWith("UPDATE CONCEPT")) {
			const [id = "", text = ""] = fields;
			const at = (this.ids.get(space) ?? []).indexOf(id);
			if (at === -1) return "revised false";
			const texts = this.spaceTexts(space);
			texts[at] = text;
			this.revisions += 1;
			return "revised true";
		}
		if (inner.startsWith("DELETE CONCEPT")) {
			const at = (this.ids.get(space) ?? []).indexOf(fields[0] ?? "");
			if (at === -1) return "forgotten false";
			this.spaceTexts(space).splice(at, 1);
			this.spaceIds(space).splice(at, 1);
			this.deletions += 1;
			return "forgotten true";
		}
		if (inner.startsWith("FIND Commitment")) {
			return (this.texts.get(space) ?? [])
				.filter((text) => text.toLowerCase().includes("commitment"))
				.map(escapeLine)
				.join("\n");
		}
		if (inner.startsWith("EXPORT")) {
			return (this.texts.get(space) ?? []).join("\n");
		}
		return null;
	}
}
