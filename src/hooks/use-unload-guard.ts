import {useEffect} from "react";

function askBeforeUnload(event: BeforeUnloadEvent): void
{
	event.preventDefault();
}

/** While active, reloading or closing the tab shows the browser's "Leave site?" dialog (upstream `px`). */
export function useUnloadGuard(active: boolean): void
{
	useEffect(() =>
	{
		if (!active) return undefined;
		window.addEventListener("beforeunload", askBeforeUnload);
		return () =>
		{
			window.removeEventListener("beforeunload", askBeforeUnload);
		};
	}, [active]);
}
