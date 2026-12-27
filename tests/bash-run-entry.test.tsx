// @vitest-environment jsdom

import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {BashRunEntry} from "../src/components/bash-run-entry";

/** The code tile's lazily loaded pierre File, as a bare `diffs-container` holding its code and its other props. */
vi.mock("../src/components/code-tile-file", async () =>
{
	const {createElement} = await import("react");
	return {
		CodeTileFile: ({code, lang, look}: {code: string; lang: string; look: string}) =>
			createElement(
				"diffs-container",
				{
					"data-lang": lang,
					"data-look": look,
				},
				code,
			),
	};
});

afterEach(cleanup);

const FENCE_CLASS = "relative epitaxy-diff epitaxy-fence rounded-lg overflow-clip";
const BODY_CLASS = "group/body mt-1.25 flex flex-col gap-1.25 first:mt-0";
const BOX_CLASS =
	"text-code px-[calc(var(--cds-pad-lg)+1ch)] rounded-lg epitaxy-card-outline-overlay overflow-clip max-h-100 overflow-y-auto py-1.25";
const PRE_CLASS = "text-code text-secondary whitespace-pre-wrap break-words";
const COPY_ROOM = "calc(var(--cds-h-control)*1 + 3px*0 + var(--cds-pad-xs)*3 + 2px)";

async function entry(command: string, output: string | undefined)
{
	const {container, findByText} = render(<BashRunEntry command={command} output={output} />);
	if (command !== "")
		await findByText(
			command,
			{
				selector: "diffs-container",
			},
		);
	const root = container.firstElementChild!;
	const file = root.querySelector("diffs-container");
	const pre = root.querySelector("pre");
	const box = pre?.parentElement;
	return {
		root: root.className,
		children: [...root.children].map((child) => child.className),
		tile:
			file === null
				? null
				:
					{
						dir: file.parentElement!.getAttribute("dir"),
						code: file.textContent,
						lang: file.getAttribute("data-lang"),
						look: file.getAttribute("data-look"),
					},
		output:
			pre === null || box == null
				? null
				:
					{
						row: box.parentElement!.className,
						rowChildren: [...box.parentElement!.children].map((child) => child.className),
						paddingInlineEnd: box.style.getPropertyValue("padding-inline-end"),
						attributes: box.getAttributeNames().toSorted(),
						class: pre.className,
						dir: pre.getAttribute("dir"),
						text: pre.textContent,
					},
		buttons: [...root.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
	};
}

const ROOT_CLASS = "epitaxy-code-size relative max-w-full w-full select-text";

function tile(code: string, lang: string)
{
	return {
		dir: "ltr",
		code,
		lang,
		look: "fence",
	};
}

const OUTPUT =
{
	row: "relative",
	rowChildren: [BOX_CLASS, "absolute end-1 top-1"],
	paddingInlineEnd: COPY_ROOM,
	attributes: ["class", "style"],
	class: PRE_CLASS,
	dir: "ltr",
	text: "a\nb",
};

const NO_OUTPUT =
{
	...OUTPUT,
	rowChildren: [BOX_CLASS],
	paddingInlineEnd: "",
	attributes: ["class"],
	dir: null,
	text: "No output",
};

describe("BashRunEntry (upstream c3fef5c6f `mG`)", () =>
{
	it("draws the command's tile over its output box, each only when there is one", async () =>
	{
		const results = [];
		for (const [command, output] of [
			["ls", "a\nb"],
			["ls", ""],
			["ls", undefined],
			["", "a\nb"],
			["/deploy", "a\nb"],
			["/bin/ls -l", undefined],
		] as const)
		{
			results.push(await entry(command, output));
			cleanup();
		}
		expect(results).toStrictEqual([
			{
				root: ROOT_CLASS,
				children: [FENCE_CLASS, BODY_CLASS],
				tile: tile("ls", "bash"),
				output: OUTPUT,
				buttons: ["Copy"],
			},
			{
				root: ROOT_CLASS,
				children: [FENCE_CLASS, BODY_CLASS],
				tile: tile("ls", "bash"),
				output: NO_OUTPUT,
				buttons: [],
			},
			{
				root: ROOT_CLASS,
				children: [FENCE_CLASS],
				tile: tile("ls", "bash"),
				output: null,
				buttons: [],
			},
			{
				root: ROOT_CLASS,
				children: [BODY_CLASS],
				tile: null,
				output: OUTPUT,
				buttons: ["Copy"],
			},
			{
				root: ROOT_CLASS,
				children: [FENCE_CLASS, BODY_CLASS],
				tile: tile("/deploy", "text"),
				output:
				{
					...OUTPUT,
					dir: null,
				},
				buttons: ["Copy"],
			},
			{
				root: ROOT_CLASS,
				children: [FENCE_CLASS],
				tile: tile("/bin/ls -l", "bash"),
				output: null,
				buttons: [],
			},
		]);
	});

	it("cloaks each secret on its own, leaves URLs plain, and copies the whole output without ANSI codes", () =>
	{
		const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());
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
		const token = `ghp_${"A".repeat(36)}`;
		const {container, getByRole} = render(
			<BashRunEntry
				command=""
				output={`\x1b[31mred\x1b[0m https://example.com/\n${token}\nAKIAEXAMPLEFAKE12345`}
			/>,
		);
		fireEvent.click(
			getByRole(
				"button",
				{
					name: "Copy",
				},
			),
		);
		expect(
			{
				secrets: container.querySelectorAll("[data-redacted-secret]").length,
				links: container.querySelectorAll("a").length,
				copies: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				secrets: 2,
				links: 0,
				copies: [[`red https://example.com/\n${token}\nAKIAEXAMPLEFAKE12345`]],
			},
		);
	});
});
