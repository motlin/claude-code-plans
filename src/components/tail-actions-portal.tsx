import {useContext, useState, useSyncExternalStore, type ReactNode} from "react";
import {createPortal} from "react-dom";

import {TailActionsOutletContext, TranscriptLastRowContext} from "./tail-actions-context";

const noSubscribe = () => () => undefined;
const noElement = () => null;

/**
 * Upstream's tail-actions `elementFor`: the last row's message actions portal into `transcript-tail-actions`, below the
 * turn box, while that outlet exists; otherwise they render in place. Moving between the two mounts them anew, so
 * actions holding focus stay in the outlet after a newer row arrives, until focus leaves them.
 */
export function TailActionsPortal({children}: {children: ReactNode}): ReactNode
{
	const outlet = useContext(TailActionsOutletContext);
	const last = useContext(TranscriptLastRowContext);
	const element = useSyncExternalStore(outlet?.subscribe ?? noSubscribe, outlet?.get ?? noElement, noElement);
	/** The outlet element these actions were focused in. */
	const [focusedIn, setFocusedIn] = useState<HTMLElement | null>(null);
	if (element === null || (!last && focusedIn !== element)) return children;
	return createPortal(
		<div
			className="contents"
			onFocusCapture={() =>
			{
				setFocusedIn(element);
			}}
			onBlurCapture={(event) =>
			{
				if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
				setFocusedIn(null);
			}}
		>
			{children}
		</div>,
		element,
	);
}
