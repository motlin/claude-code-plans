import {ChevronDown} from "lucide-react";
import {useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject} from "react";
import {findScrollContainer} from "./scroll-container";
import {ScrollToBottomButton} from "./scroll-to-bottom-button";
import {SESSION_DOCK_COLUMN_CLASS, SESSION_DOCK_OVERFLOW_CLASS} from "./dock-tokens";
import {pinPromptInView} from "../lib/column-overflow";
import
{
	findCardActions,
	JUMP_CONTROL_MARGIN_PX,
	JUMP_NEAR_END_ATTR,
	JUMP_NEAR_END_MARGIN_PX,
	jumpControlShown,
	observeTranscriptEnd,
	TRANSCRIPT_CARDS_SELECTOR,
	TRANSCRIPT_END_SELECTOR,
	TRANSCRIPT_FOLLOWING_ATTR,
	type TranscriptEndState,
} from "../lib/transcript-end-observer";

function useScrollToBottom(anchorRef: RefObject<HTMLElement | null>, dockRef: RefObject<HTMLElement | null>)
{
	const [awayFromBottom, setAwayFromBottom] = useState(false);
	const scrollerRef = useRef<Element | null>(null);

	useEffect(() =>
	{
		const anchor = anchorRef.current;
		const scroller = findScrollContainer(anchor);
		scrollerRef.current = scroller;
		// The sticky footer is upstream's bottom overlay: at the end, the transcript stops at its top.
		// Resolve it from the dock, since the anchor can be an ancestor of the footer.
		const overlay = dockRef.current?.closest("[data-session-footer]") ?? null;
		const canObserve = typeof IntersectionObserver !== "undefined";
		let sentinel: Element | null = null;
		let cards: Element | null = null;
		let detach = () =>
		{
		};
		const followingHost = () => sentinel?.closest(`[${TRANSCRIPT_FOLLOWING_ATTR}]`) ?? null;
		const isFollowing = () => followingHost()?.getAttribute(TRANSCRIPT_FOLLOWING_ATTR) === "true";
		// The transcript can mount after the dock, so look for its end sentinel and cards block again on each scroll.
		const attach = () =>
		{
			const nextSentinel = scroller.querySelector(TRANSCRIPT_END_SELECTOR);
			const nextCards = scroller.querySelector(TRANSCRIPT_CARDS_SELECTOR);
			if (nextSentinel === sentinel && nextCards === cards) return;
			detach();
			detach = () =>
			{
			};
			sentinel = nextSentinel;
			cards = nextCards;
			if (nextSentinel === null || !canObserve) return;
			// Each observer reports only changes from here on.
			const unreported = (): TranscriptEndState => (
			{
				following: isFollowing(),
				showJumpControl: false,
				showBottomFade: false,
			});
			let endState = unreported();
			let cardActionsState: TranscriptEndState | null = null;
			const update = () =>
			{
				setAwayFromBottom(
					jumpControlShown(
						{
							end: endState,
							cardActions: cardActionsState,
						},
					),
				);
			};
			update();
			const end = observeTranscriptEnd(
				{
					scroller,
					sentinel: nextSentinel,
					overlay,
					isFollowing,
					nearEndHost: followingHost,
					onChange: (state) =>
					{
						endState = state;
						update();
					},
				},
			);
			let cardActions: Element | null = null;
			let cardActionsEnd: ReturnType<typeof observeTranscriptEnd> | null = null;
			const watchCardActions = () =>
			{
				const next = nextCards === null ? null : findCardActions(nextCards);
				if (next === cardActions) return;
				cardActionsEnd?.disconnect();
				cardActions = next;
				cardActionsState = next === null ? null : unreported();
				cardActionsEnd =
					next === null
						? null
						: observeTranscriptEnd(
								{
									scroller,
									sentinel: next,
									overlay,
									isFollowing,
									nearEndHost: () => null,
									onChange: (state) =>
									{
										cardActionsState = state;
										update();
									},
								},
							);
				update();
			};
			watchCardActions();
			const cardChanges = new MutationObserver(watchCardActions);
			if (nextCards !== null)
				cardChanges.observe(
					nextCards,
					{
						childList: true,
						subtree: true,
					},
				);
			const followChanges = new MutationObserver(() =>
			{
				end.refresh();
				cardActionsEnd?.refresh();
			});
			const host = followingHost();
			if (host !== null)
				followChanges.observe(
					host,
					{
						attributeFilter: [TRANSCRIPT_FOLLOWING_ATTR, JUMP_NEAR_END_ATTR],
					},
				);
			detach = () =>
			{
				end.disconnect();
				cardActionsEnd?.disconnect();
				cardChanges.disconnect();
				followChanges.disconnect();
			};
		};
		function check()
		{
			attach();
			if (sentinel !== null && canObserve) return;
			const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
			const margin =
				followingHost()?.hasAttribute(JUMP_NEAR_END_ATTR) === true
					? JUMP_NEAR_END_MARGIN_PX
					: JUMP_CONTROL_MARGIN_PX;
			setAwayFromBottom(distance > margin && !isFollowing());
		}
		check();
		scroller.addEventListener(
			"scroll",
			check,
			{
				passive: true,
			},
		);
		window.addEventListener(
			"resize",
			check,
			{
				passive: true,
			},
		);
		return () =>
		{
			detach();
			scroller.removeEventListener("scroll", check);
			window.removeEventListener("resize", check);
			scrollerRef.current = null;
		};
	}, [anchorRef, dockRef]);

	const scrollToBottom = useCallback((event: MouseEvent<HTMLButtonElement>) =>
	{
		const scroller = scrollerRef.current;
		if (!scroller) return;
		// The pill becomes inert near the end. Move its focus first so that change
		// does not interrupt the browser's smooth scroll or drop keyboard context.
		if (scroller instanceof HTMLElement && document.activeElement === event.currentTarget)
		{
			if (!scroller.hasAttribute("tabindex")) scroller.tabIndex = -1;
			scroller.focus(
				{
					preventScroll: true,
				},
			);
		}
		scroller.scrollTo(
			{
				top: scroller.scrollHeight,
				behavior: "smooth",
			},
		);
	}, []);

	/** Upstream's needs-input pill scrolls to the waiting question card rather than the end. */
	const scrollToRequest = useCallback(
		(event: MouseEvent<HTMLButtonElement>) =>
		{
			const card = scrollerRef.current?.querySelector('[data-approval-presentation="card"]');
			if (card === null || card === undefined) scrollToBottom(event);
			else
				card.scrollIntoView(
					{
						behavior: "smooth",
						block: "center",
					},
				);
		},
		[scrollToBottom],
	);

	return {
		awayFromBottom,
		scrollToBottom,
		scrollToRequest,
	};
}

