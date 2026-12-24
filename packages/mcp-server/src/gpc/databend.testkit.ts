/**
 * A fake Databend HTTP endpoint that keeps the continuum ledger's rows, so the real client and ledger run over it. It
 * answers only the statement shapes the ledger is known to need from Databend and fails every other one.
 */

export function fakeDatabend() {
	const rows = new Map<string, { graph_id: string; node_id: string; node_seq: number; to_state: string; at: string; source_key: string; recorded_at: string; seq: number }>();
	const statements: string[] = [];
	const state = { down: false };
	const reply = (names: string[], data: string[][]) => Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data, error: null });
	const fail = (sql: string) => Response.json({ state: "Failed", schema: [], data: [], error: { code: 1005, message: `unsupported statement: ${sql.slice(0, 120)}` } });
	const fetchImpl = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		if (state.down) throw new Error("connection refused");
		const body: unknown = JSON.parse(String(init?.body));
		const sql = body !== null && typeof body === "object" && "sql" in body ? String(body.sql) : "";
		statements.push(sql);
		if (sql.startsWith("SELECT id FROM ")) {
			const at = / AND recorded_at = '([^']*)'/.exec(sql)?.[1];
			return reply(["id"], [...rows].filter(([id, row]) => sql.includes(`'${id}'`) && row.recorded_at === at).map(([id]) => [id]));
		}
		if (sql.startsWith("SELECT id")) return reply(["id", "graph_id"], [...rows].filter(([id]) => sql.includes(`'${id}'`)).map(([id, row]) => [id, row.graph_id]));
		if (sql.startsWith("CREATE DATABASE IF NOT EXISTS ")) return reply([], []);
		// Fuse has no unique or primary key.
		if (sql.startsWith("CREATE TABLE IF NOT EXISTS ")) return /\b(UNIQUE|PRIMARY)\b/i.test(sql) ? fail(sql) : reply([], []);
		if (sql.startsWith("MERGE INTO") && sql.includes(" ON t.id = s.id WHEN NOT MATCHED THEN INSERT ")) {
			let inserted = 0;
			for (const match of sql.matchAll(/\('((?:[^'\\]|\\.)*)', '([^']*)', '([^']*)', (\d+), '[^']*', '[^']*', '([^']*)', (?:NULL|'[^']*'), (?:NULL|'[^']*'), '([^']*)', '([^']*)', '([^']*)', (\d+)/g)) {
				const [, id = "", graph_id = "", node_id = "", seq = "0", to_state = "", at = "", source_key = "", recorded_at = "", writer_seq = "0"] = match;
				if (rows.has(id)) continue;
				rows.set(id, { graph_id, node_id, node_seq: Number(seq), to_state, at, source_key, recorded_at, seq: Number(writer_seq) });
				inserted += 1;
			}
			return reply(["number of rows inserted"], [[String(inserted)]]);
		}
		if (sql.includes("arg_max(to_state, (seq, at, source_key, id))")) {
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
		return fail(sql);
	};
	return { fetch: fetchImpl, rows, statements, state };
}
