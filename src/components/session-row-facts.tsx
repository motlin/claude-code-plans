import {useQuery} from "@tanstack/react-query";

import {useNewSessionInProject} from "../hooks/use-new-session-in-project";
import {type SessionDetailData, sessionOpenInQueryOptions} from "../lib/api/sessions";
import {composerRowFacts} from "../lib/composer-row-facts";
import {gitHubBranchUrl} from "../lib/git-branch";
import {ComposerRowFacts} from "./composer-row-facts";
import {copyWithToast} from "./copy-with-toast";
import {ProjectMenuItems, type ProjectMenuSession} from "./session-titlebar";
import {useToast} from "./toast-context";
import {MenuItem} from "./ui/menu";

/** The branch fact's rows. */
function BranchMenuItems({sessionId, branch}: {sessionId: string; branch: string})
{
	const toast = useToast();
	const githubUrl = useQuery(sessionOpenInQueryOptions(sessionId)).data?.githubUrl ?? null;
	return (
		<>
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
	session: Pick<SessionDetailData, "projectId" | "projectName"> & ProjectMenuSession;
	/** The terminal host the session runs in, or null without a live pane. */
	hostLabel: string | null;
})
{
	const newSessionInProject = useNewSessionInProject();
	const {projectId, projectName, projectPath, cwd, gitBranch} = session;
	const facts = composerRowFacts(
		{
			projectName,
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
			menus={
			{
				folder: () => <ProjectMenuItems sessionId={sessionId} session={session} withBranch={false} />,
				// Home can only select a project whose folder is known.
				place:
					projectPath === null
						? undefined
						: (later) => (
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
					branch === null ? undefined : () => <BranchMenuItems sessionId={sessionId} branch={branch.label} />,
			}}
		/>
	);
}
