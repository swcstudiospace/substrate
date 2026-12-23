/** A fake Databend HTTP endpoint that keeps the continuum ledger's rows, so the real client and ledger run over it. */

export function fakeDatabend() {
	const rows = new Map<string, { graph_id: string; node_id: string; node_seq: number; to_state: string }>();
	const statements: string[] = [];
	const state = { down: false };
	const reply = (names: string[], data: string[][]) => Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data, error: null });
	const fetchImpl = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		if (state.down) throw new Error("connection refused");
		const body: unknown = JSON.parse(String(init?.body));
		const sql = body !== null && typeof body === "object" && "sql" in body ? String(body.sql) : "";
		statements.push(sql);
		if (sql.startsWith("SELECT id FROM")) return reply(["id"], [...rows.keys()].filter((id) => sql.includes(`'${id}'`)).map((id) => [id]));
		if (sql.startsWith("INSERT INTO")) {
			for (const match of sql.matchAll(/\('((?:[^'\\]|\\.)*)', '([^']*)', '([^']*)', (\d+), '[^']*', '[^']*', '([^']*)',/g)) {
				const [, id = "", graph_id = "", node_id = "", seq = "0", to_state = ""] = match;
				rows.set(id, { graph_id, node_id, node_seq: Number(seq), to_state });
			}
			return reply([], []);
		}
		if (sql.includes("arg_max(to_state, node_seq)")) {
			const graph = /graph_id = '([^']*)'/.exec(sql)?.[1];
			const heads = new Map<string, { count: number; node_seq: number; to_state: string }>();
			for (const row of rows.values()) {
				if (row.graph_id !== graph) continue;
				const head = heads.get(row.node_id);
				if (head === undefined) heads.set(row.node_id, { count: 1, node_seq: row.node_seq, to_state: row.to_state });
				else {
					head.count += 1;
					if (row.node_seq > head.node_seq) {
						head.node_seq = row.node_seq;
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
