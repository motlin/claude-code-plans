import type {HighlighterCore} from "@shikijs/core";
import MarkdownIt from "markdown-it";
import type StateCore from "markdown-it/lib/rules_core/state_core.mjs";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";
import type Token from "markdown-it/lib/token.mjs";
import taskLists from "markdown-it-task-lists";
import footnote from "markdown-it-footnote";
import {requestLanguage, themeOrRequest} from "../hooks/use-shiki";
import {type CodeThemePair, DEFAULT_CODE_THEMES} from "./code-themes";
import
{
	DISABLED_REASON_ATTR,
	DISABLED_REASON_WRAPPER_ATTR,
	FILE_REF_BLOCK_REASONS,
	type FileRef,
	type FileRefBlock,
	fileRefReasonId,
	isFileRefShaped,
	parseFileRefText,
} from "./file-refs";
import {normalizeArtifactUrl} from "./artifact-output";
import {COPY_UNWRAP_ATTR} from "./copy-unwrap";
import {emojiTableLoaded, needsEmojiTable, replaceShortcodes, warmEmoji} from "./emoji-search";
import {ARTIFACT_ICON_SVG, COPY_ICON_SVG, EYE_ICON_SVG, PR_ICON_SVG} from "./icon-paths";
import
{
	type SecretMatch,
	findSecrets,
	maskSecretValue,
	maskSecrets,
	secretLabel,
	secretToggleLabel,
	urlHidesSecret,
} from "./secret-mask";
import {mdFileHref, resolveRelativeMdHref} from "./md-links";
import {afterBreak, afterOpaque, newQuoteState, smartenQuotes} from "./smart-quotes";
import {SHIKI_TOKENIZE_OPTIONS} from "./shiki-tokenize-options";
import {defined} from "./defined";
import {isMermaidFence} from "./mermaid-gate";
import {CHIP_PROSE, CHIP_WORDS} from "../components/session-link-chip-classes";
import {BLOCKED_WRAPPER_CLASS} from "../components/user-code-classes";
import {isSessionLinkText, renderChipTitleHtml, SESSION_CHIP_STATE_LABELS} from "./session-chip-label";
import {MSG_BLOCK_SHAPE} from "./msg-block-shape";
import {parseSessionLinkHref, sessionChipModel, type SessionLinkTarget} from "./session-link-href";

interface MarkdownRenderOptions
{
	typographer?: boolean;
	/**
	 * Route prefix that sibling `.md` files are addressed under, e.g.
	 * `/memory/<project>`. Supplying it turns relative `.md` links and
	 * `[[wiki-style]]` cross references inside the body into in-app links.
	 */
	mdLinkBase?: string;
	/**
	 * Inline code whose text is a key renders as a clickable file ref instead of
	 * a code chip; see {@link FILE_REF_ATTR}.
	 */
	fileRefs?: ReadonlyMap<string, FileRef>;
	/**
	 * Titles from the artifacts index keyed by artifact id; a claude.ai artifact
	 * link whose id is here is labelled with the indexed title.
	 */
	artifactTitles?: ReadonlyMap<string, string>;
	/**
	 * Indexed sessions keyed by the id a link names (a claude.ai `session_…` id or a local UUID); a link to one
	 * renders as an in-app session chip titled with the session. See {@link SESSION_CHIP_ATTR}.
	 */
	sessionLinks?: ReadonlyMap<string, SessionLinkTarget>;
	/** The session the prose belongs to, whose own chips are marked `aria-current`. */
	currentSessionId?: string;
	/** Settings ▸ Code appearance themes for fenced code; defaults when omitted. */
	codeThemes?: CodeThemePair;
	/** Curl prose quotes as upstream does for assistant text, leaving code and URLs straight. */
	smartQuotes?: boolean;
	/** Underline zoned clock times ("19:24 UTC") with the reader's local time, as upstream's assistant text does. */
	zonedTimes?: boolean;
	/** Draw `:rocket:` in prose as its emoji, as upstream does everywhere but in a rendered file. */
	shortcodes?: boolean;
	/** Upstream `headingsUnder`: headings keep their tag but announce as levels below this one; see `headingsUnder`. */
	headingsUnder?: number;
	/**
	 * Upstream's Prose `headingSize: "sm"` under `headingsUnder` (a generic tool body, live 2026-12-19): each
	 * heading's tag steps down one level (`#` draws as an h2) while it keeps the level `headingsUnder` announces.
	 */
	headingSize?: "sm";
	/**
	 * Upstream's "diagram" markdown context (assistant transcript text): each mermaid fence is wrapped in a
	 * `data-mermaid-fence` placeholder the article mounts a diagram into; see {@link MERMAID_FENCE_ATTR}.
	 */
	diagrams?: boolean;
}

/**
 * Per-render state; the MarkdownIt instances themselves are cached and shared. A class, so rules can narrow
 * markdown-it's untyped `env` with `instanceof`.
 */
class MarkdownEnv
{
	readonly mdLinkBase: string | undefined;
	readonly fileRefs: ReadonlyMap<string, FileRef> | undefined;
	readonly artifactTitles: ReadonlyMap<string, string> | undefined;
	readonly sessionLinks: ReadonlyMap<string, SessionLinkTarget> | undefined;
	readonly currentSessionId: string | undefined;
	readonly smartQuotes: boolean;
	readonly zonedTimes: boolean;
	readonly shortcodes: boolean;
	readonly headingsUnder: number | undefined;
	readonly headingSize: "sm" | undefined;
	readonly diagrams: boolean;
	/** Mermaid fences marked so far in this render; the next one's index. */
	mermaidFences = 0;

	constructor(options?: MarkdownRenderOptions)
	{
		this.mdLinkBase = options?.mdLinkBase;
		this.fileRefs = options?.fileRefs;
		this.artifactTitles = options?.artifactTitles;
		this.sessionLinks = options?.sessionLinks;
		this.currentSessionId = options?.currentSessionId;
		this.smartQuotes = options?.smartQuotes === true;
		this.zonedTimes = options?.zonedTimes === true;
		this.shortcodes = options?.shortcodes === true;
		this.headingsUnder = options?.headingsUnder;
		this.headingSize = options?.headingSize;
		this.diagrams = options?.diagrams === true;
	}
}

function toEnv(options?: MarkdownRenderOptions): MarkdownEnv
{
	return new MarkdownEnv(options);
}

/** The render's `MarkdownEnv`, or undefined for an env some other caller passed. */
function envOf(env: unknown): MarkdownEnv | undefined
{
	return env instanceof MarkdownEnv ? env : undefined;
}

/** Marks a transcript file ref; its `data-file-*` attributes carry the target. */
export const FILE_REF_ATTR = "data-file-ref";

