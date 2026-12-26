import {tileLanguage} from "../../lib/code-tile-language";
import {inputString} from "../../lib/tool-utils";
import {EditToolBody} from "./edit-tool-body";
import type {ToolRendererProps} from "./types";

/**
 * A NotebookEdit as its cell's diff, after upstream c254f7f8c `b` and `y`. Without the result's old source the new
 * source shows as pure additions, even for a delete.
 */
export function NotebookEditRenderer({toolCall}: ToolRendererProps)
{
	const {input, resultMeta} = toolCall;
	const oldSource = resultMeta?.notebookOldSource;
	const deleted = oldSource !== undefined && input["edit_mode"] === "delete";
	return (
		<EditToolBody
			toolCall={toolCall}
			filePath={inputString(input, "notebook_path") ?? ""}
			oldStr={oldSource ?? ""}
			newStr={deleted ? "" : (inputString(input, "new_source") ?? "")}
			language={
				input["cell_type"] === "markdown" ? "markdown" : tileLanguage(resultMeta?.notebookLanguage ?? "python")
			}
		/>
	);
}
