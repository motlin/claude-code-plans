import {Fragment, lazy, type ReactNode, Suspense} from "react";

import {defined} from "../lib/defined";
import {type LinkPolicy, resolveLink} from "../lib/external-nav";
import {findUserFileMentions} from "../lib/file-refs";
import {BIDI_CONTROLS, MARKDOWN_LINK, markdownLinkTarget, SLACK_TOKEN} from "../lib/markdown-link";
import {splitNumericLines} from "../lib/numeric-line";
import {pageIsRtl} from "../lib/page-direction";
import {findSecrets, maskSecrets, maskUrlSecrets, PEM_BEGIN} from "../lib/secret-mask";
import {firstStrongDir, RTL_LETTER} from "../lib/text-direction";
import {splitUrlTail} from "../lib/url-trim";
import {revealSpoofing} from "../lib/visible-text";
import {CloakedText, TextWithBreaks, TypedCloakedText} from "./cloaked-text";
import {SESSION_MENTION_PATTERN, SessionMentionPill} from "./session-mention-pill";
import {ConfirmExternalLink} from "./confirm-external-link";
import {UserCodeSpan} from "./user-code-span";
import {UserFileMentionChip} from "./user-file-mention-chip";

/** Upstream's user paragraph: `text-body` rewritten to `text-prose`, then `[unicode-bidi:plaintext]` appended. */
export const USER_PARAGRAPH_CLASS =
	"text-prose whitespace-pre-wrap [overflow-wrap:anywhere] text-pretty [unicode-bidi:plaintext]";

/** Upstream's `Be`: a right-to-left letter (`FN` behind a `\p{L}` lookahead, so RTL digits and marks don't count). */
const RTL_PARAGRAPH = new RegExp(`(?=\\p{L})${RTL_LETTER.source}`, "u");
/** Upstream's `Ve`: a paragraph of more lines stays one run. */
const LINE_SPAN_MAX_LINES = 200;
/** Upstream's length cap in `We`, the secret detector's scan limit. */
const LINE_SPAN_MAX_CHARS = 262144;
const LINE_SPAN_CLASS = "block [unicode-bidi:plaintext]";
/** A private key header with a later line: the masked form of a multi-line secret, whose body the detector no longer sees. */
const MASKED_MULTILINE_KEY = new RegExp(`${PEM_BEGIN.source}[^\\n]*\\n`);

/**
 * Upstream's `h` (cf0c05813): text that must stay one run, being over 256 Ki chars or holding a secret that spans a
 * line break (upstream detects on the raw text; ours may arrive masked, so a private key header with a following
 * line also counts).
 */
function mustStayWhole(text: string): boolean
{
	return (
		text.length > LINE_SPAN_MAX_CHARS ||
		MASKED_MULTILINE_KEY.test(text) ||
		findSecrets(text).some(({value}) => value.includes("\n"))
	);
}

/**
 * Upstream's `We` gate (cd59f024f): a paragraph with a right-to-left letter split into lines, each keeping its
 * newline, unless it is one line, over 200 lines, or must stay whole.
 */
function rtlLineSplit(text: string): string[] | null
{
	if (!RTL_PARAGRAPH.test(text)) return null;
	const lines = text.split(/(?<=\n)/);
	if (lines.length === 1 || lines.length > LINE_SPAN_MAX_LINES || mustStayWhole(text)) return null;
	return lines;
}