function fileRefHtml(text: string, ref: FileRef, escape: (value: string) => string): string
{
	if (ref.block !== undefined)
	{
		const [open, close] = blockedFileRefWrapper(ref.path, ref.block, escape);
		return `${open}<code data-inline-code="" data-file-ref-blocked="">${escape(text)}</code>${close}`;
	}
	return `${fileRefButtonOpen(ref, escape)}<span data-inline-code="">${escape(text)}</span></span>`;
}

function fileRefButtonOpen(ref: FileRef, escape: (value: string) => string): string
{
	const attrs = [
		`role="button"`,
		`tabindex="0"`,
		`class="prose-link"`,
		`${FILE_REF_ATTR}=""`,
		`data-testid="file-ref-link"`,
		`data-file-path="${escape(ref.path)}"`,
		...(ref.line === undefined ? [] : [`data-file-line="${ref.line}"`]),
		...(ref.endLine === undefined ? [] : [`data-file-end-line="${ref.endLine}"`]),
	];
	return `<span ${attrs.join(" ")}>`;
}

/**
 * Upstream's `Br`: the opening and closing HTML of the focusable disabled-reason
 * wrapper around a blocked ref's content, with the reason hidden for `aria-describedby`.
 * A missing ref also carries upstream's hidden focus-slot span, which hands focus to
 * the wrapper when it replaces a focused link.
 */
function blockedFileRefWrapper(
	path: string,
	block: FileRefBlock,
	escape: (value: string) => string,
): [open: string, close: string]
{
	const id = fileRefReasonId(path, block);
	return [
		`<span tabindex="0" ${DISABLED_REASON_WRAPPER_ATTR}="" aria-describedby="${id}" class="${escape(BLOCKED_WRAPPER_CLASS)}">`,
		`${block === "missing" ? "<span hidden></span>" : ""}<span id="${id}" hidden ${DISABLED_REASON_ATTR}="">${escape(FILE_REF_BLOCK_REASONS[block])}</span></span>`,
	];
}

/**
 * The file-ref key a markdown link's href names: the decoded path without its
 * `#fragment`, or null for a link that leaves the app (any URL scheme) or
 * targets a fragment of this page.
 */
function fileRefLinkKey(href: string): string | null
{
	if (href === "" || href.startsWith("#") || /^[a-z][a-z\d+.-]*:/i.test(href)) return null;
	const hash = href.indexOf("#");
	const path = hash === -1 ? href : href.slice(0, hash);
	try
	{
		return decodeURIComponent(path);
	}
	catch
	{
		return path;
	}
}

/** Read the ref a {@link FILE_REF_ATTR} element carries. */
export function fileRefFromElement(element: Element): FileRef | null
{
	const path = element.getAttribute("data-file-path");
	if (path === null) return null;
	const ref: FileRef =
	{
		path,
	};
	const line = element.getAttribute("data-file-line");
	const endLine = element.getAttribute("data-file-end-line");
	if (line !== null) ref.line = Number(line);
	if (endLine !== null) ref.endLine = Number(endLine);
	return ref;
}

type MarkdownVariant = "default" | "typographer";

const plainInstances: Record<MarkdownVariant, MarkdownIt | null> =
{
	default: null,
	typographer: null,
};
/** Highlighted instances keyed by variant and the code theme pair they render with. */
const highlightedInstances = new Map<string, MarkdownIt>();
const boundHighlighters = new Map<string, HighlighterCore>();

function getMarkdownVariant(options?: MarkdownRenderOptions): MarkdownVariant
{
	return options?.typographer ? "typographer" : "default";
}

/**
 * Marks a mermaid fence's placeholder in the diagram context; its value is the fence's index in the render
 * and {@link MERMAID_SOURCE_ATTR} holds the source. The placeholder wraps the ordinary code block.
 */
export const MERMAID_FENCE_ATTR = "data-mermaid-fence";
/** The mermaid source a {@link MERMAID_FENCE_ATTR} placeholder draws, without the fence's trailing newline. */
export const MERMAID_SOURCE_ATTR = "data-mermaid-source";

/** Marks the wrapper `<div>` a fenced code block and its copy button share. */
export const CODEBLOCK_CLASS = "markdown-codeblock";
/** Marks the full-height rail the sticky control strip rides in. */
const CODEBLOCK_COPY_RAIL_CLASS = "markdown-code-copy-rail";
/** Marks the sticky control strip holding the copy button. */
const CODEBLOCK_COPY_CLASS = "markdown-code-copy";
/** Marks the copy button itself, so one delegated listener can find it. */
export const CODEBLOCK_COPY_ATTR = "data-copy-code";
/**
 * The fence's text on its wrapper, without the trailing newline (masked while it holds hidden secrets): what the
 * copy button and the transcript menu's "Copy code block" copy, as upstream's `data-code-text` card.
 */
export const CODEBLOCK_TEXT_ATTR = "data-code-text";

/** A fence's content without the newline markdown-it keeps after its last line. */
function withoutFinalNewline(text: string): string
{
	return text.endsWith("\n") ? text.slice(0, -1) : text;
}

/**
 * Marks a code card whose text is one line, wrapped or not, so its strip centres on that line. Upstream c5071af19's
 * `_n`: the text holds no newline once its trailing whitespace is trimmed.
 */
const CODEBLOCK_ONE_LINE_ATTR = "data-one-line";

/** The code card's opening tag, for the fence's unmasked `raw` text and the escaped `text` its copy button copies. */
function codeblockOpenTag(raw: string, text: string): string
{
	const oneLine = raw.trimEnd().includes("\n") ? "" : ` ${CODEBLOCK_ONE_LINE_ATTR}`;
	return `<div class="${CODEBLOCK_CLASS} epitaxy-codeblock" ${CODEBLOCK_TEXT_ATTR}="${text}"${oneLine}>`;
}

const COPY_BUTTON = `<button type="button" ${CODEBLOCK_COPY_ATTR} aria-label="Copy code" data-tooltip="Copy code">${COPY_ICON_SVG}</button>`;

/** Upstream c5071af19's code-block copy status, which the copy handler fills with "Copied". */
const COPY_STATUS = `<span role="status" data-find-omitted="" class="sr-only select-none"></span>`;

const COPY_STRIP = `<div class="${CODEBLOCK_COPY_RAIL_CLASS}"><div class="${CODEBLOCK_COPY_CLASS}">${COPY_BUTTON}${COPY_STATUS}</div></div>`;

/** The fence's "Reveal secrets" toggle (upstream cb557955f `D`), handled by {@link handleSecretRevealClick}. */
export const SECRET_REVEAL_ATTR = "data-reveal-secrets";

/** A `<template>` holding the raw markup a masked secret stands in for; it is not rendered or searched. */
export const SECRET_RAW_ATTR = "data-secret-raw";

