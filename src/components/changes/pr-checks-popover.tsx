import {noop, useQueryClient} from "@tanstack/react-query";
import {type ReactNode, useRef, useState} from "react";

import {refreshGhStatus} from "../../lib/api/sessions";
import {type PrCheckCounts, prCiSummary, type PrCiStatus} from "../../lib/pr-ci-status";
import {SUPPRESS_NATIVE_MENU_POPUP_PROPS} from "../../lib/native-context-menu";
import type {GhStatus, PrCheckRuns, PrStatusWithCheckRuns} from "../../lib/pr-status";
import {openablePrUrl} from "../../lib/pr-url";
import {CopyLinkItem, OpenLinkItem} from "../pr-link-context-menu";
import {CdsButton} from "../ui/button";
import {Icon} from "../ui/icon";
import {ContextMenu, ContextMenuTrigger, MenuContent} from "../ui/menu";
import {OverflowTooltip} from "../ui/overflow-tooltip";
import {PopoverContent, PopoverRoot, PopoverTitle, PopoverTrigger} from "../ui/popover";
import {Spinner} from "../ui/spinner";
import {Tooltip} from "../ui/tooltip";
import {CiGlyph} from "./ci-glyph";

const POPUP_CLASS =
	"max-w-70 break-words rounded-r7 bg-[var(--menu-bg)] text-body text-primary shadow-[var(--menu-shadow)] outline-none";

const ROW_CLASS =
	"flex w-full items-center gap-2 px-2.5 py-1.5 fine-pointer:py-1 rounded-r6 text-body font-control select-none";

const NOTE_CLASS = "px-2.5 py-0.75 text-footnote text-secondary";

/** Upstream lists this many failed checks before "N more". */
const MAX_FAILED_ROWS = 3;

const REST_LIST = new Intl.ListFormat(
	"en",
	{
		type: "unit",
	},
);

const FAILED_ICON = <Icon name="XCircle" size="xs" className="text-git-removed" />;

/** Upstream `Jt`/`Zt`: a dot in the box of the rows' xs icons. */
function RowDot({status}: {status: "pending" | "skipped"})
{
	return (
		<span
			aria-hidden="true"
			className="flex size-[calc(0.75rem*var(--cds-rem-scale,1))] items-center justify-center"
		>
			<CiGlyph status={status} />
		</span>
	);
}

function RowIcon({children}: {children?: ReactNode})
{
	return <span className="flex size-4.5 shrink-0 items-center justify-center">{children}</span>;
}

/** Upstream `ri`: how many checks ended one way; none draws nothing. */
function CountRow({icon, label, count}: {icon: ReactNode; label: string; count: number})
{
	if (count === 0) return null;
	return (
		<div className={`justify-between ${ROW_CLASS}`}>
			<span className="flex items-center gap-sm">
				<RowIcon>{icon}</RowIcon>
				{label}
			</span>
			<span className="text-secondary tabular-nums">{count}</span>
		</div>
	);
}

/** Upstream `pt`: whether a check's link is on GitHub, or on the PR's own host, such as a GitHub Enterprise one. */
function isForgeLink(url: string, checksUrl: string): boolean
{
	// A status context's link is free text, so it may not parse.
	const hostname = URL.parse(url)?.hostname;
	return hostname === "github.com" || hostname === new URL(checksUrl).hostname;
}

/** Upstream `qr`: a row that opens `url` and has a right-click menu for it, or plain text without one. */
function FailedRow({
	icon,
	url,
	checksUrl,
	children,
}: {
	icon?: ReactNode;
	url: string | undefined;
	checksUrl: string;
	children: ReactNode;
})
{
	const label = (
		<span className="flex min-w-0 items-center gap-sm">
			<RowIcon>{icon}</RowIcon>
			{children}
		</span>
	);
	if (url === undefined)
		return (
			<li>
				<div className={`${ROW_CLASS} overflow-hidden`}>{label}</div>
			</li>
		);
	return (
		<ContextMenu>
			<ContextMenuTrigger render={<li />}>
				<a
					href={url}
					target="_blank"
					rel="noopener noreferrer"
					className={`justify-between outline-none focus-visible:shadow-focus ${ROW_CLASS} overflow-hidden hover:bg-fill-ghost-selected focus-visible:bg-fill-ghost-selected`}
				>
					{label}
					<Icon name="ArrowUpRight" size="xs" className="shrink-0 text-secondary" />
				</a>
			</ContextMenuTrigger>
			<MenuContent popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}>
				<CopyLinkItem url={url} />
				<OpenLinkItem url={url}>{isForgeLink(url, checksUrl) ? "Open on GitHub" : "Open link"}</OpenLinkItem>
			</MenuContent>
		</ContextMenu>
	);
}

