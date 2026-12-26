/**
 * Transcript file refs, as on claude.ai/code: inline code whose text names an
 * existing file (optionally `:line` or `:line-end`) becomes a clickable ref
 * that opens the file in the Files pane. Pattern matching only proposes
 * candidates; a ref links only once the server has confirmed the file exists.
 */

import {KNOWN_CODE_EXTENSIONS} from "./code-language";
import {findSecrets} from "./secret-mask";
import {splitUrlTail} from "./url-trim";

/** Why a ref renders as blocked code instead of a link, as upstream's `ir()` reasons. */
export type FileRefBlock = "outside_roots" | "missing";

/** Marks upstream's cds disabled-reason wrapper around a blocked file ref. */
export const DISABLED_REASON_WRAPPER_ATTR = "data-cds-disabled-reason-wrapper";

/** Marks the wrapper's hidden child that holds the reason (upstream `data-cds-disabled-reason`). */
export const DISABLED_REASON_ATTR = "data-cds-disabled-reason";

/** Upstream's `ir()` reason copy for each block. */
export const FILE_REF_BLOCK_REASONS =
{
	outside_roots: "This file is outside this session’s folders, so it can’t be opened here.",
	missing: "Couldn’t find this file, so it can’t be opened. You can ask Claude to create it or check the path.",
} as const satisfies Record<FileRefBlock, string>;

/** A stable id for a reason element: the same path and block always share one, and they say the same thing. */
export function fileRefReasonId(path: string, block: FileRefBlock): string
{
	let hash = 5381;
	for (const char of `${block}\0${path}`) hash = (Math.imul(hash, 33) ^ (char.codePointAt(0) ?? 0)) >>> 0;
	return `file-ref-reason-${hash.toString(36)}`;
}

export interface FileRef
{
	/** Absolute path of the confirmed file, or of the blocked path. */
	path: string;
	line?: number;
	endLine?: number;
	/** Set when the ref can't be opened; it renders as blocked code with the reason. */
	block?: FileRefBlock;
}

export interface ParsedFileRefText
{
	/** The path as written, without a leading `./` or a line suffix. */
	target: string;
	line?: number;
	endLine?: number;
}

/**
 * Upstream's file-ref grammar (claude.ai/code `B` in c4aef5f87): at least one
 * `/`, a last segment with an extension, and an optional `:line`, `:line-end`
 * or `:line:col` suffix (the column is dropped); a file directly under `/` is not a ref.
 */
const NAME_CHARACTERS = String.raw`\p{L}\p{N}\p{M}_`;
const FILE_REF_PATTERN = new RegExp(
	String.raw`^([${NAME_CHARACTERS}.()[\]-]*(?:/[${NAME_CHARACTERS}.()[\]-]+)*/[${NAME_CHARACTERS}()[\]-]*\.\w[\w.-]*)(?::(\d+)(?:-(\d+)|:\d+)?)?$`,
	"u",
);
const MAX_PATH_LENGTH = 1024;

/** Upstream's line-range rule `H`: equal ends collapse, reversed ranges swap. */
function lineRange(
	start: string | undefined,
	end: string | undefined,
):
{
	line?: number;
	endLine?: number;
}
{
	if (start === undefined) return {};
	const line = Number(start);
	if (end === undefined)
		return {
			line,
		};
	const endLine = Number(end);
	if (endLine === line)
		return {
			line,
		};
	return endLine < line
		?
			{
				line: endLine,
				endLine: line,
			}
		:
			{
				line,
				endLine,
			};
}

/** The file-ref grammar match, ignoring secrets; null for a file directly under `/` (upstream's `W`). */
function matchFileRefShape(text: string): RegExpExecArray | null
{
	if (text.length > MAX_PATH_LENGTH) return null;
	const match = FILE_REF_PATTERN.exec(text);
	if (match === null || /^\/[^/]+$/.test(match[1] ?? "")) return null;
	return match;
}

/** Whether inline-code text is path-shaped, secrets or not; upstream draws a path holding a secret as plain masked code. */
export function isFileRefShaped(text: string): boolean
{
	return matchFileRefShape(text) !== null;
}

/**
 * Split inline-code text into a path and an optional line range, or null when
 * the text doesn't match upstream's file-ref grammar. Like upstream
 * (c19e90103 `Ke(path).length>0`), a path holding a secret is never a ref.
 */
export function parseFileRefText(text: string): ParsedFileRefText | null
{
	if (findSecrets(text).length > 0) return null;
	const match = matchFileRefShape(text);
	if (match === null) return null;
	let target = match[1] ?? "";
	while (target.startsWith("./")) target = target.slice(2);
	return {
		target,
		...lineRange(match[2], match[3]),
	};
}

/** How a text is split into a path and line range: {@link parseFileRefText}, or {@link parseMentionPath} for a mention. */
export type FileRefParser = (text: string) => ParsedFileRefText | null;

