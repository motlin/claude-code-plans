import {useEffect} from "react";
import {deferredPane} from "../panes/deferred-pane";
import {type PaneDefinition, registerPane} from "../panes/pane-registry";
import {changesPaneTitle} from "./changes-pane-title";

const DeferredChangesPane = deferredPane("Changes", async () =>
	import("./changes-pane").then((module) => module.ChangesPane),
);

function changesDefinition(sessionId: string, cwd: string | undefined, repo?: string): PaneDefinition
{
	return {
		title: changesPaneTitle(repo),
		resetKey: sessionId,
		header: "custom",
		render: (chrome) => (
			<DeferredChangesPane
				resetKey={sessionId}
				chrome={chrome}
				props={
				{
					sessionId,
					cwd,
					repo,
					chrome,
				}}
			/>
		),
	};
}

/** Register metadata immediately so saved layouts and deep links retain the pane while its renderer loads. */
export function useRegisterChangesPane(sessionId: string, cwd?: string): void
{
	useEffect(
		() =>
			registerPane(
				"changes",
				{
					...changesDefinition(sessionId, cwd),
					forRepo: (root) => changesDefinition(sessionId, cwd, root),
				},
			),
		[sessionId, cwd],
	);
}
