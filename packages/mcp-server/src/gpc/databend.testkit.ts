/** A fake Databend HTTP endpoint that keeps the continuum ledger's rows, so the real client and ledger run over it. */

function unescapeDatabend(raw: string): string {
	return raw.replace(/\\(.)/g, (_m, c: string) => (c === "n" ? "\n" : c === "r" ? "\r" : c === "t" ? "\t" : c));
}

/** Every single-quoted literal in `sql`, unescaped, paired with its raw span order. */
function quotedLiterals(sql: string): string[] {
	const out: string[] = [];
	for (let i = 0; i < sql.length; i += 1) {
		if (sql[i] !== "'") continue;
		let raw = "";
		i += 1;
		for (; i < sql.length; i += 1) {
			if (sql[i] === "\\" && i + 1 < sql.length) { raw += sql[i] + sql[i + 1]; i += 1; continue; }
			if (sql[i] === "'") break;
			raw += sql[i];
		}
		out.push(unescapeDatabend(raw));
	}
	return out;
}

type Field = string | number | bigint | null;

/** Parses the VALUES tuples of an INSERT, honouring backslash-escaped quotes inside literals. */
function parseTuples(sql: string): Field[][] {
	const start = sql.indexOf("VALUES");
	if (start < 0) return [];
	const tuples: Field[][] = [];
	let i = start + "VALUES".length;
	while (i < sql.length) {
		if (sql[i] !== "(") { i += 1; continue; }
		i += 1;
		const tuple: Field[] = [];
		for (;;) {
			while (i < sql.length && /[\s,]/.test(sql[i] as string)) i += 1;
			if (sql[i] === ")") { i += 1; break; }
			if (sql[i] === "'") {
				let raw = "";
				i += 1;
				for (; i < sql.length; i += 1) {
					if (sql[i] === "\\" && i + 1 < sql.length) { raw += sql[i] + sql[i + 1]; i += 1; continue; }
					if (sql[i] === "'") { i += 1; break; }
					raw += sql[i];
				}
				tuple.push(unescapeDatabend(raw));
			} else {
				let raw = "";
				while (i < sql.length && sql[i] !== "," && sql[i] !== ")") { raw += sql[i]; i += 1; }
				const trimmed = raw.trim();
				tuple.push(trimmed === "NULL" ? null : /^[+-]?\d+$/.test(trimmed) ? BigInt(trimmed) : Number(trimmed));
			}
		}
		tuples.push(tuple);
	}
	return tuples;
}

export function fakeDatabend() {
	const rows = new Map<string, { graph_id: string; node_id: string; node_seq: number; to_state: string; at: string; source_key: string; seq: bigint }>();
	const statements: string[] = [];
	const state = { down: false };
	const reply = (names: string[], data: string[][]) => Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data, error: null });
	const duplicateReply = () => Response.json({ state: "failed", schema: [], data: [], error: { code: 23000, message: "Duplicate entry for UNIQUE KEY (id)" } });
	const fetchImpl = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		if (state.down) throw new Error("connection refused");
		const body: unknown = JSON.parse(String(init?.body));
		const sql = body !== null && typeof body === "object" && "sql" in body ? String(body.sql) : "";
		statements.push(sql);
		if (sql.startsWith("SELECT id")) {
			const wanted = new Set(quotedLiterals(sql));
			return reply(["id", "graph_id"], [...rows].filter(([id]) => wanted.has(id)).map(([id, row]) => [id, row.graph_id]));
		}
		if (sql.startsWith("INSERT INTO")) {
			const tuples = parseTuples(sql);
			if (tuples.some((tuple) => typeof tuple[0] === "string" && rows.has(tuple[0]))) return duplicateReply();
			for (const tuple of tuples) {
				const [id = "", graph_id = "", node_id = "", seq = 0, , , to_state = "", , , at = "", source_key = "", , writer_seq = 0] = tuple;
				rows.set(String(id), { graph_id: String(graph_id), node_id: String(node_id), node_seq: Number(seq), to_state: String(to_state), at: String(at), source_key: String(source_key), seq: typeof writer_seq === "bigint" ? writer_seq : BigInt(Number(writer_seq)) });
			}
			return reply([], []);
		}
		if (sql.includes("arg_max(to_state,")) {
			const rawGraph = /graph_id = '((?:[^'\\]|\\.)*)'/.exec(sql)?.[1] ?? "";
			const graph = unescapeDatabend(rawGraph);
			const withSeq = sql.includes("arg_max(to_state, seq,");
			const heads = new Map<string, { count: number; key: string; to_state: string }>();
			const keyOf = (id: string, row: { at: string; source_key: string; seq: number }) => (withSeq ? `${String(row.seq).padStart(12, "0")}\0` : "") + `${row.at}\0${row.source_key}\0${id}`;
			for (const [id, row] of rows) {
				if (row.graph_id !== graph) continue;
				const head = heads.get(row.node_id);
				const key = keyOf(id, row);
				if (head === undefined) heads.set(row.node_id, { count: 1, key, to_state: row.to_state });
				else {
					head.count += 1;
					if (key > head.key) {
						head.key = key;
						head.to_state = row.to_state;
					}
				}
			}
			return reply(["node_id", "node_seq", "state"], [...heads].map(([node, head]) => [node, String(head.count), head.to_state]));
		}
		return reply([], []);
	};
	return { fetch: fetchImpl, rows, statements, state };
}
