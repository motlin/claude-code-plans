import type {KeyboardEvent, ReactNode, Ref} from "react";

import type {RowUnderPrompt} from "../lib/turn-mark-outlet";
import {CHAT_LIST_COLUMN_CLASS} from "../lib/transcript-width";
import {AwayRecapCard, type AwayRecapCardProps} from "./away-recap-card";

/** Upstream's sticky top (live 2026-12-19): 5px below the top fade. */
const TRANSCRIPT_STICKY_TOP_CLASS = "top-[calc(max(var(--epitaxy-top-fade-height,0px),var(--fade-top,0px))+5px)]";

/** Upstream's surface: a ::before behind the cards, inset by pad-md until the slot sticks to the top. */
const CARDS_SURFACE_CLASS =
	"[container-type:scroll-state] before:absolute before:inset-0 before:-z-1 before:mt-[var(--cds-pad-md)] before:bg-[var(--epitaxy-transcript-surface,var(--color-surface-1))] [@container_scroll-state(stuck:top)]:before:mt-0";

/**
 * Upstream `hTe`: the inline approval cards stick under the top fade; `epitaxy-transcript-cards` (globals.css) moves them
 * below the tail turn and chrome when they hold a tool card in flow or a question card.
 */
const CARDS_CLASS = `${CHAT_LIST_COLUMN_CLASS} w-full sticky epitaxy-transcript-cards ${TRANSCRIPT_STICKY_TOP_CLASS} ${CARDS_SURFACE_CLASS}`;

/** Upstream `mTe`: a turn gap above the chrome, or `mt-xs` under a tail turn whose actions are shown. */
const CHROME_CLASS = `${CHAT_LIST_COLUMN_CLASS} flex w-full flex-col gap-[var(--chat-turn-gap)] pt-[var(--chat-turn-gap)] [[data-transcript-tail-turn]:has(>[data-transcript-last-row-controls]:not(:empty))+&]:pt-0 [[data-transcript-tail-turn]:has(>[data-transcript-last-row-controls]:not(:empty))+&]:mt-xs empty:hidden epitaxy-tail-strip`;

const PART_CLASS = `${CHAT_LIST_COLUMN_CLASS} w-full empty:hidden`;

/**
 * Upstream `dh`: which `_underPrompt` rule (globals.css) sets --under-prompt on the tail while the busy line under a
 * card stands in for a row that sits right under the prompt: now, or while that row is carried away.
 */
const UNDER_PROMPT_CLASS: Readonly<Record<RowUnderPrompt, string>> =
{
	now: "epitaxy-tail-under-prompt",
	whileRowAway: "epitaxy-tail-under-prompt-while-row-away",
};

/**
 * Upstream `bh`: which `_turnBoxUnderPrompt` rule (globals.css) starts the turn box gap-xs below a plan-carried row that
 * sits right under the prompt: now, or while that row is carried away and its home is left empty.
 */
const TURN_BOX_UNDER_PROMPT_CLASS: Readonly<Record<RowUnderPrompt, string>> =
{
	now: "epitaxy-tail-turn-box-under-prompt",
	whileRowAway: "epitaxy-tail-turn-box-while-row-away",
};

/** Upstream `Xt`: Home and End inside a card stay in the card instead of jumping the feed. */
function stopHomeEnd(event: KeyboardEvent)
{
	if (event.key === "Home" || event.key === "End") event.stopPropagation();
}

/** Upstream's shared-arm part props: a continuation of the last turn for feed navigation. */
const CONTINUES_TURN =
{
	"data-find-omitted": "",
	"data-transcript-continues-turn": "",
	role: "presentation",
	onKeyDown: stopHomeEnd,
} as const;

/**
 * Upstream's after-rows block (`w8` in its legacy arm's `transcript-after-rows`): what the session draws below its last
 * row. Before-cards, then the sticky inline approval cards, the tail turn (the turn box, when any, with the last turn's
 * actions outlet under it), the tail chrome (working line and mark outlet) and what follows the chrome. Each part
 * carries its own chat column.
 */
