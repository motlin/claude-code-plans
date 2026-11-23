// @vitest-environment jsdom

import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {useState} from "react";
import
{
	ComposerNoticeProvider,
	ComposerNoticeRegion,
	NOTICE_ENTER_CLASS,
	NOTICE_EXIT_CLASS,
} from "../src/components/composer-notice-region";
import {useComposerNotice} from "../src/components/composer-notice-context";
import type {NoticeSlot} from "../src/lib/composer-notices";
import {UsagePaceBand} from "../src/components/usage-pace-banner";

const regionGate = vi.hoisted(() => (
{
	override: undefined as boolean | undefined,
}));

vi.mock("../src/lib/composer-notice-region-gate", async (importActual) =>
{
	const actual = await importActual<typeof import("../src/lib/composer-notice-region-gate")>();
	return {
		get COMPOSER_NOTICE_REGION()
		{
			return regionGate.override ?? actual.COMPOSER_NOTICE_REGION;
		},
	};
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
	regionGate.override = undefined;
});

function Band({slot, id, text}: {slot: NoticeSlot; id: string; text: string})
{
	const claimed = useComposerNotice(
		slot,
		{
			id,
			content: <span>{text}</span>,
		},
	);
	return claimed ? null : <span data-inline-band>{text}</span>;
}

function itemsOf(container: HTMLElement)
{
	const status = container.querySelectorAll('[role="status"][aria-live="polite"]');
	expect(status).toHaveLength(1);
	return [...status[0]!.children].map((item) => (
	{
		text: item.textContent,
		className: item.className,
		dockCard: item.getAttribute("data-cds-dock-card"),
		leaving: item.getAttribute("data-cds-dock-leaving"),
	}));
}

