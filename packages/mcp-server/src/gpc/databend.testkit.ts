/** A fake Databend HTTP endpoint that keeps the continuum ledger's rows, so the real client and ledger run over it. */

export interface FakeDatabendOptions {
	/** The UNIQUE KEY create answers Failed (parser rejection), forcing ledger's plain-table fallback. */
	rejectUniqueKey?: boolean;
	/** The UNIQUE KEY create answers this HTTP status (e.g. 401/500), forcing a non-parser failure. */
	uniqueCreateStatus?: number;
	/** ALTER answers Failed and the seq-naming heads query fails, as a legacy table without seq does. */
	alterFails?: boolean;
	/** That many initial UNIQUE KEY creates answer Failed (transient), then the create succeeds. */
	uniqueCreateBadResponses?: number;
	/** That many initial with-seq heads queries answer Failed (transient bad-response), then they succeed. */
	headsBadResponses?: number;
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
	let tableExists = false;
	let uniqueBadResponses = options.uniqueCreateBadResponses ?? 0;
	let headsBadResponses = options.headsBadResponses ?? 0;
	const reply = (names: string[], data: string[][]) => Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data, error: null });
	const failed = (message: string) => Response.json({ state: "Failed", schema: [], data: [], error: { message } });
	// The effective rows in global insertion order: every inserted tuple (duplicates included on a plain
	// table), with the *last* insert of an id shown as the current `rows` value — so an existing test's
	// external `rows.set` tamper on that id is what reads see. An external delete drops only that last
	// insert (the `rows` view); earlier duplicates of the id persist on a plain table, as landed rows do.
	// An externally seeded id (never inserted) appends at the end, in `rows` order. Heads' tie-breaking
	// below is strict (`>`, no `>=`), so a seeded row never wins a full-key tie merely by sitting last —
	// on a full tie the key already carries identical ordering/to_state/node_id, so the winner is equivalent.
	const effective = (): Array<{ id: string; row: FakeRow }> => {
		const lastIndexById = new Map<string, number>();
		inserted.forEach((entry, index) => lastIndexById.set(entry.id, index));
		const out: Array<{ id: string; row: FakeRow }> = [];
		const lasts: Array<{ id: string; row: FakeRow }> = [];
		inserted.forEach((entry, index) => {
			if (index !== lastIndexById.get(entry.id)) {
				out.push(entry);
				return;
			}
			const current = rows.get(entry.id);
			if (current !== undefined) lasts.push({ id: entry.id, row: current });
		});
		// Last inserts (shown as the current `rows` value, tamper included) sit after earlier duplicates,
		// so on a full-key tie the last-writer view wins the strict-> dedup below only via the >= tie rule
		// there; a tampered strictly-smaller key still loses to an earlier landed row, as on a real store.
		out.push(...lasts);
		for (const [id, row] of rows) if (!lastIndexById.has(id)) out.push({ id, row });
		return out;
	};
	const fetchImpl = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		if (state.down) throw new Error("connection refused");
		const body: unknown = JSON.parse(String(init?.body));
		const sql = body !== null && typeof body === "object" && "sql" in body ? String(body.sql) : "";
		statements.push(sql);
		// The ledger's throwaway parser probe (`*_unique_probe_*`): judged by the same UNIQUE rules as the
		// ledger create (transient count, parser rejection, HTTP status) but landing nothing — it sets
		// neither `uniqueId` nor `tableExists`, so a probe never masquerades as the ledger table.
		const isProbe = sql.includes("_unique_probe_");
		if (sql.startsWith("DROP TABLE")) return reply([], []);
		if (sql.includes("CREATE TABLE") && sql.includes("UNIQUE KEY (id)")) {
			if (options.uniqueCreateStatus !== undefined) return new Response("", { status: options.uniqueCreateStatus });
			if (uniqueBadResponses > 0) {
				uniqueBadResponses -= 1;
				return failed("transient bad-response");
			}
			if (options.rejectUniqueKey === true) return failed("syntax error: unexpected UNIQUE KEY (parser rejects UNIQUE KEY)");
			if (!isProbe) {
				uniqueId = true;
				tableExists = true;
			}
		}
		if (sql.includes("CREATE TABLE") && !sql.includes("UNIQUE KEY (id)") && !isProbe) tableExists = true;
		if (sql.includes("information_schema.columns")) return reply(["column_name"], options.alterFails === true ? [] : [["seq"]]);
		if (sql.includes("information_schema.tables")) return reply(["table_name"], tableExists ? [["continuum_transitions"]] : []);
		if (options.alterFails === true && sql.startsWith("ALTER TABLE")) return failed("alter table refused");
		if (sql.includes("count(DISTINCT node_id)")) {
			const graph = /graph_id = '([^']*)'/.exec(sql)?.[1];
			const nodesById = new Map<string, Set<string>>();
			for (const { id, row } of effective()) {
				if (row.graph_id !== graph) continue;
				if (!nodesById.has(id)) nodesById.set(id, new Set());
				nodesById.get(id)?.add(row.node_id);
			}
			return reply(["id"], [...nodesById].filter(([, nodes]) => nodes.size > 1).map(([id]) => [id]));
		}
		if (sql.startsWith("SELECT id")) return reply(["id", "graph_id"], effective().filter(({ id }) => sql.includes(`'${id}'`)).map(({ id, row }) => [id, row.graph_id]));
		if (sql.startsWith("INSERT INTO")) {
			tableExists = true;
			// A legacy seq-less store (alterFails) has no seq column: an INSERT naming it is refused, as live.
			const insertColumns = /INSERT INTO [^ (]+ \(([^)]*)\) VALUES/.exec(sql)?.[1] ?? "";
			if (options.alterFails === true && insertColumns.split(",").some((column) => column.trim() === "seq")) return failed("unknown column seq");
			// The trailing seq is optional: a legacy seq-less append omits the column (and its value).
			const parsed = [...sql.matchAll(/\('((?:[^'\\]|\\.)*)', '([^']*)', '([^']*)', (\d+), '[^']*', '[^']*', '([^']*)', (?:NULL|'[^']*'), (?:NULL|'[^']*'), '([^']*)', '([^']*)', '(?:[^']*)'(?:, (\d+))?\)/g)];
			// Atomic, and that is all this fake claims: with UNIQUE KEY (id) a duplicate (already stored, or
			// repeated within the batch) refuses the whole INSERT and lands nothing. Which blocks a real
			// Fuse insert leaves behind on refusal is *not* asserted here — the ledger settles a refused
			// insert by re-SELECTing (`selectKnown`), which is correct under either outcome. Without UNIQUE
			// (plain-table fallback) every tuple lands, duplicates included.
			const staged: Array<{ id: string; row: FakeRow }> = [];
			for (const match of parsed) {
				const [, id = "", graph_id = "", node_id = "", seq = "0", to_state = "", at = "", source_key = "", writer_seq = "0"] = match;
				// Store truth for UNIQUE enforcement is `inserted`, not the `rows` tamper view: an external
				// rows.delete must not licence a re-insert live would refuse, and a rows.set seed that was
				// never inserted must not refuse a legitimate first insert.
				if (uniqueId && (inserted.some((entry) => entry.id === id) || staged.some((entry) => entry.id === id))) return failed(`duplicate entry '${id}' for UNIQUE KEY (id)`);
				staged.push({ id, row: { graph_id, node_id, node_seq: Number(seq), to_state, at, source_key, seq: Number(writer_seq) } });
			}
			for (const { id, row } of staged) {
				rows.set(id, row);
				inserted.push({ id, row });
			}
			return reply([], []);
		}
		if (sql.includes("GROUP BY node_id")) {
			const withSeq = sql.includes("tuple(seq,") || sql.includes("arg_max(to_state, seq,");
			if (withSeq && headsBadResponses > 0) {
				headsBadResponses -= 1;
				return failed("transient bad-response");
			}
			if (options.alterFails === true && withSeq) return failed("unknown column seq");
			const graph = /graph_id = '([^']*)'/.exec(sql)?.[1];
			// Mirrors the ledger's single tuple(...) arg_max key: the head ordering, then to_state and
			// node_id (graph_id is not keyed on — the filter above already restricts to one graph), so a
			// full tie deterministically carries the max to_state's row.
			const keyOf = (id: string, row: FakeRow) => (withSeq ? [String(row.seq).padStart(12, "0"), row.at, row.source_key, id, row.to_state, row.node_id] : [row.at, row.source_key, id, row.to_state, row.node_id]).join("\0");
			// Filter by graph first, then dedup by id within the graph, winner by the head ordering.
			const byId = new Map<string, { id: string; row: FakeRow; key: string }>();
			for (const { id, row } of effective()) {
				if (row.graph_id !== graph) continue;
				const key = keyOf(id, row);
				const current = byId.get(id);
				if (current === undefined || key >= current.key) byId.set(id, { id, row, key });
			}
			const heads = new Map<string, { count: number; key: string; to_state: string }>();
			for (const { row, key } of byId.values()) {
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
