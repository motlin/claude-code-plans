import {stripAnsi} from "./ansi-codes";
import {defined} from "./defined";
import {maskSecrets} from "./secret-mask";

export interface NotebookCell
{
	id: string;
	source: string;
	/** Undefined when the CLI names none, which it does for Python. */
	language: string | undefined;
	output: string;
}

export interface NotebookCells
{
	cells: NotebookCell[];
	/** The line `truncateResult` ends a cut-off result with. */
	more: string | undefined;
}

const CUT_MARKER = /\n(\.\.\. \(\d+ more lines\))$/;

/** Upstream `pf`: drop leading blank lines but keep the first line's indent. */
function trimBlankEdges(text: string): string
{
	return text.replace(/^(?:[ \t]*\n)+/, "").trimEnd();
}

/**
 * Upstream `pN`: the cells in a Read of an `.ipynb`, or null when the result is not
 * tagged cells. Upstream parses the whole result. Ours can be cut to a number of lines,
 * so the last cell of a cut result may lack its closing tag.
 */
export function notebookCells(filePath: string, result: string): NotebookCells | null
{
	if (!filePath.toLowerCase().endsWith(".ipynb") || !result.startsWith("<cell id=")) return null;

	const more = CUT_MARKER.exec(result)?.[1];
	const text = result.replace(CUT_MARKER, "");
	const openingTag =
		/<cell id="([^"\n]*)">(?:<cell_type>([a-z]+)<\/cell_type>)?(?:<language>([^<\n]+)<\/language>)?/g;
	const cells: NotebookCell[] = [];

	let opening = openingTag.exec(text);
	while (opening !== null)
	{
		const id = defined(opening[1], "cell id group missing");
		const closingTag = `</cell id="${id}">`;
		const sourceStart = openingTag.lastIndex;
		const closingIndex = text.indexOf(closingTag, sourceStart);
		if (closingIndex === -1 && more === undefined) return null;

		const sourceEnd = closingIndex === -1 ? text.length : closingIndex;
		const outputStart = closingIndex === -1 ? text.length : closingIndex + closingTag.length;
		openingTag.lastIndex = outputStart;
		const next = openingTag.exec(text);
		cells.push(
			{
				id,
				source: trimBlankEdges(text.slice(sourceStart, sourceEnd)),
				language: opening[2] === "markdown" ? "markdown" : opening[3]?.toLowerCase(),
				output: trimBlankEdges(text.slice(outputStart, next?.index)),
			},
		);
		opening = next;
	}

	return {
		cells,
		more,
	};
}

/** Upstream `he`: what the body's Copy button copies. */
export function notebookCopyText(cells: NotebookCell[]): string
{
	return cells
		.flatMap((cell) => [maskSecrets(cell.source), maskSecrets(stripAnsi(cell.output))])
		.filter((text) => text !== "")
		.join("\n");
}
