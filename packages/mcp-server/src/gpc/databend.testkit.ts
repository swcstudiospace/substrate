/** A fake Databend HTTP endpoint that keeps the continuum ledger's rows, so the real client and ledger run over it. */

export interface FakeDatabendOptions {
	/** Columns absent from information_schema.columns (a peer table missing required columns). */
	missingColumns?: readonly string[];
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
	/** The information_schema.tables probe answers this HTTP status (e.g. 401), forcing a concrete probe failure. */
	tablesProbeStatus?: number;
	/** DROP of a ledger probe table (`*_unique_probe_*`) answers Failed, forcing ensure's probe-DROP failure path. */
	probeDropFails?: boolean;
	/** That many information_schema.columns seq probes answer Failed (transient bad-response), then they succeed. */
	seqProbeBadResponses?: number;
}

type FakeRow = { graph_id: string; node_id: string; node_seq: number; to_state: string; at: string; source_key: string; seq: number };

export function fakeDatabend(options: FakeDatabendOptions = {}) {
	const rows = new Map<string, FakeRow>();
	// Every inserted tuple in order, duplicates included: on the plain-table fallback a raced duplicate is a
	// second row, not an overwrite, so heads dedup is exercised against both. `rows` stays the last-writer
	// view existing tests read and mutate.
	const inserted: Array<{ id: string; row: FakeRow }> = [];
	const statements: string[] = [];
	let columnList = ["id", "graph_id", "node_id", "node_seq", "event", "from_state", "to_state", "origin", "evidence_ref", "at", "source_key", "recorded_at", "seq"].filter((column) => !(options.missingColumns ?? []).includes(column) && !(options.alterFails === true && column === "seq"));
	let seqDroppedValue = false;
	/** `seqDropped` models a peer dropping/recreating the table seq-less after ensure confirmed seq; clearing it models the peer re-adding seq. Both mutate the generic column list. */
	const state = {
		down: false,
		get seqDropped() {
			return seqDroppedValue;
		},
		set seqDropped(value: boolean) {
			seqDroppedValue = value;
			if (value) columnList = columnList.filter((column) => column !== "seq");
			else if (!(options.missingColumns ?? []).includes("seq") && options.alterFails !== true && !columnList.includes("seq")) columnList = [...columnList, "seq"];
		},
	};
	let uniqueId = false;
	let tableExists = false;
	let ledgerDropped = false;
	// The ledger's database as named by CREATE DATABASE / qualified ledger statements, defaulting to
	// the ledger's own default: DROP DATABASE wipes state only for this database, never for any other.
	let ledgerDatabase = "substrate_warehouse";
	let uniqueBadResponses = options.uniqueCreateBadResponses ?? 0;
	let headsBadResponses = options.headsBadResponses ?? 0;
	let seqProbeBadResponses = options.seqProbeBadResponses ?? 0;
	const reply = (names: string[], data: string[][]) => Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data, error: null });
	const failed = (message: string) => Response.json({ state: "Failed", schema: [], data: [], error: { message } });
	// The effective rows in global insertion order: every inserted tuple (duplicates included on a plain
	// table), with the *last* insert of an id shown in its original position as the current `rows` value
	// — so an existing test's external `rows.set` tamper on that id is what reads see at that slot. An
	// external delete hides every insert of that id in this view (no resurrection of earlier duplicates).
	// An externally seeded id (never inserted) appends at the end, in `rows` order.
	// This is a fake-only tamper view for tests that mutate `rows` directly — a real plain Fuse table
	// has no position-preserving view of external edits, so do not read live behavior into it.
	// Limitation: tamper supersession applies whatever field changed (seq/to_state/at/node_id), while
	// a live plain table retains earlier duplicates and heads dedup picks the max key among them, so
	// a tamper+duplicate test here can mask a dedup-winner bug live would show; assert dedup winners
	// only on untouched duplicates, and treat tamper tests as fake-view-only (see in-place test).
	// Heads dedup below is strict (`>`): position never decides a full-key tie, seeded rows included —
	// on a full tie the key carries identical ordering/to_state/node_id, so either winner reads the same.
	// Value equality over every FakeRow field: `inserted` keeps a snapshot copy, so an external tamper
	// is detected whether `rows.set` replaced the object or the existing row was mutated in place
	// (identity alone misses the latter, showing earlier duplicates beside the mutated last row).
	const sameRow = (a: FakeRow, b: FakeRow): boolean => a.graph_id === b.graph_id && a.node_id === b.node_id && a.node_seq === b.node_seq && a.to_state === b.to_state && a.at === b.at && a.source_key === b.source_key && a.seq === b.seq;
	const effective = (): Array<{ id: string; row: FakeRow }> => {
		const lastIndexById = new Map<string, number>();
		inserted.forEach((entry, index) => lastIndexById.set(entry.id, index));
		const out: Array<{ id: string; row: FakeRow }> = [];
		inserted.forEach((entry, index) => {
			if (index !== lastIndexById.get(entry.id)) {
				// If `rows` was externally tampered with (by value, whether replaced or mutated in
				// place), the tamper replaces the id's view: earlier duplicates are superseded, not
				// shown beside it. Untouched duplicates keep their own inserted tuples, as a real
				// plain table holds them.
				const lastEntry = inserted[lastIndexById.get(entry.id) as number] as { id: string; row: FakeRow };
				const currentRow = rows.get(entry.id);
				if (currentRow !== undefined && !sameRow(currentRow, lastEntry.row)) return;
				if (rows.has(entry.id)) out.push(entry);
				return;
			}
			const current = rows.get(entry.id);
			if (current !== undefined) out.push({ id: entry.id, row: current });
		});
		for (const [id, row] of rows) if (!lastIndexById.has(id)) out.push({ id, row });
		return out;
	};
	// Top-level `;` split, quote-aware ('...' and "..." escape with backslash and doubling, `...`
	// with doubling only), so a semicolon inside a quoted identifier/literal stays in its statement.
	const splitStatements = (sql: string): string[] | null => {
		const parts: string[] = [];
		let part = "";
		let quote = "";
		for (let i = 0; i < sql.length; i++) {
			const ch = sql[i] as string;
			if (quote !== "") {
				part += ch;
				if (ch === "\\" && quote !== "`" && i + 1 < sql.length) part += sql[++i];
				else if (ch === quote) {
					if (sql[i + 1] === quote) part += sql[++i];
					else quote = "";
				}
				continue;
			}
			if (ch === "'" || ch === '"' || ch === "`") {
				quote = ch;
				part += ch;
				continue;
			}
			if (ch === ";") {
				const trimmed = part.trim();
				if (trimmed !== "") parts.push(trimmed);
				part = "";
				continue;
			}
			part += ch;
		}
		if (quote !== "") return null;
		const trimmed = part.trim();
		if (trimmed !== "") parts.push(trimmed);
		return parts;
	};
	const fetchImpl = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		if (state.down) throw new Error("connection refused");
		const body: unknown = JSON.parse(String(init?.body));
		const sql = body !== null && typeof body === "object" && "sql" in body ? String(body.sql) : "";
		// Multi-statement fidelity: real Databend runs several statements in one HTTP query only when
		// explicitly permitted, and then a later Failed can leave rows from earlier statements landed,
		// ambiguous to the caller (a partially executed batch). The client sends only {sql} (no permit)
		// and the ledger sends one statement per query, so this fake records a batch as its constituent
		// statements in `statements` and refuses it whole, landing nothing, instead of matching the blob
		// as a single statement. A single multi-row INSERT likewise stays atomic here (see its branch);
		// the ledger's re-SELECT after a refusal is what settles either outcome live.
		const parts = splitStatements(sql);
		if (parts === null) {
			statements.push(sql);
			return failed("unterminated quoted string");
		}
		statements.push(...(parts.length > 0 ? parts : [sql]));
		if (parts.length > 1) return failed("multiple statements in one query are not permitted");
		// The ledger's throwaway parser probe (`*_unique_probe_*`): judged by the same UNIQUE rules as the
		// ledger create (transient count, parser rejection, HTTP status) but landing nothing — it sets
		// neither `uniqueId` nor `tableExists`, so a probe never masquerades as the ledger table.
		const isProbe = sql.includes("_unique_probe_");
		// Remember the ledger database named by CREATE DATABASE / qualified ledger statements, so a
		// later DROP DATABASE wipes only that database (see below).
		const namedDb = /CREATE DATABASE(?: IF NOT EXISTS)?\s+(?:"([^"]+)"|`([^`]+)`|([A-Za-z_][A-Za-z0-9_]*))/i.exec(sql) ?? /(?:"([^"]+)"|`([^`]+)`|([A-Za-z_][A-Za-z0-9_]*))\.continuum_transitions\b/.exec(sql);
		if (namedDb) ledgerDatabase = namedDb[1] ?? namedDb[2] ?? namedDb[3] ?? ledgerDatabase;
		if (sql.startsWith("DROP TABLE") || sql.startsWith("DROP DATABASE")) {
			if (options.probeDropFails === true && sql.includes("_unique_probe_")) return failed("drop of probe table refused");
			const isDropDatabase = /^DROP DATABASE\b/i.test(sql);
			const prefix = /^(?:DROP TABLE|DROP DATABASE)(?:\s+IF EXISTS)?\s+/i.exec(sql)?.[0] ?? "";
			// Quote-aware qualified-name parsing over the whole remainder: dots, whitespace and
			// semicolons inside "..."/`...` stay in their segment (a quoted "my table"/"a;b" is one
			// identifier); unquoted whitespace/semicolon ends the name.
			// Collect every comma-separated target (`DROP TABLE IF EXISTS a, b`), each a qualified name.
			const names: string[][] = [];
			let segments: string[] = [];
			let seg = "";
			let quote = "";
			const rest = sql.slice(prefix.length);
			const finishName = () => {
				if (seg !== "" || segments.length > 0) names.push([...segments, seg]);
				segments = [];
				seg = "";
			};
			for (let i = 0; i < rest.length; i++) {
				const ch = rest[i] as string;
				if (quote !== "") {
					// Backslash escapes only inside double quotes; in backticks it is a literal character.
					if (ch === "\\" && quote === '"' && i + 1 < rest.length) seg += rest[++i];
					else if (ch === quote) {
						if (rest[i + 1] === quote) {
							seg += quote;
							i++;
						} else quote = "";
					} else seg += ch;
				} else if (ch === '"' || ch === "`") quote = ch;
				else if (ch === ".") {
					segments.push(seg);
					seg = "";
				} else if (ch === ",") finishName();
				else if (ch === ";") {
					finishName();
					break;
				} else if (/\s/.test(ch)) {
					if (seg === "" && segments.length === 0) continue;
					// Whitespace ends this name; a following comma (after spaces) separates more targets.
					let j = i + 1;
					while (j < rest.length && /\s/.test(rest[j] as string)) j++;
					finishName();
					if (rest[j] === ",") i = j - 1;
					else if (rest[j] === ";") break;
					else i = j - 1;
				} else seg += ch;
			}
			// An unterminated quote is a malformed DROP the real server would reject outright:
			// discard every parsed target instead of appending the partial quoted segment.
			if (quote !== "") names.length = 0;
			else finishName();
			const wipesLedger = names.some((parts) => {
				const target = parts[parts.length - 1] ?? "";
				const qualifier = parts.length >= 2 ? (parts[parts.length - 2] ?? "") : null;
				return isDropDatabase ? target === ledgerDatabase : target === "continuum_transitions" && (qualifier === null || qualifier === ledgerDatabase);
			});
			if (wipesLedger) {
				tableExists = false;
				uniqueId = false;
				ledgerDropped = true;
				rows.clear();
				inserted.length = 0;
			}
			return reply([], []);
		}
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
				ledgerDropped = false;
			}
		}
		if (sql.includes("CREATE TABLE") && !sql.includes("UNIQUE KEY (id)") && !isProbe) {
			tableExists = true;
			ledgerDropped = false;
		}
		if (sql.includes("information_schema.columns")) {
			const all = [...columnList];
			const only = /column_name = '([^']*)'/.exec(sql)?.[1];
			if (only === "seq" && seqProbeBadResponses > 0) {
				seqProbeBadResponses -= 1;
				return failed("transient bad-response");
			}
			return reply(["column_name"], (only === undefined ? all : all.filter((column) => column === only)).map((column) => [column]));
		}
		if (sql.includes("information_schema.tables")) {
			if (options.tablesProbeStatus !== undefined) return new Response("", { status: options.tablesProbeStatus });
			return reply(["table_name"], tableExists ? [["continuum_transitions"]] : []);
		}
		if (options.alterFails === true && sql.startsWith("ALTER TABLE")) return failed("alter table refused");
		if (sql.startsWith("ALTER TABLE") && /\bADD COLUMN\b/i.test(sql) && /\bseq\b/i.test(sql) && !columnList.includes("seq")) {
			columnList = [...columnList, "seq"];
			seqDroppedValue = false;
		}
		if (sql.includes("count(DISTINCT node_id)") && !sql.includes("GROUP BY node_id")) {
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
			// After an explicit DROP of the ledger table/database, inserts fail until a CREATE
			// recreates it (the pre-create peer-seed path above never sets `ledgerDropped`).
			if (ledgerDropped && sql.includes("continuum_transitions")) return failed("table does not exist");
			tableExists = true;
			// A legacy seq-less store (alterFails) has no seq column: an INSERT naming it is refused, as live.
			const insertColumns = /INSERT INTO [^ (]+ \(([^)]*)\) VALUES/.exec(sql)?.[1] ?? "";
			if (!columnList.includes("seq") && insertColumns.split(",").some((column) => column.trim() === "seq")) return failed("unknown column seq");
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
				// Snapshot copy: an in-place external mutation of the `rows` object must not rewrite
				// the inserted tuple `effective` compares against to detect that tamper.
				inserted.push({ id, row: { ...row } });
			}
			return reply([], []);
		}
		if (sql.includes("GROUP BY node_id")) {
			const withSeq = sql.includes("tuple(seq,") || sql.includes("arg_max(to_state, seq,");
			if (withSeq && headsBadResponses > 0) {
				headsBadResponses -= 1;
				return failed("transient bad-response");
			}
			if (!columnList.includes("seq") && withSeq) return failed("unknown column seq");
			const graph = /graph_id = '([^']*)'/.exec(sql)?.[1];
			// Mirrors the ledger's single tuple(...) arg_max key: the head ordering, then to_state and
			// node_id (graph_id is not keyed on — the filter above already restricts to one graph), so a
			// full tie deterministically carries the max to_state's row.
			// Numeric seq as a number, not a zero-padded string: padding ordered seq >= 10^12 (and any
			// negative) wrongly against smaller seqs, where Databend's BIGINT tuple comparison is numeric.
			const keyOf = (id: string, row: FakeRow): Array<number | string> => (withSeq ? [row.seq, row.at, row.source_key, id, row.to_state, row.node_id] : [row.at, row.source_key, id, row.to_state, row.node_id]);
			const compareKeys = (a: Array<number | string>, b: Array<number | string>): number => {
				for (let i = 0; i < a.length; i++) {
					const av = a[i] as number | string;
					const bv = b[i] as number | string;
					if (av === bv) continue;
					return typeof av === "number" && typeof bv === "number" ? av - bv : String(av) < String(bv) ? -1 : 1;
				}
				return 0;
			};
			// Filter by graph first, then dedup by id within the graph, winner by the head ordering.
			const nodesById = new Map<string, Set<string>>();
			for (const { id, row } of effective()) {
				if (row.graph_id !== graph) continue;
				if (!nodesById.has(id)) nodesById.set(id, new Set());
				nodesById.get(id)?.add(row.node_id);
			}
			const byId = new Map<string, { id: string; row: FakeRow; key: Array<number | string> }>();
			for (const { id, row } of effective()) {
				if (row.graph_id !== graph) continue;
				const key = keyOf(id, row);
				const current = byId.get(id);
				if (current === undefined || compareKeys(key, current.key) > 0) byId.set(id, { id, row, key });
			}
			const heads = new Map<string, { count: number; key: Array<number | string>; to_state: string; conflictNodes: number; conflictId: string }>();
			for (const { id, row, key } of byId.values()) {
				const nodes = nodesById.get(id)?.size ?? 1;
				const head = heads.get(row.node_id);
				if (head === undefined) heads.set(row.node_id, { count: 1, key, to_state: row.to_state, conflictNodes: nodes, conflictId: id });
				else {
					head.count += 1;
					if (compareKeys(key, head.key) > 0) {
						head.key = key;
						head.to_state = row.to_state;
					}
					// Live parity: _conflict_id is arg_max(id, tuple(_nodes, id)) per group, i.e. the
					// max id among rows at the group's max _nodes — including nodes==1 groups, whose
					// _conflict_id is their max id (not ""). Ledger skips nodes<=1 when reporting.
					if (nodes > head.conflictNodes || (nodes === head.conflictNodes && id > head.conflictId)) {
						head.conflictNodes = nodes;
						head.conflictId = id;
					}
				}
			}
			return reply(["node_id", "node_seq", "state", "_conflict_nodes", "_conflict_id"], [...heads].map(([node, head]) => [node, String(head.count), head.to_state, String(head.conflictNodes), head.conflictId]));
		}
		return reply([], []);
	};
	return { fetch: fetchImpl, rows, statements, state };
}
