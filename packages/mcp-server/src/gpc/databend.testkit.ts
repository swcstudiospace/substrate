/** A fake Databend HTTP endpoint that keeps the continuum ledger's rows, so the real client and ledger run over it. */

export interface FakeDatabendOptions {
	/** The UNIQUE KEY create answers Failed (parser rejection), forcing ledger's plain-table fallback. */
	rejectUniqueKey?: boolean;
	/** The UNIQUE KEY create answers this HTTP status (e.g. 401/500), forcing a non-parser failure. */
	uniqueCreateStatus?: number;
	/** ALTER answers Failed and the seq-naming heads query fails, as a legacy table without seq does. */
	alterFails?: boolean;
}

type FakeRow = { graph_id: string; node_id: string; node_seq: number; to_state: string; at: string; source_key: string; seq: number };

export function fakeDatabend(options: FakeDatabendOptions = {}) {
	const rows = new Map<string, FakeRow>();
	// Every inserted tuple in order, duplicates included: on the plain-table fallback a raced duplicate is a
	// second row, not an overwrite, so heads dedup is exercised against both. `rows` stays the last-writer
	// view existing tests read and mutate.
	const inserted: Array<{ id: string; row: FakeRow }> = [];
	const statements: string[] = [];
	const state = { down: false };
	let uniqueId = false;
	const reply = (names: string[], data: string[][]) => Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data, error: null });
	const failed = (message: string) => Response.json({ state: "Failed", schema: [], data: [], error: { message } });
	const effective = (): Array<{ id: string; row: FakeRow }> => {
		const out: Array<{ id: string; row: FakeRow }> = [];
		for (const [id, row] of rows) {
			const mine = inserted.filter((entry) => entry.id === id);
			if (mine.length > 0 && mine[mine.length - 1]?.row === row) out.push(...mine);
			else out.push({ id, row });
		}
		for (const entry of inserted) if (!rows.has(entry.id)) out.push(entry);
		return out;
	};
	const fetchImpl = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		if (state.down) throw new Error("connection refused");
		const body: unknown = JSON.parse(String(init?.body));
		const sql = body !== null && typeof body === "object" && "sql" in body ? String(body.sql) : "";
		statements.push(sql);
		if (sql.includes("CREATE TABLE") && sql.includes("UNIQUE KEY (id)")) {
			if (options.uniqueCreateStatus !== undefined) return new Response("", { status: options.uniqueCreateStatus });
			if (options.rejectUniqueKey === true) return failed("syntax error: unexpected UNIQUE KEY (parser rejects UNIQUE KEY)");
			uniqueId = true;
		}
		if (options.alterFails === true && sql.startsWith("ALTER TABLE")) return failed("alter table refused");
		if (sql.startsWith("SELECT id")) return reply(["id", "graph_id"], effective().filter(({ id }) => sql.includes(`'${id}'`)).map(({ id, row }) => [id, row.graph_id]));
		if (sql.startsWith("INSERT INTO")) {
			const parsed = [...sql.matchAll(/\('((?:[^'\\]|\\.)*)', '([^']*)', '([^']*)', (\d+), '[^']*', '[^']*', '([^']*)', (?:NULL|'[^']*'), (?:NULL|'[^']*'), '([^']*)', '([^']*)', '(?:[^']*)', (\d+)/g)];
			// Tuples land one by one. With UNIQUE KEY (id) a duplicate stops the insert there — tuples before
			// it stay landed (partial write), as a refused block leaves earlier blocks behind — so a ledger
			// that wrongly assumed the whole batch was refused or landed cannot hide behind this fake.
			// Without it (plain-table fallback) every tuple lands, duplicates included.
			for (const match of parsed) {
				const [, id = "", graph_id = "", node_id = "", seq = "0", to_state = "", at = "", source_key = "", writer_seq = "0"] = match;
				if (uniqueId && rows.has(id)) return failed(`duplicate entry '${id}' for UNIQUE KEY (id)`);
				const row: FakeRow = { graph_id, node_id, node_seq: Number(seq), to_state, at, source_key, seq: Number(writer_seq) };
				rows.set(id, row);
				inserted.push({ id, row });
			}
			return reply([], []);
		}
		if (sql.includes("GROUP BY node_id")) {
			const withSeq = sql.includes("arg_max(to_state, seq,");
			if (options.alterFails === true && withSeq) return failed("unknown column seq");
			const graph = /graph_id = '([^']*)'/.exec(sql)?.[1];
			const keyOf = (id: string, row: FakeRow) => (withSeq ? `${String(row.seq).padStart(12, "0")}\0${row.at}\0${row.source_key}\0${id}\0${row.to_state}` : `${row.at}\0${row.source_key}\0${id}\0${row.to_state}`);
			// Dedup by id alone, globally, winner by the head ordering; then filter graph and group by node.
			const byId = new Map<string, { id: string; row: FakeRow; key: string }>();
			for (const { id, row } of effective()) {
				const key = keyOf(id, row);
				const current = byId.get(id);
				if (current === undefined || key >= current.key) byId.set(id, { id, row, key });
			}
			const heads = new Map<string, { count: number; key: string; to_state: string }>();
			for (const { row, key } of byId.values()) {
				if (row.graph_id !== graph) continue;
				const head = heads.get(row.node_id);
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
