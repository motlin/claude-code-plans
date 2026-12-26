import type {ComponentProps} from "react";

import {Icon} from "./ui/icon";

/** Upstream's 16px accent "+" (`K`, chunk cb90c7581) in a line's gutter; the caller positions it. */
export function AddCommentButton({
	"aria-label": ariaLabel,
	style,
	onMouseDown,
	onClick,
}: Pick<ComponentProps<"button">, "style" | "onMouseDown" | "onClick"> &
{
	"aria-label": string;
})
{
	return (
		<button
			type="button"
			aria-label={ariaLabel}
			onMouseDown={onMouseDown}
			onClick={onClick}
			className="flex size-4 cursor-pointer items-center justify-center rounded bg-fill-accent text-on-accent hover:bg-fill-accent-hover"
			style={style}
		>
			<Icon name="Add" size="sm" bold />
		</button>
	);
}
