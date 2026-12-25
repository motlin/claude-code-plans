// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {findTextRange} from "../src/lib/find-text-range";

afterEach(() =>
{
	vi.restoreAllMocks();
	document.body.innerHTML = "";
});

function mount(html: string): HTMLElement
{
	const root = document.createElement("div");
	root.innerHTML = html;
	document.body.append(root);
	return root;
}

function ends(range: Range | null)
{
	return (
		range &&
		{
			start: [range.startContainer, range.startOffset],
			end: [range.endContainer, range.endOffset],
		}
	);
}

/** Makes `#skip` compute to `user-select: none`, which jsdom doesn't compute. */
function stubUnselectable(): void
{
	const getComputedStyle = window.getComputedStyle.bind(window);
	vi.spyOn(window, "getComputedStyle").mockImplementation((element) =>
	{
		const style = getComputedStyle(element);
		if (element.id === "skip")
			Object.defineProperty(
				style,
				"userSelect",
				{
					value: "none",
				},
			);
		return style;
	});
}

describe("findTextRange", () =>
{
	it("matches across nodes and blocks, whatever the whitespace", () =>
	{
		const root = mount("<p>Hermit <b>crabs</b></p><p>live here</p>");
		const [first, second] = root.querySelectorAll("p");

		expect(ends(findTextRange(root, "Hermit crabs\n\nlive", "text"))).toStrictEqual(
			{
				start: [first?.firstChild, 0],
				end: [second?.firstChild, 4],
			},
		);
		expect(findTextRange(root, "hermit", "text")).toBeNull();
		expect(findTextRange(root, "  ", "text")).toBeNull();
		expect(findTextRange([], "Hermit", "text")).toBeNull();
	});

	it("takes the first of several matches", () =>
	{
		const root = mount("<p>low tide, high tide</p>");
		const text = root.querySelector("p")?.firstChild;

		expect(ends(findTextRange(root, "tide", "text"))).toStrictEqual(
			{
				start: [text, 4],
				end: [text, 8],
			},
		);
	});

	it("matches text running from one root into the next", () =>
	{
		const first = mount("<p>Hermit crabs</p>");
		mount("<p>between</p>");
		const second = mount("<p>live here</p>");

		expect(ends(findTextRange([first, second], "crabs live", "text"))).toStrictEqual(
			{
				start: [first.querySelector("p")?.firstChild, 7],
				end: [second.querySelector("p")?.firstChild, 4],
			},
		);
	});

	it("tries selectable text first in selection mode, and all text first in text mode", () =>
	{
		stubUnselectable();
		const root = mount('<span id="skip">Copy </span>crab Copy crab');
		const skipped = root.querySelector("#skip")?.firstChild;
		const plain = root.lastChild;

		expect(ends(findTextRange(root, "Copy crab", "selection"))).toStrictEqual(
			{
				start: [plain, 5],
				end: [plain, 14],
			},
		);
		expect(ends(findTextRange(root, "Copy crab", "text"))).toStrictEqual(
			{
				start: [skipped, 0],
				end: [plain, 4],
			},
		);
		expect(ends(findTextRange(root, "Copy crab Copy", "selection"))).toStrictEqual(
			{
				start: [skipped, 0],
				end: [plain, 9],
			},
		);
	});

	it("finds text that is only in an unselectable element", () =>
	{
		stubUnselectable();
		const root = mount('<span id="skip">Copy</span> crab');
		const skipped = root.querySelector("#skip")?.firstChild;

		expect(ends(findTextRange(root, "Copy", "selection"))).toStrictEqual(
			{
				start: [skipped, 0],
				end: [skipped, 4],
			},
		);
	});
});
