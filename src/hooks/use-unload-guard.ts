import {useEffect} from "react";

function askBeforeUnload(event: BeforeUnloadEvent): void
{
	event.preventDefault();
	// oxlint-disable-next-line typescript/no-deprecated -- browsers that predate `preventDefault()` here ask only when it is set
	event.returnValue = true;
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