/** Upstream's single-backtick code span (`W` in c8a6d9da5): no backtick runs, never across a line. */
const CODE_SPAN = /`([^`\n]+)`/g;

/**
 * Upstream's question-text code chip (`rounded-chip bg-alpha-1 px-xs text-code-regular`), where
 * `rounded-chip` is a quarter of --cds-h-control-nested (5.5px comfortable).
 */
const CODE_CHIP_CLASS =
	"rounded-[calc(var(--cds-h-control-nested)/4)] bg-alpha-1 px-xs font-mono text-code font-normal";

/** How an inline code span is drawn: a user message's code span, or upstream's question-text chip. */
type CodeLook = "message" | "chip";

interface UserInlineTextProps
{
	text: string;
	/** False keeps backticks literal (an option description). */
	codeSpans?: boolean;
	codeLook?: CodeLook;
	/** False leaves URLs as plain text, as upstream's Asked row body. */
	links?: boolean;
	/**
	 * Upstream's question header paint (c2f6611a3 `Zt`, `revealCloaks`): the raw text unmasked, its runs shown
	 * through `u9` with each secret cloaked behind its own reveal button. Chip look only.
	 */
	revealCloaks?: boolean;
}

/**
 * A user message's inline paint without its block layout, its URLs as upstream's
 * TextLink. Upstream's question card header draws code spans as its chip and `**text**` bold (`codeLook="chip"`).
 */
export function UserInlineText({
	text: raw,
	codeSpans = true,
	codeLook = "message",
	links = true,
	revealCloaks = false,
}: UserInlineTextProps)
{
	if (revealCloaks && codeLook === "chip") return <>{chipText(raw, cloakPaint)}</>;
	const text = maskSecrets(raw);
	// Upstream's option description (c2f6611a3 `bt`) paints through `xr` under the option card's link policy.
	const paint = linkPaint(
		{
			policy: "option",
		},
	);
	if (!codeSpans) return <>{links ? paint(text, 0) : text}</>;
	if (codeLook === "message") return <>{renderInline(text, paint)}</>;
	return <>{chipText(text, links ? paint : undefined)}</>;
}

/** Upstream's question-text code span (`h` in c8a73d209): any backtick-free run, newlines included. */
const CHIP_CODE_SPAN = /`[^`]+`/g;

interface ChipPart
{
	text: string;
	isCode: boolean;
}

/** Upstream's `j` (c8a73d209): the text split into code spans (backticks dropped) and the runs between. */
function chipCodeParts(text: string): ChipPart[]
{
	const parts: ChipPart[] = [];
	let cursor = 0;
	for (const match of text.matchAll(CHIP_CODE_SPAN))
	{
		if (match.index > cursor)
			parts.push(
				{
					text: text.slice(cursor, match.index),
					isCode: false,
				},
			);
		parts.push(
			{
				text: match[0].slice(1, -1),
				isCode: true,
			},
		);
		cursor = match.index + match[0].length;
	}
	if (cursor < text.length)
		parts.push(
			{
				text: text.slice(cursor),
				isCode: false,
			},
		);
	return parts.length > 0
		? parts
		: [
				{
					text,
					isCode: false,
				},
			];
}

/** Upstream's `po`: a single-line code span, or a `**` run whose inner text neither starts nor ends with space or `*`. */
const CHIP_MARKUP = /(`[^`\n]+`|\*\*[^\s*](?:[^*\n]*[^\s*])?\*\*)/;
/** Upstream's `mo`: a `**` run flanked by one of these stays literal. */
const BOLD_FLANK = /[\p{L}\p{N}/*]/u;

interface BoldPart
{
	text: string;
	bold: boolean;
}

/** Upstream's `ho` (c59c32499): bold runs split out with their `**` dropped; a double backtick anywhere disables both. */
function boldParts(text: string): BoldPart[]
{
	if (text.includes("``"))
		return [
			{
				text,
				bold: false,
			},
		];
	return text.split(CHIP_MARKUP).map((part, index, parts) =>
	{
		const bold =
			index % 2 === 1 &&
			part.startsWith("**") &&
			!BOLD_FLANK.test(parts[index - 1]?.at(-1) ?? "") &&
			!BOLD_FLANK.test(parts[index + 1]?.[0] ?? "");
		return {
			text: bold ? part.slice(2, -2) : part,
			bold,
		};
	});
}

/** Upstream's `uo`: the text as read, code backticks dropped. */
function chipPlainText(text: string): string
{
	return text.includes("``")
		? text
		: chipCodeParts(text)
				.map((part) => part.text)
				.join("");
}

type Paint = (part: string, at: number) => ReactNode[];

/** Upstream's `ja` (cf6507c5a): an http(s) URL the `yr` paint links. */
const PAINT_URL = /https?:\/\/[^\s<>"]+/g;

/** Upstream's `Ye` (c40ad8c1e `m`): a non-interactive link's accent underline (`text-accent` is `--cds-text-accent`). */
const INERT_LINK_CLASS =
	"text-upstream-accent underline underline-offset-[3px] decoration-[color-mix(in_srgb,currentColor,transparent_60%)]";

interface TextLinkProps
{
	href: string;
	policy: LinkPolicy;
	nonInteractive: boolean;
	children: ReactNode;
}

/**
 * Upstream's `hr` (cbb72cde9): the link through `mr` under the surface's link policy — words as `span[dir=ltr]`,
 * a non-interactive link as its inert accent underline, a deceptive one through the external-link confirm (`jq`
 * in an external TextLink), else `_r`'s TextLink anchor on the normalised href. Not drawn here: `hr`'s `mt` hover
 * (a Figma frame card, needing a connected Figma MCP server), the side-pane preview (`ownAddress`/`bare`, `Tt`,
 * `Zn`) and the flag-gated model-authored `gr` confirm, which need surfaces this app lacks.
 */
function TextLink({href, policy, nonInteractive, children}: TextLinkProps)
{
	const link = resolveLink(href, policy);
	if (link.treatment === "words") return <span dir="ltr">{children}</span>;
	if (nonInteractive)
		return (
			<span dir="ltr" className={INERT_LINK_CLASS}>
				{children}
			</span>
		);
	if (link.treatment === "confirm") return <ConfirmExternalLink href={link.href}>{children}</ConfirmExternalLink>;
	return (
		<a
			href={link.href}
			target="_blank"
			rel="noreferrer"
			dir="ltr"
			className="cds-reset text-link inline cursor-pointer"
		>
			{children}
		</a>
	);
}

/** Upstream's `Qn` (cbb72cde9): the pill `tr` draws a Slack-style token in. */
const TOKEN_PILL_CLASS =
	"inline-flex items-center px-0.75 rounded-full bg-alpha-1 font-medium [overflow-wrap:anywhere]";

interface LinkPaintOptions
{
	policy: LinkPolicy;
	/** Upstream's `revealCloaks`: runs shown through `u9`, each secret cloaked behind its own reveal button. */
	reveal?: boolean;
	/** Upstream's `nonInteractive` (queued or pending prompts): links drawn inert. */
	nonInteractive?: boolean;
	/** A user turn's runs (live 2026-11-23): kept as typed, each secret cloaked behind its own reveal button. */
	cloak?: boolean;
}

/**
 * Upstream's `xr` (cbb72cde9) with no people mentions, session mentions or conversation links passed: first
 * Slack-style `<@…>` / `<#…>` tokens as `tr` pills, then `[label](url)` markdown links as TextLinks whose label
 * is the non-interactive run paint in a `bdi` with the host disclosed (`yr`), then bare URLs (`Qo`, trimmed by
 * `is`) as TextLinks drawn as their masked form (`$2`). The question header (c2f6611a3 `Zt`) paints with
 * `revealCloaks`; a user turn (c8a6d9da5 `Z`) and an option description (c2f6611a3 `bt`) without.
 */
function linkPaint({policy, reveal = false, nonInteractive = false, cloak = false}: LinkPaintOptions): Paint
{
	const run = (text: string, key: string, inert = nonInteractive): ReactNode =>
	{
		if (reveal) return <CloakedText key={key} text={text} nonInteractive={inert} />;
		if (cloak)
			return inert ? (
				<TextWithBreaks key={key} text={maskSecrets(text)} />
			) : (
				<TypedCloakedText key={key} text={text} />
			);
		return <Fragment key={key}>{text}</Fragment>;
	};
	const paint: Paint = (part, at) =>
	{
		const pieces = (from: number, to: number) => paint(part.slice(from, to), at + from);
		if (part.includes("<@") || part.includes("<#"))
		{
			const nodes: ReactNode[] = [];
			let cursor = 0;
			for (const match of part.matchAll(SLACK_TOKEN))
			{
				if (match.index > cursor) nodes.push(...pieces(cursor, match.index));
				nodes.push(
					<span
						key={`${at}-s${match.index}`}
						dir={pageIsRtl() ? "auto" : undefined}
						className={TOKEN_PILL_CLASS}
					>
						{match[1]}
						{run(match[3] ?? match[2] ?? "", "t")}
					</span>,
				);
				cursor = match.index + match[0].length;
			}
			if (cursor > 0)
			{
				if (cursor < part.length) nodes.push(...pieces(cursor, part.length));
				return nodes;
			}
		}
		if (part.includes("]("))
		{
			const nodes: ReactNode[] = [];
			let cursor = 0;
			for (const match of part.matchAll(MARKDOWN_LINK))
			{
				if (match.index > cursor) nodes.push(...pieces(cursor, match.index));
				const label = (match[1] ?? "").replace(BIDI_CONTROLS, "");
				const target = markdownLinkTarget(label, match[2] ?? "");
				nodes.push(
					target.kind === "plain" ? (
						run(match[0], `${at}-m${match.index}`)
					) : (
						<TextLink
							key={`${at}-m${match.index}`}
							href={target.href}
							policy={policy}
							nonInteractive={nonInteractive}
						>
							<bdi>{run(label, "l", true)}</bdi>
							{target.discloseHost !== null && (
								<span dir="ltr" className="opacity-70">{` (\u2192 ${target.discloseHost})`}</span>
							)}
						</TextLink>
					),
				);
				cursor = match.index + match[0].length;
			}
			if (cursor > 0)
			{
				if (cursor < part.length) nodes.push(...pieces(cursor, part.length));
				return nodes;
			}
		}
		if (!part.includes("://")) return [run(part, `${at}-t`)];
		const nodes: ReactNode[] = [];
		let cursor = 0;
		for (const match of part.matchAll(PAINT_URL))
		{
			const [url, tail] = splitUrlTail(match[0]);
			if (match.index > cursor) nodes.push(run(part.slice(cursor, match.index), `${at}-t${cursor}`));
			const shown = maskUrlSecrets(url);
			nodes.push(
				<TextLink key={`${at}-u${match.index}`} href={url} policy={policy} nonInteractive={nonInteractive}>
					{reveal ? revealSpoofing(shown) : shown}
				</TextLink>,
			);
			if (tail !== "") nodes.push(tail);
			cursor = match.index + match[0].length;
		}
		if (cursor < part.length) nodes.push(run(part.slice(cursor), `${at}-t${cursor}`));
		return nodes;
	};
	return paint;
}

/** The question header's paint (c2f6611a3 `Zt`): `xr` with `revealCloaks`, under the transcript's link policy. */
const cloakPaint = linkPaint(
	{
		policy: "transcript",
		reveal: true,
	},
);

/** Upstream's `lo`: the text as is. */
const unpainted: Paint = (part) => [part];

/** Upstream's `fo`: code spans as its chip, the rest painted. */
function chipCode(text: string, paint: Paint, key: string): ReactNode[]
{
	if (text.includes("``")) return paint(text, 0);
	return chipCodeParts(text).map((part, index) =>
		part.isCode ? (
			<code key={`${key}-${index}`} dir="ltr" className={CODE_CHIP_CLASS}>
				{part.text}
			</code>
		) : (
			<Fragment key={`${key}-${index}`}>{paint(part.text, 0)}</Fragment>
		),
	);
}

/**
 * Upstream's `_i` (`vo` in c59c32499): `**text**` as `strong.font-medium` with code chips inside, the
 * rest as `fo`. Without a paint, when masking the read text (markup dropped) hides a secret the markup
 * split, the masked read text is drawn unstyled. With a paint, when `u9` of the masked read text differs
 * from the read text, the read text itself (unmasked) is painted unstyled.
 */
function chipText(text: string, paint: Paint | undefined): ReactNode[]
{
	const parts = boldParts(text);
	const read = parts.map((part) => chipPlainText(part.text)).join("");
	const masked = maskSecrets(read);
	if (paint === undefined && masked !== read) return [masked];
	if (paint !== undefined && revealSpoofing(masked) !== read) return paint(read, 0);
	const painter = paint ?? unpainted;
	return parts.map((part, index) =>
		part.bold ? (
			<strong key={index} className="font-medium">
				{chipCode(part.text, painter, String(index))}
			</strong>
		) : (
			<Fragment key={index}>{chipCode(part.text, painter, String(index))}</Fragment>
		),
	);
}

/**
 * Upstream's user turn paint (c8a6d9da5 `Z`): `xr` under the transcript's link policy, each secret cloaked behind
 * its own reveal button (live 2026-11-23) unless `nonInteractive`, with each `@[Title]` handed to the session
 * mention chip.
 */
function userPaint(nonInteractive: boolean): Paint
{
	const paint = linkPaint(
		{
			policy: "transcript",
			cloak: true,
			nonInteractive,
		},
	);
	return (part, at) =>
	{
		if (!part.includes("@[")) return paint(part, at);
		const nodes: ReactNode[] = [];
		let cursor = 0;
		for (const match of part.matchAll(SESSION_MENTION_PATTERN))
		{
			if (match.index > cursor) nodes.push(...paint(part.slice(cursor, match.index), at + cursor));
			nodes.push(
				<SessionMentionPill
					key={`${at}-sm${match.index}`}
					title={maskSecrets(match[1] ?? "")}
					raw={maskSecrets(match[0])}
				/>,
			);
			cursor = match.index + match[0].length;
		}
		if (cursor < part.length) nodes.push(...paint(part.slice(cursor), at + cursor));
		return nodes;
	};
}

/**
 * Upstream `X`'s file mentions (c8a6d9da5 `fe` > `R`): the text's `@path` mentions as chips, the runs between
 * through `paint`. Mentions are found in the whole text, so one inside a code span never draws.
 */
function mentionPaint(text: string, paint: Paint, nonInteractive: boolean): Paint
{
	const mentions = findUserFileMentions(text);
	if (mentions.length === 0) return paint;
	return (part, at) =>
	{
		const nodes: ReactNode[] = [];
		let cursor = 0;
		for (const mention of mentions)
		{
			const start = mention.index - at;
			if (start < cursor || start + mention.text.length > part.length) continue;
			if (start > cursor) nodes.push(...paint(part.slice(cursor, start), at + cursor));
			nodes.push(
				<UserFileMentionChip
					key={`${at}-f${start}`}
					text={maskSecrets(mention.text)}
					target={mention.target}
					folder={mention.folder}
					nonInteractive={nonInteractive}
				/>,
			);
			cursor = start + mention.text.length;
		}
		if (cursor === 0) return paint(part, at);
		if (cursor < part.length) nodes.push(...paint(part.slice(cursor), at + cursor));
		return nodes;
	};
}

/** Single-backtick code spans as code, the runs between through `paint` (and with `fileMentions`, `@path` chips). */
function renderInline(text: string, basePaint: Paint, nonInteractive = false, fileMentions = false): ReactNode[]
{
	const paint = fileMentions ? mentionPaint(text, basePaint, nonInteractive) : basePaint;
	const nodes: ReactNode[] = [];
	let cursor = 0;
	for (const match of text.matchAll(CODE_SPAN))
	{
		if (match.index > cursor) nodes.push(...paint(text.slice(cursor, match.index), cursor));
		nodes.push(<UserCodeSpan key={match.index} text={match[1] ?? ""} nonInteractive={nonInteractive} />);
		cursor = match.index + match[0].length;
	}
	if (cursor < text.length) nodes.push(...paint(text.slice(cursor), cursor));
	return nodes;
}

/** Upstream's list: a 6px-gap column of items whose text starts 20px in, the marker hanging in that padding. */
const LIST_CLASS =
	"text-body flex flex-col gap-[6px] ps-5 text-pretty [&>li]:whitespace-pre-wrap [&>li]:[overflow-wrap:anywhere]";

/**
 * Upstream's user text root: `div[data-testid=user-message]` grid > the 5px-gap block column > the
 * `gap-[inherit]` wrapper that spaces a prompt's paragraphs, lists and code snippets.
 */
function UserMessageText({children}: {children: ReactNode})
{
	return (
		<div data-testid="user-message" className="relative grid min-w-0 grid-cols-1 gap-2">
			<div className="flex min-w-0 flex-col gap-1.25">
				<div className="flex flex-col gap-[inherit] empty:hidden">{children}</div>
			</div>
		</div>
	);
}

/** Upstream's `G`: the bidi embedding, override and isolate controls. */
const LIST_BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;
/** Upstream's `He`: a leading run of URLs, `www.` words and `@…` / `/…` tokens. */
const LIST_LEAD = /^(?:\s*(?:(?:https?:\/\/|www\.)\S*|[@/]\S*))+/i;

/** Upstream's `K`: a list's direction from its first item, past any leading links and mentions. */
function listDir(text: string): "rtl" | "ltr" | undefined
{
	const bare = text.replace(LIST_BIDI_CONTROLS, "");
	return firstStrongDir(bare.replace(LIST_LEAD, ""), 80) ?? firstStrongDir(bare, 80);
}

/** Upstream's list items: "* " or a canonical "N. ", indented in 3-space steps (a bare marker only on the last line). */
const BULLET_ITEM = /^((?: {3})*)\*(?: (.*))?$/;
const ORDERED_ITEM = /^((?: {3})*)(\d+)\.(?: (.*))?$/;

interface ListEntry
{
	level: number;
	ordered: boolean;
	/** The ordered item's number. */
	start: number;
	text: string;
}

function listEntry(line: string, isLast: boolean): ListEntry | null
{
	const bullet = BULLET_ITEM.exec(line);
	if (bullet !== null && (bullet[2] !== undefined || isLast))
	{
		return {
			level: (bullet[1] ?? "").length / 3,
			ordered: false,
			start: 1,
			text: bullet[2] ?? "",
		};
	}
	const ordered = ORDERED_ITEM.exec(line);
	const number = ordered?.[2];
	if (ordered === null || number === undefined || String(Number(number)) !== number) return null;
	if (ordered[3] === undefined && !isLast) return null;
	return {
		level: (ordered[1] ?? "").length / 3,
		ordered: true,
		start: Number(number),
		text: ordered[3] ?? "",
	};
}

type Block =
	|
	  {
			kind: "text";
			text: string;
	  }
	|
	  {
			kind: "list";
			entries: ListEntry[];
	  };

/**
 * Split a prompt into runs of literal text and the lists upstream lifts out of
 * it (its `ccd_user_message_lists_main` parser). A list starts with a top-level
 * item at the start of the prompt or after a blank line, never straight after
 * text; it takes deeper items and continuation lines, and ends at a blank line.
 */
function splitBlocks(text: string): Block[]
{
	const lines = text.split("\n");
	const blocks: Block[] = [];
	let textLines: string[] = [];
	const flushText = () =>
	{
		while (textLines.at(-1)?.trim() === "") textLines.pop();
		if (textLines.length > 0)
			blocks.push(
				{
					kind: "text",
					text: textLines.join("\n"),
				},
			);
		textLines = [];
	};
	let i = 0;
	for (let head = lines[i]; head !== undefined; head = lines[i])
	{
		const first = listEntry(head, i === lines.length - 1);
		const afterText = (textLines.at(-1)?.trim() ?? "") !== "";
		if (first?.level !== 0 || afterText)
		{
			textLines.push(head);
			i++;
			continue;
		}
		flushText();
		const entries = [first];
		i++;
		for (let line = lines[i]; line !== undefined && line.trim() !== ""; line = lines[i])
		{
			const entry = listEntry(line, i === lines.length - 1);
			if (entry === null)
			{
				const last = defined(entries.at(-1), "a list has its first entry");
				last.text += `\n${line.trim()}`;
			}
			else
			{
				const parent = entries.at(-1)?.level ?? 0;
				entries.push(
					{
						...entry,
						level: Math.min(entry.level, parent + 1),
					},
				);
			}
			i++;
		}
		while (lines[i]?.trim() === "") i++;
		blocks.push(
			{
				kind: "list",
				entries,
			},
		);
	}
	flushText();
	return blocks;
}

/**
 * Upstream's `g` (cf0c05813): a list item's text with each numeric line isolated left to right, so a phone number
 * or amount keeps its order in a right-to-left list. Over 200 segments, or text that must stay whole, is one run.
 */
function renderItemText(text: string, nonInteractive: boolean, fileMentions: boolean): ReactNode[]
{
	const inline = (part: string) => renderInline(part, userPaint(nonInteractive), nonInteractive, fileMentions);
	const segments = splitNumericLines(text);
	if (!segments.some((segment) => segment.numeric) || segments.length > LINE_SPAN_MAX_LINES || mustStayWhole(text))
		return inline(text);
	return segments.map((segment, index) =>
		segment.numeric ? (
			// oxlint-disable-next-line react/no-array-index-key -- the segments are fixed for one text
			<span key={index} dir="ltr">
				{inline(segment.text)}
			</span>
		) : (
			// oxlint-disable-next-line react/no-array-index-key -- the segments are fixed for one text
			<Fragment key={index}>{inline(segment.text)}</Fragment>
		),
	);
}

/** Runs of same-kind sibling entries at `level`, each with the deeper entries under it. */
function renderList(
	entries: readonly ListEntry[],
	level: number,
	key: number,
	nonInteractive: boolean,
	fileMentions: boolean,
): ReactNode[]
{
	const lists: ReactNode[] = [];
	let index = 0;
	while (index < entries.length)
	{
		const head = defined(entries[index], "index is in range");
		const items: ReactNode[] = [];
		while (index < entries.length)
		{
			const entry = defined(entries[index], "index is in range");
			if (entry.level !== level || entry.ordered !== head.ordered) break;
			let end = index + 1;
			while (end < entries.length && defined(entries[end], "end is in range").level > level) end++;
			items.push(
				<li key={index}>
					{renderItemText(entry.text, nonInteractive, fileMentions)}
					{renderList(entries.slice(index + 1, end), level + 1, index, nonInteractive, fileMentions)}
				</li>,
			);
			index = end;
		}
		const listKey = `${key}-${level}-${lists.length}`;
		const dir = listDir(head.text);
		lists.push(
			head.ordered ? (
				<ol
					key={listKey}
					dir={dir}
					start={head.start === 1 ? undefined : head.start}
					className={`epitaxy-user-list list-decimal ${LIST_CLASS}`}
				>
					{items}
				</ol>
			) : (
				<ul key={listKey} dir={dir} className={`epitaxy-user-list list-disc ${LIST_CLASS}`}>
					{items}
				</ul>
			),
		);
	}
	return lists;
}

const UserCodeBlock = lazy(async () =>
	import("./user-code-block").then((module) => (
	{
		default: module.UserCodeBlock,
	})),
);

/**
 * Upstream's user-message fence: a column-0 run of 3+ backticks with a spaceless
 * info string, closed by the same run alone on its line. An unclosed fence stays text.
 */
const FENCE = /^(`{3,})(\S*)\n([\s\S]*?)\n\1[ \t]*$/gm;

type Segment =
	|
	  {
			kind: "text";
			text: string;
	  }
	|
	  {
			kind: "code";
			code: string;
			lang: string;
	  };

/** Split out the fences, trimming the text between them, as upstream does before parsing lists. */
function splitFences(text: string): Segment[]
{
	const segments: Segment[] = [];
	let cursor = 0;
	const pushText = (part: string) =>
	{
		const trimmed = part.trim();
		if (trimmed !== "")
			segments.push(
				{
					kind: "text",
					text: trimmed,
				},
			);
	};
	for (const match of text.matchAll(FENCE))
	{
		pushText(text.slice(cursor, match.index));
		const code = (match[3] ?? "").replace(/\r?\n$/, "").replace(/\r(?!\n)/g, "\u240d");
		const info = match[2] ?? "";
		segments.push(
			{
				kind: "code",
				code,
				lang: info === "" ? "text" : info,
			},
		);
		cursor = match.index + match[0].length;
	}
	pushText(text.slice(cursor));
	return segments;
}

interface UserTextProps
{
	text: string;
	prefix?: ReactNode;
	/** Upstream's `nonInteractive` (queued or pending prompts): code spans never become file links. */
	nonInteractive?: boolean;
	/** Upstream's `fileMentions` (a real, non-derived prompt): `@path` mentions draw as file chips. */
	fileMentions?: boolean;
}

/**
 * A user prompt as upstream shows it: ``` fences as code snippets, lists in the
 * text between them drawn as lists, the rest kept as typed.
 */
export function UserPlainText({text, prefix, nonInteractive = false, fileMentions = false}: UserTextProps)
{
	// Upstream (live 2026-11-23) cloaks each secret in a user turn behind its own reveal button; a queued or
	// pending prompt (`nonInteractive`) stays masked with plain `XF`.
	return (
		<UserMessageText>
			<UserPlainBlocks
				text={nonInteractive ? maskSecrets(text) : text}
				prefix={prefix}
				nonInteractive={nonInteractive}
				fileMentions={fileMentions}
			/>
		</UserMessageText>
	);
}

function UserPlainBlocks({text, prefix, nonInteractive = false, fileMentions = false}: UserTextProps)
{
	const segments = text.includes("```") ? splitFences(text) : [];
	if (!segments.some((segment) => segment.kind === "code"))
		return (
			<UserTextBlocks text={text} prefix={prefix} nonInteractive={nonInteractive} fileMentions={fileMentions} />
		);
	const prefixed = segments[0]?.kind === "text";
	return (
		<>
			{!prefixed && prefix !== undefined && <p className={USER_PARAGRAPH_CLASS}>{prefix}</p>}
			{segments.map((segment, index) =>
			{
				if (segment.kind === "text")
				{
					return (
						<div key={index} className="flex flex-col gap-1.25">
							<UserTextBlocks
								text={segment.text}
								prefix={index === 0 ? prefix : undefined}
								nonInteractive={nonInteractive}
								fileMentions={fileMentions}
							/>
						</div>
					);
				}
				return (
					<div
						key={index}
						data-user-code-block={segment.lang}
						className="epitaxy-diff overflow-clip rounded-r4"
					>
						<Suspense
							fallback={
								<pre className="font-mono text-[12px]/[17px] whitespace-pre-wrap">
									{maskSecrets(segment.code)}
								</pre>
							}
						>
							<UserCodeBlock code={maskSecrets(segment.code)} lang={segment.lang} />
						</Suspense>
					</div>
				);
			})}
		</>
	);
}

/**
 * Text as upstream shows it: its lists drawn as lists, the rest kept as typed.
 * Other markdown syntax stays literal; only backtick code spans (plus an
 * optional leading slash-command chip) are styled and bare http(s) URLs outside
 * code spans become accent links.
 */
function UserTextBlocks({text, prefix, nonInteractive = false, fileMentions = false}: UserTextProps)
{
	const blocks = splitBlocks(text);
	if (!blocks.some((block) => block.kind === "list"))
	{
		return (
			<p className={USER_PARAGRAPH_CLASS}>
				<ParagraphBody
					text={text}
					prefix={prefix}
					nonInteractive={nonInteractive}
					fileMentions={fileMentions}
				/>
			</p>
		);
	}
	const leadingPrefix = prefix !== undefined && blocks[0]?.kind === "list";
	return (
		<>
			{leadingPrefix && <p className={USER_PARAGRAPH_CLASS}>{prefix}</p>}
			{blocks.map((block, index) =>
			{
				if (block.kind === "text")
				{
					return (
						<p key={index} className={USER_PARAGRAPH_CLASS}>
							<ParagraphBody
								text={block.text}
								prefix={index === 0 ? prefix : undefined}
								nonInteractive={nonInteractive}
								fileMentions={fileMentions}
							/>
						</p>
					);
				}
				return renderList(block.entries, 0, index, nonInteractive, fileMentions);
			})}
		</>
	);
}

/**
 * A paragraph's contents: the prefix chip, then the inline text. Upstream's `Je` splits a paragraph with a
 * right-to-left letter (`We`) into block line spans, each rendered alone, the prefix only on the first.
 */
function ParagraphBody({text, prefix, nonInteractive = false, fileMentions = false}: UserTextProps)
{
	const lines = rtlLineSplit(text);
	if (lines === null)
		return (
			<>
				{prefix}
				{prefix !== undefined && text !== "" && " "}
				{renderInline(text, userPaint(nonInteractive), nonInteractive, fileMentions)}
			</>
		);
	return lines.map((line, index) => (
		// oxlint-disable-next-line react/no-array-index-key -- the lines are fixed for one text
		<span key={index} className={LINE_SPAN_CLASS} data-code-line-group="">
			{index === 0 && prefix}
			{index === 0 && prefix !== undefined && " "}
			{renderInline(line, userPaint(nonInteractive), nonInteractive, fileMentions)}
		</span>
	));
}
