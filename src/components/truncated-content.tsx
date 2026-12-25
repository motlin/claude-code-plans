import type React from "react";
import {useCallback, useId, useState} from "react";
import {CdsButton} from "./ui/button";

/** Upstream folds a bubble whose content is taller than this. */
const FOLD_THRESHOLD_PX = 300;
/** The folded height: upstream's `max(threshold - 100, 60)`. */
const FOLD_HEIGHT_PX = 200;
/** Upstream's collapse wrapper classes at rest: the bubble's ground for its children, and the fold hook. */
const FOLDABLE_CLASSES = "ground-next cds-message-foldable";
/** Upstream's inline clamp; `.cds-message-folded` in globals.css reads the variable to fade the last 3rem. */
const FOLDED_STYLE =
{
	maxHeight: FOLD_HEIGHT_PX,
	"--user-message-clamp": `${FOLD_HEIGHT_PX}px`,
} as React.CSSProperties;

/**
 * Upstream's UserMessage body: `div#id.ground-next.cds-message-foldable` (the clamp added while folded) >
 * `div.cds-user-message-body`, then a "Message collapsed" note for screen readers while folded, and the Show more
 * button, a flex item of the bubble.
 */
export function TruncatedContent({children}: {children: React.ReactNode})
{
	const id = useId();
	const [overflows, setOverflows] = useState(false);
	const [expanded, setExpanded] = useState(false);
	const folded = overflows && !expanded;

	const measureRef = useCallback((node: HTMLDivElement | null) =>
	{
		if (node) setOverflows(node.scrollHeight > FOLD_THRESHOLD_PX);
	}, []);

	return (
		<>
			<div
				id={id}
				ref={measureRef}
				className={folded ? `${FOLDABLE_CLASSES} cds-message-folded overflow-hidden` : FOLDABLE_CLASSES}
				data-cds-folded={folded ? "" : undefined}
				style={folded ? FOLDED_STYLE : undefined}
			>
				<div className="cds-user-message-body">{children}</div>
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
						setExpanded((value) => !value);
					}}
					className="self-start -ms-pad-md print:hidden"
				>
					{expanded ? "Show less" : "Show more"}
				</CdsButton>
			)}
		</>
	);
}
