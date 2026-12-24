import type {GhosttyAppearance} from "../lib/server-fns";
import {type TerminalCursorStyle, useTerminalPrefs} from "../lib/terminal-prefs";

const CARET_SHAPES =
{
	block: "h-full w-full",
	bar: "h-full w-px",
	underline: "h-px w-full",
} satisfies Record<TerminalCursorStyle, string>;

/**
 * Upstream's terminal loading placeholder: the theme background with a
 * caret in the cursor colour and the stored cursor style and blink, laid over
 * the terminal until the first output arrives.
 */
export function TerminalPlaceholder({appearance}: {appearance: GhosttyAppearance | null})
{
	const {cursorStyle, cursorBlink} = useTerminalPrefs();
	const theme = appearance?.theme;
	return (
		<div
			role="status"
			aria-label="Loading"
			data-testid="terminal-pane-placeholder"
			className="absolute inset-0 rounded-b-[inherit] bg-surface-1 p-2"
			style={
				theme
					?
						{
							backgroundColor: theme.background,
						}
					: undefined
			}
		>
			<span
				aria-hidden="true"
				data-blink={cursorBlink}
				data-cursor-style={cursorStyle}
				dir="ltr"
				className="pointer-events-none flex h-[1lh] w-[1ch] items-end opacity-50"
				style={
				{
					fontFamily: appearance?.fontFamily,
					fontSize: appearance?.fontSize,
					lineHeight: "normal",
				}}
			>
				<span
					className={`bg-[var(--color-primary)] ${CARET_SHAPES[cursorStyle]}${cursorBlink ? " terminal-caret" : ""}`}
					style={
						theme
							?
								{
									backgroundColor: theme.cursor ?? theme.foreground,
								}
							: undefined
					}
				/>
			</span>
		</div>
	);
}
