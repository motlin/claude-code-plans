import {type KeyboardEvent, type ReactNode, type RefObject, useRef} from "react";

import {isRemoveKey} from "../lib/remove-key";
import {Icon} from "./ui/icon";
import {ContextMenu, ContextMenuTrigger, MenuContent, MenuItem} from "./ui/menu";
import {Tooltip} from "./ui/tooltip";

/** Upstream's `epitaxy-pill-body` (cc4a5adb7 `ya`) without its fill; pad-md is 12px. */
const PILL_BODY_CLASS =
	"epitaxy-pill-body overflow-hidden focus-visible:outline-hidden focus-visible:shadow-focus hide-focus-ring rounded-sm border-0 inline-flex items-center gap-1.25 h-10 px-3 text-secondary-control text-body";

const PILL_FILL_CLASS = "bg-fill-secondary";

const PILL_QUIET_FILL_CLASS = "epitaxy-pill-body--flat bg-alpha-2 text-muted-control";

const PILL_REMOVE_CLASS =
	"epitaxy-pill-remove absolute -top-1.5 -end-1.5 z-10 grid place-items-center size-4 rounded-full bg-surface-2 text-secondary ring-1 ring-alpha-2 opacity-0 pointer-events-none transition-opacity motion-reduce:transition-none group-hover/pill:opacity-100 group-hover/pill:pointer-events-auto group-focus-within/pill:opacity-100 group-focus-within/pill:pointer-events-auto hover:text-primary";

/** The pill that an arrow key, Home or End on `pill` moves to: null past either end, undefined for any other key. */
function pillForKey(key: string, pill: Element): Element | null | undefined
{
	const rtl = getComputedStyle(pill).direction === "rtl";
	switch (key)
	{
		case "ArrowLeft":
			return rtl ? pill.nextElementSibling : pill.previousElementSibling;
		case "ArrowRight":
			return rtl ? pill.previousElementSibling : pill.nextElementSibling;
		case "Home":
			return pill.parentElement?.firstElementChild ?? null;
		case "End":
			return pill.parentElement?.lastElementChild ?? null;
		default:
			return undefined;
	}
}

/** Upstream's `Me` arrow, Home and End cases: moves focus within the pill group and reports whether the key was one. */
function moveBetweenPills(event: KeyboardEvent<HTMLButtonElement>): boolean
{
	const pill = event.currentTarget.closest("[data-cds-attachment]");
	const target = pill === null ? undefined : pillForKey(event.key, pill);
	if (target === undefined) return false;
	event.preventDefault();
	event.stopPropagation();
	target?.querySelector<HTMLElement>(".epitaxy-pill-body")?.focus();
	return true;
}

/**
 * Upstream's attachment pill (cc4a5adb7 `ya`): a thumbnail and label in a flat 40px button, a corner remove button on
 * hover or focus, and a right-click menu of `menuItems` then Remove. Without a remove handler it can't be removed.
 * Arrow keys, Home and End move focus among the pills of its group.
 */
export function ComposerPill({
	value,
	thumbnail,
	label,
	ariaLabel = label,
	detail,
	quiet = false,
	wideLabel = false,
	opensDialog = false,
	restored = false,
	menuItems,
	bodyRef,
	onClick,
	onRemove,
	onRequestRemove,
	children,
}: {
	/** Identifies the pill in the tray and names its view transition. */
	value: string;
	thumbnail: ReactNode;
	label: string;
	ariaLabel?: string;
	/** The tooltip's second line, under the label. */
	detail?: string;
	/** The muted fill of a saved draft. */
	quiet?: boolean;
	wideLabel?: boolean;
	opensDialog?: boolean;
	/** The pill was staged before this composer mounted. */
	restored?: boolean;
	menuItems?: ReactNode;
	bodyRef?: RefObject<HTMLButtonElement | null>;
	onClick?: () => void;
	/** Removes the pill, handing focus on from `item`; `key` is the key that removed it, if one did. */
	onRemove?: (item: Element | null, key: string | null) => void;
	/** Asks before removing, in place of `onRemove`. */
	onRequestRemove?: () => void;
	/** Dialogs the pill opens. */
	children?: ReactNode;
})
{
	const ownBodyRef = useRef<HTMLButtonElement>(null);
	const body = bodyRef ?? ownBodyRef;
	const removable = onRemove !== undefined || onRequestRemove !== undefined;
	const remove = (key: string | null) =>
	{
		if (onRequestRemove === undefined)
		{
			onRemove?.(body.current?.closest("[data-cds-attachment]") ?? null, key);
		}
		else
		{
			onRequestRemove();
		}
	};
	return (
		<ContextMenu>
			<ContextMenuTrigger
				data-cds-attachment=""
				data-value={value}
				data-chip-label={label}
				{...(restored
					?
						{
							"data-cds-attachment-restored": "",
						}
					: {})}
				style={
				{
					"--cds-attachment-vt-name": `cds-attachment-${value.replaceAll(/[^a-zA-Z0-9_-]/g, "-")}`,
				}}
				className="group/pill relative shrink-0 hover:z-10 focus-within:z-10"
			>
				<Tooltip content={label} stacked detail={detail}>
					<button
						ref={body}
						type="button"
						aria-label={ariaLabel}
						aria-pressed="false"
						aria-haspopup={opensDialog ? "dialog" : undefined}
						onClick={onClick}
						onKeyDown={(event) =>
						{
							if (moveBetweenPills(event)) return;
							if (!removable || !isRemoveKey(event)) return;
							event.preventDefault();
							remove(event.key);
						}}
						className={`${PILL_BODY_CLASS} ${quiet ? PILL_QUIET_FILL_CLASS : PILL_FILL_CLASS}`}
					>
						<span className="flex items-center justify-center shrink-0">{thumbnail}</span>
						<span className={`truncate ${wideLabel ? "max-w-[260px]" : "max-w-[160px]"}`}>{label}</span>
					</button>
				</Tooltip>
				{removable ? (
					<button
						type="button"
						tabIndex={-1}
						aria-label={`Remove ${label}`}
						onMouseDown={(event) =>
						{
							event.preventDefault();
						}}
						onClick={() =>
						{
							remove(null);
						}}
						className={PILL_REMOVE_CLASS}
					>
						<Icon name="X" customSize={12} />
					</button>
				) : null}
			</ContextMenuTrigger>
			<MenuContent>
				{menuItems}
				{removable ? (
					<MenuItem
						onSelect={() =>
						{
							// The menu holds focus, so the pill takes it back to hand it on.
							body.current?.focus();
							remove(null);
						}}
					>
						Remove
					</MenuItem>
				) : null}
			</MenuContent>
			{children}
		</ContextMenu>
	);
}