/** The characters a quoted mention's path may hold beyond the file-ref grammar; upstream reads each as `_` to check its shape. */
const QUOTED_PATH_CHARACTERS = /[ \u2013\u2014,'\u2019&+!]/g;

/** {@link parseFileRefText} for the path of an `@"path"` mention, whose spaces and punctuation stay in the target. */
export function parseMentionPath(path: string): ParsedFileRefText | null
{
	if (findSecrets(path).length > 0) return null;
	const parsed = parseFileRefText(path.replace(QUOTED_PATH_CHARACTERS, "_"));
	if (parsed === null) return null;
	return {
		...parsed,
		target: path.replace(/^(?:\.\/)+/, "").slice(0, parsed.target.length),
	};
}

/** Join and normalize `.`/`..` segments; null if `..` climbs above the root. */
export function joinPath(base: string, relativePath: string): string | null
{
	const segments: string[] = [];
	for (const segment of `${base}/${relativePath}`.split("/"))
	{
		if (segment === "" || segment === ".") continue;
		if (segment === "..")
		{
			if (segments.pop() === undefined) return null;
			continue;
		}
		segments.push(segment);
	}
	return `/${segments.join("/")}`;
}

/** The absolute folder an `@folder/` mention names, without its trailing `/`; null for a relative one with no cwd. */
export function folderMentionPath(target: string, cwd: string | undefined): string | null
{
	if (target.startsWith("/")) return joinPath("/", target);
	return cwd === undefined ? null : joinPath(cwd, target);
}

/**
 * The absolute paths `target` could name, most specific first: the path
 * itself when absolute, otherwise relative to the working directory, then any
 * session path ending in it.
 */
function candidatePaths(target: string, sessionPaths: readonly string[], cwd: string | undefined): string[]
{
	if (target.startsWith("/"))
	{
		const normalized = joinPath("/", target);
		return normalized === null ? [] : [normalized];
	}
	const candidates: string[] = [];
	if (cwd !== undefined)
	{
		const joined = joinPath(cwd, target);
		if (joined !== null) candidates.push(joined);
	}
	if (!target.split("/").includes(".."))
	{
		const suffix = `/${target}`;
		for (const path of sessionPaths)
		{
			if (path.endsWith(suffix) && !candidates.includes(path)) candidates.push(path);
		}
	}
	return candidates;
}

/** Every absolute path the server should stat to resolve these inline codes. */
export function fileRefStatCandidates(
	inlineCodes: Iterable<string>,
	sessionPaths: readonly string[],
	cwd: string | undefined,
	parse: FileRefParser = parseFileRefText,
): string[]
{
	const seen = new Set<string>();
	for (const text of inlineCodes)
	{
		const parsed = parse(text);
		if (parsed === null) continue;
		for (const path of candidatePaths(parsed.target, sessionPaths, cwd)) seen.add(path);
	}
	return [...seen];
}

function resolveTarget(
	target: string,
	known: readonly string[],
	knownSet: ReadonlySet<string>,
	cwd: string | undefined,
): string | null
{
	// Suffix candidates come from `known` itself, so only the first needs a check.
	const candidates = candidatePaths(target, known, cwd);
	const [first, ...rest] = candidates;
	const anchored = target.startsWith("/") || cwd !== undefined;
	if (anchored && first !== undefined && knownSet.has(first)) return first;
	if (target.startsWith("/")) return null;
	const suffixMatches = anchored ? rest : candidates;
	return suffixMatches.length === 1 ? (suffixMatches[0] ?? null) : null;
}

function refFor(parsed: ParsedFileRefText, path: string): FileRef
{
	const ref: FileRef =
	{
		path,
	};
	if (parsed.line !== undefined) ref.line = parsed.line;
	if (parsed.endLine !== undefined) ref.endLine = parsed.endLine;
	return ref;
}

/**
 * Map each inline-code text that names a known, existing file to its ref.
 * `knownPaths` must hold only paths confirmed to exist; a relative path
 * resolves against `cwd` first, then against a unique known path ending in it.
 * A text that names no existing file but resolves the same way among
 * `outsidePaths` (paths confirmed outside the allowed roots) gets a ref
 * blocked as `outside_roots`. A text that resolves to neither but does among
 * `missingPaths` (inside the roots, not found) links optimistically, as
 * upstream does; the click rechecks it.
 */
export function resolveFileRefs(
	inlineCodes: Iterable<string>,
	knownPaths: Iterable<string>,
	cwd: string | undefined,
	outsidePaths: Iterable<string> = [],
	missingPaths: Iterable<string> = [],
	parse: FileRefParser = parseFileRefText,
): Map<string, FileRef>
{
	const known = [...knownPaths];
	const knownSet = new Set(known);
	const outside = [...outsidePaths];
	const outsideSet = new Set(outside);
	const missing = [...missingPaths];
	const missingSet = new Set(missing);
	const refs = new Map<string, FileRef>();
	for (const text of inlineCodes)
	{
		if (refs.has(text)) continue;
		const parsed = parse(text);
		if (parsed === null) continue;
		const path = resolveTarget(parsed.target, known, knownSet, cwd);
		if (path !== null)
		{
			refs.set(text, refFor(parsed, path));
			continue;
		}
		const blocked = outside.length === 0 ? null : resolveTarget(parsed.target, outside, outsideSet, cwd);
		if (blocked !== null)
		{
			refs.set(
				text,
				{
					...refFor(parsed, blocked),
					block: "outside_roots",
				},
			);
			continue;
		}
		const optimistic = missing.length === 0 ? null : resolveTarget(parsed.target, missing, missingSet, cwd);
		if (optimistic !== null) refs.set(text, refFor(parsed, optimistic));
	}
	return refs;
}

/** An `@path` or `@"path"` mention in a user's own text (upstream `fe` in c8a6d9da5). */
export interface UserFileMention
{
	/** Where the `@` sits in the text. */
	index: number;
	/** The mention as written, `@` and any quotes included, an unquoted one's trailing punctuation dropped. */
	text: string;
	/** The path it names, `/`-separated, without a leading `./` or a folder's trailing `/`. */
	target: string;
	folder: boolean;
}

/** Upstream `Ne`: an `@` at the start or after whitespace, then a quoted path or a run without whitespace or backticks. */
const USER_MENTION = /(?<=^|\s)@(?:"([^"`\n]+)"|([^\s`]+))/g;
/** Upstream `oe`: the punctuation a mention never ends in. */
const MENTION_TRAILING_PUNCTUATION = /[.,;:!?'"\u3001\u3002\uFF0C\uFF1B\uFF1A\uFF01\uFF1F\u2026]+$/;
/** Upstream `se`: a file mention's last segment must carry an extension. */
const MENTION_EXTENSION = /\.[a-z][^/]*$/i;
/** Upstream `E` ranges: a mention inside a markdown link is left alone. */
const MENTION_MARKDOWN_LINK = /\[[^\]\n]*\]\([^)\n]*\)/g;
const MAX_USER_MENTIONS = 256;
/** A stand-in file name that lets the file grammar check a folder's path. */
const FOLDER_PROBE = "a.a";

