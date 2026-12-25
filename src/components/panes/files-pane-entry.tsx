import {useEffect} from "react";
import {deferredPane} from "./deferred-pane";
import {consumeFilesFocus} from "./files-filter-focus";
import type {FilesPaneProps} from "./files-pane";
import {registerPane} from "./pane-registry";

const DeferredFilesPane = deferredPane(
	"Files",
	async () => import("./files-pane").then((module) => module.FilesPane),
	{
		// Upstream's `C1`: a press elsewhere before the pane loads drops the request, so the pane doesn't take focus late.
		onPressElsewhere: () =>
		{
			consumeFilesFocus();
		},
	},
);

/** Downloads the Files pane renderer ahead of its first show. */
export const preloadFilesPane = DeferredFilesPane.preload;

/** Registers the `files` pane kind for this session while mounted; its tree and viewer load when the pane shows. */
export function useRegisterFilesPane({
	sessionId,
	cwd,
	windowFiles,
	windowStartIndex,
	jumpTargetWindow,
}: Omit<FilesPaneProps, "chrome">): void
{
	useEffect(
		() =>
			registerPane(
				"files",
				{
					title: "Files",
					resetKey: sessionId,
					header: "custom",
					publishesPages: true,
					render: (chrome) => (
						<DeferredFilesPane
							resetKey={sessionId}
							chrome={chrome}
							props={
							{
								sessionId,
								cwd,
								chrome,
								windowFiles,
								windowStartIndex,
								jumpTargetWindow,
							}}
						/>
					),
				},
			),
		[sessionId, cwd, windowFiles, windowStartIndex, jumpTargetWindow],
	);
}
