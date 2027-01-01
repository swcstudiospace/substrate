import { expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { ARTEFACT, artefactModules } from "./artefact.ts";
import { digest } from "./shared.ts";
import { codex, config, fakeRooms, GRAPH, memoryStore, NOW, omp } from "./testkit.ts";

function setup(content: string) {
	const bytes = Buffer.from(content);
	const objects = memoryStore();
	const harness = testHarness(artefactModules(() => objects.store), { now: () => NOW, substrate: fakeRooms().substrate, config: config() });
	const hash = digest(bytes);
	const declare = { graph_id: GRAPH, sha256: hash, media_type: "text/plain", bytes: bytes.length };
	return { objects, harness, hash, declare, content_base64: bytes.toString("base64") };
}

test("Given the same bytes shared twice, then one object is stored.", async () => {
	const { objects, harness, hash, declare, content_base64 } = setup("diff --git a b");
	for (const actor of [omp, codex]) {
		await harness.create(actor, ARTEFACT, declare);
		await harness.act(actor, ARTEFACT, `${hash}|${GRAPH}`, "upload", { content_base64 });
	}
	expect(objects.writes).toHaveLength(1);
	expect(await harness.features.list(ARTEFACT)).toHaveLength(1);
});

test("Given content that trips the secret scanner, then upload is refused.", async () => {
	// Assembled at run time so the file holds no credential shape.
	const { objects, harness, hash, declare, content_base64 } = setup(["-----BEGIN ", "PRIVATE KEY-----\nMIIBVgIBADANBg\n-----END ", "PRIVATE KEY-----"].join(""));
	await harness.create(omp, ARTEFACT, declare);
	expect((await harness.act(omp, ARTEFACT, `${hash}|${GRAPH}`, "upload", { content_base64 })).ok).toBe(false);
	expect(objects.writes).toHaveLength(0);
});
