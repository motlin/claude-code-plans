import {useContext, useSyncExternalStore, type ReactNode} from "react";
import {createPortal} from "react-dom";

import {PortalDocumentContext} from "./portal-document-context";

function subscribeNever(): () => void
{
	return () =>
	{
	};
}

/**
 * Renders `position: fixed` UI into the `document.body` of the window it was opened
 * in (see {@link PortalDocumentContext}). The transcript scroller
 * carries `contain: strict`, which makes it the containing block for fixed
 * descendants, so anything fixed rendered inside it scrolls away with the
 * transcript instead of staying pinned to the viewport.
 *
 * Renders nothing during SSR and hydration, then portals on the client, inside
 * a `display: contents` wrapper marked `data-cds-portal`, as upstream's cds Portal
 * wrapper is, so outside-press checks skip portaled content.
 */
export function ViewportPortal({children}: {children: ReactNode})
{
	const isClient = useSyncExternalStore(
		subscribeNever,
		() => true,
		() => false,
	);
	const ownDocument = useContext(PortalDocumentContext);
	if (!isClient) return null;
	return createPortal(
		<div data-cds-portal="" className="contents">
			{children}
		</div>,
		(ownDocument ?? document).body,
	);
}