const FADE = "transition-opacity duration-150";

/**
 * The bottom of the chat tile, modelled on claude.ai/code's composer dock: one
 * column on the transcript's measure holding the scroll-to-bottom pill and the
 * composer. The circular 36px pill is upstream's translucent blurred button
 * (dark oklab(.243 0 0/.8), 0.5px white/10 border, 8px blur, a luminosity-
 * blended arrow) with no tooltip. It sits 20px above the dock, centered, and fades in once the transcript's end is
 * more than 200px below the dock and the transcript is not following the end. After a Focus view rest, or a turn that
 * finished while the reader was not following, 48px is enough. While an approval card waits in the transcript, the pill
 * shows only once the card's actions are out of view.
 * While a question waits it is upstream's 24px "Needs your input" pill instead, which scrolls to the question's card.
 */
export function SessionDock({
	anchorRef,
	needsInput = false,
	children,
}: {
	anchorRef: RefObject<HTMLElement | null>;
	/** A question card waits for the reader's answer. */
	needsInput?: boolean;
	children?: ReactNode;
})
{
	const dockRef = useRef<HTMLDivElement>(null);
	const {awayFromBottom, scrollToBottom, scrollToRequest} = useScrollToBottom(anchorRef, dockRef);

	const pill = needsInput ? (
		<button
			type="button"
			aria-label="Needs your input. Scroll to the request"
			aria-hidden={awayFromBottom ? undefined : true}
			inert={!awayFromBottom}
			tabIndex={awayFromBottom ? 0 : -1}
			onClick={scrollToRequest}
			className={`absolute -top-8 left-1/2 z-[1] inline-flex h-6 in-data-box-over:hidden -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded bg-surface-3 px-1.5 text-secondary shadow-[inset_0_0_0_1px_var(--color-border),0_1px_2px_rgb(0_0_0/0.05)] ${FADE} ${
				awayFromBottom ? "opacity-100" : "pointer-events-none opacity-0"
			}`}
		>
			<span aria-hidden="true" className="size-[6px] shrink-0 rounded-full bg-fill-accent" />
			<span className="text-footnote">Needs your input</span>
			<ChevronDown aria-hidden="true" className="size-3" />
		</button>
	) : (
		<ScrollToBottomButton visible={awayFromBottom} onClick={scrollToBottom} />
	);

	// Upstream's chat column wraps the dock so a dock taller than its room scrolls instead of hiding the prompt.
	return (
		<div ref={dockRef} className={SESSION_DOCK_OVERFLOW_CLASS}>
			<div
				ref={pinPromptInView}
				data-epitaxy-chat-column=""
				data-box-column=""
				className={SESSION_DOCK_COLUMN_CLASS}
			>
				{pill}
				{children}
			</div>
		</div>
	);
}
