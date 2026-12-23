import { expect, test } from "bun:test";
import { createPhaseNode } from "../src/index.ts";

const at = "2026-12-23T00:00:00.000Z";

test("a refused event returns null and changes nothing", () => {
	const node = createPhaseNode({ nodeId: "g/n", title: "n", owner: "test" });
	expect(node.send({ type: "RESUME", at })).toBeNull();
	expect(node.state()).toBe("proposed");
	node.send({ type: "ACTIVATE", at });
	expect(node.send({ type: "LAND", at, evidenceRef: "" })).toBeNull();
	expect(node.state()).toBe("active");
	expect(node.send({ type: "LAND", at, evidenceRef: "event:1" })).toMatchObject({ to: "landed" });
	expect(node.send({ type: "ACTIVATE", at })).toBeNull();
});
