import type React from "react";
import {useCallback, useId, useLayoutEffect, useRef, useState} from "react";
import {defined} from "../lib/defined";
import {CdsButton} from "./ui/button";

/** Upstream folds a bubble whose content is taller than this. */
const FOLD_THRESHOLD_PX = 300;
/** Once a bubble overflows it stays foldable this far below the threshold, so it doesn't flicker at the limit. */
const FOLD_SLACK_PX = 3;
/** The folded height: upstream's `max(threshold - 100, 60)`. */
const FOLD_HEIGHT_PX = 200;
/** Upstream's inline clamp; `.cds-message-folded` in globals.css reads the variable to fade the last 3rem. */
const FOLDED_STYLE =
{
	maxHeight: FOLD_HEIGHT_PX,
	"--user-message-clamp": `${FOLD_HEIGHT_PX}px`,
} as React.CSSProperties;

/** Upstream's collapse wrapper classes at rest: the bubble's ground for its children, and the fold hook. */
const FOLDABLE_CLASS = "ground-next cds-message-foldable";
/** The same wrapper as a column, when quotes lead the message. */
const QUOTED_FOLDABLE_CLASS = "ground-next flex flex-col gap-1.25 cds-message-foldable";
const BODY_CLASS = "cds-user-message-body";

/**
 * The height of `measured` with nothing cut: `[data-cds-folded]` cuts the message's quotes (globals.css), so it comes
 * off `root` for the reading, with the box pinned at its present height meanwhile.
 */
function uncutHeight(root: HTMLElement, measured: HTMLElement): number
{
	if (!root.hasAttribute("data-cds-folded") || root.querySelector(".cds-attachment-passage") === null)
		return measured.scrollHeight;
	const {maxHeight} = root.style;
	root.style.maxHeight = `${root.offsetHeight}px`;
	root.removeAttribute("data-cds-folded");
	const height = measured.scrollHeight;
	root.setAttribute("data-cds-folded", "");
	root.style.maxHeight = maxHeight;
	return height;
}

/** What upstream takes out of the tab order inside a folded message. */
const TABBABLE_SELECTOR =
	'a[href], area[href], button, input, select, textarea, summary, iframe, embed, audio[controls], video[controls], [role="button"], [role="link"], [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])';

/**
 * Upstream's demoteControls: keep everything inside a folded message out of the tab order, controls added later
 * included, until the returned cleanup gives each its own tabindex back. Focus already inside calls `onFocusInside`
 * instead, since hiding the focused control would strand it.
 */
function demoteControls(root: HTMLElement, onFocusInside: () => void): () => void
{
	const previousTabIndexes = new Map<HTMLElement, string | null>();
	const demote = () =>
	{
		if (root.contains(document.activeElement))
		{
			onFocusInside();
			return;
		}
		for (const control of root.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR))
		{
			if (previousTabIndexes.has(control) || control.tabIndex < 0) continue;
			previousTabIndexes.set(control, control.getAttribute("tabindex"));
			control.setAttribute("tabindex", "-1");
		}
	};
	demote();
	const observer = new MutationObserver(demote);
	observer.observe(
		root,
		{
			childList: true,
			subtree: true,
		},
	);
	return () =>
	{
		observer.disconnect();
		for (const [control, previous] of previousTabIndexes)
		{
			// Something else has set it since: leave that value alone.
			if (control.getAttribute("tabindex") !== "-1") continue;
			if (previous === null) control.removeAttribute("tabindex");
			else control.setAttribute("tabindex", previous);
		}
	};
}

/**
 * Upstream's UserMessage body: `div#id.ground-next.cds-message-foldable` (the clamp added while folded) > the quotes
 * that lead the message, then `div.cds-user-message-body`; after the fold a "Message collapsed" note for screen readers
 * while folded, and the Show more button, a flex item of the bubble. Null `children` is a message of only quotes, which
 * folds without cutting them.
 */
export function TruncatedContent({quotes = null, children}: {quotes?: React.ReactNode; children: React.ReactNode})
{
	const id = useId();
	const foldRef = useRef<HTMLDivElement>(null);
	const [{overflows, expanded}, setFold] = useState(
		{
			overflows: false,
			expanded: false,
		},
	);
	const folded = overflows && !expanded;
	const hasQuotes = quotes !== null;
	const hasBody = children !== null;

	const expand = useCallback(() =>
	{
		setFold((fold) => (
		{
			...fold,
			expanded: true,
		}));
	}, []);

	const bodyRef = useCallback(
		(body: HTMLDivElement) =>
		{
			// The fold's own ref attaches after its children's.
			const root = defined(body.parentElement, "the message body has no fold around it");
			const measure = () =>
			{
				const height = uncutHeight(root, hasQuotes ? root : body);
				// A hidden body has no height, which says nothing about its content.
				if (height === 0) return;
				setFold((fold) =>
				{
					const nextOverflows = height > FOLD_THRESHOLD_PX - (fold.overflows ? FOLD_SLACK_PX : 0);
					if (nextOverflows === fold.overflows) return fold;
					return {
						overflows: nextOverflows,
						expanded: false,
					};
				});
			};
			measure();
			const observer = new ResizeObserver(measure);
			for (const child of root.children) observer.observe(child);
			return () =>
			{
				observer.disconnect();
			};
		},
		[hasQuotes],
	);

	useLayoutEffect(() =>
	{
		const root = foldRef.current;
		if (!folded || root === null) return undefined;
		return demoteControls(root, expand);
	}, [folded, expand]);

	return (
		<>
			<div
				id={id}
				ref={foldRef}
				className={`${hasQuotes ? QUOTED_FOLDABLE_CLASS : FOLDABLE_CLASS}${folded ? " cds-message-folded overflow-hidden" : ""}`}
				data-cds-folded={folded && hasBody ? "" : undefined}
				style={folded ? FOLDED_STYLE : undefined}
				onFocusCapture={
					folded
						? (event) =>
							{
								if (event.target.matches(":focus-visible")) expand();
							}
						: undefined
				}
			>
				{hasQuotes && (
					<div data-cds="UserMessageQuotes" className="flex flex-col gap-1.25 cds-message-quotes">
						{quotes}
					</div>
				)}
				<div ref={bodyRef} className={hasBody ? BODY_CLASS : `${BODY_CLASS} hidden`}>
					{children}
				</div>
			</div>
			{folded && (
				<span data-find-omitted="" className="sr-only select-none">
					Message collapsed
				</span>
			)}
			{overflows && (
				<CdsButton
					variant="ghost"
					size="xs"
					aria-expanded={expanded}
					aria-controls={id}
					data-testid="user-message-show-more"
					data-find-omitted=""
					onClick={() =>
					{
						setFold((fold) => (
						{
							...fold,
							expanded: !fold.expanded,
						}));
					}}
					className="self-start -ms-pad-md print:hidden"
				>
					{expanded ? "Show less" : "Show more"}
				</CdsButton>
			)}
		</>
	);
}
