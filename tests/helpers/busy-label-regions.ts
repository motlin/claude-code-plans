/** The text of each busy-label live region mounted straight on the body: empty until its announce delay passes. */
export function bodyBusyLabelRegions(): (string | null)[]
{
	return [...document.body.querySelectorAll(":scope > span.sr-only[role=status][aria-live=polite]")].map(
		(region) => region.textContent,
	);
}
