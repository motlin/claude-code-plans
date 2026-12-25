import {useEffect, useRef} from "react";

import {setSidebarMenuOpen} from "../lib/sidebar-menu-open";

/**
 * Upstream `AG`: a row's menu, context menu or dialog holds the sidebar's `overflowMenuOpen` while open, and
 * releases it when it closes or the row unmounts with it open.
 */
export function useSidebarMenuOpenWhile(open: boolean): void
{
	const reported = useRef(false);
	useEffect(() =>
	{
		if (open === reported.current) return;
		reported.current = open;
		setSidebarMenuOpen(open);
	}, [open]);
	useEffect(
		() => () =>
		{
			if (reported.current) setSidebarMenuOpen(false);
		},
		[],
	);
}
