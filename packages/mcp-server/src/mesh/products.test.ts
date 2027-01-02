/**
 * The mesh's governance gate (ADR 0037): everything published or served has one owning data product.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { FABRIC_SUBJECTS } from "../fabric/subjects.ts";
import { WH_VIEWS } from "../planes/databend.ts";
import { REDPANDA_TOPICS } from "../redpanda-topics.ts";
import { DATA_PRODUCTS, productOfDashboard, productOfSubject, productOfView } from "./products.ts";

const ROOT = join(import.meta.dir, "../../../..");
const DATASETS = join(ROOT, "infra/superset/assets/datasets");
const DASHBOARDS = join(ROOT, "infra/superset/assets/dashboards");

/** The table names of one Superset database's dataset assets. */
function datasetNames(database: string): string[] {
	const directory = join(DATASETS, database);
	return readdirSync(directory).map((file) => /^table_name:\s*(\S+)/m.exec(readFileSync(join(directory, file), "utf8"))?.[1] ?? file);
}

/** The slugs of the Superset dashboard assets; the owner test asserts the directory exists. */
function dashboardSlugs(): string[] {
	if (!existsSync(DASHBOARDS)) return [];
	return readdirSync(DASHBOARDS)
		.filter((file) => file.endsWith(".yaml"))
		.map((file) => {
			const slug = /^slug:\s*(\S+)/m.exec(readFileSync(join(DASHBOARDS, file), "utf8"))?.[1];
			if (!slug) throw new Error(`Dashboard ${file} has no top-level slug`);
			return slug;
		});
}

describe("data products", () => {
	test("every fabric subject has an owner", () => {
		expect(FABRIC_SUBJECTS.filter((entry) => productOfSubject(entry.subject) === null).map((entry) => entry.subject)).toEqual([]);
	});

	test("every warehouse view has an owner", () => {
		expect(WH_VIEWS.filter((view) => productOfView(view) === null)).toEqual([]);
	});

	test("a single name does not claim its neighbours", () => {
		expect(productOfView("wh_v_ledger_chain_archive")).toBeNull();
		expect(productOfView("wh_v_steering_shadow")).toBeNull();
		expect(productOfSubject("fabric.alert.ledgerx")).toBeNull();
	});

	test("every Superset warehouse dataset is a warehouse view with an owner", () => {
		const views = datasetNames("substrate_warehouse");
		expect(views.length).toBeGreaterThan(0);
		const warehouse: ReadonlySet<string> = new Set(WH_VIEWS);
		expect(views.filter((view) => !warehouse.has(view) || productOfView(view) === null)).toEqual([]);
	});

	// Equal as sorted lists: an unowned name, a second owner and an entry nothing backs all fail.
	test("every Superset dataset outside the warehouse has exactly one owner", () => {
		const names = readdirSync(DATASETS).filter((database) => database !== "substrate_warehouse").flatMap(datasetNames);
		expect(names.length).toBeGreaterThan(0);
		expect(DATA_PRODUCTS.flatMap((product) => product.datasets).sort()).toEqual(names.sort());
	});

	test("every telemetry topic has exactly one owner", () => {
		const names = REDPANDA_TOPICS.map((topic) => topic.name).filter((name) => name.startsWith("fabric-telemetry."));
		expect(names.length).toBeGreaterThan(0);
		expect(DATA_PRODUCTS.flatMap((product) => product.topics).sort()).toEqual(names.sort());
	});

	// Equal as sorted lists: an unowned slug, a second owner, a duplicate name and an entry nothing backs all fail.
	test("every Superset dashboard has exactly one owner", () => {
		expect(existsSync(DASHBOARDS), "infra/superset/assets/dashboards must exist").toBe(true);
		const names = dashboardSlugs();
		expect(names.length).toBeGreaterThan(0);
		expect(new Set(names).size).toBe(names.length);
		expect(names.filter((slug) => productOfDashboard(slug) === null)).toEqual([]);
		expect(DATA_PRODUCTS.flatMap((product) => product.dashboards).sort()).toEqual(names.sort());
	});

	test("ids and entries are unique, and each owner path exists", () => {
		const ids = DATA_PRODUCTS.map((product) => product.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const prefixes of [DATA_PRODUCTS.flatMap((product) => product.currents), DATA_PRODUCTS.flatMap((product) => product.views)]) {
			expect(new Set(prefixes).size).toBe(prefixes.length);
		}
		for (const product of DATA_PRODUCTS) expect(existsSync(join(ROOT, product.ownedBy))).toBe(true);
	});
});

/**
 * The loop ratchet (ADR 0037, rule 3). A new consumer subscribes to a current instead of polling, so the number of interval
 * timers in product code may fall and never rise. Lower the ceiling in the change that removes one.
 *
 * It is a total of textual call sites, so it is coarse: a change that removes one timer and adds another passes, and so does a
 * loop written another way. Review still carries those.
 */
describe("polling loops", () => {
	const INTERVAL_CEILING = 68;

	test("interval timers do not grow", () => {
		const sources: string[] = [];
		const walk = (directory: string): void => {
			for (const name of readdirSync(directory)) {
				if (name === "node_modules") continue;
				const path = join(directory, name);
				if (statSync(path).isDirectory()) walk(path);
				else if (name.endsWith(".ts") && !/\.test\.ts$|testkit|test-support/.test(name)) sources.push(path);
			}
		};
		walk(join(ROOT, "packages"));
		const timers = sources.reduce((count, path) => count + (readFileSync(path, "utf8").match(/\bsetInterval\s*\(/g)?.length ?? 0), 0);
		expect(timers).toBeLessThanOrEqual(INTERVAL_CEILING);
	});
});
