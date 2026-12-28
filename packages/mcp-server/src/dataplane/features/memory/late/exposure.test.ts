import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { edgeKey, exposureModule } from "./exposure.ts";
import { operator, World } from "./testkit.ts";

const LEAF = "sub-topic-private-leaf";
const AREA = "sub-topic-shared-area";

function setup() {
	const world = new World();
	world.bank(LEAF, ["omp"]);
	world.bank(AREA, ["*"]);
	world.edge(LEAF, AREA);
	const substrate = world.substrate();
	const harness = testHarness([exposureModule(world.ports)], { substrate });
	const audit = async () => {
		const found = await harness.query(operator, "CF-MEMORY-27", "topology", {});
		const { topologyHash } = found.ok ? (found.result as { topologyHash: string }) : { topologyHash: "" };
		return harness.create(operator, "CF-MEMORY-27", { topologyHash });
	};
	return { world, harness, substrate, audit };
}

describe("CF-MEMORY-27", () => {
	test("Given a private leaf with an edge to a shared area, when audited, then the path is VIOLATING", async () => {
		const { harness, audit } = setup();
		await audit();
		expect((await harness.features.list("CF-MEMORY-27"))[0]).toMatchObject({ state: "VIOLATING", data: { violations: [{ from: LEAF, to: AREA }] } });
	});

	test("an edge added after a clean audit is shadowed, and the audited ones are not", async () => {
		const { world, harness, audit } = setup();
		world.edges.length = 0;
		world.edge(AREA, LEAF);
		await audit();
		world.edge(LEAF, AREA);
		const found = await harness.query(operator, "CF-MEMORY-27", "topology", {});
		expect(found).toMatchObject({ result: { edgeMode: "shadow", shadowed: [edgeKey({ from_bank: LEAF, to_bank: AREA, kind: "informs" })] } });
	});

	test("Given a guest surface, when the closure is computed, then it reaches nothing", async () => {
		const { harness } = setup();
		expect(await harness.query(operator, "CF-MEMORY-27", "closure", { surface: "guest-claude" })).toMatchObject({ result: [] });
	});

	test("Given a reader list edit during an audit, when it ends, then it reruns", async () => {
		const { world, harness, substrate, audit } = setup();
		const list = substrate.index?.listMemoryBanks.bind(substrate.index);
		let reads = 0;
		if (substrate.index && list) {
			substrate.index.listMemoryBanks = async (reader, limit, after) => {
				// The third read is the audit's own, after the hash was taken.
				if (++reads === 3 && world.banks[0]) world.banks[0].readers = ["omp", "muse"];
				return list(reader, limit, after);
			};
		}
		await audit();
		const records = await harness.features.list("CF-MEMORY-27");
		expect(records.map((record) => record.state).sort()).toEqual(["UNAUDITED", "VIOLATING"]);
	});
});
