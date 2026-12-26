import {familyTasks, taskFamilyGroups} from "../../lib/background-task-families";
import type {BackgroundTaskGroups} from "../../lib/background-tasks";
import {dismissTasks} from "../../lib/dismissed-tasks";
import {CdsButton} from "../ui/button";
import {Icon} from "../ui/icon";
import {Tooltip} from "../ui/tooltip";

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
			<CdsButton
				variant="ghost"
				iconOnly
				icon={<Icon name="Trash" size="sm" />}
				aria-label="Clear finished tasks"
				aria-disabled={finished.length === 0 ? true : undefined}
				className="aria-disabled:opacity-disabled"
				onClick={() =>
				{
					dismissTasks(
						sessionId,
						finished.map((task) => task.id),
					);
				}}
			/>
		</Tooltip>
	);
}
