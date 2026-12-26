import {noop, useQueryClient} from "@tanstack/react-query";
import {type ComponentProps, useEffect, useRef} from "react";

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

/** The session's live pane, as somewhere to run a command. */
export interface BranchStripTerminal
{
	/** Working on a turn or showing a dialog, so nothing may be typed into it. */
	busy: boolean;
	run: (command: string) => void;
}

type PopoverActions = NonNullable<ComponentProps<typeof PopoverRoot>["actionsRef"]>["current"];

/**
 * Upstream's branch-row status trigger (ca90db1b7 `J`): why `gh` can't report this branch's pull request, with the way
 * to fix it. Opening it checks `gh` again, so the trigger goes away once `gh` works. So does the terminal finishing
 * after the sign-in was run there (upstream `ae`), each time until `gh` works: the CLI moves a sign-in that outlasts
 * its command time limit to the background, and works again when that ends.
 */
export function GithubCliStatus({
	sessionId,
	status,
	terminal,
}: {
	sessionId: string;
	status: Exclude<GhStatus, "ok">;
	terminal?: BranchStripTerminal | undefined;
})
{
	const queryClient = useQueryClient();
	const popupRef = useRef<HTMLDivElement>(null);
	const actionsRef = useRef<PopoverActions>(null);
	const signInRan = useRef(false);
	const busy = terminal?.busy ?? false;
	const wasBusy = useRef(busy);
	useEffect(() =>
	{
		const finished = wasBusy.current && !busy;
		wasBusy.current = busy;
		if (finished && signInRan.current) void refreshGhStatus(queryClient, sessionId).catch(noop);
	}, [busy, queryClient, sessionId]);
	const runSignIn =
		terminal === undefined || terminal.busy
			? undefined
			: (command: string) =>
				{
					signInRan.current = true;
					terminal.run(command);
					actionsRef.current?.close();
				};
	return (
		<PopoverRoot
			actionsRef={actionsRef}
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
						<CommandCopyRunRow
							command="gh auth login"
							{...(runSignIn === undefined
								? {}
								:
									{
										onRun: runSignIn,
									})}
						/>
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
