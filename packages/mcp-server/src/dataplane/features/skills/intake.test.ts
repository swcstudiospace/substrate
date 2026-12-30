import { describe, expect, test } from "bun:test";
import { ProposeRefused } from "../../../skills/propose.ts";
import { DECLINE, type DeclineData, HELD, type HeldData, REFUSED, type RefusedData } from "./intake.ts";
import { cursor, hermes, ok, omp, operator, row, World } from "./testkit.ts";

const LIBRARY = "swcstudiospace/agent-skills";

describe("CF-SKILLS-04", () => {
	const secret = `token = ghp_${"a1B2c3D4".repeat(5)}`;
	const draft = { name: "deploy", files: { "SKILL.md": `# Deploy\n${secret}\n` }, rules: ["github-token"], error: "secret-like content" };

	test("Given a proposal refused for a secret-like span, when the bridge handles the 400, then the redacted draft and rule names are stored before any record is removed.", async () => {
		const harness = new World().harness();
		// The bridge removes its records only once this create is accepted (bridge.py, park_refused).
		const parked = ok(await harness.create<RefusedData>(hermes, REFUSED, draft));
		expect(parked.record.state).toBe("parked");
		expect(parked.record.data.rules).toEqual(["github-token"]);
		expect(JSON.stringify(parked.record.data.files)).not.toContain("a1B2c3D4a1B2c3D4");
	});

	test("Given two sessions claim one draft together, when both calls land, then exactly one holds it.", async () => {
		const harness = new World().harness();
		const { record } = ok(await harness.create(hermes, REFUSED, draft));
		const claims = await Promise.all(["one", "two"].map((session) => harness.act(hermes, REFUSED, record.key, "claim", { session })));
		expect(claims.filter((claim) => claim.ok)).toHaveLength(1);
	});

	test("a repair refused to the attempt cap abandons the draft", async () => {
		const world = new World();
		world.substrate["proposeSkill"] = async () => {
			throw new ProposeRefused("still secret-like");
		};
		const harness = world.harness();
		const { record } = ok(await harness.create(hermes, REFUSED, draft));
		ok(await harness.act(hermes, REFUSED, record.key, "claim", { session: "s" }));
		for (const n of [1, 2, 3]) await harness.act(hermes, REFUSED, record.key, "repair", { session: "s", files: { "SKILL.md": `try ${n}` } });
		expect((await harness.features.get(REFUSED, record.key))?.state).toBe("abandoned");
	});
});

describe("CF-SKILLS-05", () => {
	const declined = async () => {
		const world = new World();
		world.rows.push(row({ name: "deploy", pr_number: 3, state: "declined", reason: "too specific" }));
		const harness = world.harness();
		await harness.sweep();
		return { harness, key: `${LIBRARY}|deploy|3` };
	};

	test("Given an operator declines with a reason, when the proposer next lists its notices, then the redacted reason and pull request appear.", async () => {
		const { harness } = await declined();
		const listed = await harness.query(omp, DECLINE, "notices");
		expect(listed).toMatchObject({ ok: true, result: [{ prNumber: 3, reason: "too specific" }] });
	});

	test("Given another surface asks for the notice, when it reads, then it is refused and the notice stays issued.", async () => {
		const { harness, key } = await declined();
		expect((await harness.act(cursor, DECLINE, key, "see")).ok).toBe(false);
		expect((await harness.features.get<DeclineData>(DECLINE, key))?.state).toBe("issued");
	});
});

describe("CF-SKILLS-06", () => {
	const hold = { name: "local", recordIds: ["b", "a"], reason: "new-skill-not-foreground", files: { "SKILL.md": "# Local" } };

	test("Given a write held as new-skill-not-foreground, when the bridge ticks, then one held record appears with its reason and redacted files.", async () => {
		const harness = new World().harness();
		const first = ok(await harness.create<HeldData>(hermes, HELD, hold));
		const again = ok(await harness.create<HeldData>(hermes, HELD, { ...hold, recordIds: ["a", "b"] }));
		expect(again.replayed).toBe(true);
		expect(first.record.data).toMatchObject({ reason: "new-skill-not-foreground", files: { "SKILL.md": "# Local" }, recordIds: ["a", "b"] });
		expect((await harness.create(omp, HELD, hold)).ok).toBe(false);
	});

	test("Given an operator discards while the bridge is offline, when it returns, then it removes exactly those record ids and no newer ones.", async () => {
		const harness = new World().harness();
		const old = ok(await harness.create(hermes, HELD, hold));
		ok(await harness.act(operator, HELD, old.record.key, "discard"));
		ok(await harness.create(hermes, HELD, { ...hold, recordIds: ["a", "b", "c"] }));
		const rulings = await harness.query(hermes, HELD, "rulings");
		if (!rulings.ok) throw new Error(rulings.error);
		const discarded = (rulings.result as { state: string; recordIds: string[] }[]).filter((r) => r.state === "discarded");
		expect(discarded.map((r) => r.recordIds)).toEqual([["a", "b"]]);
	});
});
