import type {MouseEvent} from "react";

import {Icon} from "./ui/icon";

/**
 * Upstream's circular 36px Scroll to bottom button, centered 20px above its positioned parent. It fades, and is inert
 * while hidden.
 */
export function ScrollToBottomButton({
	visible,
	onClick,
}: {
	visible: boolean;
	onClick: (event: MouseEvent<HTMLButtonElement>) => void;
})
{
	return (
		<button
			type="button"
			aria-label="Scroll to bottom"
			aria-hidden={visible ? undefined : true}
			inert={!visible}
			tabIndex={visible ? 0 : -1}
			onClick={onClick}
			className={`absolute bottom-full mb-5 left-1/2 -translate-x-1/2 z-[1] inline-flex size-9 in-data-box-over:hidden items-center justify-center rounded-full border-[0.5px] border-white/10 bg-[oklab(0.243_0_0/0.8)] p-1 text-secondary backdrop-blur-[8px] not-dark:border-primary/10 not-dark:bg-white/80 not-dark:shadow-[0_2px_4px_rgb(11_11_11/0.07),0_6px_16px_rgb(11_11_11/0.08)] cursor-pointer transition-opacity duration-150 ${
				visible ? "opacity-100" : "opacity-0 pointer-events-none"
			}`}
		>
			<Icon name="ArrowDown" customSize={20} strokeWidth={2} className="size-5 mix-blend-luminosity" />
		</button>
	);
}
