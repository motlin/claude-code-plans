import {useNavigate} from "@tanstack/react-router";
import {useCallback} from "react";

import {requestHomeComposerFocus, requestHomeLaunchFolder} from "../lib/home-composer-focus";
import {setPendingLaunchGroup} from "../lib/session-group-store";

/** Starts a session in a project's folder: go home with it as the launch folder, in no custom group, and focus the composer. */
export function useNewSessionInProject(): (projectId: string) => void
{
	const navigate = useNavigate();
	return useCallback(
		(projectId: string) =>
		{
			setPendingLaunchGroup(null);
			requestHomeLaunchFolder(projectId);
			void navigate(
				{
					to: "/",
				},
			).then(requestHomeComposerFocus);
		},
		[navigate],
	);
}
