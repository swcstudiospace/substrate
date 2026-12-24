/** Bookkeeping every insight shares: which sources were missing or cut, and the resulting state. */
import type { InsightOutput, Loaded, Row } from "./types.ts";

export class Reads {
	private readonly gaps = new Map<string, string>();

	/** The data of one source, or null when it is missing; a missing or cut source is remembered. */
	take<T>(source: string, loaded: Loaded<T>): T | null {
		if (!loaded.ok) {
			this.gaps.set(source, loaded.reason);
			return null;
		}
		if (loaded.partial !== undefined) this.gap(source, loaded.partial);
		return loaded.data;
	}

	/** Records that `source` was used only in part. */
	gap(source: string, why: string): void {
		this.gaps.set(source, why);
	}

	private reason(): string {
		return [...this.gaps].map(([source, why]) => `${source}: ${why}`).join("; ");
	}

	/** `ok`, or `partial` when any source was missing or cut. */
	done(columns: readonly string[], rows: Row[], summary: string): InsightOutput {
		return this.gaps.size === 0 ? { state: "ok", columns, rows, summary } : { state: "partial", reason: this.reason(), columns, rows, summary };
	}

	/** The answer when a source the rows are built from is missing. */
	unavailable(columns: readonly string[]): InsightOutput {
		return { state: "unavailable", reason: this.reason(), columns, rows: [], summary: "A required source is unavailable." };
	}
}

/** Maps with at most `width` calls in flight, keeping order. */
export async function mapBounded<T, R>(items: readonly T[], run: (item: T) => Promise<R>, width = 4): Promise<R[]> {
	const out: R[] = [];
	for (let start = 0; start < items.length; start += width) out.push(...(await Promise.all(items.slice(start, start + width).map(run))));
	return out;
}
