/**
 * The catalogue lock (ADR 0033): every catalogued feature is a registered module, moving through exactly the
 * catalogue's transitions, emitting only its events, with every acceptance line proved by a test of that title.
 * The features the catalogue stores in sqlite are implemented and tested in the swarm repository, not here.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FEATURES } from "../catalogue/index.ts";
import { FEATURE_MODULES } from "./registry.ts";
import type { FeatureModule } from "./types.ts";

const modules: ReadonlyMap<string, FeatureModule> = new Map(FEATURE_MODULES.map((module) => [module.id, module]));

/** A catalogue event as a module writes it: without a leading `proposed:` and then without a leading `fabric.`. */
const eventName = (event: string): string => event.replace(/^proposed:/, "").replace(/^fabric\./, "");

const pairsOf = (id: string, transitions: readonly string[]): string[] =>
	transitions.map((line) => {
		const match = /^(\S+?)\s*->\s*(\S+) when /.exec(line);
		if (match === null) throw new Error(`${id}: not a FROM->TO line: ${line}`);
		return `${match[1]}->${match[2]}`;
	});

/** The catalogued features the swarm repository owns. */
const SWARM_OWNED = [1, 2, 4, 5, 6, 7, 8, 9, 14, 15, 16, 17, 19, 21].map((n) => `CF-SWARM-${String(n).padStart(2, "0")}`);
const SQLITE_STORED: ReadonlySet<string> = new Set(FEATURES.filter((spec) => spec.store.startsWith("sqlite:")).map((spec) => spec.id));
const SERVED = FEATURES.filter((spec) => !SQLITE_STORED.has(spec.id));

/** The titles of every `test(...)` under `features/`. */
function testTitles(): Set<string> {
	const root = join(import.meta.dir, "..", "features");
	const titles = new Set<string>();
	for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
		if (!file.endsWith(".test.ts")) continue;
		const source = readFileSync(join(root, file), "utf8");
		for (const match of source.matchAll(/\btest(?:\.\w+\([^)\n]*\))?\(\s*(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
			titles.add((match[2] ?? "").replace(/\\(.)/g, "$1"));
		}
	}
	return titles;
}

describe("the data plane matches its catalogue", () => {
	test("the sqlite-stored features are exactly the swarm repository's", () => {
		expect(FEATURES).toHaveLength(400);
		expect([...SQLITE_STORED].sort()).toEqual(SWARM_OWNED);
	});

	test("every other catalogued feature has exactly one registered module", () => {
		const ids = FEATURE_MODULES.map((module) => module.id);
		expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([]);
		expect([...ids].sort()).toEqual(SERVED.map((spec) => spec.id).sort());
	});

	test("each module's actions cover exactly the catalogue's transitions", () => {
		const wrong = SERVED.flatMap((spec) => {
			const actions = Object.values(modules.get(spec.id)?.actions ?? {});
			const moved = new Set(actions.flatMap((action) => action.from.map((from) => `${from}->${action.to}`)));
			const wanted = new Set(pairsOf(spec.id, spec.transitions));
			const missing = [...wanted].filter((pair) => !moved.has(pair));
			const extra = [...moved].filter((pair) => !wanted.has(pair));
			return missing.length === 0 && extra.length === 0 ? [] : [{ id: spec.id, missing, extra }];
		});
		expect(wrong).toEqual([]);
	});

	test("every module event is a catalogue event of its feature", () => {
		const wrong = SERVED.flatMap((spec) => {
			const module = modules.get(spec.id);
			if (module === undefined) return [];
			const allowed = new Set<string>(spec.events.map(eventName));
			const used = [module.create.event, ...Object.values(module.actions).map((action) => action.event), ...(module.observedEvents ?? [])];
			const foreign = used.filter((event) => event !== undefined && !allowed.has(event));
			return foreign.length === 0 ? [] : [{ id: spec.id, foreign }];
		});
		expect(wrong).toEqual([]);
	});

	test("every acceptance line is the title of a test under features/", () => {
		const titles = testTitles();
		const unproved = SERVED.flatMap((spec) => spec.acceptance.filter((line) => !titles.has(line)).map((line) => `${spec.id}: ${line}`));
		expect(unproved).toEqual([]);
	});
});
