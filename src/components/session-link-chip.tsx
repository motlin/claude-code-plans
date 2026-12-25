import {PreviewCard} from "@base-ui/react/preview-card";
import {Link} from "@tanstack/react-router";
import {Archive} from "lucide-react";
import
{
	Children,
	isValidElement,
	type KeyboardEvent,
	type MouseEvent,
	type ReactElement,
	type ReactNode,
	type RefObject,
	useRef,
	useState,
} from "react";

import {isSessionLinkText, renderChipTitleHtml, SESSION_CHIP_STATE_LABELS} from "../lib/session-chip-label";
import {formatNarrowRelativeTime} from "../lib/relative-time";
import type {SessionLinkChipState, SessionLinkTarget} from "../lib/session-link-href";
import
{
	CHIP_INTERACTIVE,
	CHIP_LABEL,
	CHIP_MUTED,
	CHIP_PROSE,
	CHIP_PROSE_MUTED,
	CHIP_PROSE_STATIC,
	CHIP_STATIC,
	CHIP_WORDS,
} from "./session-link-chip-classes";
import
{
	CHIP_CARD_WIDTH,
	CLOSE_DELAY_MS,
	COLLISION_PADDING,
	POPUP_CLASS,
	SESSION_HOVER_CARD,
} from "./session-hover-card-classes";
import {SessionStateIcon} from "./status-dot";
import {useLayerClass} from "./ui/layer-depth";

export type {SessionLinkChipState} from "../lib/session-link-href";

function nodeText(node: ReactNode): string
{
	let text = "";
	Children.forEach(node, (child) =>
	{
		if (typeof child === "string" || typeof child === "number") text += String(child);
		else if (
			isValidElement<
			{
				children?: ReactNode;
			}>(child)
		)
			text += nodeText(child.props.children);
	});
	return text;
}

/* Upstream `jn`/`An`: Space activates an anchor chip on keyup, once per press. */
function onAnchorKeyDown(event: KeyboardEvent<HTMLAnchorElement>): void
{
	const target = event.currentTarget;
	if (event.key !== " ")
	{
		delete target.dataset["spaceDown"];
		return;
	}
	event.preventDefault();
	if (!event.repeat) target.dataset["spaceDown"] = "";
}

function onAnchorKeyUp(event: KeyboardEvent<HTMLAnchorElement>): void
{
	const target = event.currentTarget;
	const spaceDown = target.dataset["spaceDown"] !== undefined;
	delete target.dataset["spaceDown"];
	if (spaceDown && event.key === " " && !event.defaultPrevented) target.click();
}

export interface SessionLinkChipProps
{
	sessionId: string;
	title?: string;
	state?: SessionLinkChipState;
	/** The chip's session is the one open in the main view. */
	isOpen?: boolean;
	/** An external link, opened in a new tab. */
	href?: string;
	/** An in-app route, followed with the router. */
	internalTo?: string;
	onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
	onContextMenu?: (event: MouseEvent<HTMLElement>) => void;
	menuOpen?: boolean;
	/** The message holding the chip is still streaming: a muted span with no link. */
	writing?: boolean;
	/** Just the words: no link, status or current marker. */
	wordsOnly?: boolean;
	labelSource?: "title" | "children";
	/**
	 * `pill` is upstream's default face; `prose` is the face assistant prose takes (the `prose-link-chips` gate): the
	 * words as a cds TextLink, outside the prose styles.
	 */
	face?: "pill" | "prose";
	/** The linked session as the index knows it, which the chip's hover card shows; absent shows no card. */
	card?: SessionLinkTarget;
	/** Upstream `hoverCardDisabled`: no card, e.g. while the chip's menu is open. */
	hoverCardDisabled?: boolean;
	children?: ReactNode;
}

/** Upstream `Ft`: the status pill's tone; the rest take `bg-alpha-1`. */
const PILL_TONES: Partial<Record<SessionLinkChipState, string>> =
{
	awaiting: "var(--upstream-warning)",
	ready: "var(--upstream-accent)",
	error: "var(--upstream-text-danger)",
};

const PILL_CLASS =
	"inline-flex w-fit max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-md py-0.5";

