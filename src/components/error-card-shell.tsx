import {X} from "lucide-react";
import {type ReactNode, useId} from "react";

import type {ErrorIconKind} from "../lib/api-error-category";
import {ErrorCardHeadlineIdContext} from "./error-card-headline-context";
import {Icon, type IconName} from "./ui/icon";

const ERROR_ICON_NAMES =
{
	warning: "Warning",
	usage: "UsageGaugeHigh",
	offline: "CloudSlash",
	info: "Info",
} as const satisfies Record<ErrorIconKind, IconName>;

const ERROR_ICON_INKS =
{
	warning: "text-danger",
	usage: "text-danger",
	offline: "text-secondary",
	info: "text-secondary",
} as const satisfies Record<ErrorIconKind, string>;

/** Upstream's error icon: the kind's sm glyph in its ink. */
export function ErrorIcon({icon}: {icon: ErrorIconKind}): ReactNode
{
	return <Icon name={ERROR_ICON_NAMES[icon]} size="sm" className={`shrink-0 ${ERROR_ICON_INKS[icon]}`} />;
}

interface ErrorCardShellProps
{
	headline: string;
	/** Leaving it out (or "") draws a headline-only card: the hint row stays but is empty, so `empty:hidden` hides it. */
	hint?: ReactNode;
	icon: ErrorIconKind;
	/** Upstream's `announce:"alert"`: a screen-reader-only alert reading "{headline} {hint}" ("{headline} " without a hint). */
	announce?: "alert";
	/** Shows the header's Dismiss X; leaving it out draws no button. */
	onDismiss?: () => void;
	/** Data attributes for the card root, so callers can tag it. */
	data?: Record<`data-${string}`, string>;
	/** Appends upstream's " Learn more" link to the hint. */
	learnMoreUrl?: string;
	/** A screen-reader-only live status on the card root, before the header, e.g. the hint a recovery press swapped in. */
	status?: string;
	/** Upstream's options row after the hint, e.g. choice buttons; an empty row is hidden. */
	options?: ReactNode;
	/** Upstream's footnote after the hint (and options). */
	note?: ReactNode;
	/** Sets `aria-busy` on the card while an action it started is in flight. */
	busy?: boolean;
	/** Rows after the hint row, e.g. the View details disclosure. */
	children?: ReactNode;
}

/** Upstream's ghost icon-only X (cds `tw` ghost, iconOnly): 24px, secondary, lifting to primary on hover. */
const GHOST_DISMISS_CLASS =
	"inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-r5 p-0 text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";

/**
 * Upstream's shared session error card (cb1a6e506 `Qt`), drawn as one surface: the root owns the
 * vertical padding, each block owns the gap above it, and nothing has bottom padding. The header holds
 * the icon, the medium-weight headline and an optional Dismiss X, each slot centred on the first line
 * (`h-[1lh]`); the hint, options and note share the column below, hidden while empty. Both contain
 * their inline size, so the card holds its 480px minimum and the hint wraps inside it. A short window
 * (`vh-max-420`) tightens the padding. The card has no tab stop; the Dismiss
 * press keeps focus where it was (upstream prevents the mouse-down focus steal).
 */
export function ErrorCardShell({
	headline,
	hint,
	icon,
	announce,
	onDismiss,
	data,
	learnMoreUrl,
	status,
	options,
	note,
	busy = false,
	children,
}: ErrorCardShellProps)
{
	const headlineId = useId();
	return (
		<div
			{...data}
			{...(busy
				?
					{
						"aria-busy": true,
					}
				: {})}
			className="card-outline-layer flex w-fit min-w-[min(480px,100%)] max-w-full flex-col py-lg vh-max-420:py-sm overflow-clip rounded-card select-text"
		>
			{announce === "alert" && (
				<span className="sr-only" role="alert">
					{`${headline} ${typeof hint === "string" ? hint : ""}`}
				</span>
			)}
			{status !== undefined && (
				<span role="status" aria-live="polite" className="sr-only">
					{status}
				</span>
			)}
			<div className="flex items-start gap-xs px-lg vh-max-420:px-sm text-body contain-inline-size">
				<span className="flex h-[1lh] shrink-0 items-center">
					<ErrorIcon icon={icon} />
				</span>
				<span id={headlineId} className="min-w-0 grow text-body-medium text-primary break-words">
					{headline}
				</span>
				{onDismiss !== undefined && (
					<span className="-me-pad-xs flex h-[1lh] shrink-0 items-center vh-max-420:me-0">
						<button
							type="button"
							aria-label="Dismiss"
							className={GHOST_DISMISS_CLASS}
							onMouseDown={(event) =>
							{
								event.preventDefault();
							}}
							onClick={onDismiss}
						>
							<X aria-hidden="true" className="size-4" />
						</button>
					</span>
				)}
			</div>
			<div className="flex flex-col gap-md px-lg vh-max-420:px-sm pt-sm vh-max-420:pt-1 empty:hidden contain-inline-size">
				{hint !== undefined && hint !== "" && (
					<span className="text-body text-secondary whitespace-pre-line break-words">
						{hint}
						{learnMoreUrl !== undefined && (
							<>
								{" "}
								<a
									href={learnMoreUrl}
									target="_blank"
									rel="noreferrer"
									className="underline hover:text-primary"
								>
									Learn more
								</a>
							</>
						)}
					</span>
				)}
				{options !== undefined && (
					<div className="flex flex-wrap items-center gap-1 empty:hidden">{options}</div>
				)}
				{note !== undefined && <span className="text-footnote text-secondary empty:hidden">{note}</span>}
			</div>
			<ErrorCardHeadlineIdContext value={headlineId}>{children}</ErrorCardHeadlineIdContext>
		</div>
	);
}
