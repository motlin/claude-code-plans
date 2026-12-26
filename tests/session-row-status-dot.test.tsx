// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {SessionRowStatusDot} from "../src/components/session-unread-control";
import type {SessionListItem} from "../src/lib/api/sessions";
import type {SessionBucket} from "../src/lib/session-state";
import {__unreadStoreTesting, syncUnseenFromSummaries} from "../src/lib/unread-store";

function listItem(bucket: SessionBucket): SessionListItem
{
	return {
		id: "session-status-dot-1",
		title: "Fix the flaky test",
		mtime: "2026-09-28T10:00:00.000Z",
		created: "2026-09-28T09:00:00.000Z",
		project: "-projects-alpha",
		projectName: "alpha",
		messageCount: 4,
		archived: false,
		state: "idle",
		bucket,
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
	};
}

function hoverTooltip(target: Element):
{
	textAt300ms: string | null;
	text: string | null;
	detail: string | null;
	detailClass: string | null;
	describedBy: boolean;
}
{
	fireEvent.pointerEnter(target);
	act(() =>
	{
		vi.advanceTimersByTime(300);
	});
	const textAt300ms = screen.queryByRole("tooltip")?.textContent ?? null;
	act(() =>
	{
		vi.advanceTimersByTime(200);
	});
	const tooltip = screen.queryByRole("tooltip");
	const detail = tooltip?.querySelector("[data-tooltip-detail]") ?? null;
	return {
		textAt300ms,
		text: tooltip?.textContent ?? null,
		detail: detail?.textContent ?? null,
		detailClass: detail?.className ?? null,
		describedBy: tooltip !== null && target.getAttribute("aria-describedby") === tooltip.id,
	};
}

describe("SessionRowStatusDot glyph", () =>
{
	beforeEach(() =>
	{
		vi.useFakeTimers();
		__unreadStoreTesting.reset();
		__unreadStoreTesting.setPersist(async () => {});
	});

	afterEach(() =>
	{
		cleanup();
		vi.useRealTimers();
	});

	it.each([
		["blocked", "Awaiting input"],
		["working", "Running"],
	] as const)("shows a top tooltip on a %s row's glyph", (bucket, text) =>
	{
		const {container} = render(<SessionRowStatusDot session={listItem(bucket)} />);
		const glyph = screen.getByRole(
			"status",
			{
				name: text,
			},
		);

		expect(
			{
				button: screen.queryByRole("button"),
				hover: hoverTooltip(glyph),
				side: screen.getByRole("tooltip").className.includes("bottom-full"),
				glyphParentIsSlot: glyph.parentElement === container,
			},
		).toStrictEqual(
			{
				button: null,
				glyphParentIsSlot: true,
				hover:
				{
					textAt300ms: null,
					text,
					detail: null,
					detailClass: null,
					describedBy: true,
				},
				side: true,
			},
		);
	});

	it("renders a read finished row's glyph as a plain image with no button, title or tooltip", () =>
	{
		const {container} = render(<SessionRowStatusDot session={listItem("done")} />);
		const glyph = screen.getByRole(
			"img",
			{
				name: "Idle",
			},
		);

		expect(
			{
				button: screen.queryByRole("button"),
				titles: container.querySelectorAll("[title]").length,
				hover: hoverTooltip(glyph),
			},
		).toStrictEqual(
			{
				button: null,
				titles: 0,
				hover:
				{
					textAt300ms: null,
					text: null,
					detail: null,
					detailClass: null,
					describedBy: false,
				},
			},
		);
	});

	it("keeps the toggle on an unread row's dot, with the hint as the tooltip's muted detail", () =>
	{
		const {container} = render(<SessionRowStatusDot session={listItem("done")} />);
		act(() =>
		{
			syncUnseenFromSummaries([
				{
					id: "session-status-dot-1",
					unseen: true,
				},
			]);
		});
		const button = screen.getByRole(
			"button",
			{
				name: "Mark as read",
			},
		);

		expect(
			{
				titles: container.querySelectorAll("[title]").length,
				hover: hoverTooltip(button),
			},
		).toStrictEqual(
			{
				titles: 0,
				hover:
				{
					textAt300ms: null,
					text: "Unread response Click to mark as read",
					detail: "Click to mark as read",
					detailClass: "text-[var(--tooltip-description-ink)]",
					describedBy: true,
				},
			},
		);
	});
});