export function TranscriptAfterRows({
	beforeCards,
	cards,
	turnBox,
	awayRecap,
	chrome,
	afterChrome,
	workingLineIsRow = false,
	turnBoxUnderPrompt,
	rowByCardUnderPrompt,
	actionsOutletRef,
}: {
	beforeCards?: ReactNode;
	cards?: ReactNode;
	turnBox?: ReactNode;
	/** Upstream's `awayRecap` tail row, drawn here at the top of the chrome, above the working line. */
	awayRecap?: AwayRecapCardProps | undefined;
	/** `undefined` draws no chrome without a recap; anything else, `null` included, draws the (possibly empty) chrome. */
	chrome?: ReactNode;
	/**
	 * Upstream's `afterChrome`: drawn below the chrome, where --after-tail-gap tells it whether the chrome shows. Its only
	 * upstream filler is the `code-under-reply-banner-v1` offer (placement `code-under-reply`, zone `code.nextStep`), a
	 * server-targeted suggestion with no local source, so the session page passes nothing here.
	 */
	afterChrome?: ReactNode;
	/** Upstream `workingLineIsRow`: the working line is a transcript row, so the tail takes `_rowOverhang`. */
	workingLineIsRow?: boolean;
	/** Upstream `turnBoxUnderPrompt`: set only while the plan box carries the marked row. */
	turnBoxUnderPrompt?: RowUnderPrompt | undefined;
	/** Upstream `rowByCardUnderPrompt`: set only while the busy line sits under a card holding the tail. */
	rowByCardUnderPrompt?: RowUnderPrompt | undefined;
	actionsOutletRef?: Ref<HTMLDivElement>;
})
{
	const chromeShown = chrome !== undefined || awayRecap !== undefined;
	if (beforeCards == null && cards == null && turnBox == null && !chromeShown && afterChrome == null) return null;
	const tailClass = [
		"epitaxy-tail-actions-shown flex flex-col [reading-flow:source-order]!",
		workingLineIsRow ? "epitaxy-tail-row-overhang" : null,
		turnBoxUnderPrompt === undefined ? null : TURN_BOX_UNDER_PROMPT_CLASS[turnBoxUnderPrompt],
		rowByCardUnderPrompt === undefined ? null : UNDER_PROMPT_CLASS[rowByCardUnderPrompt],
	]
		.filter((part) => part !== null)
		.join(" ");
	return (
		// Upstream's block is a positioned flow root, so its parts' margins stay inside it.
		<div
			data-testid="transcript-after-rows"
			className="flow-root"
			style={
			{
				position: "relative",
			}}
		>
			<div
				data-testid="transcript-before-cards"
				data-transcript-before-cards=""
				{...CONTINUES_TURN}
				className={PART_CLASS}
			>
				{beforeCards}
			</div>
			{/* Upstream's tail: a turn box below a plan-carried row that sat under the prompt starts gap-xs below it; while the
			    last row's actions show, --tail-actions is 1 (globals.css) for the idle line's and the row's overhangs */}
			<div data-transcript-tail="" className={tailClass}>
				<div
					data-testid="transcript-trailing-slot"
					data-find-omitted=""
					data-transcript-cards=""
					data-transcript-continues-turn=""
					role="presentation"
					onKeyDown={stopHomeEnd}
					className={CARDS_CLASS}
					// Upstream's layer-aware z-index: one above the transcript layer.
					style={
					{
						zIndex: 1,
					}}
				>
					{cards}
				</div>
				<div className="epitaxy-transcript-under-cards">
					{/* Upstream's tail slot is always set on Code: a finished turn's actions still portal in below an empty box.
					    `group/msg` is local's name for upstream's `group/message-row`, so hovering the box reveals the actions. */}
					<div data-transcript-tail-turn="" className="group/msg flex w-full flex-col gap-xs">
						<div data-testid="transcript-tail-slot" data-find-omitted="" className={PART_CLASS}>
							{/* Upstream's tail slot always holds an approval slot's `contents` wrapper, with the turn box when any,
							    so the slot is never :empty and the turn's gap-xs sits above the actions even on an idle turn. */}
							<div data-inline-approval-slot="">
								<div className="contents">{turnBox}</div>
							</div>
						</div>
						<div
							ref={actionsOutletRef}
							data-testid="transcript-tail-actions"
							data-find-omitted=""
							data-transcript-last-row-controls=""
							className={PART_CLASS}
						/>
					</div>
					{chromeShown && (
						<div data-testid="transcript-tail-chrome" {...CONTINUES_TURN} className={CHROME_CLASS}>
							{awayRecap !== undefined && <AwayRecapCard key={awayRecap.sessionId} {...awayRecap} />}
							{chrome}
						</div>
					)}
					{afterChrome != null && (
						<div data-transcript-after-tail="" {...CONTINUES_TURN} className={PART_CLASS}>
							{afterChrome}
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
