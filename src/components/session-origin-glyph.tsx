import {useQuery} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";

import {herdrPanesQueryOptions} from "../lib/api/herdr";
import {type SessionDetailData, sessionOpenInQueryOptions} from "../lib/api/sessions";
import {sessionEnvironment, terminalHostLabel} from "../lib/session-environment";
import {repositoryUrl} from "../lib/session-open-in";
import
{
	sessionFolderName,
	type SessionOriginAction,
	sessionOriginLabel,
	type SessionOriginRow,
	sessionOriginRows,
} from "../lib/session-origin";
import {copyWithToast} from "./copy-with-toast";
import {openInFinderWithToast} from "./open-in-finder-with-toast";
import {ORIGIN_SLOT_CLASS} from "./titlebar-classes";
import {useToast} from "./toast-context";
import {Icon} from "./ui/icon";
import {Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger} from "./ui/menu";
import {PathLabel} from "./ui/path-label";
import {Tooltip} from "./ui/tooltip";
import {useMenuOpensOnContextMenu} from "./ui/use-menu-opens-on-context-menu";

type OriginSession = Pick<SessionDetailData, "projectPath" | "cwd" | "gitBranch" | "pr">;

const ORIGIN_BUTTON_CLASS =
	"flex size-full cursor-pointer items-center justify-center rounded-[var(--upstream-radius)] transition-colors hover:bg-fill-ghost-hover data-[popup-open]:bg-fill-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";

function originRows({projectPath, cwd, gitBranch, pr}: OriginSession, githubUrl: string | null): SessionOriginRow[]
{
	return sessionOriginRows(
		{
			cwd,
			projectPath,
			repositoryUrl: githubUrl ?? repositoryUrl(pr),
			gitBranch,
		},
	);
}

/** Mounted only while the menu is open, so a closed one never asks for the repository. */
function OriginMenuItems({
	sessionId,
	data,
	hasTerminalPage,
}: {
	sessionId: string;
	data: OriginSession;
	hasTerminalPage: boolean;
})
{
	const toast = useToast();
	const navigate = useNavigate();
	const githubUrl = useQuery(sessionOpenInQueryOptions(sessionId)).data?.githubUrl ?? null;
	const actions: Record<SessionOriginAction, (value: string) => void> =
	{
		"Copy path": (value) => void copyWithToast(toast, value, "Path"),
		"Open in Finder": () =>
		{
			openInFinderWithToast(toast, sessionId);
		},
		"Open repository on GitHub": (value) => window.open(value, "_blank", "noopener,noreferrer"),
		"Copy branch name": (value) => void copyWithToast(toast, value, "Branch name"),
	};
	return (
		<>
			{originRows(data, githubUrl).map(({kind, name, hint, action, value}) => (
				<MenuItem
					key={kind}
					hint={hint}
					tooltip={action}
					tooltipDetail={kind === "repository" ? name : value}
					onSelect={() =>
					{
						actions[action](value);
					}}
				>
					{kind === "repository" ? <PathLabel label={name} /> : name}
				</MenuItem>
			))}
			{hasTerminalPage && (
				<>
					<MenuSeparator />
					<MenuItem
						onSelect={() =>
							void navigate(
								{
									to: "/terminals/$sessionId",
									params:
									{
										sessionId,
									},
								},
							)
						}
					>
						Open in terminal pane
					</MenuItem>
				</>
			)}
		</>
	);
}

/**
 * Upstream's `data-origin-box`: the icon before the session title that names where the session runs. It opens a menu of
 * the session's folder, repository, branch and terminal by click or right-click, and is a plain icon when none is known.
 */
export function SessionOriginGlyph({sessionId, data}: {sessionId: string; data: OriginSession})
{
	const {rootProps, onContextMenu} = useMenuOpensOnContextMenu();
	const pane = useQuery(herdrPanesQueryOptions).data?.panes.find((candidate) => candidate.sessionId === sessionId);
	const {label: hostLabel} = sessionEnvironment(
		{
			terminalHost: pane === undefined ? null : terminalHostLabel(pane),
			remoteControl: null,
		},
	);
	const label = sessionOriginLabel(
		{
			hostLabel,
			remoteControlOn: false,
			folder: sessionFolderName(data),
		},
	);
	const icon = <Icon name="Laptop" size="md" className="text-primary" />;
	return (
		<span data-origin-box="" className={ORIGIN_SLOT_CLASS}>
			{originRows(data, null).length === 0 ? (
				<Tooltip content={label} side="bottom">
					<span role="img" data-slot="origin-glyph" aria-label={label}>
						{icon}
					</span>
				</Tooltip>
			) : (
				<Menu {...rootProps}>
					<Tooltip content={label} side="bottom">
						<MenuTrigger
							data-testid="session-origin-gutter"
							aria-label={label}
							className={ORIGIN_BUTTON_CLASS}
							onContextMenu={onContextMenu}
						>
							{icon}
						</MenuTrigger>
					</Tooltip>
					<MenuContent side="bottom" align="start" sideOffset={6} className="!min-w-72">
						<OriginMenuItems sessionId={sessionId} data={data} hasTerminalPage={pane?.host === "herdr"} />
					</MenuContent>
				</Menu>
			)}
		</span>
	);
}