function secretCopyStrip(count: number): string
{
	const label = secretToggleLabel(count, false);
	return `<div class="${CODEBLOCK_COPY_RAIL_CLASS}"><div class="${CODEBLOCK_COPY_CLASS}"><button type="button" ${SECRET_REVEAL_ATTR} aria-pressed="false" aria-label="${label}" data-tooltip="${label}">${EYE_ICON_SVG}</button>${COPY_BUTTON}</div></div>`;
}

/** The per-secret reveal button's classes, verbatim from upstream's cloak `v`. */
const SECRET_CLOAK_BUTTON_CLASS =
	"inline-flex shrink-0 translate-y-[1px] items-center justify-center rounded-r2 text-secondary focus-visible:outline-hidden hide-focus-ring focus-visible:shadow-focus hover:text-primary";

/** Upstream cloak `v`: a masked secret with its own Eye button; the raw value waits in a template. */
function secretCloakHtml(match: SecretMatch, escape: (value: string) => string): string
{
	const label = secretLabel(match.patternId);
	return `<span data-redacted-secret="" class="inline-flex max-w-full items-baseline gap-[2px] align-baseline"><span class="break-all" dir="ltr"><span data-find-omitted="" class="sr-only select-none">Redacted ${label}</span><span aria-hidden="true">${escape(maskSecretValue(match.value, match.keep))}</span><template ${SECRET_RAW_ATTR}>${escape(match.value)}</template></span><button type="button" ${COPY_UNWRAP_ATTR}="" aria-pressed="false" aria-label="Reveal ${label}" class="${SECRET_CLOAK_BUTTON_CLASS}">${EYE_ICON_SVG}</button></span>`;
}

/** Upstream `_o`: inline code text with each secret drawn as a cloak. */
function cloakedCodeHtml(text: string, matches: readonly SecretMatch[], escape: (value: string) => string): string
{
	let html = "";
	let pos = 0;
	for (const match of matches)
	{
		html += escape(text.slice(pos, match.start)) + secretCloakHtml(match, escape);
		pos = match.end;
	}
	return html + escape(text.slice(pos));
}

/**
 * Upstream masks link labels and image alts (c19e90103 `Je`) and does not linkify a URL that holds a
 * secret; text inside links and images is masked here before rendering.
 */
function maskLinkText(state: StateCore): void
{
	for (const block of state.tokens)
	{
		if (block.type !== "inline" || block.children === null) continue;
		let depth = 0;
		for (const token of block.children)
		{
			if (token.type === "link_open") depth++;
			else if (token.type === "link_close") depth = Math.max(0, depth - 1);
			else if (token.type === "image")
			{
				token.content = maskSecrets(token.content);
				for (const child of token.children ?? []) child.content = maskSecrets(child.content);
			}
			else if (depth > 0 && token.type === "text") token.content = maskSecrets(token.content);
		}
	}
}

/**
 * Memory files cross-reference each other with `[[name]]`, which plain markdown
 * leaves as literal text. Resolve it to the sibling memory when the caller told
 * us where siblings live; otherwise decline so the text renders unchanged.
 */
function wikiLink(state: StateInline, silent: boolean): boolean
{
	const base = envOf(state.env)?.mdLinkBase;
	if (base === undefined) return false;

	const start = state.pos;
	if (state.src.charCodeAt(start) !== 0x5b /* [ */) return false;
	if (state.src.charCodeAt(start + 1) !== 0x5b) return false;

	const end = state.src.indexOf("]]", start + 2);
	if (end === -1 || end > state.posMax) return false;

	const label = state.src.slice(start + 2, end);
	if (!label || /[[\]\n]/.test(label)) return false;

	if (!silent)
	{
		state.push("link_open", "a", 1).attrs = [["href", mdFileHref(base, label)]];
		state.push("text", "", 0).content = label;
		state.push("link_close", "a", -1);
	}
	state.pos = end + 2;
	return true;
}

/** Marks a claude.ai artifact link rendered as upstream's link card. */
const ARTIFACT_LINK_ATTR = "data-artifact-link";

const ARTIFACT_LINK_TOKEN = "artifact_link";

/** The plain text of the inline tokens between a link's open and close. */
function linkText(tokens: readonly Token[]): string
{
	return tokens
		.filter((token) => token.type === "text" || token.type === "code_inline")
		.map((token) => token.content)
		.join("");
}

/**
 * Collapse every link whose href `match` accepts, whether written or
 * linkified, into one `type` token carrying the href, from which a renderer rule
 * re-derives what matched, and the link's plain text as `content`, so the rule can draw it whole.
 */
function collapseLinks(
	state: StateCore,
	type: string,
	match: (href: string, token: Token, text: string) => boolean,
): void
{
	for (const block of state.tokens)
	{
		const children = block.children;
		if (block.type !== "inline" || children === null) continue;
		const rewritten: Token[] = [];
		for (let index = 0; index < children.length; index++)
		{
			const token = defined(children[index], "link token index out of range");
			const href = token.type === "link_open" ? token.attrGet("href") : null;
			const close =
				href === null ? -1 : children.findIndex((child, at) => at > index && child.type === "link_close");
			const text = close === -1 ? "" : linkText(children.slice(index + 1, close));
			if (href === null || close === -1 || !match(href, token, text))
			{
				rewritten.push(token);
				continue;
			}
			const collapsed = new state.Token(type, "a", 0);
			collapsed.attrs = [["href", href]];
			collapsed.content = text;
			rewritten.push(collapsed);
			index = close;
		}
		block.children = rewritten;
	}
}

/** Upstream renders a markdown link to a claude.ai artifact as an inline chip rather than plain link text. */
function artifactLinks(state: StateCore): void
{
	collapseLinks(state, ARTIFACT_LINK_TOKEN, (href) => normalizeArtifactUrl(href) !== undefined);
}

const PR_CHIP_TOKEN = "pr_chip";

