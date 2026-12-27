import {type NotebookCells, notebookCopyText} from "../../lib/notebook-cells";
import {maskSecrets} from "../../lib/secret-mask";
import {CodeTile} from "../code-tile";
import {PlainText} from "./plain-text";
import {CopyButton, TruncatedFilePathHeader} from "./shared";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

/**
 * Upstream `m3` and `mi`: a notebook Read's cells as code tiles, each followed by its output. A markdown cell
 * shows its source, not rendered markdown.
 */
export function NotebookBody({filePath, notebook}: {filePath: string; notebook: NotebookCells})
{
	const scroll = useToolOutputScroll("notebook");
	return (
		<div className="epitaxy-code-size flex flex-col gap-md px-p6 py-p5 text-code">
			<div className="flex items-center gap-g3">
				<TruncatedFilePathHeader filePath={filePath} />
				<CopyButton text={notebookCopyText(notebook.cells)} />
			</div>
			<div
				{...TOOL_OUTPUT_REGION}
				{...scroll}
				className={`${TOOL_OUTPUT_CLAMP} flex flex-col gap-md p-px`}
				style={TOOL_OUTPUT_MASK}
			>
				{notebook.cells.map((cell) => (
					<div key={cell.id} className="flex min-w-0 flex-col gap-xs">
						<CodeTile
							code={maskSecrets(cell.source)}
							lang={cell.language ?? "python"}
							prose={cell.language === "markdown"}
						/>
						{cell.output !== "" && (
							<div
								dir="ltr"
								className="whitespace-pre-wrap break-words [font-variant-ligatures:none] text-secondary"
							>
								<PlainText>{cell.output}</PlainText>
							</div>
						)}
					</div>
				))}
				{notebook.more !== undefined && (
					<div data-find-omitted="" className="text-secondary">
						{notebook.more}
					</div>
				)}
			</div>
		</div>
	);
}
