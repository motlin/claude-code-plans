// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {CommandCopyRunRow} from "../src/components/command-copy-run-row";

const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());

beforeEach(() =>
{
	vi.useFakeTimers();
	writeText.mockClear();
	Object.defineProperty(
		navigator,
		"clipboard",
		{
			value:
			{
				writeText,
			},
			configurable: true,
		},
	);
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
});

function rowShape(container: HTMLElement)
{
	const row = container.firstElementChild!;
	const code = row.querySelector("code")!;
	return {
		row: [row.tagName, row.className],
		first: row.firstElementChild === code,
		code: [code.className, code.textContent],
		buttons: screen
			.getAllByRole("button")
			.map((button) => [
				button.getAttribute("aria-label"),
				button.getAttribute("data-size"),
				button.hasAttribute("data-cds-ghost"),
				button.hasAttribute("data-cds-icon-only"),
			]),
	};
}

/** The Copy button's name, its open tooltip and its lucide glyph. */
function copyState()
{
	const button = screen.getByRole(
		"button",
		{
			name: "Copy command",
		},
	);
	return {
		label: button.getAttribute("aria-label"),
		tooltip: screen.getByRole("tooltip").textContent,
		icon: ["lucide-copy", "lucide-check"].filter((name) => button.querySelector(`svg.${name}`) !== null),
	};
}

describe("CommandCopyRunRow (upstream `Y`)", () =>
{
	it("is a mono command with only Copy command, or Run in terminal before it when the caller can run", () =>
	{
		const onRun = vi.fn<(command: string) => void>();
		const {container, rerender} = render(<CommandCopyRunRow command="gh auth login" />);
		const copyOnly = rowShape(container);
		rerender(<CommandCopyRunRow command="gh auth login" onRun={onRun} />);
		const runnable = rowShape(container);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Run in terminal",
				},
			),
		);

		const shell =
		{
			row: ["DIV", "flex h-control items-center gap-sm rounded bg-alpha-1 ps-md pe-0.5"],
			first: true,
			code: ["me-auto font-mono-ui text-code text-primary", "gh auth login"],
		};
		expect(
			{
				copyOnly,
				runnable,
				runs: onRun.mock.calls,
				writes: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				copyOnly:
				{
					...shell,
					buttons: [["Copy command", "sm", true, true]],
				},
				runnable:
				{
					...shell,
					buttons: [
						["Run in terminal", "sm", true, true],
						["Copy command", "sm", true, true],
					],
				},
				runs: [["gh auth login"]],
				writes: [],
			},
		);
	});

	it("copies the command, showing Copied and a check for 2s while keeping its name", async () =>
	{
		render(<CommandCopyRunRow command="gh auth login" />);
		const button = screen.getByRole(
			"button",
			{
				name: "Copy command",
			},
		);
		fireEvent.pointerEnter(button);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		const rest = copyState();
		await act(async () =>
		{
			fireEvent.click(button);
			await Promise.resolve();
		});
		const copied = copyState();
		act(() =>
		{
			vi.advanceTimersByTime(2000);
		});
		expect(
			{
				rest,
				copied,
				reset: copyState(),
				writes: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				rest:
				{
					label: "Copy command",
					tooltip: "Copy command",
					icon: ["lucide-copy"],
				},
				copied:
				{
					label: "Copy command",
					tooltip: "Copied",
					icon: ["lucide-check"],
				},
				reset:
				{
					label: "Copy command",
					tooltip: "Copy command",
					icon: ["lucide-copy"],
				},
				writes: [["gh auth login"]],
			},
		);
	});
});