/** Upstream `Wr`: the first failed checks by name, then what became of the rest. */
function FailedList({
	failed,
	counts,
	checksUrl,
}: {
	failed: PrCheckRuns["runs"];
	counts: PrCheckCounts;
	checksUrl: string;
})
{
	const shown = failed.slice(0, MAX_FAILED_ROWS);
	const more = counts.failed - shown.length;
	const rest = (
		[
			[counts.pending, "in progress"],
			[counts.passed, "passed"],
			[counts.skipped, "skipped"],
			[counts.cancelled, "cancelled"],
		] as const
	)
		.filter(([count]) => count > 0)
		.map(([count, label]) => `${count} ${label}`);
	return (
		<>
			{/* oxlint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops the list role of an unstyled list */}
			<ul role="list" className="flex flex-col">
				{shown.map(({name, url}, index) => (
					// A status context's link is free text, so only a web address becomes a link.
					// oxlint-disable-next-line react/no-array-index-key -- two checks can share a name and link
					<FailedRow key={index} icon={FAILED_ICON} url={openablePrUrl(url)} checksUrl={checksUrl}>
						<span className="sr-only">Failed </span>
						<OverflowTooltip side="right" className="flex min-w-0">
							<bdi>{name}</bdi>
						</OverflowTooltip>
					</FailedRow>
				))}
				{more > 0 && (
					<FailedRow url={checksUrl} checksUrl={checksUrl}>
						<span className="text-secondary">{more} more</span>
					</FailedRow>
				)}
			</ul>
			{rest.length > 0 && (
				<div className="px-2.5 pt-1.5 pb-0.75 text-footnote text-secondary">{REST_LIST.format(rest)}</div>
			)}
		</>
	);
}

/** Upstream `Xr`: what to do about a `gh` that can't answer. */
const GH_HINTS =
{
	missing: (
		<>
			GitHub CLI (<code className="cds-inline-code">gh</code>) isn’t installed on this computer. Get it at{" "}
			<a
				href="https://cli.github.com"
				target="_blank"
				rel="noopener noreferrer"
				className="cds-reset text-link inline"
			>
				cli.github.com
			</a>
			.
		</>
	),
	auth: (
		<>
			Run <code className="cds-inline-code">gh auth login</code> to authenticate.
		</>
	),
} as const satisfies Record<Exclude<GhStatus, "ok">, ReactNode>;

/** No check data at all: why, when `gh` itself is the reason. */
function ChecksUnavailable({ghStatus}: {ghStatus: GhStatus | undefined})
{
	if (ghStatus === undefined || ghStatus === "ok")
		return <div className={`max-w-56 ${NOTE_CLASS}`}>CI checks unavailable.</div>;
	return (
		<div className={`max-w-56 ${NOTE_CLASS}`}>
			<div className="flex flex-col gap-0.75">
				<span className="text-body font-normal font-control text-primary">CI checks unavailable</span>
				<span className="break-words text-footnote text-secondary">{GH_HINTS[ghStatus]}</span>
			</div>
		</div>
	);
}

