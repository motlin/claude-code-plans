// @vitest-environment jsdom

import {cleanup, render, screen, waitFor} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";
import {TextPreviewDialog} from "../src/components/text-preview-dialog";
import {DIALOG_BAND_BODY_CLASS} from "../src/components/ui/dialog-band";
import {DIALOG_BODY_CLASS} from "../src/components/ui/dialog-classes";
import {LayerDepthContext} from "../src/components/ui/layer-depth";
import {TEXT_PREVIEW_LIMIT, textPreviewStats} from "../src/lib/text-preview";

function classes(element: Element | null): string[]
{
	return (element?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).toSorted();
}

function noop(): void
{
	// The dialog stays open in these renders.
}

afterEach(cleanup);

describe("TextPreviewDialog", () =>
{
	it("renders an excerpt as upstream's FilePreviewModal snippet: a 520px card titled Excerpt over a blockquote", async () =>
	{
		render(
			<LayerDepthContext value={2}>
				<TextPreviewDialog open title="Excerpt" text={"a\nb"} variant="excerpt" onClose={noop} />
			</LayerDepthContext>,
		);
		const dialog = await screen.findByRole("dialog");
		const scroll = dialog.firstElementChild;
		const header = scroll?.firstElementChild ?? null;
		const heading = header?.querySelector("h2") ?? null;
		const close = screen.getByRole(
			"button",
			{
				name: "Close",
			},
		);
		// Base UI moves the initial focus on the next animation frame, which can land after findByRole resolves.
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(close);
		});
		const body = scroll?.children[1] ?? null;
		const quote = body?.querySelector("blockquote") ?? null;
		expect(
			{
				layer: dialog.parentElement?.className,
				popup: classes(dialog).filter((name) =>
					["max-w-[520px]", "rounded-dialog", "bg-surface-popover", "shadow-panel-lg"].includes(name),
				),
				scroll: scroll?.className,
				header: header?.getAttribute("data-cds-part"),
				heading: heading?.textContent,
				closeFocused: document.activeElement === close,
				body: classes(body),
				quote:
				{
					classes: classes(quote),
					text: quote?.textContent,
				},
				description: dialog.querySelector("p"),
			},
		).toStrictEqual(
			{
				layer: "pointer-events-auto relative z-[340]",
				popup: ["bg-surface-popover", "max-w-[520px]", "rounded-dialog", "shadow-panel-lg"],
				scroll: `${DIALOG_BODY_CLASS} p-4 m-[var(--ring-inner)] ${DIALOG_BAND_BODY_CLASS}`,
				header: "band",
				heading: "Excerpt",
				closeFocused: true,
				body: ["mt-3"],
				quote:
				{
					classes: [
						"border-border",
						"border-s-4",
						"ms-0",
						"ps-[14px]",
						"text-secondary",
						"whitespace-pre-wrap",
					],
					text: "a\nb",
				},
				description: null,
			},
		);
	});

	it("renders a file as a code box under a size line", async () =>
	{
		render(<TextPreviewDialog open title="a.ts:1-3" text={"one\ntwo\nthree"} variant="file" onClose={noop} />);
		const dialog = await screen.findByRole("dialog");
		const heading = dialog.querySelector("h2");
		const description = dialog.querySelector("p");
		const body = dialog.querySelector("div[dir=auto]");
		expect(
			{
				heading: heading?.textContent,
				describedBy: dialog.getAttribute("aria-describedby") === description?.id,
				description:
				{
					classes: classes(description),
					text: description?.textContent,
				},
				line: classes(description?.firstElementChild ?? null),
				body:
				{
					classes: classes(body),
					text: body?.textContent,
				},
			},
		).toStrictEqual(
			{
				heading: "a.ts:1-3",
				describedBy: true,
				description:
				{
					classes: ["break-words", "font-normal", "mb-4", "text-body", "text-secondary"],
					text: "0.01 KB •3 lines•Formatting may be inconsistent from source",
				},
				line: ["flex", "flex-wrap", "gap-x-1.5", "gap-y-2", "items-center", "text-xs"],
				body:
				{
					classes: [
						"bg-surface-1",
						"break-all",
						"max-h-[70vh]",
						"overflow-auto",
						"p-3",
						"rounded-card",
						"shadow-card-ring",
						"text-code",
						"text-primary",
						"whitespace-pre-wrap",
					],
					text: "one\ntwo\nthree",
				},
			},
		);
	});

	it("shows only the first 102400 characters", async () =>
	{
		const text = "x".repeat(TEXT_PREVIEW_LIMIT + 5);
		render(<TextPreviewDialog open title="big.log" text={text} variant="file" onClose={noop} />);
		const dialog = await screen.findByRole("dialog");
		expect(dialog.querySelector("div[dir=auto]")?.textContent.length).toBe(102400);
	});

	it("measures size in UTF-8 KB, or MB from a megabyte, to two places and counts lines", () =>
	{
		expect([
			textPreviewStats("é\n"),
			textPreviewStats("a".repeat(4000) + "\n"),
			textPreviewStats("x", 1_000_000),
			textPreviewStats("x", 1_572_864),
		]).toStrictEqual([
			{
				size: "0.00 KB",
				lines: 2,
			},
			{
				size: "3.91 KB",
				lines: 2,
			},
			{
				size: "976.56 KB",
				lines: 1,
			},
			{
				size: "1.50 MB",
				lines: 1,
			},
		]);
	});
});
