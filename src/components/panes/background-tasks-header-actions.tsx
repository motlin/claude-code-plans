import {familyTasks, taskFamilyGroups} from "../../lib/background-task-families";
import type {BackgroundTaskGroups} from "../../lib/background-tasks";
import {dismissTasks} from "../../lib/dismissed-tasks";
import {Icon} from "../ui/icon";
import {Tooltip} from "../ui/tooltip";
import {PANE_HEADER_ICON_BUTTON_CLASS} from "./pane-classes";

/**
 * Upstream's `YL`: the Background tasks pane header's ghost Trash button, which dismisses every finished task for this
 * session in this browser. A settled task of a family that still runs stays. With nothing finished it stays focusable with its tooltip but turns `aria-disabled` (never
 * `disabled`), and a click does nothing.
 */
export function ClearFinishedTasksButton({sessionId, groups}: {sessionId: string; groups: BackgroundTaskGroups})
{
	const finished = taskFamilyGroups(groups).finished.flatMap(familyTasks);
	return (
		<Tooltip content="Clear finished tasks">
			<button
				type="button"
				aria-label="Clear finished tasks"
				aria-disabled={finished.length === 0 ? true : undefined}
				className={`${PANE_HEADER_ICON_BUTTON_CLASS} aria-disabled:cursor-default aria-disabled:opacity-disabled`}
				onClick={() =>
				{
					dismissTasks(
						sessionId,
						finished.map((task) => task.id),
					);
				}}
			>
				<Icon name="Trash" size="sm" />
			</button>
		</Tooltip>
	);
}
