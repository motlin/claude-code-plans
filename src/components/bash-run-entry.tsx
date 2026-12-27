import type {ReactNode} from "react";

import {diffOutputMode} from "../lib/diff-output-segments";
import {stripAnsi} from "../lib/ansi-codes";
import {FenceTile} from "./code-tile";
import {PlainText} from "./tool-renderers/plain-text";
import {ToolBodyCopyButton} from "./tool-renderers/shared";
import {useToolOutputScroll} from "./tool-renderers/tool-output-scroll";

/** Upstream c5071af19 `v0(1)`: the room the output box keeps for its Copy. */
const COPY_ROOM =
{
	paddingInlineEnd: "calc(var(--cds-h-control)*1 + 3px*0 + var(--cds-pad-xs)*3 + 2px)",
};

/** A `!` command that is one `/word` is a slash command, which upstream draws as plain text. */
const SLASH_WORD_RE = /^\/[^/\s]+$/;

/**
 * Upstream c3fef5c6f `mG`: a `!` command's transcript entry, its command as a highlighted tile over an outlined box
 * holding its output. An empty `command` draws the box alone; an undefined `output` (no output record) the tile alone.
 * `commandAction` and `outputAction` are local extras, positioned over the tile and the output box.
 */
export function BashRunEntry({
	command,
	output,
	commandAction,
	outputAction,
}: {
	command: string;
	output: string | undefined;
	commandAction?: ReactNode;
	outputAction?: ReactNode;
})
{
	// Local extra: the box keeps its scroll position when the transcript remounts the row.
	const scroll = useToolOutputScroll("stdout");
	const slashWord = SLASH_WORD_RE.test(command);
	return (
		<div className="epitaxy-code-size relative max-w-full w-full select-text">
			{command && <FenceTile code={command} lang={slashWord ? "text" : "bash"} action={commandAction} />}
			{output !== undefined && (
				<div className="group/body mt-1.25 flex flex-col gap-1.25 first:mt-0">
					<div className="relative">
						<div
							{...scroll}
							className="text-code px-[calc(var(--cds-pad-lg)+1ch)] rounded-lg epitaxy-card-outline-overlay overflow-clip max-h-100 overflow-y-auto py-1.25"
							style={output ? COPY_ROOM : undefined}
						>
							<pre
								dir={output && !slashWord ? "ltr" : undefined}
								className="text-code text-secondary whitespace-pre-wrap break-words"
							>
								{output ? <PlainText diff={diffOutputMode(command)}>{output}</PlainText> : "No output"}
							</pre>
						</div>
						{output && (
							<div className="absolute end-1 top-1">
								<ToolBodyCopyButton compact text={() => stripAnsi(output)} />
							</div>
						)}
						{outputAction}
					</div>
				</div>
			)}
		</div>
	);
}
