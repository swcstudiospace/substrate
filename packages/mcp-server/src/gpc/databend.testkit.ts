/** A fake Databend HTTP endpoint that keeps the continuum ledger's rows, so the real client and ledger run over it. */

export function fakeDatabend() {
	const rows = new Map<string, { graph_id: string; node_id: string; node_seq: number; to_state: string; at: string; source_key: string; seq: number; recorded_at?: string }>();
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
		if (trimmed.startsWith("SELECT id")) {
			const found = [...rows].filter(([id]) => sql.includes(`'${id}'`));
			return sql.includes("recorded_at")
				? reply(["id", "graph_id", "recorded_at"], found.map(([id, row]) => [id, row.graph_id, row.recorded_at ?? ""]))
				: reply(["id", "graph_id"], found.map(([id, row]) => [id, row.graph_id]));
		}
		if (trimmed.startsWith("INSERT INTO")) {
			for (const match of sql.matchAll(/\('((?:[^'\\]|\\.)*)', '([^']*)', '([^']*)', (\d+), '[^']*', '[^']*', '([^']*)', (?:NULL|'[^']*'), (?:NULL|'[^']*'), '([^']*)', '([^']*)', '([^']*)', (\d+)/g)) {
				const [, id = "", graph_id = "", node_id = "", seq = "0", to_state = "", at = "", source_key = "", recorded_at = "", writer_seq = "0"] = match;
				// The ledger's INSERT...SELECT anti-join excludes a candidate whose id is already stored, whatever its graph.
				if (!(flat.includes("NOT EXISTS") && rows.has(id))) rows.set(id, { graph_id, node_id, node_seq: Number(seq), to_state, at, source_key, seq: Number(writer_seq), recorded_at });
			}
			return reply([], []);
		}
		// Recognize the heads query by shape, not exact whitespace, and fail loudly on a node-grouped query whose
		// arg_max ordering this fake does not model — silently answering [] would let heads tests pass vacuously.
		const isHeads = /arg_max\(\s*to_state\s*,\s*tuple\(\s*seq\s*,\s*at\s*,\s*source_key\s*,\s*id\s*\)\s*\)/.test(sql);
		if (isHeads || /GROUP\s+BY\s+node_id/.test(sql)) {
			if (!isHeads) throw new Error("fakeDatabend: unrecognized heads query (arg_max ordering not modeled)");
			const graph = /graph_id = '([^']*)'/.exec(sql)?.[1];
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
