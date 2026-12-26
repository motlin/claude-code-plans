// @vitest-environment jsdom

import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {HookNoticeRow} from "../src/components/hook-notice-row";
import {CHIP_INTERACTIVE} from "../src/components/session-link-chip-classes";
import type {HookNotice} from "../src/lib/transcript";

afterEach(cleanup);

// A fake PEM armor, assembled so no literal key header sits in the source.
const KEY_KIND = ["RSA", "PRIVATE", "KEY"].join(" ");
const PEM_BEGIN = `-----BEGIN ${KEY_KIND}-----`;

const NOTICE: HookNotice =
{
	message: "Compacted while idle",
	level: "notice",
	uuid: "n-1",
};
const WARNING: HookNotice =
{
	message: "Remote Control disconnected",
	level: "warning",
	uuid: "w-1",
};

function snapshot(container: HTMLElement)
{
	const root = container.querySelector("[data-hook-notice]");
	const button = root?.querySelector("button");
	const body = root?.querySelector(".epitaxy-expanding-body");
	return {
		label: button?.querySelector("span.truncate")?.textContent,
		expanded: button?.getAttribute("aria-expanded"),
		headerIcons: button?.querySelectorAll('[aria-label="Warning"]').length,
		body:
			body === null || body === undefined
				? null
				:
					{
						hidden: body.hasAttribute("hidden"),
						className: body.className,
						lines: Array.from(body.querySelectorAll(".select-text"), (line) => (
						{
							icon: line.querySelector('[aria-label="Warning"]') !== null,
							text: line.textContent,
						})),
					},
	};
}

