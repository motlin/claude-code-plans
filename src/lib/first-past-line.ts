/** Upstream `F_`: the first element whose bottom passes the line, else the last one. */
export function firstPastLine(elements: readonly Element[], line: number): Element | undefined
{
	return elements.find((element) => element.getBoundingClientRect().bottom > line) ?? elements.at(-1);
}
