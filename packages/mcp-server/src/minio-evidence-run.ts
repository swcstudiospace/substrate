#!/usr/bin/env bun
/**
 * MinIO wave-evidence pair — CLI entry point (W4, resource uplift).
 *
 *   bun packages/mcp-server/src/minio-evidence-run.ts <command> [flags]
 *
 * Commands (each prints one JSON result line; exit 0 = success,
 * 1 = operation/usage failure, 2 = a verify that completed with a
 * hash mismatch):
 *
 *   ensure                                    create the pair's buckets and apply
 *                                             the storage policy (idempotent)
 *   health                                    probe the evidence bucket and emit
 *                                             a continuum.minio.health event
 *   put <file> --programme <slug> --wave <w>  store a file as evidence; key is
 *        [--name <artefact>] [--bucket <b>]   <programme>/<wave>/<name>, or pass
 *        [--content-type <mime>]              --key <full/key> instead
 *   get <bucket> <key> --out <path>           download an object to a fresh file
 *   verify <bucket> <key> [--against <file>]  download, recompute the hash, and
 *                                             compare with the producer's
 *                                             recorded hash (and the local file)
 *   list <bucket> [prefix]                    list objects under a prefix
 *
 * This file is only process wiring: env, argv, file IO, exit codes.
 * All behaviour lives in `minio-evidence.ts` (pair core) and
 * `minio-s3.ts` (transport), unit-tested there.
 *
 * Env (delivered by the pair's own env file at runtime,
 * /etc/substrate/substrate-minio.env — never a shared estate file):
 * MINIO_ENDPOINT (default http://127.0.0.1:19000), MINIO_ACCESS_KEY,
 * MINIO_SECRET_KEY, MINIO_NATS_URL (event emission; unset = events
 * are recorded as unemitted, operations still run). Values are never
 * printed; results carry the principal NAME (the access key id) only.
 */
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { makeMinioEventPublisher, resolveMinioNatsEndpoint } from "./minio-evidence-events.ts";
import {
	EVIDENCE_BUCKET,
	MinioEvidencePair,
	parseMinioSettings,
} from "./minio-evidence.ts";

function print(value: unknown): void {
	process.stdout.write(`${JSON.stringify(value)}\n`);
}

interface Args {
	positional: string[];
	flags: Map<string, string>;
}

function parseArgs(argv: string[]): Args {
	const positional: string[] = [];
	const flags = new Map<string, string>();
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] ?? "";
		if (arg.startsWith("--")) {
			const value = argv[i + 1];
			if (value === undefined || value.startsWith("--")) {
				flags.set(arg.slice(2), "true");
			} else {
				flags.set(arg.slice(2), value);
				i++;
			}
		} else {
			positional.push(arg);
		}
	}
	return { positional, flags };
}

function contentTypeFor(name: string): string {
	if (name.endsWith(".md")) return "text/markdown";
	if (name.endsWith(".json")) return "application/json";
	if (name.endsWith(".txt") || name.endsWith(".log")) return "text/plain";
	if (name.endsWith(".js") || name.endsWith(".ts")) return "text/plain";
	return "application/octet-stream";
}

async function main(): Promise<number> {
	const [command, ...rest] = process.argv.slice(2);
	if (!command) {
		print({ ok: false, error: "usage: minio-evidence-run.ts <ensure|health|put|get|verify|list> [flags]" });
		return 1;
	}
	const settings = parseMinioSettings(process.env);
	if (!settings.ok) {
		print({ ok: false, error: settings.problem });
		return 1;
	}
	const publisher = makeMinioEventPublisher(resolveMinioNatsEndpoint(process.env));
	const pair = MinioEvidencePair.fromSettings(settings.value, publisher);
	const args = parseArgs(rest);

	switch (command) {
		case "ensure": {
			const result = await pair.ensure();
			print(result.ok ? { ok: true, ...result.value } : result);
			return result.ok ? 0 : 1;
		}
		case "health": {
			const result = await pair.health();
			print({ ok: result.state === "up", ...result });
			return result.state === "up" ? 0 : 1;
		}
		case "put": {
			const file = args.positional[0];
			if (!file) {
				print({ ok: false, error: "put needs a file path" });
				return 1;
			}
			const bucket = args.flags.get("bucket") ?? EVIDENCE_BUCKET;
			const programme = args.flags.get("programme") ?? "";
			const wave = args.flags.get("wave") ?? "";
			const name = args.flags.get("name") ?? basename(file);
			const key = args.flags.get("key") ?? (programme && wave ? `${programme}/${wave}/${name}` : "");
			if (!key) {
				print({ ok: false, error: "put needs --key, or both --programme and --wave" });
				return 1;
			}
			const bytes = await readFile(file);
			const result = await pair.put({
				bucket,
				key,
				bytes,
				contentType: args.flags.get("content-type") ?? contentTypeFor(name),
				programme: programme || "unspecified",
				wave: wave || "unspecified",
			});
			print(result.ok ? { ok: true, ...result.value } : result);
			return result.ok ? 0 : 1;
		}
		case "get": {
			const [bucket, key] = args.positional;
			const out = args.flags.get("out");
			if (!bucket || !key || !out) {
				print({ ok: false, error: "get needs <bucket> <key> --out <path>" });
				return 1;
			}
			const result = await pair.get(bucket, key);
			if (!result.ok) {
				print(result);
				return 1;
			}
			await writeFile(out, result.value.bytes);
			print({
				ok: true,
				bucket,
				key,
				bytes: result.value.bytes.length,
				sha256: result.value.sha256,
				wrote: out,
				event: result.value.event,
			});
			return 0;
		}
		case "verify": {
			const [bucket, key] = args.positional;
			if (!bucket || !key) {
				print({ ok: false, error: "verify needs <bucket> <key>" });
				return 1;
			}
			const againstPath = args.flags.get("against");
			const expected = againstPath ? await readFile(againstPath) : undefined;
			const result = await pair.verify(bucket, key, expected);
			if (!result.ok) {
				print(result);
				return 1;
			}
			print({ ok: true, ...result.value });
			return result.value.match ? 0 : 2;
		}
		case "list": {
			const [bucket, prefix] = args.positional;
			if (!bucket) {
				print({ ok: false, error: "list needs <bucket> [prefix]" });
				return 1;
			}
			const result = await pair.list(bucket, prefix ?? "");
			print(result.ok ? { ok: true, ...result.value } : result);
			return result.ok ? 0 : 1;
		}
		default:
			print({ ok: false, error: `unknown command: ${command}` });
			return 1;
	}
}

main()
	.then((code) => {
		process.exitCode = code;
	})
	.catch((cause: unknown) => {
		print({ ok: false, error: cause instanceof Error ? cause.message : String(cause) });
		process.exitCode = 1;
	});
