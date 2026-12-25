/** A fake Databend HTTP endpoint that keeps the continuum ledger's rows, so the real client and ledger run over it. */

/** Escape one value for a single-quoted literal, mirroring escapeDatabendString in planes/databend.ts. */
const escapeLiteral = (value: string): string => value.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\r", "\\r").replaceAll("\n", "\\n");

/** Read a single-quoted literal at `start` (sql[start] === "'"), unescaping \\r, \\n, \\' and \\\\ as the writer escapes them. */
function readQuoted(sql: string, start: number): { value: string; end: number } {
	let value = "";
	let i = start + 1;
	while (i < sql.length) {
		const ch = sql.charAt(i);
		if (ch === "\\") {
			const next = sql.charAt(i + 1);
			value += next === "r" ? "\r" : next === "n" ? "\n" : next;
			i += 2;
		} else if (ch === "'") {
			return { value, end: i + 1 };
		} else {
			value += ch;
			i += 1;
		}
	}
	return { value, end: i };
}

/**
 * Parse the ledger INSERT's `FROM (VALUES (...), (...))` tuples by scanning, not regex: every field is read in
 * column order (id, graph_id, node_id, node_seq, event, from_state, to_state, origin, evidence_ref, at,
 * source_key, recorded_at, seq, append_token), quoted strings keep escaped quotes/backslashes via readQuoted,
 * NULL and bare numbers are read as-is — so a quote in any field cannot shift the recorded_at/seq/token alignment.
 */
function parseValuesTuples(sql: string): Array<Array<string | null>> {
	const marker = sql.indexOf("(VALUES");
	let i = marker === -1 ? sql.indexOf("VALUES") : marker + "(VALUES".length;
	if (i === -1) return [];
	const tuples: Array<Array<string | null>> = [];
	const skipWs = () => {
		while (i < sql.length && /\s/.test(sql.charAt(i))) i += 1;
	};
	skipWs();
	while (sql.charAt(i) === "(") {
		i += 1;
		const tuple: Array<string | null> = [];
		for (;;) {
			skipWs();
			if (sql.startsWith("NULL", i)) {
				tuple.push(null);
				i += 4;
			} else if (sql.charAt(i) === "'") {
				const read = readQuoted(sql, i);
				tuple.push(read.value);
				i = read.end;
			} else {
				let bare = "";
				while (i < sql.length && sql.charAt(i) !== "," && sql.charAt(i) !== ")") {
					bare += sql.charAt(i);
					i += 1;
				}
				tuple.push(bare.trim());
			}
			skipWs();
			if (sql.charAt(i) === ",") {
				i += 1;
				continue;
			}
			if (sql.charAt(i) === ")") i += 1;
			break;
		}
		tuples.push(tuple);
		skipWs();
		if (sql.charAt(i) !== ",") break;
		let j = i + 1;
		while (j < sql.length && /\s/.test(sql.charAt(j))) j += 1;
		if (sql.charAt(j) !== "(") break;
		i = j;
	}
	return tuples;
}

/** The string literal after `graph_id = ` in the heads query, unescaped; empty when absent. */
function graphIdOf(sql: string): string {
	const at = sql.indexOf("graph_id = ");
	if (at === -1) return "";
	let i = at + "graph_id = ".length;
	while (i < sql.length && /\s/.test(sql.charAt(i))) i += 1;
	return sql.charAt(i) === "'" ? readQuoted(sql, i).value : "";
}

export function fakeDatabend() {
	const rows = new Map<string, { graph_id: string; node_id: string; node_seq: number; to_state: string; at: string; source_key: string; seq: number; recorded_at?: string; append_token?: string }>();
	const statements: string[] = [];
	const state = { down: false };
	const reply = (names: string[], data: string[][]) => Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data, error: null });
	const fetchImpl = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		if (state.down) throw new Error("connection refused");
		const body: unknown = JSON.parse(String(init?.body));
		const sql = body !== null && typeof body === "object" && "sql" in body ? String(body.sql) : "";
		const trimmed = sql.trimStart();
		const flat = sql.replace(/\s+/g, " ");
		statements.push(sql);
		// Duplicate-id check (heads fails closed on it): this fake keys rows by id, so no id can repeat here.
		if (/GROUP BY id HAVING/.test(flat)) return reply(["id", "n"], []);
		if (trimmed.startsWith("SELECT id") && sql.includes("WHERE id IN")) {
			const found = [...rows].filter(([id]) => sql.includes(`'${escapeLiteral(id)}'`));
			if (sql.includes("append_token") && sql.includes("recorded_at")) return reply(["id", "graph_id", "recorded_at", "append_token"], found.map(([id, row]) => [id, row.graph_id, row.recorded_at ?? "", row.append_token ?? ""]));
			return sql.includes("recorded_at")
				? reply(["id", "graph_id", "recorded_at"], found.map(([id, row]) => [id, row.graph_id, row.recorded_at ?? ""]))
				: reply(["id", "graph_id"], found.map(([id, row]) => [id, row.graph_id]));
		}
		if (trimmed.startsWith("INSERT INTO")) {
			for (const tuple of parseValuesTuples(sql)) {
				const [id = "", graph_id = "", node_id = "", seq = "0", , , to_state = "", , , at = "", source_key = "", recorded_at = "", writer_seq = "0", append_token = ""] = tuple.map((v) => v ?? "");
				// The ledger's INSERT...SELECT anti-join excludes a candidate whose id is already stored, whatever its graph.
				if (!(flat.includes("NOT EXISTS") && rows.has(id))) rows.set(id, { graph_id, node_id, node_seq: Number(seq), to_state, at, source_key, seq: Number(writer_seq), recorded_at, append_token });
			}
			return reply([], []);
		}
		// Recognize the heads query by shape, not exact whitespace, and fail loudly on a node-grouped query whose
		// arg_max ordering this fake does not model — silently answering [] would let heads tests pass vacuously.
		const isHeads = /arg_max\(\s*to_state\s*,\s*tuple\(\s*seq\s*,\s*at\s*,\s*source_key\s*,\s*id\s*\)\s*\)/.test(sql);
		if (isHeads || /GROUP\s+BY\s+node_id/.test(sql)) {
			if (!isHeads) throw new Error("fakeDatabend: unrecognized heads query (arg_max ordering not modeled)");
			const graph = graphIdOf(sql);
			const heads = new Map<string, { ids: Set<string>; key: string; to_state: string }>();
			const keyOf = (id: string, row: { at: string; source_key: string; seq: number }) => `${String(row.seq).padStart(12, "0")}\0${row.at}\0${row.source_key}\0${id}`;
			for (const [id, row] of rows) {
				if (row.graph_id !== graph) continue;
				const head = heads.get(row.node_id);
				const key = keyOf(id, row);
				if (head === undefined) heads.set(row.node_id, { ids: new Set([id]), key, to_state: row.to_state });
				else {
					head.ids.add(id);
					if (key > head.key) {
						head.key = key;
						head.to_state = row.to_state;
					}
				}
			}
			return reply(["node_id", "node_seq", "state"], [...heads].map(([node, head]) => [node, String(head.ids.size), head.to_state]));
		}
		return reply([], []);
	};
	return { fetch: fetchImpl, rows, statements, state };
}
