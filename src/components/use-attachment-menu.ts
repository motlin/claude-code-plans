import {cloneElement, type CSSProperties, type MouseEvent, type ReactElement, type SyntheticEvent} from "react";

import {usePathGoneCheck} from "../hooks/use-path-gone-check";

function stopPropagation(event: SyntheticEvent): void
{
	event.stopPropagation();
}

function preventDefault(event: SyntheticEvent): void
{
	event.preventDefault();
}

/** Keeps the popup's events from the tile and the transcript around it. */
const POPUP_PROPS =
{
	onClick: stopPropagation,
	onKeyDown: stopPropagation,
	onContextMenu: preventDefault,
};

export interface AttachmentTriggerProps
{
	onContextMenu?: (event: MouseEvent<HTMLElement>) => void;
	tabIndex?: number;
	style?: CSSProperties;
}

/**
 * What a sent attachment's ContextMenu shares, image or file. Its trigger stops the right-click so the transcript menu
 * around it stays shut, and `gone` rechecks `checkedPath` as the menu opens (upstream `U` with reveal "checked").
 */
export function useAttachmentMenu(child: ReactElement<AttachmentTriggerProps>, checkedPath: string | undefined)
{
	const {gone, onOpenChange} = usePathGoneCheck(checkedPath);
	const childOnContextMenu = child.props.onContextMenu;
	const trigger = cloneElement(
		child,
		{
			onContextMenu: (event: MouseEvent<HTMLElement>) =>
			{
				event.stopPropagation();
				childOnContextMenu?.(event);
			},
			tabIndex: child.props.tabIndex ?? -1,
			style:
			{
				outline: "none",
				...child.props.style,
			},
		},
	);
	return {
		gone,
		onOpenChange,
		trigger,
		popupProps: POPUP_PROPS,
	};
}
