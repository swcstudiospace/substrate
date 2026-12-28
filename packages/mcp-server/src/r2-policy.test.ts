/** XFD-83: one S3 policy per plane, limited to the prefix that plane writes, and an optional key pair per plane. */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { loadFabricDataplaneSettings } from "./config.ts";
import { createR2Client, loadR2Settings } from "./r2.ts";
import { defined } from "./test-support.ts";

const POLICY_DIR = join(import.meta.dir, "../../../infra/r2/policies");
const BUCKET_ARN = "arn:aws:s3:::<bucket>";
const PolicySchema = z.strictObject({
	Version: z.literal("2012-10-17"),
	Statement: z.array(z.strictObject({
		Sid: z.string(),
		Effect: z.literal("Allow"),
		Action: z.array(z.enum(["s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload", "s3:ListBucket"])).nonempty(),
		Resource: z.array(z.string()).nonempty(),
		Condition: z.strictObject({ StringLike: z.strictObject({ "s3:prefix": z.array(z.string()).nonempty() }) }).optional(),
	})).nonempty(),
});

const PLANES = {
	archive: [`${loadFabricDataplaneSettings({}).ledgerArchivePrefix}*`],
	// R2 Data Catalog's table root, the twin's warehouse, and the one key the lakehouse health probe asks for.
	iceberg: ["__r2_data_catalog/*", "warehouse/*", "substrate-health"],
	backup: ["backup/*"],
};

describe("R2 per-plane policies (XFD-83)", () => {
	for (const [plane, keys] of Object.entries(PLANES)) {
		test(`${plane} reaches its own keys only`, () => {
			const { Statement } = PolicySchema.parse(JSON.parse(readFileSync(join(POLICY_DIR, `${plane}.json`), "utf8")));
			const objects: string[] = [];
			for (const statement of Statement) {
				if (statement.Action.includes("s3:ListBucket")) {
					// Listing is a bucket-level action: only the prefix condition limits it.
					expect(statement.Action).toEqual(["s3:ListBucket"]);
					expect(statement.Resource).toEqual([BUCKET_ARN]);
					expect(defined(statement.Condition).StringLike["s3:prefix"]).toEqual(keys as [string, ...string[]]);
				} else objects.push(...statement.Resource);
			}
			expect([...new Set(objects)].sort()).toEqual(keys.map((key) => `${BUCKET_ARN}/${key}`).sort());
		});
	}
});

describe("R2 per-plane keys (XFD-83)", () => {
	const ENV = { SUBSTRATE_R2_ACCESS_KEY_ID: "single-id", SUBSTRATE_R2_SECRET_ACCESS_KEY: "single-secret" };

	test("each plane signs with its own pair and falls back to the single pair", async () => {
		const signed: string[] = [];
		const server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch(request) {
				signed.push(/Credential=([^/]+)\//.exec(request.headers.get("authorization") ?? "")?.[1] ?? "");
				return new Response(null, { status: 404 });
			},
		});
		try {
			const env = { ...ENV, SUBSTRATE_R2_ENDPOINT: `http://127.0.0.1:${server.port}` };
			for (const plane of ["ARCHIVE", "ICEBERG"] as const) {
				const own = defined(loadR2Settings({ ...env, [`SUBSTRATE_R2_${plane}_ACCESS_KEY_ID`]: `${plane}-id`, [`SUBSTRATE_R2_${plane}_SECRET_ACCESS_KEY`]: "s" }));
				await createR2Client(own, "b", undefined, "archive").exists("k");
				await createR2Client(own, "b", undefined, "iceberg").exists("k");
			}
			expect(signed).toEqual(["ARCHIVE-id", "single-id", "single-id", "ICEBERG-id"]);
		} finally {
			await server.stop(true);
		}
	});

	test("half a plane pair is refused by variable name", () => {
		const env = { ...ENV, SUBSTRATE_R2_ENDPOINT: "http://127.0.0.1:1" };
		expect(() => loadR2Settings({ ...env, SUBSTRATE_R2_ARCHIVE_ACCESS_KEY_ID: "x" })).toThrow("SUBSTRATE_R2_ARCHIVE_SECRET_ACCESS_KEY");
		expect(() => loadR2Settings({ ...env, SUBSTRATE_R2_ICEBERG_SECRET_ACCESS_KEY: "x" })).toThrow("SUBSTRATE_R2_ICEBERG_ACCESS_KEY_ID");
	});
});
