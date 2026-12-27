import {normalizeArtifactUrl} from "./artifact-output";

/** The word "artifact" or "artifacts" a task description links to an artifact URL. */
export interface ArtifactWordLink
{
	word: string;
	href: string;
}

export type TaskDescriptionSegment = string | ArtifactWordLink;

/** Upstream's `sj`: the description text before a URL ends in the word "artifact(s)". */
const ARTIFACT_WORD_BEFORE = /\b(artifacts?)\s+$/i;

/** Upstream's `Cu`: a URL runs until whitespace, `<`, `>` or `"`. */
const URL_PATTERN = /https?:\/\/[^\s<>"]+/g;

/** Upstream's `ht` (`KG`): invisible, control, bidi-override and placeholder characters. */
const INVISIBLE_CHARS = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\uFFFC]/u;

function count(text: string, char: string): number
{
	return text.split(char).length - 1;
}

/** Upstream's `Du`: drop one trailing `[.,;:!?]`, then each trailing `)` with no matching `(`. */
function trimUrl(match: string): string
{
	let url = /[.,;:!?]$/.test(match) ? match.slice(0, -1) : match;
	while (url.endsWith(")") && count(url, ")") > count(url, "(")) url = url.slice(0, -1);
	return url;
}

/**
 * Upstream's `iP`: an artifact or frame path whose id is a UUID or a 22-character base58 id,
 * optionally after a vanity prefix ending in `-`.
 */
const TASK_ARTIFACT_PATH =
	/^\/(?:code\/(?:artifact|frame)|artifact)\/(?:[A-Za-z0-9_-]*-)?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[1-9A-HJ-NP-Za-km-z]{22})$/;

/** Hosts upstream's `_0` accepts; preview.claude.ai is mapped to claude.ai. */
const TASK_ARTIFACT_HOSTS = new Set(["claude.ai", "preview.claude.ai"]);

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const MAX_UUID_VALUE = (1n << 128n) - 1n;

/** Upstream's `Re`: a 22-character base58 id must decode to at most 2^128-1. */
function base58FitsUuid(id: string): boolean
{
	let value = 0n;
	for (const char of id) value = value * 58n + BigInt(BASE58_ALPHABET.indexOf(char));
	return value <= MAX_UUID_VALUE;
}

/** The UUID or base58 id an artifact or frame path ends in, without its vanity prefix. */
function artifactPathId(pathname: string): string | undefined
{
	const id = TASK_ARTIFACT_PATH.exec(pathname)?.[1];
	return id === undefined || (id.length === 22 && !base58FitsUuid(id)) ? undefined : id;
}

/**
 * Upstream's `_0`/`KY`/`DG`: whether a URL is an https claude.ai (or preview.claude.ai) artifact
 * or frame URL with no credentials and a path matching `iP`. Query and hash are ignored.
 */
function isTaskArtifactUrl(url: string): boolean
{
	let parsed: URL;
	try
	{
		parsed = new URL(url);
	}
	catch
	{
		return false;
	}
	if (
		parsed.protocol !== "https:" ||
		!TASK_ARTIFACT_HOSTS.has(parsed.hostname) ||
		parsed.username !== "" ||
		parsed.password !== ""
	)
		return false;
	return artifactPathId(parsed.pathname) !== undefined;
}

/** Upstream's `uj`: task types whose descriptions never get artifact links. */
const PLAIN_TASK_TYPES = new Set(["local_bash"]);

/**
 * Upstream's `dj`: a task description split into text and `{word, href}` links, where the word
 * "artifact" (or "artifacts") right before an artifact URL becomes the link and the URL is dropped.
 * Undefined for `local_bash` tasks and for descriptions where no link was made.
 */
export function taskDescriptionSegments(
	description: string,
	taskType: string | null,
): TaskDescriptionSegment[] | undefined
{
	if ((taskType !== null && PLAIN_TASK_TYPES.has(taskType)) || !description.includes("://")) return undefined;
	let segments: TaskDescriptionSegment[] | undefined;
	let pending = "";
	let cursor = 0;
	for (const match of description.matchAll(URL_PATTERN))
	{
		const url = trimUrl(match[0]);
		if (!isTaskArtifactUrl(url)) continue;
		pending += description.slice(cursor, match.index);
		cursor = match.index + url.length;
		const word = ARTIFACT_WORD_BEFORE.exec(pending);
		if (word === null)
		{
			pending += url;
			continue;
		}
		segments ??= [];
		const before = pending.slice(0, word.index);
		if (before !== "") segments.push(before);
		segments.push(
			{
				word: word[1] ?? "",
				href: url,
			},
		);
		pending = "";
	}
	if (segments === undefined) return undefined;
	pending += description.slice(cursor);
	if (pending !== "") segments.push(pending);
	return segments;
}

/** Upstream's `NA`: the segments' plain text, with link words kept and URLs dropped. */
export function plainSegmentsText(segments: readonly TaskDescriptionSegment[]): string
{
	return segments.map((segment) => (typeof segment === "string" ? segment : segment.word)).join("");
}

/** Whether text holds a character upstream's `ht` refuses in a step label. */
function hasInvisibleChars(text: string): boolean
{
	return INVISIBLE_CHARS.test(text);
}

/**
 * Upstream's `Pme` guard on a lone in-group task step: the description's link segments, or
 * undefined when the description holds an invisible character. Every text segment and href is
 * a slice of the description, so checking it covers upstream's per-segment checks.
 */
export function stepDescriptionSegments(
	description: string,
	taskType: string | null,
): TaskDescriptionSegment[] | undefined
{
	return hasInvisibleChars(description) ? undefined : taskDescriptionSegments(description, taskType);
}

/**
 * An artifact URL a notice names: its href as written and the artifact's id, without a vanity
 * prefix. A slug that holds no UUID or base58 id is its own id.
 */
export interface NoticeArtifact
{
	href: string;
	id: string;
}

/** Upstream's `pe`: notice text split into plain strings and the artifact URLs between them. */
export function noticeArtifactSegments(text: string): Array<string | NoticeArtifact>
{
	const segments: Array<string | NoticeArtifact> = [];
	let cursor = 0;
	for (const match of text.matchAll(URL_PATTERN))
	{
		const href = trimUrl(match[0]);
		const artifact = normalizeArtifactUrl(href);
		if (artifact === undefined) continue;
		if (match.index > cursor) segments.push(text.slice(cursor, match.index));
		segments.push(
			{
				href,
				id: artifactPathId(new URL(artifact.url).pathname) ?? artifact.id,
			},
		);
		cursor = match.index + href.length;
	}
	if (cursor < text.length) segments.push(text.slice(cursor));
	return segments;
}