/** The chip's label span and the words inside it, which the card reads to decide whether to repeat the title. */
interface ChipLabelRefs
{
	label: RefObject<HTMLSpanElement | null>;
	words: RefObject<HTMLSpanElement | null>;
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

/** Upstream `hn`: a standalone `code` span or `**bold**` run, whose markers the rendered words drop. */
const TITLE_MARKUP =
	/(?<![^\s(])(?:`(?=\S)(.+?)(?<=\S)`|\*\*(?=[\p{L}\p{N}])(.+?)(?<=[\p{L}\p{N}])\*\*)(?![^\s).,:;!?])/gu;

/**
 * Upstream `gn`: the card shows the title only when the chip's label is clipped or its words differ from it, as is
 * or with its markup stripped.
 */
function cardTitle({label, words}: ChipLabelRefs, title: string): string
{
	const labelEl = label.current;
	const wordsEl = words.current;
	if (labelEl === null || wordsEl === null || labelEl.scrollWidth > labelEl.clientWidth) return title;
	const shown = collapse(wordsEl.textContent);
	return shown === collapse(title) || shown === collapse(title.replace(TITLE_MARKUP, "$1$2")) ? "" : title;
}

function CardStateGlyph({state}: {state: SessionLinkChipState})
{
	return state === "archived" ? (
		<Archive aria-hidden="true" size={12} className="text-muted-as-secondary" />
	) : (
		<SessionStateIcon kind={state} live={false} />
	);
}

/**
 * Upstream's chip status card (cb461d362 `Lt`): the title when the chip doesn't already show it, then a footnote
 * row with the state pill (tinted for awaiting/ready/error) and the narrow relative time of the last activity.
 */
function ChipStatusCard({target, refs}: {target: SessionLinkTarget; refs: ChipLabelRefs})
{
	const [title] = useState(() => cardTitle(refs, target.title));
	const [now] = useState(() => Date.now());
	const tone = PILL_TONES[target.state];
	const updatedAt = Date.parse(target.updatedAt);
	return (
		<span className="flex max-w-full flex-col gap-0.5">
			{title !== "" && (
				<span data-chip-card-title="" className="line-clamp-2 break-words text-body-medium text-primary">
					{title}
				</span>
			)}
			<span className="flex items-center gap-sm text-footnote text-muted-as-secondary">
				<span
					className={tone === undefined ? `${PILL_CLASS} bg-alpha-1` : PILL_CLASS}
					style={
						tone === undefined
							? undefined
							:
								{
									color: tone,
									backgroundColor: `color-mix(in srgb, ${tone} 18%, transparent)`,
								}
					}
				>
					<span aria-hidden="true" className="flex shrink-0 items-center justify-center">
						<span
							data-session-state={target.state}
							className="inline-flex size-3 shrink-0 items-center justify-center"
						>
							<CardStateGlyph state={target.state} />
						</span>
					</span>
					<span className="min-w-0 truncate">{SESSION_CHIP_STATE_LABELS[target.state] ?? "Idle"}</span>
				</span>
				<span className="shrink-0 whitespace-nowrap">
					<time data-cds="RelativeTime" dateTime={target.updatedAt}>
						{formatNarrowRelativeTime(updatedAt, now)}
					</time>
				</span>
			</span>
		</span>
	);
}

/** Upstream's cds hover card around the chip (`Wl`): 500ms in, 200ms out, 0-320px wide. */
function ChipHoverCard({
	root,
	target,
	refs,
	disabled,
}: {
	root: ReactElement<Record<string, unknown>>;
	target: SessionLinkTarget;
	refs: ChipLabelRefs;
	disabled: boolean;
})
{
	const layer = useLayerClass("popover");
	const [open, setOpen] = useState(false);
	return (
		<PreviewCard.Root open={open && !disabled} onOpenChange={setOpen}>
			<PreviewCard.Trigger render={root} delay={SESSION_HOVER_CARD.other.delay} closeDelay={CLOSE_DELAY_MS} />
			<PreviewCard.Portal>
				<PreviewCard.Positioner
					align="start"
					sideOffset={6}
					collisionPadding={COLLISION_PADDING}
					data-cds-portal=""
					className={layer}
				>
					<PreviewCard.Popup data-session-chip-card="" className={`${POPUP_CLASS} ${CHIP_CARD_WIDTH}`}>
						<ChipStatusCard target={target} refs={refs} />
					</PreviewCard.Popup>
				</PreviewCard.Positioner>
			</PreviewCard.Portal>
		</PreviewCard.Root>
	);
}

/**
 * Upstream claude.ai/code's shared session link chip (`kn` in cb8c5a88f), in its pill or prose face. A session
 * chip in Code shows no leading mark (no Code chunk provides the kind icon), so it never takes upstream's `ln` (`gap-0.75 ps-1`).
 */
export function SessionLinkChip({
	sessionId: _sessionId,
	card,
	hoverCardDisabled = false,
	...props
}: SessionLinkChipProps)
{
	const label = useRef<HTMLSpanElement>(null);
	const words = useRef<HTMLSpanElement>(null);
	const refs: ChipLabelRefs =
	{
		label,
		words,
	};
	const root = chipRoot(props, refs);
	return card === undefined || props.wordsOnly === true ? (
		root
	) : (
		<ChipHoverCard root={root} target={card} refs={refs} disabled={hoverCardDisabled} />
	);
}

function chipRoot(
	{
		title,
		state,
		isOpen = false,
		href,
		internalTo,
		onClick,
		onContextMenu,
		menuOpen = false,
		writing = false,
		wordsOnly = false,
		labelSource = "title",
		face = "pill",
		children,
	}: Omit<SessionLinkChipProps, "sessionId" | "card" | "hoverCardDisabled">,
	refs: ChipLabelRefs,
): ReactElement<Record<string, unknown>>
{
	const status = wordsOnly ? undefined : state;
	const trimmedTitle = title?.trim() ?? "";
	let label: ReactNode;
	if (labelSource === "title" && trimmedTitle !== "")
	{
		label = (
			<span
				ref={refs.words}
				dangerouslySetInnerHTML={
				{
					__html: renderChipTitleHtml(trimmedTitle),
				}}
			/>
		);
	}
	else if (labelSource === "title" && isSessionLinkText(nodeText(children)))
	{
		label = <span ref={refs.words}>session</span>;
	}
	else
	{
		label = <span ref={refs.words}>{children}</span>;
	}
	const statusLabel = status === undefined ? null : SESSION_CHIP_STATE_LABELS[status];
	const prose = face === "prose";
	// Upstream `Z`'s children: the mark slot (`ft`, empty for a Code session chip), then the label wrapper.
	const marked = (
		<>
			<span className="contents" />
			<span ref={refs.label} className={prose ? undefined : CHIP_LABEL}>
				{label}
				{statusLabel !== null && (
					<span className="contents">
						<span className="sr-only select-none"> — {statusLabel}</span>
					</span>
				)}
			</span>
		</>
	);
	const linked = !wordsOnly && !writing;
	const element = chipElement(
		{
			linked,
			prose,
			writing,
			internalTo,
			href,
			onClick,
			body: prose && linked ? <span className={CHIP_WORDS}>{marked}</span> : marked,
			shared:
			{
				"data-testid": "session-chip",
				"aria-current": !wordsOnly && isOpen ? ("true" as const) : undefined,
				"aria-busy": status === "running" ? true : undefined,
				...(menuOpen &&
				{
					"data-menu-open": "",
				}),
				onContextMenu,
			},
		},
	);
	// Upstream's prose link renderer keeps the chip out of the prose styles.
	return prose ? <span data-not-prose="">{element}</span> : element;
}

interface ChipElementParts
{
	linked: boolean;
	prose: boolean;
	writing: boolean;
	internalTo: string | undefined;
	href: string | undefined;
	onClick: SessionLinkChipProps["onClick"];
	body: ReactNode;
	shared:
	{
		"data-testid": string;
		"aria-current": "true" | undefined;
		"aria-busy": true | undefined;
		"data-menu-open"?: string;
		onContextMenu: SessionLinkChipProps["onContextMenu"];
	};
}

function chipElement({
	linked,
	prose,
	writing,
	internalTo,
	href,
	onClick,
	body,
	shared: attrs,
}: ChipElementParts): ReactElement<Record<string, unknown>>
{
	const shared =
	{
		...attrs,
		className: prose ? CHIP_PROSE : CHIP_INTERACTIVE,
		...(prose &&
		{
			"data-cds": "TextLink",
		}),
	};

	if (linked && internalTo !== undefined)
	{
		return (
			<Link to={internalTo} activeProps={{}} onKeyDown={onAnchorKeyDown} onKeyUp={onAnchorKeyUp} {...shared}>
				{body}
			</Link>
		);
	}
	if (linked && onClick !== undefined)
	{
		return (
			<button type="button" onClick={onClick} {...shared}>
				{body}
			</button>
		);
	}
	if (linked && href !== undefined)
	{
		return (
			<a
				href={href}
				target="_blank"
				rel="noreferrer"
				onKeyDown={onAnchorKeyDown}
				onKeyUp={onAnchorKeyUp}
				{...shared}
			>
				{body}
			</a>
		);
	}
	const quiet = prose ? (writing ? CHIP_PROSE_MUTED : CHIP_PROSE_STATIC) : writing ? CHIP_MUTED : CHIP_STATIC;
	return (
		<span {...attrs} className={quiet} data-chip-muted={writing ? "" : undefined}>
			{body}
		</span>
	);
}
