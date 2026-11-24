/** Upstream shared-5 `gI`: elements left out of copied HTML, such as a cloak's reveal button. */
export const COPY_UNWRAP_ATTR = "data-copy-unwrap";

/** The parts of a copy event the handler touches, so a test can pass a stub. */
interface CopyEventLike
{
	clipboardData: Pick<DataTransfer, "setData"> | null;
	preventDefault(): void;
}

/**
 * Upstream shared-5 `gI`: a copied selection leaves out every `[data-copy-unwrap]` element, such as a
 * secret cloak's reveal button. Selections without one keep the browser's own copy.
 */
export function handleCopyUnwrap(doc: Document, event: CopyEventLike): void
{
	const selection = doc.getSelection();
	if (selection === null || selection.rangeCount === 0 || selection.isCollapsed || event.clipboardData === null)
		return;
	const container = doc.createElement("div");
	for (let index = 0; index < selection.rangeCount; index++)
		container.append(selection.getRangeAt(index).cloneContents());
	const unwrapped = container.querySelectorAll(`[${COPY_UNWRAP_ATTR}]`);
	if (unwrapped.length === 0) return;
	for (const element of unwrapped) element.remove();
	event.preventDefault();
	event.clipboardData.setData("text/html", container.innerHTML);
	event.clipboardData.setData("text/plain", selection.toString());
}

export function installCopyUnwrap(doc: Document): () => void
{
	const onCopy = (event: ClipboardEvent) =>
	{
		handleCopyUnwrap(doc, event);
	};
	doc.addEventListener("copy", onCopy);
	return () =>
	{
		doc.removeEventListener("copy", onCopy);
	};
}
