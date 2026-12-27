// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {TaskChecklistRenderer} from "../src/components/tool-renderers/task-checklist-renderer";
import type {ClientToolCall} from "../src/components/tool-renderers/types";

afterEach(cleanup);

function call(name: string, input: Record<string, unknown>): ClientToolCall
{
	return {
		id: "t1",
		name,
		param: "",
		sourceUuid: "u1",
		input,
	};
}

describe("TaskChecklistRenderer", () =>
{
	it("draws upstream's checklist: a find-omitted 1rem mark slot, inline markdown, done words struck through, in progress a still dots circle", () =>
	{
		const {container} = render(
			<TaskChecklistRenderer
				toolCall={call(
					"TodoWrite",
					{
						todos: [
							{
								content: "Update **docs**",
								status: "completed",
							},
							{
								content: "Fix `login`",
								status: "in_progress",
								activeForm: "Fixing login",
							},
							{
								content: "Write tests",
								status: "pending",
							},
						],
					},
				)}
			/>,
		);
		const list = container.querySelector("ul");
		const slot =
			"epitaxy-markdown-first-line shrink-0 w-[calc(1rem*var(--cds-rem-scale,1))] flex items-center justify-center";

		expect(
			{
				role: list?.getAttribute("role"),
				list: list?.className,
				spinners: container.querySelectorAll(".running-spinner, [data-spinner]").length,
				items: [...(list?.children ?? [])].map((item) => (
				{
					className: item.className,
					slot: item.firstElementChild?.className,
					slotOmitted: item.firstElementChild?.hasAttribute("data-find-omitted"),
					icon: item.querySelector("svg")?.getAttribute("class"),
					iconSize: item.querySelector("svg")?.style.fontSize,
					status: item.querySelector(".sr-only")?.outerHTML,
					words: item.lastElementChild?.className,
					text: item.textContent,
					markdown: item.querySelector("strong, code")?.tagName ?? null,
				})),
			},
		).toStrictEqual(
			{
				role: "list",
				list: "m-0 list-none p-0 flex flex-col text-body select-text gap-xs py-xs",
				spinners: 0,
				items: [
					{
						className: "flex items-start gap-2 text-secondary",
						slot: `${slot} text-primary`,
						slotOmitted: true,
						icon: "lucide lucide-check",
						iconSize: "calc(1rem * var(--cds-rem-scale, 1))",
						status: '<span class="sr-only select-none">done</span>',
						words: "epitaxy-step-words min-w-0 flex-1 line-through decoration-1",
						text: "doneUpdate docs",
						markdown: "STRONG",
					},
					{
						className: "flex items-start gap-2 text-primary",
						slot: `${slot} text-primary`,
						slotOmitted: true,
						icon: "lucide lucide-circle-ellipsis",
						iconSize: "calc(1rem * var(--cds-rem-scale, 1))",
						status: '<span class="sr-only select-none">in progress</span>',
						words: "epitaxy-step-words min-w-0 flex-1",
						text: "in progressFix login",
						markdown: "CODE",
					},
					{
						className: "flex items-start gap-2 text-primary",
						slot,
						slotOmitted: true,
						icon: "lucide lucide-circle-dashed text-secondary",
						iconSize: "calc(1rem * var(--cds-rem-scale, 1))",
						status: '<span class="sr-only select-none">not done</span>',
						words: "epitaxy-step-words min-w-0 flex-1",
						text: "not doneWrite tests",
						markdown: null,
					},
				],
			},
		);
	});

	it("draws a TaskCreate's one task and nothing for a task tool with no list", () =>
	{
		const created = render(
			<TaskChecklistRenderer
				toolCall={call(
					"TaskCreate",
					{
						subject: "Audit",
					},
				)}
			/>,
		).container.textContent;
		cleanup();
		const listed = render(<TaskChecklistRenderer toolCall={call("TaskList", {})} />).container.innerHTML;

		expect(
			{
				created,
				listed,
			},
		).toStrictEqual(
			{
				created: "not doneAudit",
				listed: "",
			},
		);
	});
});
