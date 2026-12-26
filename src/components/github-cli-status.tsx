import {noop, useQueryClient} from "@tanstack/react-query";
import {useRef} from "react";

import {refreshGhStatus} from "../lib/api/sessions";
import type {GhStatus} from "../lib/pr-status";
import {CommandCopyRunRow} from "./command-copy-run-row";
import {CdsButton} from "./ui/button";
import {cdsButtonClass} from "./ui/cds-button";
import {Icon} from "./ui/icon";
import {PopoverContent, PopoverRoot, PopoverTitle, PopoverTrigger} from "./ui/popover";

const POPUP_CLASS =
	"w-72 max-w-[calc(100vw-16px)] break-words rounded-r7 bg-[var(--menu-bg)] p-md text-body text-primary shadow-[var(--menu-shadow)] outline-none";

const LABELS =
{
	missing: "GitHub CLI unavailable",
	auth: "GitHub CLI signed out",
};

const TITLES =
{
	missing: "Set up the GitHub CLI to see existing pull requests, CI status, and auto-fix for this branch.",
	auth: "Sign in to the GitHub CLI to see existing pull requests, CI status, and auto-fix for this branch.",
};

/**
 * Upstream's branch-row status trigger (ca90db1b7 `J`): why `gh` can't report this branch's pull request, with the way
 * to fix it. Opening it checks `gh` again, so the trigger goes away once `gh` works.
 */
export function GithubCliStatus({sessionId, status}: {sessionId: string; status: Exclude<GhStatus, "ok">})
{
	const queryClient = useQueryClient();
	const popupRef = useRef<HTMLDivElement>(null);
	return (
		<PopoverRoot
			onOpenChange={(open) =>
			{
				// A failed check leaves the last known status showing; the next open asks again.
				if (open) void refreshGhStatus(queryClient, sessionId).catch(noop);
			}}
		>
			<PopoverTrigger
				render={
					<CdsButton className="shrink-0 text-muted hover:text-secondary @max-[699px]/branch-row:hidden" />
				}
			>
				{LABELS[status]}
				<Icon name="CaretDown" size="xs" className="text-muted-as-secondary" />
			</PopoverTrigger>
			<PopoverContent
				side="top"
				align="end"
				sideOffset={8}
				className={POPUP_CLASS}
				popupRef={popupRef}
				initialFocus={popupRef}
			>
				<div className="flex flex-col gap-md">
					<PopoverTitle className="text-body text-primary">{TITLES[status]}</PopoverTitle>
					{status === "auth" ? (
						<CommandCopyRunRow command="gh auth login" />
					) : (
						<div className="flex justify-end">
							<a
								href="https://cli.github.com"
								target="_blank"
								rel="noopener noreferrer"
								className={cdsButtonClass("secondary")}
							>
								Install GitHub CLI
							</a>
						</div>
					)}
				</div>
			</PopoverContent>
		</PopoverRoot>
	);
}