function mentionTarget(
	path: string,
	parse: FileRefParser,
):
{
	target: string;
	folder: boolean;
} | null
{
	if (path.endsWith("/"))
	{
		if (!/[^./]/.test(path)) return null;
		const parsed = parse(`${path}${FOLDER_PROBE}`);
		if (parsed?.line !== undefined) return null;
		return parsed === null
			? null
			:
				{
					target: parsed.target.slice(0, -FOLDER_PROBE.length - 1),
					folder: true,
				};
	}
	const bare = !path.includes("/");
	const parsed = parse(bare ? `./${path}` : path);
	if (parsed === null || !MENTION_EXTENSION.test(parsed.target)) return null;
	if (
		bare &&
		!path.startsWith(".") &&
		!KNOWN_CODE_EXTENSIONS.has(path.slice(path.lastIndexOf(".") + 1).toLowerCase())
	)
		return null;
	return {
		target: parsed.target,
		folder: false,
	};
}

/**
 * The `@path` file and folder mentions in a run of user text, as upstream's `fe`
 * finds them: whitespace-led, outside markdown links, trimmed of unbalanced `)`
 * and trailing punctuation unless quoted, a bare name only with a known code extension, at most 256.
 * Callers pass only text outside code spans.
 */
export function findUserFileMentions(text: string): UserFileMention[]
{
	if (!text.includes("@")) return [];
	const links = text.includes("](")
		? [...text.matchAll(MENTION_MARKDOWN_LINK)].map(
				(match) => [match.index, match.index + match[0].length] as const,
			)
		: [];
	const mentions: UserFileMention[] = [];
	let found = 0;
	for (const match of text.matchAll(USER_MENTION))
	{
		if (match[0].length > MAX_PATH_LENGTH + 1) continue;
		if (links.some(([start, end]) => match.index >= start && match.index < end)) continue;
		const quoted = match[1];
		const path = quoted ?? splitUrlTail(match[2] ?? "")[0].replace(MENTION_TRAILING_PUNCTUATION, "");
		const resolved = mentionTarget(
			path.replaceAll("\\", "/"),
			quoted === undefined ? parseFileRefText : parseMentionPath,
		);
		if (resolved === null) continue;
		if (++found > MAX_USER_MENTIONS) break;
		mentions.push(
			{
				index: match.index,
				text: quoted === undefined ? `@${path}` : match[0],
				...resolved,
			},
		);
	}
	return mentions;
}
