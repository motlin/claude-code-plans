// @vitest-environment jsdom

import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {RunningTasksControl} from "../src/components/running-tasks-control";
import {PaneHostContext, type PaneHostApi} from "../src/components/panes/pane-host-context";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

afterEach(cleanup);

function renderInHost(host: PaneHostApi, count: number)
{
	return render(
		<PaneHostContext.Provider value={host}>
			<RunningTasksControl count={count} />
		</PaneHostContext.Provider>,
	);
}

function control(count: number)
{
	const {container} = render(<RunningTasksControl count={count} />);
	const button = container.querySelector("button");
	return button === null
		? null
		:
			{
				wrapper: button.parentElement?.className,
				size: button.getAttribute("data-size"),
				primaryInk: button.classList.contains("text-primary"),
				button: cdsButtonAnatomy(button),
			};
}

describe("RunningTasksControl", () =>
{
	it("draws upstream's flush xs ghost 'N running tasks' button in its line's ink, and nothing with none running", () =>
	{
		const shape = (label: string) => (
		{
			wrapper: "epitaxy-status-control inline-flex items-center",
			size: "xs",
			primaryInk: false,
			button: restingCdsButton(
				"ghost",
				label,
				"xs",
				"mx-outset [--cds-outset-x:min(var(--cds-pad-md),var(--cds-button-pad-max,var(--cds-pad-md)))] text-inherit hover:text-upstream-accent before:content-[''] before:absolute before:inset-x-0 before:-inset-y-[10px]",
			),
		});

		expect(
			{
				two: control(2),
				one: control(1),
				none: control(0),
			},
		).toStrictEqual(
			{
				two: shape("2 running tasks"),
				one: shape("1 running task"),
				none: null,
			},
		);
	});

	it("opens the Background tasks pane", () =>
	{
		const openPane = vi.fn<PaneHostApi["openPane"]>();
		const {getByRole} = renderInHost(
			{
				openPane,
			} as unknown as PaneHostApi,
			3,
		);
		fireEvent.click(
			getByRole(
				"button",
				{
					name: "3 running tasks",
				},
			),
		);
		expect(openPane.mock.calls).toStrictEqual([["background-tasks"]]);
	});
});