describe("HookNoticeRow", () =>
{
	it("starts a lone notice collapsed with no body and no icon", () =>
	{
		const {container} = render(<HookNoticeRow notices={[NOTICE]} verbose={false} />);
		expect(snapshot(container)).toStrictEqual(
			{
				label: "Claude Code notice",
				expanded: "false",
				headerIcons: 0,
				body: null,
			},
		);
	});

	it("mounts the body on the first click and keeps it hidden after collapsing", () =>
	{
		const {container} = render(<HookNoticeRow notices={[NOTICE]} verbose={false} />);
		const button = container.querySelector("button");
		if (button === null) throw new Error("no button");
		fireEvent.click(button);
		const opened = snapshot(container);
		fireEvent.click(button);
		expect([opened, snapshot(container)]).toStrictEqual([
			{
				label: "Claude Code notice",
				expanded: "true",
				headerIcons: 0,
				body:
				{
					hidden: false,
					className: "epitaxy-expanding-body flow-root",
					lines: [
						{
							icon: false,
							text: "Compacted while idle",
						},
					],
				},
			},
			{
				label: "Claude Code notice",
				expanded: "false",
				headerIcons: 0,
				body:
				{
					hidden: true,
					className: "epitaxy-expanding-body",
					lines: [
						{
							icon: false,
							text: "Compacted while idle",
						},
					],
				},
			},
		]);
	});

	it("opens a lone warning by default with the header icon and no line icon", () =>
	{
		const {container} = render(<HookNoticeRow notices={[WARNING]} verbose={false} />);
		expect(snapshot(container)).toStrictEqual(
			{
				label: "Claude Code notice",
				expanded: "true",
				headerIcons: 1,
				body:
				{
					hidden: false,
					className: "epitaxy-expanding-body flow-root",
					lines: [
						{
							icon: false,
							text: "Remote Control disconnected",
						},
					],
				},
			},
		);
	});

	it("counts merged notices and marks each warning line", () =>
	{
		const {container} = render(<HookNoticeRow notices={[NOTICE, WARNING]} verbose={false} />);
		expect(snapshot(container)).toStrictEqual(
			{
				label: "2 Claude Code notices",
				expanded: "true",
				headerIcons: 1,
				body:
				{
					hidden: false,
					className: "epitaxy-expanding-body flow-root",
					lines: [
						{
							icon: false,
							text: "Compacted while idle",
						},
						{
							icon: true,
							text: "Remote Control disconnected",
						},
					],
				},
			},
		);
	});

	it("drops the toggle and re-defaults to open when a warning merges in", () =>
	{
		const {container, rerender} = render(<HookNoticeRow notices={[NOTICE]} verbose={false} />);
		const button = container.querySelector("button");
		if (button === null) throw new Error("no button");
		fireEvent.click(button);
		fireEvent.click(button);
		rerender(<HookNoticeRow notices={[NOTICE, WARNING]} verbose={false} />);
		expect(snapshot(container).expanded).toBe("true");
	});

	it("forces verbose open and ignores clicks", () =>
	{
		const {container} = render(<HookNoticeRow notices={[NOTICE]} verbose />);
		const button = container.querySelector("button");
		if (button === null) throw new Error("no button");
		fireEvent.click(button);
		expect(snapshot(container).expanded).toBe("true");
	});

	it("copies upstream's class strings", () =>
	{
		const {container} = render(<HookNoticeRow notices={[NOTICE, WARNING]} verbose={false} />);
		const root = container.querySelector("[data-hook-notice]");
		const button = root?.querySelector("button");
		const labelSpan = button?.querySelector("span.truncate");
		const caretSpan = labelSpan?.nextElementSibling;
		const inner = root?.querySelector(".epitaxy-expanding-body > div");
		const line = inner?.querySelector(".select-text");
		const iconSlot = inner?.querySelectorAll(".select-text")[1]?.firstElementChild;
		expect(
			{
				root: root?.className,
				button: button?.className,
				buttonType: button?.getAttribute("type"),
				label: labelSpan?.className,
				caret: caretSpan?.className,
				inner: inner?.className,
				line: line?.className,
				iconSlot: iconSlot?.className,
				message: line?.lastElementChild?.className,
			},
		).toStrictEqual(
			{
				root: "flex w-full flex-col ps-[var(--cds-assistant-message-text-inset,0px)] epitaxy-notice-row",
				button: "relative group/tool flex self-start max-w-full items-center py-0 gap-1 text-start focus-visible:outline-hidden hide-focus-ring focus-visible:shadow-focus rounded-sm epitaxy-reply-size-line",
				buttonType: "button",
				label: "min-w-0 truncate text-body text-secondary group-hover/tool:text-primary",
				caret: "shrink-0 text-secondary group-hover/tool:text-primary",
				inner: "flex flex-col gap-1 ps-p8 pt-p5",
				line: "flex items-start gap-1 select-text",
				iconSlot: "text-body flex h-[1lh] shrink-0 items-center",
				message: "min-w-0 text-body text-secondary whitespace-pre-wrap [overflow-wrap:anywhere]",
			},
		);
	});

	it("draws upstream's rS CaretDownSmall caret, turned -90deg while closed", () =>
	{
		function caret(container: HTMLElement)
		{
			const svg = container.querySelector("button span.truncate + span > svg");
			const style = svg?.getAttribute("style") ?? "";
			return {
				span: svg?.parentElement?.className,
				path: svg?.querySelector("path")?.getAttribute("d"),
				size: `${svg?.getAttribute("width")} @ ${(svg as SVGElement | null)?.style.fontSize}`,
				open: svg?.getAttribute("data-open"),
				className: svg?.getAttribute("class"),
				contain: style.includes("contain: layout paint"),
				// jsdom's CSSStyleDeclaration drops `translate`, so the 0.5px nudge is checked live, not here.
				pointerEvents: style.includes("pointer-events: none"),
				rotateVar: style.includes("--cds-icon-rotate"),
			};
		}
		const motion = "transition-transform duration-[60ms] motion-reduce:transition-none";
		const shared =
		{
			span: "shrink-0 text-secondary group-hover/tool:text-primary",
			path: "M7.8 9.9 12 14.1l4.2-4.2",
			size: "1em @ calc(0.875rem * var(--cds-rem-scale, 1))",
			contain: true,
			pointerEvents: true,
			rotateVar: false,
		};
		const closed = render(<HookNoticeRow notices={[NOTICE]} verbose={false} />);
		const closedCaret = caret(closed.container);
		cleanup();
		const opened = render(<HookNoticeRow notices={[WARNING]} verbose={false} />);
		expect([closedCaret, caret(opened.container)]).toStrictEqual([
			{
				...shared,
				open: null,
				className: `${motion} -rotate-90 page-rtl:rotate-90`,
			},
			{
				...shared,
				open: "",
				className: motion,
			},
		]);
	});

	it("draws a lone recap collapsed and words it as Recap: in the body", () =>
	{
		const recap: HookNotice =
		{
			message:
			{
				notice: "away_summary",
				recap: "Fixed it.",
			},
			level: "notice",
			uuid: "r-1",
		};
		const {container} = render(<HookNoticeRow notices={[recap]} verbose={false} />);
		const closed = snapshot(container);
		const button = container.querySelector("button");
		if (button === null) throw new Error("no button");
		fireEvent.click(button);
		expect([closed.expanded, closed.label, snapshot(container).body?.lines]).toStrictEqual([
			"false",
			"Claude Code notice",
			[
				{
					icon: false,
					text: "Recap: Fixed it.",
				},
			],
		]);
	});

	it("opens a lone model_consent_fallback warning with the header icon", () =>
	{
		const fallback: HookNotice =
		{
			message: "Switched to Opus 4.7 — for this session · Fable 5 requires usage credits · /model to change",
			level: "warning",
		};
		const {container} = render(<HookNoticeRow notices={[fallback]} verbose={false} />);
		expect(snapshot(container)).toStrictEqual(
			{
				label: "Claude Code notice",
				expanded: "true",
				headerIcons: 1,
				body:
				{
					hidden: false,
					className: "epitaxy-expanding-body flow-root",
					lines: [
						{
							icon: false,
							text: "Switched to Opus 4.7 — for this session · Fable 5 requires usage credits · /model to change",
						},
					],
				},
			},
		);
	});

	it("words merged structured notices line by line", () =>
	{
		const merged: HookNotice[] = [
			{
				message:
				{
					notice: "away_summary",
					recap: "x",
				},
				level: "notice",
				uuid: "a",
			},
			{
				message:
				{
					notice: "agents_killed",
				},
				level: "notice",
				uuid: "b",
			},
			{
				message:
				{
					notice: "memory_saved",
					count: 2,
					teamCount: 1,
				},
				level: "notice",
				uuid: "c",
			},
		];
		const {container} = render(<HookNoticeRow notices={merged} verbose />);
		expect(snapshot(container).body?.lines.map((line) => line.text)).toStrictEqual([
			"Recap: x",
			"All background subagents stopped",
			"Saved 2 memories · 1 team memory",
		]);
	});

	it("keeps line breaks in a multi-line message", () =>
	{
		const {container} = render(
			<HookNoticeRow
				notices={[
					{
						message: "Version 2.1.227:\n· Fixed a",
						level: "warning",
					},
				]}
				verbose={false}
			/>,
		);
		expect(container.querySelector(".select-text")?.textContent).toBe("Version 2.1.227:\n· Fixed a");
	});

	it("opens a prompt_stopped warning with upstream's stop copy", () =>
	{
		const stopped = (message: HookNotice["message"]) =>
			snapshot(
				render(
					<HookNoticeRow
						notices={[
							{
								message,
								level: "warning",
								uuid: "s-1",
							},
						]}
						verbose={false}
					/>,
				).container,
			);
		expect([
			stopped(
				{
					notice: "prompt_stopped",
					reason: "quota",
				},
			),
			stopped(
				{
					notice: "prompt_stopped",
				},
			),
		]).toStrictEqual([
			{
				label: "Claude Code notice",
				expanded: "true",
				headerIcons: 1,
				body:
				{
					hidden: false,
					className: "epitaxy-expanding-body flow-root",
					lines: [
						{
							icon: false,
							text: "A hook stopped a message, so Claude didn’t reply to it: quota",
						},
					],
				},
			},
			{
				label: "Claude Code notice",
				expanded: "true",
				headerIcons: 1,
				body:
				{
					hidden: false,
					className: "epitaxy-expanding-body flow-root",
					lines: [
						{
							icon: false,
							text: "A hook stopped a message, so Claude didn’t reply to it. To find out why, check your hook settings or ask your admin.",
						},
					],
				},
			},
		]);
	});

	it("marks only the stop line when a stop merges with a notice", () =>
	{
		const {container} = render(
			<HookNoticeRow
				notices={[
					NOTICE,
					{
						message:
						{
							notice: "prompt_stopped",
							reason: "quota",
						},
						level: "warning",
						uuid: "s-1",
					},
				]}
				verbose={false}
			/>,
		);
		expect(snapshot(container)).toStrictEqual(
			{
				label: "2 Claude Code notices",
				expanded: "true",
				headerIcons: 1,
				body:
				{
					hidden: false,
					className: "epitaxy-expanding-body flow-root",
					lines: [
						{
							icon: false,
							text: "Compacted while idle",
						},
						{
							icon: true,
							text: "A hook stopped a message, so Claude didn’t reply to it: quota",
						},
					],
				},
			},
		);
	});

	it("draws an artifact URL in a notice as upstream's Artifact chip and leaves other URLs as text", () =>
	{
		const href = "https://claude.ai/artifact/1A2B3C4D-1d2f-4a3b-9c8d-7e6f5a4b3c2d";
		const notice: HookNotice =
		{
			message: `Artifact comment monitor for ${href} didn't resume: see https://example.com/docs`,
			level: "warning",
			uuid: "a-1",
		};
		const {container} = render(<HookNoticeRow notices={[notice]} verbose={false} />);
		const line = container.querySelector(".epitaxy-expanding-body .select-text")!;
		expect(
			{
				text: line.textContent,
				links: Array.from(line.querySelectorAll("a"), (link) => (
				{
					text: link.textContent,
					attributes: Object.fromEntries(Array.from(link.attributes, ({name, value}) => [name, value])),
				})),
			},
		).toStrictEqual(
			{
				text: "Artifact comment monitor for Artifact · 1a2b3c4d didn't resume: see https://example.com/docs",
				links: [
					{
						text: "Artifact · 1a2b3c4d",
						attributes:
						{
							href,
							target: "_blank",
							rel: "noreferrer",
							class: CHIP_INTERACTIVE,
						},
					},
				],
			},
		);
	});
});

describe("Claude Code notice secrets", () =>
{
	it("masks a token and cuts before an unterminated private key with upstream's note", () =>
	{
		const notice: HookNotice =
		{
			message: `token AKIAEXAMPLEFAKE12345 then ${PEM_BEGIN}\nMIIB`,
			level: "warning",
			uuid: "s-1",
		};
		const {container} = render(<HookNoticeRow notices={[notice]} verbose />);
		const line = container.querySelector(".epitaxy-expanding-body .select-text")!;
		const note = line.querySelector("span.text-caption");
		expect(
			{
				text: line.textContent,
				note: note?.outerHTML,
			},
		).toStrictEqual(
			{
				text: `token AKIAEXAM${"•".repeat(12)} then (The rest of this notice is hidden because part of it looked like a private key.)`,
				note: '<span class="text-caption text-muted-as-secondary">(The rest of this notice is hidden because part of it looked like a private key.)</span>',
			},
		);
	});
});
