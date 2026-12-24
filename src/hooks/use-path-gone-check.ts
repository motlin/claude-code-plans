import {QueryClientContext} from "@tanstack/react-query";
import {useContext, useRef, useState} from "react";

import {isFileRefGone} from "../lib/api/file-refs";

/** Upstream's fresh "is this path gone?" check for a file menu: pass `onOpenChange` to the menu's root. */
export function usePathGoneCheck(path: string | undefined):
{
	gone: boolean;
	onOpenChange: (open: boolean) => void;
}
{
	const queryClient = useContext(QueryClientContext);
	const [gone, setGone] = useState(false);
	const latestCheck = useRef<Promise<boolean> | null>(null);
	return {
		gone,
		onOpenChange: (open) =>
		{
			if (!open || path === undefined || queryClient === undefined) return;
			setGone(false);
			const check = isFileRefGone(queryClient, path);
			latestCheck.current = check;
			void check.then((isGone) =>
			{
				if (latestCheck.current === check) setGone(isGone);
			});
		},
	};
}
