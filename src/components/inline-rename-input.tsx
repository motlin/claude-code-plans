import {useLayoutEffect, useRef} from "react";

import {useEmojiShortcodeField} from "../hooks/use-emoji-shortcode-field";

const INPUT_CLASS =
	"hide-focus-ring min-w-0 w-full flex-1 border-none bg-transparent p-0 text-primary outline-none [font:inherit]";

/** Upstream's terminal tab rename field, which leaves the box around it to the tab. */
const BARE_INPUT_CLASS = "w-full min-w-0 border-0 bg-transparent p-0 text-start text-body text-primary outline-none";

/** The text's first letter is right-to-left (Hebrew, Arabic and their presentation forms). */
const STARTS_RIGHT_TO_LEFT = /^\P{L}*[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/u;

/** How a rename settled: by Enter or Escape, by focus leaving the field, or by the field going away. */
export type RenameSettledBy = "key" | "blur" | "unmount";

/**
 * claude.ai/code's inline rename: an unbordered input in the title's own font
 * that opens with the whole text selected. Enter commits and Escape cancels;
 * blur commits unless `blurCancels`, and so does unmounting under
 * `commitOnUnmount`. Only the first of those counts. `bare`
 * takes upstream's terminal tab field instead, which also follows the
 * direction of the text it opens with.
 */
export function InlineRenameInput({
	value,
	onCommit,
	onCancel,
	className,
	ariaLabel = "Rename",
	blurCancels = false,
	commitOnUnmount = false,
	bare = false,
}: {
	value: string;
	onCommit: (value: string, settledBy: RenameSettledBy) => void;
	onCancel: () => void;
	className?: string;
	ariaLabel?: string;
	blurCancels?: boolean;
	commitOnUnmount?: boolean;
	bare?: boolean;
})
{
	const ref = useRef<HTMLInputElement>(null);
	const settled = useRef(false);

	useLayoutEffect(() =>
	{
		ref.current?.focus();
		ref.current?.select();
	}, []);

	// The field is uncontrolled: settling reads its value.
	const emojiPopup = useEmojiShortcodeField(ref, () => undefined);

	const baseClass = bare ? BARE_INPUT_CLASS : INPUT_CLASS;

	const settle = (commit: boolean, settledBy: RenameSettledBy) =>
	{
		if (settled.current) return;
		settled.current = true;
		if (commit) onCommit(ref.current?.value ?? value, settledBy);
		else onCancel();
	};

	const settleOnUnmount = useRef<(() => void) | null>(null);
	settleOnUnmount.current = () =>
	{
		if (commitOnUnmount) settle(true, "unmount");
	};
	// A layout effect's cleanup runs while the input is still attached to its ref.
	useLayoutEffect(
		() => () =>
		{
			settleOnUnmount.current?.();
		},
		[],
	);

	return (
		<>
			<input
				ref={ref}
				type="text"
				aria-label={ariaLabel}
				defaultValue={value}
				dir={bare && STARTS_RIGHT_TO_LEFT.test(value) ? "rtl" : undefined}
				className={className ? `${baseClass} ${className}` : baseClass}
				onClick={(event) =>
				{
					event.preventDefault();
					event.stopPropagation();
				}}
				onKeyDown={(event) =>
				{
					event.stopPropagation();
					// Enter and Escape settle the IME's candidate, not the rename.
					if (event.nativeEvent.isComposing) return;
					if (event.key === "Enter")
					{
						event.preventDefault();
						settle(true, "key");
					}
					else if (event.key === "Escape")
					{
						event.preventDefault();
						settle(false, "key");
					}
				}}
				onBlur={() =>
				{
					settle(!blurCancels, "blur");
				}}
			/>
			{emojiPopup}
		</>
	);
}
