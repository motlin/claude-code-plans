import {useQuery} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";

import {useRemoteControlToggle} from "../hooks/use-remote-control-toggle";
import {herdrPanesQueryOptions, toggleRemoteControl} from "../lib/api/herdr";
import {type SessionDetailData, sessionOpenInQueryOptions} from "../lib/api/sessions";
import {type RemoteControl, sessionEnvironment, terminalHostLabel} from "../lib/session-environment";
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
import {RemoteControlLinkItems} from "./remote-control-link-items";
import {ORIGIN_SLOT_CLASS} from "./titlebar-classes";
import {useToast} from "./toast-context";
import {Icon} from "./ui/icon";
import {Menu, MenuCheckboxSwitchItem, MenuContent, MenuItem, MenuSeparator, MenuTrigger} from "./ui/menu";
import {PathLabel} from "./ui/path-label";
import {Tooltip} from "./ui/tooltip";
import {useMenuOpensOnContextMenu} from "./ui/use-menu-opens-on-context-menu";

type OriginSession = Pick<SessionDetailData, "projectPath" | "cwd" | "gitBranch" | "pr">;

const ORIGIN_BUTTON_CLASS =
	"flex size-full cursor-pointer items-center justify-center rounded-[var(--upstream-radius)] transition-colors hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";
const ORIGIN_REST_CLASS = "text-primary hover:bg-fill-ghost-hover data-[popup-open]:bg-fill-ghost-hover";
/* Upstream's `pressed` icon, while Remote Control is on: the accent fill and ink, in every state. */
const ORIGIN_PRESSED_CLASS = "bg-upstream-accent-pressed text-upstream-accent";

/** Upstream's Remote Control group: the switch, then the bridged session's claude.ai link while it is on. */
function RemoteControlItems({
	sessionId,
	remoteControl: {state, url},
	canToggle,
}: {
	sessionId: string;
	remoteControl: RemoteControl;
	canToggle: boolean;
})
{
	const {pending, onToggle} = useRemoteControlToggle(sessionId, state, toggleRemoteControl);
	return (
		<>
			<MenuSeparator />
			<MenuCheckboxSwitchItem
				checked={state === "on" || pending === true}
				disabled={!canToggle || pending !== null}
				onCheckedChange={onToggle}
			>
				Remote Control
			</MenuCheckboxSwitchItem>
			{state === "on" && url !== null && <RemoteControlLinkItems url={url} />}
		</>
	);
}

function OriginMenuItems({
	sessionId,
	rows,
	hasTerminalPage,
	remoteControl,
	canToggleRemoteControl,
}: {
	sessionId: string;
	rows: SessionOriginRow[];
	hasTerminalPage: boolean;
	remoteControl: RemoteControl | null;
	canToggleRemoteControl: boolean;
})
{
	const toast = useToast();
	const navigate = useNavigate();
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
			{rows.map(({kind, name, hint, action, value}) => (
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
			{remoteControl !== null && (
				<RemoteControlItems
					sessionId={sessionId}
					remoteControl={remoteControl}
					canToggle={canToggleRemoteControl}
				/>
			)}
		</>
	);
}

/**
 * Upstream's `data-origin-box`: the icon before the session title that names where the session runs. It opens a menu of
 * the session's folder, repository, branch, terminal and Remote Control by click or right-click, and is a plain icon
 * when none is known.
 */
export function SessionOriginGlyph({
	sessionId,
	data,
	canToggleRemoteControl,
}: {
	sessionId: string;
	data: OriginSession;
	canToggleRemoteControl: boolean;
})
{
	const {rootProps, onContextMenu} = useMenuOpensOnContextMenu();
	const pane = useQuery(herdrPanesQueryOptions).data?.panes.find((candidate) => candidate.sessionId === sessionId);
	const openIn = useQuery(sessionOpenInQueryOptions(sessionId)).data;
	const remoteControl = openIn?.remoteControl ?? null;
	const {label: hostLabel, remoteControl: remoteControlState} = sessionEnvironment(
		{
			terminalHost: pane === undefined ? null : terminalHostLabel(pane),
			remoteControl: remoteControl?.state ?? null,
		},
	);
	const remoteControlOn = remoteControlState === "on";
	const label = sessionOriginLabel(
		{
			hostLabel,
			remoteControlOn,
			folder: sessionFolderName(data),
		},
	);
	const rows = sessionOriginRows(
		{
			cwd: data.cwd,
			projectPath: data.projectPath,
			repositoryUrl: openIn?.githubUrl ?? repositoryUrl(data.pr),
			gitBranch: data.gitBranch,
		},
	);
	const icon = <Icon name="Laptop" size="md" />;
	return (
		<span data-origin-box="" className={ORIGIN_SLOT_CLASS}>
			{rows.length === 0 && remoteControl === null ? (
				<Tooltip content={label} side="bottom">
					<span role="img" data-slot="origin-glyph" aria-label={label} className="text-primary">
						{icon}
					</span>
				</Tooltip>
			) : (
				<Menu {...rootProps}>
					<Tooltip content={label} side="bottom">
						<MenuTrigger
							data-testid="session-origin-gutter"
							aria-label={label}
							{...(remoteControlOn
								?
									{
										"aria-pressed": true,
									}
								: {})}
							className={`${ORIGIN_BUTTON_CLASS} ${remoteControlOn ? ORIGIN_PRESSED_CLASS : ORIGIN_REST_CLASS}`}
							onContextMenu={onContextMenu}
						>
							{icon}
						</MenuTrigger>
					</Tooltip>
					<MenuContent side="bottom" align="start" sideOffset={6} className="!min-w-72">
						<OriginMenuItems
							sessionId={sessionId}
							rows={rows}
							hasTerminalPage={pane?.host === "herdr"}
							remoteControl={remoteControl}
							canToggleRemoteControl={canToggleRemoteControl}
						/>
					</MenuContent>
				</Menu>
			)}
		</span>
	);
}
