// Base UI Popover, not ui/popover: anchored upstream: CoachMark.
import {Popover} from "@base-ui/react/popover";
import {Hand, X} from "lucide-react";
import {useId, type ReactNode} from "react";

import {cdsButtonClass} from "./ui/cds-button";

const HAND_ICON = <Hand aria-hidden="true" className="size-4 shrink-0" />;

/**
 * A one-time tip popover, like claude.ai/code's accent CoachMark: an accent-filled card with an arrow pointing at
 * `anchor` (overlapping the card by 2px on every side) and a 24px Dismiss X.
 * With a `title` it takes upstream's titled layout: a title row holding the Dismiss, then the message in full white
 * across the card, labelled by the title. Without one, the `icon` and message share a row beside the Dismiss.
 * An `action` button sits under the content, inside the same column: upstream's size="sm" primary Button, which
 * keeps its black primary paint on the accent card (the card's surface only retints the page bg).
 * Dismiss or Escape calls `onDismiss` (the tip is done); any other close, such as
 * an outside click, calls `onClose` so the owner can show it again later.
 */
export function CoachMark({
	open,
	anchor,
	title,
	message,
	action,
	icon = HAND_ICON,
	side = "right",
	align = "center",
	className = "max-w-[280px]",
	onDismiss,
	onClose,
}: {
	open: boolean;
	anchor: Element | null;
	title?: string;
	message: string;
	action?:
	{
		label: string;
		onClick: () => void;
	};
	icon?: ReactNode;
	side?: "top" | "right" | "bottom" | "left";
	align?: "start" | "center" | "end";
	/** The card's width cap; upstream callers such as the try-auto mark pass their own (`max-w-xs`). */
	className?: string;
	onDismiss: () => void;
	onClose: () => void;
})
{
	const titleId = useId();
	const titled = title !== undefined;
	const close = (
		<span className="ml-auto flex size-[1lh] shrink-0 items-center justify-center">
			<Popover.Close
				aria-label="Dismiss"
				className="flex size-6 shrink-0 items-center justify-center rounded-md text-white hover:bg-white/15"
			>
				<X aria-hidden="true" className="size-3" />
			</Popover.Close>
		</span>
	);
	return (
		<Popover.Root
			open={open}
			onOpenChange={(next, details) =>
			{
				if (next) return;
				if (details.reason === "escape-key" || details.reason === "close-press") onDismiss();
				else onClose();
			}}
		>
			<Popover.Portal>
				<Popover.Positioner
					anchor={anchor}
					side={side}
					align={align}
					sideOffset={10}
					className="z-[110] [filter:drop-shadow(0_8px_24px_rgb(0_0_0/0.16))_drop-shadow(0_2px_6px_rgb(0_0_0/0.12))]"
				>
					<Popover.Popup
						data-cds="CoachMark"
						data-variant="accent"
						aria-labelledby={titled ? titleId : undefined}
						aria-label={titled ? undefined : message}
						aria-live="polite"
						initialFocus={false}
						finalFocus={false}
						className={`${className} cursor-default rounded-card bg-accent-100 p-4 text-sm font-normal text-white outline-none transition-[opacity,scale] delay-300 duration-200 ease-out data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:delay-0 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 motion-reduce:transition-none`}
					>
						<Popover.Arrow className="data-[side=top]:bottom-[-10px] data-[side=top]:rotate-180 data-[side=bottom]:top-[-10px] data-[side=left]:right-[-18px] data-[side=left]:-rotate-90 data-[side=right]:left-[-18px] data-[side=right]:rotate-90">
							<svg
								aria-hidden="true"
								width="28"
								height="12"
								viewBox="0 0 28 12"
								className="block overflow-visible fill-accent-100"
							>
								<path d="M0 0H28V2C23.5 2 22.8 2.2 21.6 3.3L15.6 8.6C14.7 9.4 13.3 9.4 12.4 8.6L6.4 3.3C5.2 2.2 4.5 2 0 2Z" />
							</svg>
						</Popover.Arrow>
						<div className="flex flex-col gap-xs text-pretty [overflow-wrap:anywhere]">
							{titled ? (
								<>
									<div className="flex items-start gap-sm">
										<h2 id={titleId} className="min-w-0 font-semibold break-words">
											{title}
										</h2>
										{close}
									</div>
									{message}
								</>
							) : (
								<div className="flex items-start gap-sm">
									<div className="flex min-w-0 flex-1 flex-col gap-xs">
										<div className="flex min-w-[13rem] flex-row items-start gap-sm">
											{icon}
											<p>{message}</p>
										</div>
									</div>
									{close}
								</div>
							)}
							{action && (
								<div className="mt-xs flex justify-end">
									<button
										type="button"
										onClick={action.onClick}
										className={cdsButtonClass("primary", "sm")}
									>
										{action.label}
									</button>
								</div>
							)}
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
