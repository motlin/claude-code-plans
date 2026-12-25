import {useNewSessionInProject} from "../hooks/use-new-session-in-project";
import type {SessionDetailData} from "../lib/api/sessions";
import {composerRowFacts} from "../lib/composer-row-facts";
import {ComposerRowFacts} from "./composer-row-facts";
import {ProjectMenuItems, type ProjectMenuSession} from "./session-titlebar";
import {MenuItem} from "./ui/menu";

/** A session's chin facts with their menus: the folder's actions, and a new session in the same place. */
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
	return (
		<ComposerRowFacts
			facts={composerRowFacts(
				{
					projectName,
					projectPath,
					cwd,
					gitBranch,
					hostLabel,
				},
			)}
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
			}}
		/>
	);
}
