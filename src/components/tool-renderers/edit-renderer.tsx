import {useMemo} from "react";
import {editDiffEntries, joinedEditSides} from "../../lib/session-utils";
import {inputString} from "../../lib/tool-utils";
import {EditToolBody} from "./edit-tool-body";
import type {ToolRendererProps} from "./types";

export function EditRenderer({toolCall}: ToolRendererProps)
{
	const {input} = toolCall;
	const {oldStr, newStr} = useMemo(() => joinedEditSides(editDiffEntries(input)), [input]);
	return (
		<EditToolBody
			toolCall={toolCall}
			filePath={inputString(input, "file_path") ?? ""}
			oldStr={oldStr}
			newStr={newStr}
		/>
	);
}