describe("ComposerNoticeRegion", () =>
{
	it("stacks registered notices in NOTICE_ORDER inside one polite status list", () =>
	{
		const {container} = render(
			<ComposerNoticeProvider>
				<ComposerNoticeRegion />
				<Band slot="sleep" id="sleep" text="Sleeping" />
				<Band slot="limit" id="code_usage_limit" text="Limit" />
				<Band slot="workflow" id="code_workflow_size_warning" text="Workflow" />
			</ComposerNoticeProvider>,
		);

		const region = container.querySelector("[data-code-column-notices]");
		expect(region?.className).toBe("-mb-1.5 compact:-mb-1.5 comfortable:-mb-2");
		const list = region?.firstElementChild;
		expect(list?.getAttribute("data-cds")).toBe("ChatComposerNotices");
		expect(list?.getAttribute("tabindex")).toBeNull();
		expect(list?.getAttribute("data-cds-landing-label")).toBe("Notices");
		expect(list?.className).toBe("group/notices w-full outline-none");
		expect(list?.firstElementChild?.className).toBe(
			"relative after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:bottom-[var(--cds-gap-xs)] after:rounded-composer after:content-[''] group-focus-visible/notices:after:z-[1] group-focus-visible/notices:after:shadow-focus group-focus-visible/notices:after:outline-hidden",
		);
		expect(list?.firstElementChild?.getAttribute("aria-atomic")).toBe("false");
		expect(itemsOf(container)).toStrictEqual([
			{
				text: "Workflow",
				className: `pb-[var(--cds-gap-xs)] ${NOTICE_ENTER_CLASS}`,
				dockCard: "",
				leaving: null,
			},
			{
				text: "Limit",
				className: `pb-[var(--cds-gap-xs)] ${NOTICE_ENTER_CLASS}`,
				dockCard: "",
				leaving: null,
			},
			{
				text: "Sleeping",
				className: `pb-[var(--cds-gap-xs)] ${NOTICE_ENTER_CLASS}`,
				dockCard: "",
				leaving: null,
			},
		]);
		expect(container.querySelectorAll("[data-inline-band]")).toHaveLength(0);
	});

	it("skips the enter animation for a notice registered before the region mounted", () =>
	{
		const {container} = render(
			<ComposerNoticeProvider>
				<Band slot="limit" id="code_usage_limit" text="Limit" />
				<ComposerNoticeRegion />
			</ComposerNoticeProvider>,
		);

		expect(itemsOf(container)).toStrictEqual([
			{
				text: "Limit",
				className: "pb-[var(--cds-gap-xs)]",
				dockCard: "",
				leaving: null,
			},
		]);
	});

	it("marks a notice leaving, in its slot position, when its band unregisters", () =>
	{
		const {container, rerender} = render(
			<ComposerNoticeProvider>
				<ComposerNoticeRegion />
				<Band slot="limit" id="code_usage_limit" text="Limit" />
				<Band slot="sleep" id="sleep" text="Sleeping" />
			</ComposerNoticeProvider>,
		);
		rerender(
			<ComposerNoticeProvider>
				<ComposerNoticeRegion />
				<Band slot="sleep" id="sleep" text="Sleeping" />
			</ComposerNoticeProvider>,
		);

		expect(itemsOf(container)).toStrictEqual([
			{
				text: "Limit",
				className: `pb-[var(--cds-gap-xs)] ${NOTICE_EXIT_CLASS} pointer-events-none`,
				dockCard: "",
				leaving: "",
			},
			{
				text: "Sleeping",
				className: `pb-[var(--cds-gap-xs)] ${NOTICE_ENTER_CLASS}`,
				dockCard: "",
				leaving: null,
			},
		]);
	});

	it("holds a leaving notice inert for up to 300ms and hands focus to the list root", () =>
	{
		vi.useFakeTimers();
		function Dismissible()
		{
			const [shown, setShown] = useState(true);
			useComposerNotice(
				"limit",
				shown
					?
						{
							id: "code_usage_limit",
							content: (
								<button
									type="button"
									onClick={() =>
									{
										setShown(false);
									}}
								>
									Dismiss
								</button>
							),
						}
					: null,
			);
			return null;
		}
		const {container, getByRole} = render(
			<ComposerNoticeProvider>
				<ComposerNoticeRegion />
				<Dismissible />
			</ComposerNoticeProvider>,
		);
		const dismiss = getByRole(
			"button",
			{
				name: "Dismiss",
			},
		);
		dismiss.focus();
		fireEvent.click(dismiss);

		const list = container.querySelector('[data-cds="ChatComposerNotices"]');
		const leaving = container.querySelector("[inert]");
		expect(NOTICE_EXIT_CLASS).toBe("motion-safe:animate-[reveal-out_200ms_cubic-bezier(.165,.84,.44,1)_both]");
		expect(leaving?.outerHTML).toBe(
			`<div data-cds-dock-card="" class="pb-[var(--cds-gap-xs)] ${NOTICE_EXIT_CLASS} pointer-events-none" data-cds-dock-leaving="" aria-hidden="true" inert=""><button type="button">Dismiss</button></div>`,
		);
		expect(document.activeElement).toBe(list);
		const landing = () => [
			list?.getAttribute("tabindex"),
			list?.getAttribute("role"),
			list?.getAttribute("aria-label"),
		];
		expect(landing()).toStrictEqual(["-1", "group", "Notices"]);

		act(() =>
		{
			vi.advanceTimersByTime(299);
		});
		expect(container.querySelector("[inert]")).toBe(leaving);
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(container.querySelector("[inert]")).toBeNull();
		expect(document.activeElement).toBe(list);

		const outside = document.createElement("button");
		document.body.append(outside);
		outside.focus();
		expect(landing()).toStrictEqual([null, null, null]);
		outside.remove();
	});

	it("drops a leaving notice as soon as its exit animation ends", () =>
	{
		const {container, rerender} = render(
			<ComposerNoticeProvider>
				<ComposerNoticeRegion />
				<Band slot="limit" id="code_usage_limit" text="Limit" />
			</ComposerNoticeProvider>,
		);
		rerender(
			<ComposerNoticeProvider>
				<ComposerNoticeRegion />
			</ComposerNoticeProvider>,
		);
		const leaving = container.querySelector("[inert]");
		expect(leaving?.textContent).toBe("Limit");

		// jsdom has no AnimationEvent, so React listens for the prefixed name instead of `animationend`.
		fireEvent(
			leaving!,
			new Event(
				"webkitAnimationEnd",
				{
					bubbles: true,
				},
			),
		);

		expect(itemsOf(container)).toStrictEqual([]);
	});

	it("leaves a band inline when no region provider is mounted", () =>
	{
		const {container} = render(<Band slot="limit" id="code_usage_limit" text="Limit" />);

		expect(container.innerHTML).toBe('<span data-inline-band="true">Limit</span>');
	});

	it("renders no region and leaves every band inline in its own slot while the gate is off", () =>
	{
		regionGate.override = false;
		const {container} = render(
			<ComposerNoticeProvider>
				<Band slot="sleep" id="sleep" text="Sleeping" />
				<Band slot="limit" id="code_usage_limit" text="Limit" />
				<ComposerNoticeRegion />
			</ComposerNoticeProvider>,
		);

		expect(container.innerHTML).toBe(
			'<span data-inline-band="true">Sleeping</span><span data-inline-band="true">Limit</span>',
		);
	});

	it("draws the usage band as a cds Banner card inside the region and keeps the animated shell inline", () =>
	{
		function RegisteredBand()
		{
			const claimed = useComposerNotice(
				"limit",
				{
					id: "code_usage_limit",
					content: (
						<UsagePaceBand
							resetText="Resets at 5:00 PM"
							onDismiss={() =>
							{
							}}
						/>
					),
				},
			);
			return claimed ? null : (
				<UsagePaceBand
					resetText="Resets at 5:00 PM"
					onDismiss={() =>
					{
					}}
				/>
			);
		}
		const {container: inRegion} = render(
			<ComposerNoticeProvider>
				<ComposerNoticeRegion />
				<RegisteredBand />
			</ComposerNoticeProvider>,
		);
		const {container: inline} = render(<RegisteredBand />);

		const bandClass =
			"flex gap-[5px] w-full min-h-[40px] p-[8px] rounded-r7 bg-alpha-1 items-start py-[calc((40px-1lh)/2)] text-body";
		expect(
			{
				inRegionBanner: inRegion.querySelectorAll('[data-cds="ChatComposerNotices"] [data-cds="Banner"]')
					.length,
				inRegionShell: inRegion.querySelector(".bg-alpha-1"),
				inlineBanner: inline.querySelector('[data-cds="Banner"]'),
				inline: inline.querySelector(".bg-alpha-1")?.className,
			},
		).toStrictEqual(
			{
				inRegionBanner: 1,
				inRegionShell: null,
				inlineBanner: null,
				inline: `${bandClass} usage-band-enter`,
			},
		);
	});
});
