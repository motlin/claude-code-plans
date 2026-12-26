import {useMemo} from "react";

import {requestFileOpen} from "../../lib/file-open-requests";
import {useOptionalPaneHost} from "./pane-host-context";

/** Opens an absolute path in the session's Files pane; null outside a `<TileHost>` or without a session. */
export function useSessionFileOpener(sessionId: string | undefined): ((path: string) => void) | null
{
	const openPane = useOptionalPaneHost()?.openPane;
	return useMemo(
		() =>
			sessionId === undefined || openPane === undefined
				? null
				: (path) =>
					{
						requestFileOpen(
							sessionId,
							{
								path,
							},
						);
						openPane("files");
					},
		[sessionId, openPane],
	);
}
