import {type NotebookCells, notebookCopyText} from "../../lib/notebook-cells";
import {maskSecrets} from "../../lib/secret-mask";
import {CodeTile} from "../code-tile";
import {PlainText} from "./plain-text";
import {ToolBodyCopyButton, TruncatedFilePathHeader} from "./shared";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

/**
 * Upstream `m3` and `mi`: a notebook Read's cells as code tiles, each followed by its output. A markdown cell
 * shows its source, not rendered markdown. The path row sits over the cells and Copy beside them; the card cell pads both.
 */
export function NotebookBody({filePath, notebook}: {filePath: string; notebook: NotebookCells})
{
	const scroll = useToolOutputScroll("notebook");
	return (
		<div className="flex w-full">
			<div className="flex-1 min-w-0 flex flex-col justify-center epitaxy-code-size gap-md text-code">
				<div data-find-omitted="" className="flex min-w-0">
					<TruncatedFilePathHeader filePath={filePath} />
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
			<ToolBodyCopyButton text={notebookCopyText(notebook.cells)} />
		</div>
	);
}
