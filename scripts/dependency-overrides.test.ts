/**
 * The `overrides` in `package.json` hold `basic-ftp` and `drizzle-orm` past the ranges their dependents declare, so
 * nothing upstream vouches for the pairing. These tests do: they load each package the way its dependent does and use
 * it, and they hold the two lockfiles (`bun.lock` and the host's npm lock) to the same versions.
 */
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

const ROOT = join(import.meta.dir, "..");
const HOST = join(ROOT, "packages", "host");

type Overrides = Record<string, string>;

async function overridesOf(dir: string): Promise<Overrides> {
	const manifest = (await Bun.file(join(dir, "package.json")).json()) as { overrides?: Overrides };
	return manifest.overrides ?? {};
}

/** The directory of the last package in a dependency chain that starts at the host package. */
function reach(...chain: string[]): string {
	let from = HOST;
	for (const name of chain) {
		let dir = Bun.resolveSync(name, from);
		while (!dir.endsWith(join("node_modules", name))) dir = join(dir, "..");
		from = dir;
	}
	return from;
}

async function versionAt(dir: string): Promise<string> {
	return ((await Bun.file(join(dir, "package.json")).json()) as { version: string }).version;
}

describe("dependency overrides", () => {
	test("the root and the host package name the same overrides", async () => {
		const root = await overridesOf(ROOT);
		expect(Object.keys(root).length).toBeGreaterThan(0);
		expect(await overridesOf(HOST)).toEqual(root);
	});

	test("bun.lock and the host npm lock install each override at that version only", async () => {
		const bunLock = await Bun.file(join(ROOT, "bun.lock")).text();
		const npmLock = (await Bun.file(join(HOST, "package-lock.json")).json()) as { packages: Record<string, { version?: string }> };
		for (const [name, version] of Object.entries(await overridesOf(ROOT))) {
			const inBun = [...bunLock.matchAll(new RegExp(`\\["${name}@([^"]+)"`, "g"))].map((match) => match[1]);
			const inNpm = Object.entries(npmLock.packages)
				.filter(([path]) => path.endsWith(`node_modules/${name}`))
				.map(([, entry]) => entry.version);
			expect(new Set(inBun)).toEqual(new Set([version]));
			expect(new Set(inNpm)).toEqual(new Set([version]));
		}
	});
});

/** Enough of an FTP server for one anonymous, passive-mode download. */
function ftpServer(files: ReadonlyMap<string, string>): { port: number; stop: () => void } {
	let payload = "";
	let data: { end(chunk: string): void } | null = null;
	let waiting = false;
	let control: { write(chunk: string): unknown } | null = null;
	const send = () => {
		if (!data || !waiting) return;
		waiting = false;
		data.end(payload);
		data = null;
		control?.write("226 Transfer complete\r\n");
	};
	const passive = Bun.listen({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			open: (socket) => {
				data = socket;
				send();
			},
			data: () => {},
		},
	});
	const replies: Record<string, string> = {
		USER: "331 Password required",
		PASS: "230 Logged in",
		FEAT: "211 No features",
		TYPE: "200 OK",
		STRU: "200 OK",
		OPTS: "200 OK",
		EPSV: `229 Entering passive mode (|||${passive.port}|)`,
		QUIT: "221 Bye",
	};
	const commands = Bun.listen({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			open: (socket) => {
				control = socket;
				socket.write("220 Ready\r\n");
			},
			data: (socket, chunk) => {
				for (const line of chunk.toString().split("\r\n").filter(Boolean)) {
					const [verb = "", path = ""] = line.split(" ");
					const file = files.get(path);
					if (verb === "MDTM") socket.write(file === undefined ? "550 No such file\r\n" : "213 20260101000000\r\n");
					else if (verb === "RETR") {
						payload = file ?? "";
						socket.write("150 Opening data connection\r\n");
						waiting = true;
						send();
					} else socket.write(`${replies[verb] ?? "502 Not implemented"}\r\n`);
				}
			},
		},
	});
	return {
		port: commands.port,
		stop: () => {
			commands.stop(true);
			passive.stop(true);
		},
	};
}

describe("basic-ftp under get-uri", () => {
	const getUriDir = () => reach("@rivet-dev/agentos", "@rivet-dev/agentos-core", "@agentos-software/pi", "@mariozechner/pi-ai", "proxy-agent", "pac-proxy-agent", "get-uri");

	test("get-uri loads the overridden release", async () => {
		const dir = getUriDir();
		let basicFtp = Bun.resolveSync("basic-ftp", dir);
		while (!basicFtp.endsWith(join("node_modules", "basic-ftp"))) basicFtp = join(basicFtp, "..");
		expect(await versionAt(basicFtp)).toBe((await overridesOf(ROOT))["basic-ftp"] ?? "");
	});

	test("an ftp:// PAC file downloads, and a missing one reads as not found", async () => {
		const { getUri } = (await import(Bun.resolveSync("get-uri", join(getUriDir(), "..", "..")))) as { getUri: (url: string) => Promise<AsyncIterable<Buffer>> };
		const pac = 'function FindProxyForURL() { return "DIRECT"; }\n';
		const server = ftpServer(new Map([["/proxy.pac", pac]]));
		try {
			const chunks: Buffer[] = [];
			for await (const chunk of await getUri(`ftp://127.0.0.1:${server.port}/proxy.pac`)) chunks.push(chunk);
			expect(Buffer.concat(chunks).toString()).toBe(pac);
			const missing = await getUri(`ftp://127.0.0.1:${server.port}/absent.pac`).then(
				() => "",
				(cause: unknown) => (cause as { code?: string }).code,
			);
			expect(missing).toBe("ENOTFOUND");
		} finally {
			server.stop();
		}
	});
});

describe("drizzle-orm under rivetkit", () => {
	const rivetkit = () => reach("@rivet-dev/agentos", "rivetkit");

	test("rivetkit's drizzle module loads against the overridden release", async () => {
		const dir = rivetkit();
		let drizzle = Bun.resolveSync("drizzle-orm", dir);
		while (!drizzle.endsWith(join("node_modules", "drizzle-orm"))) drizzle = join(drizzle, "..");
		expect(await versionAt(drizzle)).toBe((await overridesOf(ROOT))["drizzle-orm"] ?? "");
		const module = (await import(Bun.resolveSync("rivetkit/db/drizzle", dir))) as Record<string, unknown>;
		expect(typeof module["db"]).toBe("function");
	});

	test("a quoted identifier is escaped, not closed early", async () => {
		const dir = rivetkit();
		type Query = { select(): { from(table: unknown): Promise<unknown> } };
		const { drizzle } = (await import(Bun.resolveSync("drizzle-orm/sqlite-proxy", dir))) as { drizzle: (run: (sql: string) => Promise<{ rows: unknown[] }>) => Query };
		const { sqliteTable, text } = (await import(Bun.resolveSync("drizzle-orm/sqlite-core", dir))) as {
			sqliteTable: (name: string, columns: Record<string, unknown>) => unknown;
			text: (name: string) => unknown;
		};
		const sent: string[] = [];
		const db = drizzle(async (sql) => {
			sent.push(sql);
			return { rows: [] };
		});
		await db.select().from(sqliteTable('we"ird', { name: text("name") }));
		expect(sent).toEqual(['select "name" from "we""ird"']);
	});
});