const GITHUB_PR_URL = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/pull\/(\d+)\/?(?:[?#].*)?$/;

interface PullRequestRef
{
	owner: string;
	repo: string;
	number: string;
}

function parsePullRequestUrl(href: string): PullRequestRef | undefined
{
	const match = GITHUB_PR_URL.exec(href);
	if (match === null) return undefined;
	return {
		owner: defined(match[1], "PR URL owner group"),
		repo: defined(match[2], "PR URL repo group"),
		number: defined(match[3], "PR URL number group"),
	};
}

const PR_REF_LABEL = /^(?:([\w.-]+)\/([\w.-]+))?#(\d{1,9})$/;

/**
 * Whether an authored link's text only restates the PR it links, which
 * upstream draws as a chip: no text, the URL itself, or `#n` / `owner/repo#n`
 * naming the same pull request.
 */
function labelNamesPullRequest(text: string, href: string, ref: PullRequestRef): boolean
{
	const label = text.trim();
	if (label === "" || label === href) return true;
	const match = PR_REF_LABEL.exec(label);
	if (match === null || match[3] !== ref.number) return false;
	return match[1] === undefined || (match[1] === ref.owner && match[2] === ref.repo);
}

/** Raw PR URLs, and links whose text only restates the PR, become chips; other authored links keep their label tokens. */
function pullRequestChips(state: StateCore): void
{
	collapseLinks(state, PR_CHIP_TOKEN, (href, token, text) =>
	{
		const ref = parsePullRequestUrl(href);
		if (ref === undefined) return false;
		return token.markup === "linkify" || token.markup === "autolink" || labelNamesPullRequest(text, href, ref);
	});
}

function pullRequestChipHtml(token: Token, escape: (value: string) => string): string
{
	const href = token.attrGet("href") ?? "";
	const {owner, repo, number} = defined(parsePullRequestUrl(href), "PR chip token href");
	return `<a href="${escape(href)}" target="_blank" rel="noreferrer" class="pr-chip"><span class="whitespace-nowrap">${PR_ICON_SVG}${escape(`${owner}/${repo}#${number}`)}</span></a>`;
}

/**
 * Marks the host of a session link chip, which `MarkdownArticle` takes over with the React chip (its hover card
 * and menu); `data-session-href` and `data-session-label` carry the link it was rendered from.
 */
export const SESSION_CHIP_ATTR = "data-session-chip";

const SESSION_CHIP_TOKEN = "session_chip";

/** Upstream's markdown link renderer (`oh`): every link to a session, written or linkified, becomes a chip. */
function sessionChips(state: StateCore): void
{
	collapseLinks(state, SESSION_CHIP_TOKEN, (href) => parseSessionLinkHref(href) !== null);
}

/** The prose-face chip `SessionLinkChip` renders for the link, inside the host the article mounts it into. */
function sessionChipHtml(token: Token, env: MarkdownEnv | undefined, escape: (value: string) => string): string
{
	const href = token.attrGet("href") ?? "";
	const model = defined(
		sessionChipModel(href, token.content, env?.sessionLinks, env?.currentSessionId),
		"session chip token href",
	);
	const attrs =
		model.internalTo === undefined
			? [`href="${escape(model.href ?? href)}"`, `target="_blank"`, `rel="noreferrer"`]
			: [`href="${escape(model.internalTo)}"`];
	attrs.push(`class="${CHIP_PROSE}"`, `data-cds="TextLink"`);
	if (model.isOpen) attrs.push(`aria-current="true"`);
	if (model.state === "running") attrs.push(`aria-busy="true"`);
	attrs.push(`data-testid="session-chip"`);
	const title = model.title?.trim() ?? "";
	let label: string;
	if (title !== "") label = renderChipTitleHtml(title);
	else if (isSessionLinkText(model.label)) label = "session";
	else label = escape(model.label);
	const status = model.state === undefined ? null : SESSION_CHIP_STATE_LABELS[model.state];
	const statusHtml =
		status === null ? "" : `<span class="contents"><span class="sr-only select-none"> — ${status}</span></span>`;
	const host = `<span class="contents" ${SESSION_CHIP_ATTR}="" data-session-href="${escape(href)}" data-session-label="${escape(model.label)}">`;
	return `${host}<span data-not-prose=""><a ${attrs.join(" ")}><span class="${CHIP_WORDS}"><span class="contents"></span><span><span>${label}</span>${statusHtml}</span></span></a></span></span>`;
}

/** Whether `href` leaves the app, so it opens in a new tab like upstream's links. */
function isExternalHref(href: string): boolean
{
	return /^https?:\/\//i.test(href);
}

/** Upstream's inline artifact chip: the artifact glyph and title on an accent-muted fill, in the line of prose. */
function artifactLinkHtml(token: Token, env: MarkdownEnv | undefined, escape: (value: string) => string)
{
	const href = token.attrGet("href") ?? "";
	const {id} = defined(normalizeArtifactUrl(href), "artifact link token href");
	const title = env?.artifactTitles?.get(id) ?? token.content;
	return `<a href="${escape(href)}" target="_blank" rel="noreferrer" class="artifact-link-chip" ${ARTIFACT_LINK_ATTR}="">${ARTIFACT_ICON_SVG}<span class="artifact-link-chip-title">${escape(title)}</span></a>`;
}

function artifactLinkCardHtml(href: string, host: string, title: string, escape: (value: string) => string): string
{
	const label = escape(`Artifact: ${title}`);
	const attrs = [
		`href="${escape(href)}"`,
		`target="_blank"`,
		`rel="noopener noreferrer"`,
		`class="artifact-link-card"`,
		`${ARTIFACT_LINK_ATTR}=""`,
		`aria-label="${label}"`,
		`title="${label}"`,
	];
	return `<a ${attrs.join(" ")}><span class="artifact-link-card-title">${escape(title)}</span><span class="artifact-link-card-meta">Artifact · ${escape(host)}</span></a>`;
}

/** Upstream's artifact link card for `href`, as an Artifact tool result renders. */
export function renderArtifactLinkCard(href: string, title: string): string
{
	let host = "";
	try
	{
		host = new URL(href).host;
	}
	catch
	{
		// An unparsable href still renders, captioned without a host.
	}
	return artifactLinkCardHtml(href, host, title, getPlainMarkdownIt().utils.escapeHtml);
}

const NUMERIC_CELL = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?%?$/;

function isNumericCell(text: string): boolean
{
	const trimmed = text.trim();
	return /\d/.test(trimmed) && NUMERIC_CELL.test(trimmed);
}

/** Groups one table's cell-open tokens by column, with each body cell's text. */
function tableColumns(
	tokens: Token[],
	start: number,
):
{
	end: number;
	columns:
	{
		cells: Token[];
		body: string[];
	}[];
}
{
	const columns:
	{
		cells: Token[];
		body: string[];
	}[] = [];
	let column = 0;
	let index = start + 1;
	for (; index < tokens.length; index++)
	{
		const token = defined(tokens[index], "table token index out of range");
		if (token.type === "table_close") break;
		if (token.type === "tr_open") column = 0;
		if (token.type !== "th_open" && token.type !== "td_open") continue;
		const entry = (columns[column] ??=
		{
			cells: [],
			body: [],
		});
		entry.cells.push(token);
		if (token.type === "td_open") entry.body.push(tokens[index + 1]?.content ?? "");
		column++;
	}
	return {
		end: index,
		columns,
	};
}

/** Marks every cell of a column whose body cells all parse as numbers, so it can right-align like upstream's. */
function numericTableColumns(state: StateCore): void
{
	for (let index = 0; index < state.tokens.length; index++)
	{
		if (state.tokens[index]?.type !== "table_open") continue;
		const {end, columns} = tableColumns(state.tokens, index);
		for (const {cells, body} of columns)
		{
			if (body.length === 0 || !body.every(isNumericCell)) continue;
			for (const cell of cells) cell.attrSet("data-numeric", "");
		}
		index = end;
	}
}

/** Whether a link shows its own URL, which upstream leaves as written. */
function isBareUrlLink(children: readonly Token[], open: number): boolean
{
	const text = children[open + 1];
	if (text?.type !== "text" || children[open + 2]?.type !== "link_close") return false;
	const href = children[open]?.attrGet("href");
	return href === text.content || href === `http://${text.content}` || href === `mailto:${text.content}`;
}

/**
 * Curl the quotes of each paragraph, heading and table cell when the render
 * asks for it, carrying context across its text runs. Code, bare URLs and other
 * opaque inline content stay straight and read as a word to what follows.
 */
function smartQuotes(state: StateCore): void
{
	if (envOf(state.env)?.smartQuotes !== true) return;
	for (const block of state.tokens)
	{
		const children = block.type === "inline" ? block.children : null;
		if (children === null) continue;
		const quotes = newQuoteState();
		for (let i = 0; i < children.length; i++)
		{
			const token = defined(children[i], "inline token index out of range");
			switch (token.type)
			{
				case "text":
					token.content = smartenQuotes(token.content, quotes);
					break;
				case "softbreak":
				case "hardbreak":
					afterBreak(quotes);
					break;
				case "link_open":
					if (isBareUrlLink(children, i))
					{
						afterOpaque(quotes);
						i += 2;
					}
					break;
				case "link_close":
				case "strong_open":
				case "strong_close":
				case "em_open":
				case "em_close":
				case "s_open":
				case "s_close":
					break;
				default:
					afterOpaque(quotes);
			}
		}
	}
}

/**
 * Upstream `Pl`/`qe`: replace each known `:shortcode:` in the prose, link labels included, when the render asks for it.
 * Names only the lazy table knows stay literal until it loads; {@link import("./emoji-search").subscribeEmojiTable}
 * tells subscribers to re-render.
 */
function shortcodes(state: StateCore): void
{
	if (envOf(state.env)?.shortcodes !== true) return;
	if (!emojiTableLoaded() && needsEmojiTable(state.src)) warmEmoji();
	for (const block of state.tokens)
	{
		if (block.type !== "inline") continue;
		for (const token of block.children ?? [])
		{
			if (token.type === "text") token.content = replaceShortcodes(token.content, true);
		}
	}
}

const ZONED_TIME_TOKEN = "time_with_zone";

/**
 * The zone tables and parser load only once some prose holds a clock time, so
 * they stay off the session's cold load; subscribers re-render when they land.
 */
let timeWithZone: typeof import("./time-with-zone") | null = null;
let timeWithZoneLoad: Promise<void> | null = null;
let zonedTimesLoadVersion = 0;
const zonedTimesListeners = new Set<() => void>();

/** Cheap test for text that might hold a zoned clock time. */
const CLOCK_TIME_CANDIDATE = /\d:\d\d/;

async function loadTimeWithZone(): Promise<void>
{
	timeWithZoneLoad ??= import("./time-with-zone").then((module) =>
	{
		timeWithZone = module;
		zonedTimesLoadVersion++;
		for (const listener of zonedTimesListeners) listener();
	});
	return timeWithZoneLoad;
}

/** Subscribe function for useSyncExternalStore: fires once the zoned-time parser loads. */
export function subscribeZonedTimes(listener: () => void): () => void
{
	zonedTimesListeners.add(listener);
	return () =>
	{
		zonedTimesListeners.delete(listener);
	};
}

/** Snapshot for useSyncExternalStore that changes only for markdown the parser's arrival can redraw. */
export function zonedTimesVersion(markdown: string, enabled: boolean): number
{
	return enabled && CLOCK_TIME_CANDIDATE.test(markdown) ? zonedTimesLoadVersion : 0;
}

/** Split each zoned clock time into its own token, once the parser has loaded and when the render asks for it. */
function zonedTimes(state: StateCore): void
{
	if (envOf(state.env)?.zonedTimes !== true) return;
	if (timeWithZone === null)
	{
		if (CLOCK_TIME_CANDIDATE.test(state.src)) void loadTimeWithZone();
		return;
	}
	timeWithZone.splitZonedTimes(state, ZONED_TIME_TOKEN);
}

/** What a file-ref or secret-hiding link's `link_open` left on its `link_close` to render instead of `</a>`. */
function isFileRefClose(meta: unknown): meta is
{
	fileRefClose: string;
}
{
	return typeof meta === "object" && meta !== null && "fileRefClose" in meta && typeof meta.fileRefClose === "string";
}

/**
 * Upstream `Bi`: under `headingsUnder`, a heading announces `aria-level` = under + 1 + the number of distinct
 * shallower heading levels the document uses (capped at 6), so a tool body never joins the page's h1-h3 outline.
 * Under the sm heading size each tag then steps down one level, capped at h6.
 */
function headingsUnder(state: StateCore): void
{
	const env = envOf(state.env);
	const under = env?.headingsUnder;
	if (under === undefined) return;
	const level = (token: Token) => Number(token.tag.slice(1));
	const headings = state.tokens.filter((token) => token.type === "heading_open");
	const used = new Set(headings.map(level));
	for (const heading of headings)
	{
		const shallower = [...used].filter((other) => other < level(heading)).length;
		heading.attrSet("aria-level", String(Math.min(under + 1 + shallower, 6)));
	}
	if (env?.headingSize !== "sm") return;
	for (const token of state.tokens)
	{
		if (token.type === "heading_open" || token.type === "heading_close")
			token.tag = `h${Math.min(level(token) + 1, 6)}`;
	}
}

/**
 * Upstream's task list markup on top of the plugin's: the list keeps its role without markers, the checkbox is named
 * "done", and no space follows it (a loose item's `p` is `pre-wrap`, so the space would show).
 */
function taskListMarkup(state: StateCore): void
{
	for (const token of state.tokens)
	{
		if (
			(token.type === "bullet_list_open" || token.type === "ordered_list_open") &&
			token.attrGet("class") === "contains-task-list"
		)
			token.attrSet("role", "list");
		if (token.type !== "inline") continue;
		const [checkbox, text] = token.children ?? [];
		// Raw HTML is off, so an html_inline token at this point is always the plugin's checkbox.
		if (checkbox?.type !== "html_inline") continue;
		checkbox.content = checkbox.content.replace("<input ", '<input aria-label="done" ');
		const label = defined(text, "task item text after its checkbox");
		label.content = label.content.replace(/^ /, "");
	}
}

/** An ordered list's own item tokens, and whether it sits straight inside another list's item. */
interface OrderedList
{
	list: Token;
	items: Token[];
	nested: boolean;
}

/** Every ordered list in the document; a quote between two lists ends the nesting, as upstream counts it. */
function orderedLists(tokens: readonly Token[]): OrderedList[]
{
	const ordered: OrderedList[] = [];
	const containers: Array<
	{
		isList: boolean;
		items: Token[];
	}> = [];
	for (const token of tokens)
	{
		switch (token.type)
		{
			case "ordered_list_open":
			case "bullet_list_open":
			case "blockquote_open":
			{
				const items: Token[] = [];
				if (token.type === "ordered_list_open")
					ordered.push(
						{
							list: token,
							items,
							nested: containers.at(-1)?.isList === true,
						},
					);
				containers.push(
					{
						isList: token.type !== "blockquote_open",
						items,
					},
				);
				break;
			}
			case "ordered_list_close":
			case "bullet_list_close":
			case "blockquote_close":
				containers.pop();
				break;
			case "list_item_open":
				defined(containers.at(-1), "list item's list").items.push(token);
				break;
			default:
				break;
		}
	}
	return ordered;
}

/**
 * Upstream's `writtenListNumbers`: a list numbered 3, 7, 9 keeps those numbers, and one with a zero-padded number keeps
 * every number's spelling. A list that counts up by one, or repeats 1 throughout, is left to the browser. A nested list
 * drops its letters for decimals when its numbers are kept or run past z, and numbers over three digits push their items in.
 */
function writtenListNumbers(state: StateCore): void
{
	for (const {list, items, nested} of orderedLists(state.tokens))
	{
		const written = items.map((item) => item.info);
		const numbers = written.map(Number);
		const first = defined(numbers[0], "ordered list's first number");
		const last = first + numbers.length - 1;
		const padded = written.some((number) => number.length > 1 && number.startsWith("0"));
		const counted =
			numbers.every((number) => number === 1) || numbers.every((number, index) => number === first + index);
		const kept = padded || !counted;
		const digits = kept ? Math.max(...written.map((number) => number.length)) : String(last).length;

		if (nested && (kept || last > 26)) list.attrSet("style", "list-style-type:decimal");
		for (const item of items)
		{
			if (kept) item.attrSet("value", String(Number(item.info)));
			const styles: string[] = [];
			// A task item shows its checkbox in place of a number.
			if (padded && item.attrGet("class") !== "task-list-item") styles.push(`list-style-type:"${item.info}. "`);
			if (digits > 3) styles.push(`margin-inline-start:${digits - 3}ch`);
			if (styles.length > 0) item.attrSet("style", styles.join(";"));
		}
	}
}

/** The plugins and renderer overrides every cached instance shares. */
function applyPlugins(instance: MarkdownIt): void
{
	instance.use(taskLists);
	instance.core.ruler.after("github-task-lists", "task_list_markup", taskListMarkup);
	instance.core.ruler.after("task_list_markup", "written_list_numbers", writtenListNumbers);
	instance.use(footnote);
	instance.inline.ruler.before("link", "wikilink", wikiLink);
	instance.core.ruler.push(ARTIFACT_LINK_TOKEN, artifactLinks);
	instance.renderer.rules[ARTIFACT_LINK_TOKEN] = (tokens, idx, _options, env) =>
		artifactLinkHtml(defined(tokens[idx], "artifact link token"), envOf(env), instance.utils.escapeHtml);
	instance.core.ruler.push(PR_CHIP_TOKEN, pullRequestChips);
	instance.core.ruler.push(SESSION_CHIP_TOKEN, sessionChips);
	instance.renderer.rules[SESSION_CHIP_TOKEN] = (tokens, idx, _options, env) =>
		sessionChipHtml(defined(tokens[idx], "session chip token"), envOf(env), instance.utils.escapeHtml);
	instance.core.ruler.push("numeric_table_columns", numericTableColumns);
	instance.core.ruler.push("smart_quotes", smartQuotes);
	instance.core.ruler.push("shortcodes", shortcodes);
	instance.core.ruler.push(ZONED_TIME_TOKEN, zonedTimes);
	instance.core.ruler.push("mask_link_secrets", maskLinkText);
	instance.core.ruler.push("headings_under", headingsUnder);
	instance.renderer.rules[ZONED_TIME_TOKEN] = (tokens, idx) =>
		defined(timeWithZone, "zoned time token before its parser loaded").zonedTimeHtml(
			defined(tokens[idx], "zoned time token index").content,
			instance.utils.escapeHtml,
		);
	instance.renderer.rules[PR_CHIP_TOKEN] = (tokens, idx) =>
		pullRequestChipHtml(defined(tokens[idx], "PR chip token"), instance.utils.escapeHtml);

	// Links written inside a memory file keep their `.md` extension, but the
	// route that serves them is keyed by the extension-less slug, so an
	// unrewritten link is a hard 404 rather than a redirect.
	const renderCodeInline = defined(instance.renderer.rules.code_inline, "markdown-it code_inline rule");
	instance.renderer.rules.code_inline = (tokens, idx, options, env, self) =>
	{
		const text = defined(tokens[idx], "code_inline token").content;
		const secrets = findSecrets(text);
		if (secrets.length > 0)
		{
			const escape = instance.utils.escapeHtml;
			// Upstream draws a path holding a secret as plain masked code, with no cloak.
			if (isFileRefShaped(text)) return `<code>${escape(maskSecrets(text))}</code>`;
			return `<code data-code-text="${escape(maskSecrets(text))}">${cloakedCodeHtml(text, secrets, escape)}</code>`;
		}
		const ref = envOf(env)?.fileRefs?.get(text);
		return ref === undefined
			? renderCodeInline(tokens, idx, options, env, self)
			: fileRefHtml(text, ref, instance.utils.escapeHtml);
	};

	// Upstream routes a link whose href is a file path through the same file-ref
	// renderer as inline code, with the link text as its content; a file path
	// that doesn't resolve keeps only its text rather than a dead relative link.
	instance.renderer.rules["link_open"] = (tokens, idx, options, env, self) =>
	{
		const token = defined(tokens[idx], "link_open token");
		const href = token.attrGet("href");
		const markdownEnv = envOf(env);
		const fileRefs = markdownEnv?.fileRefs;
		const key = fileRefs === undefined || href === null ? null : fileRefLinkKey(href);
		// Upstream `Nv`: a link whose URL hides a secret is words, not an anchor.
		if (href !== null && urlHidesSecret(href))
		{
			const secretClose = defined(
				tokens.slice(idx + 1).find((other) => other.type === "link_close"),
				"link_close token",
			);
			secretClose.meta =
			{
				fileRefClose: "</span>",
			};
			return '<span dir="ltr">';
		}
		const close = key === null ? undefined : tokens.slice(idx + 1).find((other) => other.type === "link_close");
		if (key !== null && close !== undefined)
		{
			const ref = fileRefs?.get(key);
			if (ref !== undefined)
			{
				const escape = instance.utils.escapeHtml;
				if (ref.block === undefined)
				{
					close.meta =
					{
						fileRefClose: "</span>",
					};
					return fileRefButtonOpen(ref, escape);
				}
				const [open, closeHtml] = blockedFileRefWrapper(ref.path, ref.block, escape);
				close.meta =
				{
					fileRefClose: closeHtml,
				};
				return open;
			}
		}
		const base = markdownEnv?.mdLinkBase;
		const resolved = base === undefined || href === null ? null : resolveRelativeMdHref(href, base);
		if (resolved !== null) token.attrSet("href", resolved);
		else if (key !== null && close !== undefined && parseFileRefText(key) !== null)
		{
			close.meta =
			{
				fileRefClose: "",
			};
			return "";
		}
		if (href !== null && isExternalHref(href))
		{
			token.attrSet("target", "_blank");
			token.attrSet("rel", "noreferrer");
		}
		return self.renderToken(tokens, idx, options);
	};

	instance.renderer.rules["link_close"] = (tokens, idx, options, _env, self) =>
	{
		const meta: unknown = defined(tokens[idx], "link_close token").meta;
		return isFileRefClose(meta) ? meta.fileRefClose : self.renderToken(tokens, idx, options);
	};

	// Upstream wraps every fence in a relative box carrying an absolutely
	// positioned top-right control strip with an icon-only copy button; a bare
	// markdown-it `<pre>` has nowhere to anchor one.
	const renderFence = defined(instance.renderer.rules.fence, "markdown-it fence rule");
	// A fence holding secrets draws masked text with a Reveal toggle before Copy (upstream code card
	// c5071af19); the raw highlighted block waits in a template the toggle swaps in.
	instance.renderer.rules.fence = (tokens, idx, options, env, self) =>
	{
		const token = defined(tokens[idx], "fence token");
		const raw = token.content;
		const secrets = findSecrets(raw);
		const escape = instance.utils.escapeHtml;
		if (secrets.length === 0)
		{
			const source = withoutFinalNewline(raw);
			const block = `${codeblockOpenTag(raw, escape(source))}${renderFence(tokens, idx, options, env, self).trimEnd()}${COPY_STRIP}</div>`;
			const markdownEnv = envOf(env);
			// Upstream's pre-gate `Z` keeps a fence holding a secret as its (masked) code block.
			if (markdownEnv?.diagrams !== true || !isMermaidFence(token.info)) return `${block}\n`;
			const index = markdownEnv.mermaidFences++;
			return `<div ${MERMAID_FENCE_ATTR}="${index}" ${MERMAID_SOURCE_ATTR}="${escape(source)}">${block}</div>\n`;
		}
		const maskedText = maskSecrets(raw);
		token.content = maskedText;
		const masked = renderFence(tokens, idx, options, env, self).trimEnd();
		token.content = raw;
		const revealed = renderFence(tokens, idx, options, env, self).trimEnd();
		return `${codeblockOpenTag(raw, escape(withoutFinalNewline(maskedText)))}${masked}${secretCopyStrip(secrets.length)}<template ${SECRET_RAW_ATTR}>${revealed}</template></div>\n`;
	};

	// Upstream renders every table inside an `overflow-x-auto` div so a table wider
	// than the transcript column scrolls on its own instead of stretching the column.
	instance.renderer.rules["table_open"] = (tokens, idx, options, _env, self) =>
		`<div class="markdown-table-wrapper">${self.renderToken(tokens, idx, options)}`;
	instance.renderer.rules["table_close"] = (tokens, idx, options, _env, self) =>
		`${self.renderToken(tokens, idx, options)}</div>`;
}

function getPlainMarkdownIt(options?: MarkdownRenderOptions): MarkdownIt
{
	const variant = getMarkdownVariant(options);
	const cachedInstance = plainInstances[variant];
	if (cachedInstance) return cachedInstance;

	const instance = MarkdownIt(
		{
			html: false,
			linkify: true,
			typographer: options?.typographer ?? false,
		},
	);
	applyPlugins(instance);
	plainInstances[variant] = instance;
	return instance;
}

function getHighlightedMarkdownIt(highlighter: HighlighterCore, options?: MarkdownRenderOptions): MarkdownIt
{
	const variant = getMarkdownVariant(options);
	const chosen = options?.codeThemes ?? DEFAULT_CODE_THEMES;
	const themes =
	{
		light:
			chosen.light === DEFAULT_CODE_THEMES.light
				? chosen.light
				: themeOrRequest(highlighter, chosen.light, DEFAULT_CODE_THEMES.light),
		dark:
			chosen.dark === DEFAULT_CODE_THEMES.dark
				? chosen.dark
				: themeOrRequest(highlighter, chosen.dark, DEFAULT_CODE_THEMES.dark),
	};
	const cacheKey = `${variant}:${themes.light}:${themes.dark}`;

	// Re-use the cached instance if the highlighter hasn't changed.
	const cachedInstance = highlightedInstances.get(cacheKey);
	if (cachedInstance && boundHighlighters.get(cacheKey) === highlighter) return cachedInstance;

	const instance = MarkdownIt(
		{
			html: false,
			linkify: true,
			typographer: options?.typographer ?? false,
			highlight(code: string, lang: string): string
			{
				const language = lang || "text";
				if (language === "text") return "";
				if (!highlighter.getLoadedLanguages().includes(language))
				{
					void requestLanguage(language);
					return "";
				}
				try
				{
					let trimmed = code;
					if (trimmed.endsWith("\n")) trimmed = trimmed.slice(0, -1);
					return highlighter.codeToHtml(
						trimmed,
						{
							...SHIKI_TOKENIZE_OPTIONS,
							lang: language,
							themes,
							defaultColor: "light",
							cssVariablePrefix: "--shiki-",
						},
					);
				}
				catch
				{
					return "";
				}
			},
		},
	);
	applyPlugins(instance);
	highlightedInstances.set(cacheKey, instance);
	boundHighlighters.set(cacheKey, highlighter);
	return instance;
}

const previewInstances:
{
	plain?: MarkdownIt;
	links?: MarkdownIt;
} = {};

/** Upstream's preview `links` gate (`rn`): a text preview holding an http(s) URL renders its links. */
const PREVIEW_LINKS_GATE = /https?:\/\//;

/** Upstream's cds `TextLink` an external preview link renders as (dir, data-cds, classes). */
const PREVIEW_LINK_ATTRS: Array<[string, string]> = [
	["target", "_blank"],
	["rel", "noreferrer"],
	["dir", "ltr"],
	["data-cds", "TextLink"],
	["class", "cds-reset text-link inline cursor-pointer"],
];

/**
 * Upstream's preview `fn`: `unlinkHref` keeps only http(s) hrefs, and `renderLink` (`un`) draws an empty
 * label, or a `www.` label pointing at `http:`, as its bare text.
 */
function previewLinkKept(href: string | null, text: string): href is string
{
	if (href === null || !/^https?:\/\//i.test(href) || text === "") return false;
	return !(text.startsWith("www.") && href.startsWith("http:"));
}

/** Upstream's preview `pre` (`code-block__code`): 14px with relaxed leading, unwrapped. */
const PREVIEW_PRE_CLASS =
	"!my-0 p-3.5 !leading-relaxed !text-[length:var(--msg-code-block-size,0.875rem)] font-mono-ui whitespace-pre";

/**
 * Upstream's `PreviewMarkdown` (`ask_user_question_preview_markdown`): the shared Markdown with
 * `renderMermaidAsCode` and `flagShowCodeHeader: false`, so every fence is a bare code block with no
 * header or copy button. Without `links` (`renderUrlsAsText`) URLs and links read as their text; with
 * them, URLs linkify and http(s) links open in a new tab as a cds `TextLink`.
 */
function getPreviewMarkdownIt(links: boolean): MarkdownIt
{
	const variant = links ? "links" : "plain";
	const cached = previewInstances[variant];
	if (cached) return cached;
	const instance = MarkdownIt(
		{
			html: false,
			linkify: links,
			typographer: false,
		},
	);
	const renderFence = defined(instance.renderer.rules.fence, "markdown-it fence rule");
	applyPlugins(instance);
	instance.core.ruler.disable(
		links ? [ARTIFACT_LINK_TOKEN, PR_CHIP_TOKEN, SESSION_CHIP_TOKEN] : [ARTIFACT_LINK_TOKEN, PR_CHIP_TOKEN],
	);
	instance.renderer.rules["link_open"] = links
		? (tokens, idx, options, _env, self) =>
			{
				const token = defined(tokens[idx], "link_open token");
				const closeAt = tokens.findIndex((other, at) => at > idx && other.type === "link_close");
				const close = defined(tokens[closeAt], "link_close token");
				const text = tokens
					.slice(idx + 1, closeAt)
					.map((child) => child.content)
					.join("");
				const href = token.attrGet("href");
				if (!previewLinkKept(href, text))
				{
					close.meta =
					{
						unlinked: true,
					};
					return "";
				}
				for (const [name, value] of PREVIEW_LINK_ATTRS) token.attrSet(name, value);
				return self.renderToken(tokens, idx, options);
			}
		: () => "";
	instance.renderer.rules["link_close"] = links
		? (tokens, idx, options, _env, self) =>
			{
				const token = defined(tokens[idx], "link_close token");
				return token.meta === null ? self.renderToken(tokens, idx, options) : "";
			}
		: () => "";
	// Upstream's headerless code block: a relative box in the message block shape, a horizontal scroller, and a
	// 14px pre with relaxed leading that never wraps.
	instance.renderer.rules.fence = (tokens, idx, options, env, self) =>
		`<div class="relative ${MSG_BLOCK_SHAPE}"><div class="overflow-x-auto">${renderFence(
			tokens,
			idx,
			options,
			env,
			self,
		)
			.trimEnd()
			.replace(/^<pre>/, `<pre class="${PREVIEW_PRE_CLASS}">`)}</div></div>\n`;
	previewInstances[variant] = instance;
	return instance;
}

/** Render an AskUserQuestion option's text preview as upstream's `PreviewMarkdown` does. */
export function renderPreviewMarkdownToHtml(markdown: string): string
{
	if (!markdown.trim()) return "";
	return getPreviewMarkdownIt(PREVIEW_LINKS_GATE.test(markdown)).render(markdown, toEnv());
}

/** Render markdown to HTML without syntax highlighting. */
export function renderMarkdownToHtml(markdown: string, options?: MarkdownRenderOptions): string
{
	if (!markdown.trim()) return "";
	return getPlainMarkdownIt(options).render(markdown, toEnv(options));
}

/** What the preview of a file draws, with its `[[name]]` references as links. */
export function previewTokens(markdown: string): Token[]
{
	const options =
	{
		mdLinkBase: "",
	};
	return getPlainMarkdownIt(options).parse(markdown, toEnv(options));
}

/** Render markdown to inline HTML without a paragraph wrapper. */
export function renderInlineMarkdownToHtml(markdown: string, options?: MarkdownRenderOptions): string
{
	if (!markdown.trim()) return "";
	return getPlainMarkdownIt(options).renderInline(markdown, toEnv(options));
}

const ARTIFACT_URL_HINT = /claude\.ai\/(?:code\/)?artifact\//;

/** Whether `markdown` may hold a claude.ai artifact link worth resolving titles for. */
export function mentionsArtifactUrl(markdown: string): boolean
{
	return ARTIFACT_URL_HINT.test(markdown);
}

/**
 * The texts in `markdown` that may name files, in document order: every inline
 * code span, and the path every in-app markdown link points at (see
 * {@link fileRefLinkKey}). These are the keys a render's `fileRefs` map uses.
 */
export function fileRefTexts(markdown: string): string[]
{
	const texts: string[] = [];
	for (const token of getPlainMarkdownIt().parse(markdown, {}))
	{
		for (const child of token.children ?? [])
		{
			if (child.type === "code_inline") texts.push(child.content);
			const href = child.type === "link_open" ? child.attrGet("href") : null;
			const key = href === null ? null : fileRefLinkKey(href);
			if (key !== null) texts.push(key);
		}
	}
	return texts;
}

/** The session ids the markdown's links name, first-seen order, for looking up their chips' sessions. */
export function sessionLinkIds(markdown: string): string[]
{
	const ids = new Set<string>();
	for (const token of getPlainMarkdownIt().parse(markdown, {}))
	{
		for (const child of token.children ?? [])
		{
			const parsed = child.type === SESSION_CHIP_TOKEN ? parseSessionLinkHref(child.attrGet("href") ?? "") : null;
			if (parsed !== null) ids.add(parsed.id);
		}
	}
	return [...ids];
}

/**
 * Render markdown to HTML with Shiki syntax highlighting for code blocks.
 * When `highlighter` is null (not yet loaded), falls back to unstyled code.
 */
export function renderMarkdownWithHighlighting(
	markdown: string,
	highlighter: HighlighterCore | null,
	options?: MarkdownRenderOptions,
): string
{
	if (!markdown.trim()) return "";
	if (!highlighter) return renderMarkdownToHtml(markdown, options);
	return getHighlightedMarkdownIt(highlighter, options).render(markdown, toEnv(options));
}
