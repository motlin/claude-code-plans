import {useQuery} from "@tanstack/react-query";
import {type ComponentProps, useRef} from "react";

import {useNewSessionInProject} from "../hooks/use-new-session-in-project";
import {type SessionDetailData, sessionOpenInQueryOptions} from "../lib/api/sessions";
import {composerRowFacts} from "../lib/composer-row-facts";
import {useHasComposer} from "../lib/context-attach";
import {gitHubBranchUrl} from "../lib/git-branch";
import {ComposerRowFacts} from "./composer-row-facts";
import {copyWithToast} from "./copy-with-toast";
import {deferredComponent} from "./deferred-component";
import {ProjectMenuItems, type ProjectMenuSession} from "./session-titlebar";
import {switchBranchMenu} from "./switch-branch-menu-module";
import {useToast} from "./toast-context";
import {MenuItem} from "./ui/menu";

const SwitchBranchMenu = deferredComponent(
	switchBranchMenu,
	"SwitchBranchMenu",
	{
		loading: () => <MenuItem disabled>Switch branch</MenuItem>,
	},
);

/** Downloads the Switch branch row's chunk before the menu opens; opening it reports a download that failed. */
function preloadSwitchBranchMenu(): void
{
	switchBranchMenu.preload().catch(() => undefined);
}

/** The branch fact's rows. */
function BranchMenuItems({
	sessionId,
	branch,
	...switchBranch
}: ComponentProps<typeof SwitchBranchMenu> &
{
	branch: string;
})
{
	const hasComposer = useHasComposer(sessionId);
	const toast = useToast();
	const githubUrl = useQuery(sessionOpenInQueryOptions(sessionId)).data?.githubUrl ?? null;
	return (
		<>
			{hasComposer && <SwitchBranchMenu sessionId={sessionId} {...switchBranch} />}
			<MenuItem onSelect={() => void copyWithToast(toast, branch, "Branch name")}>Copy branch name</MenuItem>
			{githubUrl !== null && (
				<MenuItem
					onSelect={() => window.open(gitHubBranchUrl(githubUrl, branch), "_blank", "noopener,noreferrer")}
				>
					Open branch on GitHub
				</MenuItem>
			)}
		</>
	);
}

/** A session's chin facts with their menus: the folder's actions, a new session in the same place, and the branch's. */
export function SessionRowFacts({
	sessionId,
	session,
	hostLabel,
}: {
	sessionId: string;
	session: Pick<SessionDetailData, "projectId"> & ProjectMenuSession;
	/** The terminal host the session runs in, or null without a live pane. */
	hostLabel: string | null;
})
{
	const lastInserted = useRef<string>(undefined);
	const newSessionInProject = useNewSessionInProject();
	const {projectId, projectPath, cwd, gitBranch} = session;
	const facts = composerRowFacts(
		{
			projectPath,
			cwd,
			gitBranch,
			hostLabel,
		},
	);
	const {branch} = facts;
	return (
		<ComposerRowFacts
			facts={facts}
			onReachBranch={preloadSwitchBranchMenu}
			menus={
			{
				folder: () => <ProjectMenuItems sessionId={sessionId} session={session} withBranch={false} />,
				// Home can only select a project whose folder is known.
				place:
					projectPath === null
						? undefined
						: ({later}) => (
								<MenuItem
									onSelect={later(() =>
									{
										newSessionInProject(projectId);
									})}
								>
									New session
								</MenuItem>
							),
				branch:
					branch === null
						? undefined
						: ({leaveFocus}) => (
								<BranchMenuItems
									sessionId={sessionId}
									branch={branch.label}
									lastInserted={lastInserted}
									leaveFocus={leaveFocus}
								/>
							),
			}}
		/>
	);
}
