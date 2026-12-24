/** A fake Databend HTTP endpoint that keeps the continuum ledger's rows, so the real client and ledger run over it. */

export function fakeDatabend() {
	const rows = new Map<string, { graph_id: string; node_id: string; node_seq: number; to_state: string; at: string; source_key: string; seq: number }>();
	const statements: string[] = [];
	const state = { down: false };
	let uniqueId = false;
	const reply = (names: string[], data: string[][]) => Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data, error: null });
	const fetchImpl = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		if (state.down) throw new Error("connection refused");
		const body: unknown = JSON.parse(String(init?.body));
		const sql = body !== null && typeof body === "object" && "sql" in body ? String(body.sql) : "";
		statements.push(sql);
		if (sql.includes("CREATE TABLE") && sql.includes("UNIQUE KEY (id)")) uniqueId = true;
		if (sql.startsWith("SELECT id")) return reply(["id", "graph_id"], [...rows].filter(([id]) => sql.includes(`'${id}'`)).map(([id, row]) => [id, row.graph_id]));
		if (sql.startsWith("INSERT INTO")) {
			const parsed = [...sql.matchAll(/\('((?:[^'\\]|\\.)*)', '([^']*)', '([^']*)', (\d+), '[^']*', '[^']*', '([^']*)', (?:NULL|'[^']*'), (?:NULL|'[^']*'), '([^']*)', '([^']*)', '(?:[^']*)', (\d+)/g)];
			// With UNIQUE KEY (id) the store refuses the whole insert when any id is already stored, as Databend
			// does; without it (plain-table fallback) rows are keyed by id here, so a duplicate simply overwrites.
			if (uniqueId) {
				const seen = new Set<string>();
				for (const match of parsed) {
					const id = match[1] ?? "";
					if (rows.has(id) || seen.has(id)) return Response.json({ state: "Failed", schema: [], data: [], error: { message: `duplicate entry '${id}' for UNIQUE KEY (id)` } });
					seen.add(id);
				}
			}
			for (const match of parsed) {
				const [, id = "", graph_id = "", node_id = "", seq = "0", to_state = "", at = "", source_key = "", writer_seq = "0"] = match;
				rows.set(id, { graph_id, node_id, node_seq: Number(seq), to_state, at, source_key, seq: Number(writer_seq) });
			}
			return reply([], []);
		}
		if (sql.includes("arg_max(to_state, seq, at, source_key, id)")) {
			const graph = /graph_id = '([^']*)'/.exec(sql)?.[1];
			const heads = new Map<string, { count: number; key: string; to_state: string }>();
			const keyOf = (id: string, row: { at: string; source_key: string; seq: number }) => `${String(row.seq).padStart(12, "0")}\0${row.at}\0${row.source_key}\0${id}`;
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
