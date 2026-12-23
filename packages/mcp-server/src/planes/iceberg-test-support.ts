/** In-memory doubles for the lakehouse tests: a bucket, and a catalog that applies the REST commit rules to real table metadata. */
import type { S3Like } from "../blob-store-s3.ts";
import { createRestCatalog, type IcebergCatalog } from "./iceberg.ts";

export class MemoryBucket implements S3Like {
	readonly map = new Map<string, Uint8Array>();
	/** Every call, as `write key`, `read key`, `exists key` or `delete key`. */
	readonly calls: string[] = [];
	async write(key: string, data: Uint8Array): Promise<number> {
		this.calls.push(`write ${key}`);
		this.map.set(key, data.slice());
		return data.byteLength;
	}
	file(key: string): { arrayBuffer(): Promise<ArrayBuffer> } {
		return {
			arrayBuffer: async () => {
				this.calls.push(`read ${key}`);
				const bytes = this.map.get(key);
				if (bytes === undefined) throw new Error(`no object ${key}`);
				return new Uint8Array(bytes).buffer;
			},
		};
	}
	async exists(key: string): Promise<boolean> {
		this.calls.push(`exists ${key}`);
		return this.map.has(key);
	}
	async delete(key: string): Promise<void> {
		this.calls.push(`delete ${key}`);
		this.map.delete(key);
	}
}

interface Meta {
	[key: string]: unknown;
	properties: Record<string, string>;
	snapshots: Record<string, unknown>[];
}

export interface FakeCatalogServer {
	readonly catalog: IcebergCatalog;
	readonly tables: Map<string, Meta>;
	/** Requests seen, as `METHOD path`. */
	readonly requests: string[];
	readonly headers: Headers[];
	/** Raw bodies sent. */
	readonly bodies: string[];
	/** Runs once, just before the next commit is judged. */
	beforeCommit: (() => Promise<void>) | null;
	/** The status every request gets instead of an answer. */
	failWith: number | null;
}

/** The live REST client over a fake server for `bucket`, so the wire format is exercised too. */
export function fakeCatalog(bucket: string, options: { token?: string } = {}): FakeCatalogServer {
	const server: FakeCatalogServer = { catalog: createRestCatalog({ url: "https://catalog.test/base", warehouse: "wh", token: options.token, fetchImpl: ((input: string, init: RequestInit = {}) => handle(input, init)) as typeof fetch }), tables: new Map(), requests: [], headers: [], bodies: [], beforeCommit: null, failWith: null };
	const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
	const handle = async (input: string, init: RequestInit): Promise<Response> => {
		const url = new URL(input);
		const method = init.method ?? "GET";
		server.requests.push(`${method} ${url.pathname}`);
		server.headers.push(new Headers(init.headers));
		if (typeof init.body === "string") server.bodies.push(init.body);
		if (server.failWith !== null) return new Response("secret detail", { status: server.failWith });
		if (url.pathname === "/base/v1/config") return json({ defaults: {}, overrides: { prefix: "acct_1" } });
		const root = "/base/v1/acct_1/namespaces";
		const body: Record<string, unknown> = typeof init.body === "string" ? JSON.parse(init.body) : {};
		if (url.pathname === root) return json({}, server.tables.size === 0 ? 200 : 409);
		if (url.pathname === `${root}/substrate/tables`) {
			const name = String(body.name);
			if (server.tables.has(name)) return json({}, 409);
			const meta: Meta = { "format-version": 2, "table-uuid": crypto.randomUUID(), location: `s3://${bucket}/warehouse/substrate/${name}`, "last-sequence-number": 0, "current-schema-id": 0, schemas: [body.schema], "partition-specs": [body["partition-spec"]], properties: {}, snapshots: [], refs: {}, "current-snapshot-id": -1 };
			server.tables.set(name, meta);
			return json({ metadata: meta });
		}
		const name = decodeURIComponent(url.pathname.slice(`${root}/substrate/tables/`.length));
		if (method === "POST" && server.beforeCommit !== null) {
			const hook = server.beforeCommit;
			server.beforeCommit = null;
			await hook();
		}
		const meta = server.tables.get(name);
		if (meta === undefined) return json({}, 404);
		if (method === "GET") return json({ metadata: meta });
		for (const requirement of body.requirements as Record<string, unknown>[]) {
			if (requirement.type === "assert-table-uuid" && requirement.uuid !== meta["table-uuid"]) return json({}, 409);
			if (requirement.type === "assert-ref-snapshot-id" && (requirement["snapshot-id"] ?? -1) !== meta["current-snapshot-id"]) return json({}, 409);
		}
		for (const update of body.updates as Record<string, unknown>[]) {
			if (update.action === "add-snapshot") {
				const snapshot = update.snapshot as Record<string, unknown>;
				meta.snapshots = [...meta.snapshots, snapshot];
				meta["last-sequence-number"] = snapshot["sequence-number"];
			} else if (update.action === "set-snapshot-ref") meta["current-snapshot-id"] = update["snapshot-id"];
			else if (update.action === "set-properties") meta.properties = { ...meta.properties, ...(update.updates as Record<string, string>) };
			else if (update.action === "remove-snapshots") {
				const gone = update["snapshot-ids"] as unknown[];
				meta.snapshots = meta.snapshots.filter((snapshot) => !gone.includes(snapshot["snapshot-id"]));
			} else return json({}, 400);
		}
		return json({ metadata: meta });
	};
	return server;
}
