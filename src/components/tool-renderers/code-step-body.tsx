import type {CSSProperties, ReactNode} from "react";
import {CODE_CARD_BG_FALLBACK, useCodeThemeBackground, useCodeThemeVars} from "../../hooks/use-code-theme-background";
import {CODE_TILE_CLASS, SELF_CLAMPED_CODE_TILE_CLASS, TOOL_CODE_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

/**
 * Upstream `ct` in a card: a Read, Edit, Write or NotebookEdit body, its path row flush over a bordered code tile on
 * the code theme's background. The tile scrolls and fades only its bottom edge, with a strip in its own background,
 * unless it is `selfClamped`: then it is a plain box, and what it holds scrolls on its own.
 */
export function CodeStepBody({
	header,
	selfClamped = false,
	children,
}: {
	header: ReactNode;
	selfClamped?: boolean;
	children: ReactNode;
})
{
	const themeVars = useCodeThemeVars();
	const background = `var(--code-fence-bg, ${useCodeThemeBackground(CODE_CARD_BG_FALLBACK)})`;
	const tileStyle: CSSProperties =
	{
		...themeVars,
		background,
	};
	return (
		<>
			<div data-find-omitted="" className="flex items-center gap-1 pb-xs">
				{header}
			</div>
			{selfClamped ? (
				<div className={SELF_CLAMPED_CODE_TILE_CLASS} style={tileStyle}>
					{children}
				</div>
			) : (
				<ScrollingCodeTile background={background} tileStyle={tileStyle}>
					{children}
				</ScrollingCodeTile>
			)}
		</>
	);
}

function ScrollingCodeTile({
	background,
	tileStyle,
	children,
}: {
	background: string;
	tileStyle: CSSProperties;
	children: ReactNode;
})
{
	const scroll = useToolOutputScroll("code");
	const style =
	{
		...tileStyle,
		"--scroll-fade-strip-color": background,
	} as CSSProperties;
	return (
		<div {...TOOL_CODE_REGION} {...scroll} className={CODE_TILE_CLASS} style={style}>
			{children}
			<div aria-hidden="true" className="scroll-fade-strip-bottom scroll-fade-size-10 print:hidden" />
		</div>
	);
}
