/**
 * Markdown chunking for the document index (ADR 0029). Pure: the same body always gives the same chunks, so an unchanged page
 * is never re-embedded and a chunk id is stable.
 *
 * A page is read as blocks (a paragraph, a list, a fenced code block, the front matter), each under the trail of ATX headings
 * above it. Consecutive blocks under one trail are packed into one chunk up to {@link CHUNK_TARGET_CHARS}; a single block
 * longer than {@link CHUNK_MAX_CHARS} is split at line ends, and a single line longer than that is cut.
 */

/** Replacement for text Postgres cannot hold: a NUL or an unpaired surrogate. */
export const JSONB_UNSAFE_REPLACEMENT = "\uFFFD";

/**
 * Make text safe for the chunk writer's `JSON.stringify(rows)::text::jsonb` cast (SUBSTRATE-350):
 * Postgres jsonb refuses a `\u0000` escape and unpaired surrogates with "unsupported Unicode escape
 * sequence", which failed whole pages of the planning refresh. NULs and unpaired surrogates become
 * U+FFFD; paired surrogates and every other character pass through unchanged.
 */
export function sanitizeIndexText(text: string): string {
	let out = "";
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code === 0) {
			out += JSONB_UNSAFE_REPLACEMENT;
		} else if (code >= 0xd800 && code <= 0xdbff) {
			const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
			if (next >= 0xdc00 && next <= 0xdfff) {
				out += text.slice(i, i + 2);
				i += 1;
			} else {
				out += JSONB_UNSAFE_REPLACEMENT;
			}
		} else if (code >= 0xdc00 && code <= 0xdfff) {
			out += JSONB_UNSAFE_REPLACEMENT;
		} else {
			out += text.charAt(i);
		}
	}
	return out;
}

/** The size a chunk is packed up to: about 300 tokens, inside the embedding model's 512 with its heading trail. */
export const CHUNK_TARGET_CHARS = 1200;
/** No chunk is longer than this. */
export const CHUNK_MAX_CHARS = 1500;
/** The most chunks one page may produce; a page over it is refused whole, never silently cut short. */
export const MAX_CHUNKS_PER_DOCUMENT = 2000;
/** Heading trails are cut to this many characters. */
export const HEADING_PATH_MAX_CHARS = 200;

export interface MarkdownChunk {
	/** The headings above the chunk, outermost first, joined with ` > `; empty above the first heading. */
	headingPath: string;
	content: string;
}

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The fence a line opens. A backtick in the rest of a backtick line makes it inline code, which opens nothing. */
function fenceOpened(line: string): string | undefined {
	const found = FENCE.exec(line);
	const run = found?.[1];
	if (found === null || run === undefined) return undefined;
	return run.startsWith("`") && line.slice(found[0].length).includes("`") ? undefined : run;
}

interface Block {
	headingPath: string;
	text: string;
}

function blocksOf(body: string): Block[] {
	const lines = body.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
	const blocks: Block[] = [];
	const trail: { level: number; title: string }[] = [];
	let current: string[] = [];
	let at = 0;
	const headingPath = (): string => {
		const joined = trail.map((entry) => entry.title).join(" > ");
		return joined.length <= HEADING_PATH_MAX_CHARS ? joined : joined.slice(0, safeCut(joined, HEADING_PATH_MAX_CHARS));
	};
	// A heading (and any sub-heading straight under it) waits for the text it introduces rather than becoming a chunk alone.
	const onlyHeadings = (): boolean => current.length > 0 && current.every((line) => line === "" || HEADING.test(line));
	const flush = (): void => {
		const text = current.join("\n").trim();
		current = [];
		if (text !== "") blocks.push({ headingPath: headingPath(), text });
	};
	// Front matter is one block: its `#` comments are not headings.
	if (lines[0] === "---") {
		const end = lines.findIndex((line, at) => at > 0 && (line === "---" || line === "..."));
		if (end > 0) {
			current = lines.slice(0, end + 1);
			flush();
			at = end + 1;
		}
	}
	let fence: string | null = null;
	for (; at < lines.length; at += 1) {
		const line = lines[at] as string;
		if (fence !== null) {
			current.push(line);
			const close = FENCE.exec(line)?.[1];
			if (close !== undefined && close[0] === fence[0] && close.length >= fence.length && line.trim() === close) {
				fence = null;
				flush();
			}
			continue;
		}
		const open = fenceOpened(line);
		if (open !== undefined) {
			flush();
			fence = open;
			current.push(line);
			continue;
		}
		const heading = HEADING.exec(line);
		if (heading !== null) {
			if (!onlyHeadings()) flush();
			const level = (heading[1] as string).length;
			while (trail.length > 0 && (trail[trail.length - 1] as { level: number }).level >= level) trail.pop();
			const title = (heading[2] as string).trim();
			if (title !== "") trail.push({ level, title });
			// The heading line opens its section's first block, so a search for its words finds the text under it.
			current.push(line);
			continue;
		}
		if (line.trim() === "") {
			if (onlyHeadings()) {
				if (current.at(-1) !== "") current.push("");
				continue;
			}
			flush();
			continue;
		}
		current.push(line);
	}
	flush();
	return blocks;
}

/** A cut that does not split a surrogate pair. */
function safeCut(text: string, length: number): number {
	if (length <= 1) return 1;
	const code = text.charCodeAt(length - 1);
	return code >= 0xd800 && code <= 0xdbff ? length - 1 : length;
}

/** A block over the limit, split at line ends; a line over the limit is cut. */
function splitLong(text: string): string[] {
	if (text.length <= CHUNK_MAX_CHARS) return [text];
	const parts: string[] = [];
	let current = "";
	for (let line of text.split("\n")) {
		if (current !== "" && current.length + 1 + line.length > CHUNK_TARGET_CHARS) {
			parts.push(current);
			current = "";
		}
		while (line.length > CHUNK_MAX_CHARS) {
			const cut = safeCut(line, CHUNK_TARGET_CHARS);
			parts.push(line.slice(0, cut));
			line = line.slice(cut);
		}
		current = current === "" ? line : `${current}\n${line}`;
	}
	if (current.trim() !== "") parts.push(current);
	return parts.filter((part) => part.trim() !== "");
}

export function chunkMarkdown(body: string): MarkdownChunk[] {
	const chunks: MarkdownChunk[] = [];
	let held: MarkdownChunk | null = null;
	const push = (): void => {
		if (held !== null) chunks.push(held);
		held = null;
	};
	for (const block of blocksOf(body)) {
		for (const part of splitLong(block.text)) {
			if (held !== null && held.headingPath === block.headingPath && held.content.length + 2 + part.length <= CHUNK_TARGET_CHARS) {
				held.content = `${held.content}\n\n${part}`;
				continue;
			}
			push();
			held = { headingPath: block.headingPath, content: part };
		}
	}
	push();
	return chunks;
}
