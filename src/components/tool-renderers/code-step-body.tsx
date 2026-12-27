import type {CSSProperties, ReactNode} from "react";
import {CODE_CARD_BG_FALLBACK, useCodeThemeBackground, useCodeThemeVars} from "../../hooks/use-code-theme-background";
import {CODE_TILE_CLASS, TOOL_CODE_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

/**
 * Upstream `ct` in a card: a Read, Edit, Write or NotebookEdit body, its path row flush over a bordered code tile on
 * the code theme's background. The tile fades only its bottom edge, with a strip in its own background. No children
 * draws the row alone.
 */
export function CodeStepBody({header, children}: {header: ReactNode; children?: ReactNode})
{
	const scroll = useToolOutputScroll("code");
	const themeVars = useCodeThemeVars();
	const background = `var(--code-fence-bg, ${useCodeThemeBackground(CODE_CARD_BG_FALLBACK)})`;
	const tileStyle =
	{
		...themeVars,
		background,
		"--scroll-fade-strip-color": background,
	} as CSSProperties;
	return (
		<>
			<div data-find-omitted="" className="flex items-center gap-1 pb-xs">
				{header}
			</div>
			{children !== undefined && (
				<div {...TOOL_CODE_REGION} {...scroll} className={CODE_TILE_CLASS} style={tileStyle}>
					{children}
					<div aria-hidden="true" className="scroll-fade-strip-bottom scroll-fade-size-10 print:hidden" />
				</div>
			)}
		</>
	);
}
