import {pageIsRtl} from "../../lib/page-direction";
import {stripMemoryTags} from "../../lib/task-checklist";
import type {ToolBodyKind} from "../../lib/tool-body-kind";
import {CodeTile} from "../code-tile";
import {linkifyToolText} from "../linkify-plain";
import {InlineMarkdown} from "./inline-markdown";
import {PlainText} from "./plain-text";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

/** Upstream `Wv`: JSON in the shared code tile, with no leading element. */
function JsonTile({code}: {code: string})
{
	return (
		<div className="p-px">
			<CodeTile code={code} lang="json" />
		</div>
	);
}

/**
 * Upstream `Vv` (was `aS`): a generic tool body by kind, inside the 400px "Tool output" scroller. Markdown renders
 * in primary ink as cds Prose size sm, its heading tags one level down and announced under level 3; JSON as a code
 * tile, or (when too long or holding a secret, left-to-right on an RTL page) in `epitaxy-code-size text-code` like
 * columns text, so Settings > Code font size reaches both; plain text bare. Non-markdown text goes through the
 * transcript's plain renderer: ANSI painted, secrets cloaked, and plain runs linking at most 200 URLs.
 */
export function ToolOutputBody({body}: {body: ToolBodyKind})
{
	const json = body.kind === "json";
	const scroll = useToolOutputScroll("details");
	return (
		<div {...TOOL_OUTPUT_REGION} {...scroll} className={TOOL_OUTPUT_CLAMP} style={TOOL_OUTPUT_MASK}>
			{body.kind === "markdown" ? (
				<div className="whitespace-normal text-primary">
					<InlineMarkdown text={stripMemoryTags(body.text)} headingsUnder={3} prose />
				</div>
			) : body.kind === "json" && body.tile ? (
				<JsonTile code={body.text} />
			) : (
				<div
					{...((json || body.columns) &&
					{
						className: "epitaxy-code-size text-code",
					})}
					{...(json &&
						pageIsRtl() &&
						{
							dir: "ltr",
						})}
				>
					<PlainText renderPlain={linkifyToolText}>{body.text}</PlainText>
				</div>
			)}
		</div>
	);
}