/** Upstream `ti`: the panel under its header. */
function ChecksBody({
	pr,
	status,
	counts,
	checksUrl,
	ghStatus,
}: {
	pr: PrStatusWithCheckRuns;
	status: PrCiStatus;
	counts: PrCheckCounts;
	checksUrl: string;
	ghStatus: GhStatus | undefined;
})
{
	if (status === "loading")
		return (
			<div className="flex min-h-control items-center gap-sm px-2.5">
				<Spinner size="sm" />
			</div>
		);
	if (pr.checkRuns === undefined && pr.checks === undefined) return <ChecksUnavailable ghStatus={ghStatus} />;
	if (counts.total === 0) return <div className={NOTE_CLASS}>No checks reported yet.</div>;
	if (counts.cancelled === counts.total) return <div className={NOTE_CLASS}>Checks cancelled.</div>;
	const failed = pr.checkRuns?.runs.filter(({bucket, name}) => bucket === "fail" && name.trim() !== "") ?? [];
	if (failed.length > 0) return <FailedList failed={failed} counts={counts} checksUrl={checksUrl} />;
	return (
		<div className="flex flex-col">
			<CountRow icon={FAILED_ICON} label="Failed" count={counts.failed} />
			<CountRow icon={<RowDot status="pending" />} label="In progress" count={counts.pending} />
			<CountRow
				icon={<Icon name="CheckCircle" size="xs" className="text-git-added" />}
				label="Passed"
				count={counts.passed}
			/>
			<CountRow icon={<RowDot status="skipped" />} label="Skipped" count={counts.skipped} />
			<CountRow icon={<RowDot status="skipped" />} label="Cancelled" count={counts.cancelled} />
		</div>
	);
}

/**
 * Upstream `si` → `ci` → `$r`: an open or draft PR's CI mark as a button that opens its checks. Upstream's auto-fix,
 * merge and auto-archive switches have no local counterpart, so the panel ends after the checks, as upstream's does
 * without them.
 */
export function PrChecksPopover({
	sessionId,
	pr,
	checksUrl,
	ghStatus,
}: {
	sessionId: string;
	pr: PrStatusWithCheckRuns;
	checksUrl: string;
	ghStatus: GhStatus | undefined;
})
{
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const popupRef = useRef<HTMLDivElement>(null);
	const {status, counts, label, text} = prCiSummary(pr);
	return (
		<PopoverRoot
			open={open}
			onOpenChange={(next) =>
			{
				setOpen(next);
				// A failed check leaves the last known status showing; the next open asks again.
				if (next && (ghStatus === "missing" || ghStatus === "auth"))
					void refreshGhStatus(queryClient, sessionId).catch(noop);
			}}
		>
			<Tooltip content={label} closed={open}>
				{/* Upstream's header is a roving toolbar, so its buttons sit out of the tab order. */}
				<PopoverTrigger
					tabIndex={-1}
					aria-label={label}
					render={<CdsButton variant="ghost" size="sm" className="-me-1.5 tabular-nums text-secondary" />}
				>
					<CiGlyph status={status} />
					{text !== null && <span className="text-footnote text-secondary">{text}</span>}
				</PopoverTrigger>
			</Tooltip>
			<PopoverContent
				side="bottom"
				align="end"
				sideOffset={8}
				className={POPUP_CLASS}
				popupRef={popupRef}
				initialFocus={popupRef}
			>
				<div className="flex min-w-56 flex-col px-1 py-sm">
					<div className="flex min-h-[20px] items-center justify-between gap-sm px-2.5 py-0.75">
						<PopoverTitle className="text-footnote font-normal text-secondary">Checks</PopoverTitle>
						<CdsButton
							variant="ghost"
							iconOnly
							icon={<Icon name="ArrowOutSquare" />}
							aria-label="Open checks on GitHub"
							className="-me-1.5"
							onClick={() =>
							{
								window.open(checksUrl, "_blank", "noopener");
							}}
						/>
					</div>
					<ChecksBody pr={pr} status={status} counts={counts} checksUrl={checksUrl} ghStatus={ghStatus} />
					{counts.partial && (
						<div className={`max-w-56 ${NOTE_CLASS}`}>
							Some checks aren’t shown. Open on GitHub for the full list.
						</div>
					)}
				</div>
			</PopoverContent>
		</PopoverRoot>
	);
}
