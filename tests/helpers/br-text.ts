/** An element's text with each `<br>` read back as the newline it draws (user text renders line breaks as `<br>`). */
export function brText(element: Element | null | undefined): string | undefined
{
	if (element == null) return undefined;
	const clone = element.cloneNode(true);
	if (!(clone instanceof Element)) throw new Error("an element clones to an element");
	for (const br of clone.querySelectorAll("br")) br.replaceWith("\n");
	return clone.textContent;
}
