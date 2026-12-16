import { describe, expect, test } from "bun:test";
import { PlaneBreaker, PlaneConfigError, bounded, parsePlaneMode, parsePlaneUrl } from "./plane-kit.ts";

describe("parsePlaneMode", () => {
	test("unset and blank are off", () => {
		expect(parsePlaneMode("SUBSTRATE_X", undefined)).toBe("off");
		expect(parsePlaneMode("SUBSTRATE_X", "  ")).toBe("off");
	});
	test("is case and space insensitive", () => {
		expect(parsePlaneMode("SUBSTRATE_X", " Shadow ")).toBe("shadow");
	});
	test("anything else throws naming the flag", () => {
		expect(() => parsePlaneMode("SUBSTRATE_X", "on")).toThrow(PlaneConfigError);
		expect(() => parsePlaneMode("SUBSTRATE_X", "on")).toThrow("SUBSTRATE_X");
	});
});

describe("parsePlaneUrl", () => {
	test("accepts https and loopback http", () => {
		expect(parsePlaneUrl("F", "https://qdrant.example:6333/")).toBe("https://qdrant.example:6333");
		expect(parsePlaneUrl("F", "http://127.0.0.1:6333")).toBe("http://127.0.0.1:6333");
		expect(parsePlaneUrl("F", "http://localhost:8123")).toBe("http://localhost:8123");
		expect(parsePlaneUrl("F", "http://[::1]:8123")).toBe("http://[::1]:8123");
	});
	test("refuses plaintext to a non-loopback host and junk", () => {
		expect(() => parsePlaneUrl("F", "http://qdrant.example:6333")).toThrow(PlaneConfigError);
		expect(() => parsePlaneUrl("F", "not a url")).toThrow(PlaneConfigError);
		expect(() => parsePlaneUrl("F", undefined)).toThrow(PlaneConfigError);
	});
});

describe("bounded", () => {
	test("settles a hang as a timeout and a rejection as an error", async () => {
		expect(await bounded(() => new Promise<never>(() => {}), 10)).toEqual({ ok: false, reason: "timeout" });
		expect(await bounded(() => Promise.reject(new Error("x")), 10)).toEqual({ ok: false, reason: "error" });
		expect(await bounded(async () => 7, 10)).toEqual({ ok: true, value: 7 });
	});
});

describe("PlaneBreaker", () => {
	test("opens after the threshold, then lets exactly one probe through after openMs", () => {
		let t = 0;
		const b = new PlaneBreaker({ failureThreshold: 2, openMs: 100 }, () => t);
		b.onFailure();
		expect(b.state()).toBe("closed");
		b.onFailure();
		expect(b.state()).toBe("open");
		expect(b.allow()).toBe(false);
		t = 100;
		expect(b.state()).toBe("half-open");
		expect(b.allow()).toBe(true);
		expect(b.allow()).toBe(false);
		b.onSuccess();
		expect(b.state()).toBe("closed");
	});
});
