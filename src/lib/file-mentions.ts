/** Composer "@" file mentions: trigger detection and insertion, shared by the popup and its hook. */

export const FILE_MENTION_CAP = 15;
export const FILE_MENTION_DEBOUNCE_MS = 150;

/** VCS and OS junk basenames upstream drops from mention suggestions. */
export const HIDDEN_MENTION_NAMES: ReadonlySet<string> = new Set([
	".git",
	".svn",
	".hg",
	"CVS",
	".DS_Store",
	"__MACOSX",
	"Thumbs.db",
	"desktop.ini",
]);

/** Upstream's `textBetween(parentOffset - 50, parentOffset)` trigger window. */
const FILE_MENTION_TRIGGER_WINDOW = 50;

export interface FileMentionTrigger
{
	/** Index of the `@`. */
	start: number;
	/** The token typed after the `@`, up to the caret. */
	query: string;
}

/**
 * The open mention before `caret`: an `@` at the start of the text or after
 * whitespace (so never inside an email address), followed by no whitespace.
 * Like upstream, only the last {@link FILE_MENTION_TRIGGER_WINDOW} characters of
 * the caret's line are searched, and the window's start counts as a line start.
 */
export function fileMentionTrigger(text: string, caret: number): FileMentionTrigger | null
{
	const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
	const lineTail = text.slice(Math.max(lineStart, caret - FILE_MENTION_TRIGGER_WINDOW), caret);
	const match = /(?:^|\s)@(\S*)$/.exec(lineTail);
	if (match === null) return null;
	const query = match[1] ?? "";
	return {
		start: caret - query.length - 1,
		query,
	};
}

/**
 * Whether an Escape-dismissed mention still suppresses `token` (`@` plus query):
 * upstream keeps the menu closed while the token extends the dismissed one, but a
 * dismissed bare `@`, or a dismissed popup that had no rows (`exact`), only suppresses its exact token.
 */
export function isMentionSuppressed(suppressed: string | null, token: string, exact = false): boolean
{
	if (suppressed === null) return false;
	return suppressed === "@" || exact ? token === suppressed : token.startsWith(suppressed);
}

const MENTION_COLLISION_PADDING = 16;
const MENTION_ANCHOR_GAP = 4;
const MENTION_SIDE_OFFSET = 24;

/**
 * Where the "@" popup goes, as CSS `left`/`bottom` within its container. Upstream anchors a zero-size rect at
 * `{@.left, @.bottom + 4}` and opens on top with `sideOffset 24` and `collisionPadding 16`, so the popup's bottom sits
 * 20px above the glyph's bottom, left-aligned to the `@` and kept inside the viewport. All inputs are viewport pixels.
 */
export function fileMentionMenuPosition({
	at,
	editor,
	lineHeight,
	container,
	width,
	viewportWidth,
}: {
	at:
	{
		left: number;
		bottom: number;
	};
	/** The editor's scroll box: the @ glyph's bottom is clamped to [top, bottom + lineHeight], like upstream. */
	editor:
	{
		top: number;
		bottom: number;
	};
	lineHeight: number;
	container:
	{
		left: number;
		bottom: number;
	};
	width: number;
	viewportWidth: number;
}):
{
	left: number;
	bottom: number;
}
{
	const shown = Math.min(width, viewportWidth - 2 * MENTION_COLLISION_PADDING);
	const left = Math.max(
		MENTION_COLLISION_PADDING,
		Math.min(at.left, viewportWidth - MENTION_COLLISION_PADDING - shown),
	);
	const anchorBottom = Math.min(Math.max(at.bottom, editor.top), editor.bottom + lineHeight);
	const popupBottom = anchorBottom + MENTION_ANCHOR_GAP - MENTION_SIDE_OFFSET;
	return {
		left: left - container.left,
		bottom: container.bottom - popupBottom,
	};
}

/** Upstream's quoting test: whitespace, an `agent-` or `[` start, or an end that isn't a letter, digit or `_`. */
const QUOTED_MENTION_PATH = /\s|^agent-|^\[|[^A-Za-z0-9_]$/;
const DRIVE_LETTER = /^[A-Za-z]:(?=[\\/])/;

/** Characters that would end or break the mention: `"`, `#`, a no-break space, or an `@` that starts another one. */
const BROKEN_MENTION_PATH = /["#\u00a0]|[\s\u3001\u3002\uff01\uff1f]@|@\[/;
/** An empty, `.` or `..` last segment. */
const DOT_SEGMENT_END = /(?:^|\/)\.{0,2}$/;

/** A path without a folder's trailing slash. */
function withoutTrailingSlash(path: string): string
{
	return path.replace(/\/$/, "");
}

/** Whether a path (a folder's ends in `/`) can be written as a mention; upstream offers no attach row for the rest. */
export function canMentionPath(path: string): boolean
{
	const bare = withoutTrailingSlash(path);
	return (
		!BROKEN_MENTION_PATH.test(bare) &&
		!DOT_SEGMENT_END.test(bare) &&
		path === path.trim() &&
		bare === bare.trim() &&
		!path.endsWith(" (agent)")
	);
}

/** `@path`, quoted as `@"path"` when upstream quotes it. A folder's trailing slash alone never forces quotes. */
function mentionToken(path: string): string
{
	const bare = withoutTrailingSlash(path);
	const quoted = QUOTED_MENTION_PATH.test(bare) || bare.replace(DRIVE_LETTER, "").includes(":");
	return quoted ? `@"${path}"` : `@${path}`;
}

/**
 * Adds a mention of `path` (a folder's ends in `/`) and a trailing space at the end of a draft, as upstream's
 * "Attach as context" does. `start` and `end` bound the token without that space.
 */
export function appendFileMention(
	text: string,
	path: string,
):
{
	text: string;
	start: number;
	end: number;
}
{
	const before = text === "" || /\s$/.test(text) ? text : `${text} `;
	const token = mentionToken(path);
	return {
		text: `${before}${token} `,
		start: before.length,
		end: before.length + token.length,
	};
}

/** Replaces the mention token with `@<path> ` (a folder's `path` ends in `/`) and returns the caret after it. */
export function insertFileMention(
	text: string,
	trigger: FileMentionTrigger,
	caret: number,
	path: string,
):
{
	text: string;
	caret: number;
}
{
	const inserted = `${mentionToken(path)} `;
	return {
		text: text.slice(0, trigger.start) + inserted + text.slice(caret),
		caret: trigger.start + inserted.length,
	};
}
