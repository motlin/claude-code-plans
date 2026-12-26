// @vitest-environment jsdom

import {AlertDialog} from "@base-ui/react/alert-dialog";
import {Dialog} from "@base-ui/react/dialog";
import {render, screen} from "@testing-library/react";
import {createRef} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {AlertDialogPopup, DialogPopup} from "../src/components/ui/dialog-popup";
import {PanelsOff} from "./fizzy-lake-off";
import {mockTallWindow} from "./tall-window";

let restore: (() => void) | undefined;
afterEach(() =>
{
	restore?.();
	restore = undefined;
});

function popupFor(ref?: React.Ref<HTMLDivElement>, panelsOff = false, unstyled = false)
{
	const node = (
		<Dialog.Root open>
			<Dialog.Portal>
				<DialogPopup aria-label="p" className="c" ref={ref} unstyled={unstyled}>
					x
				</DialogPopup>
			</Dialog.Portal>
		</Dialog.Root>
	);
	render(panelsOff ? <PanelsOff>{node}</PanelsOff> : node);
}

describe("DialogPopup (upstream styled cds Dialog.Popup js + lZ)", () =>
{
	it("marks the popup data-cds and data-cds-fizzy under panels, tracks the tall window and forwards its ref", async () =>
	{
		restore = mockTallWindow(true).restore;
		const ref = createRef<HTMLDivElement>();
		popupFor(ref);
		const popup = await screen.findByRole(
			"dialog",
			{
				name: "p",
			},
		);
		expect(
			{
				cds: popup.getAttribute("data-cds"),
				fizzy: popup.getAttribute("data-cds-fizzy"),
				tall: popup.getAttribute("data-cds-tall-window"),
				className: popup.className,
				ref: ref.current === popup,
			},
		).toStrictEqual(
			{
				cds: "Dialog",
				fizzy: "",
				tall: "",
				className: "[--color-page:var(--color-surface-popover)] c",
				ref: true,
			},
		);
	});

	it("drops data-cds-fizzy with panels off and the tall-window mark in a short window", async () =>
	{
		restore = mockTallWindow(false).restore;
		popupFor(undefined, true);
		const popup = await screen.findByRole(
			"dialog",
			{
				name: "p",
			},
		);
		expect(
			{
				cds: popup.getAttribute("data-cds"),
				fizzy: popup.getAttribute("data-cds-fizzy"),
				tall: popup.getAttribute("data-cds-tall-window"),
			},
		).toStrictEqual(
			{
				cds: "Dialog",
				fizzy: null,
				tall: null,
			},
		);
	});

	it("leaves the unstyled popup without markers or the page-bg override", async () =>
	{
		popupFor(undefined, false, true);
		const popup = await screen.findByRole(
			"dialog",
			{
				name: "p",
			},
		);
		expect(
			{
				cds: popup.getAttribute("data-cds"),
				className: popup.className,
			},
		).toStrictEqual(
			{
				cds: null,
				className: "c",
			},
		);
	});
});

describe("dialog popups above the phone keyboard (upstream l2)", () =>
{
	afterEach(() =>
	{
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("fits a styled dialog and every alert dialog to the visual viewport, but not an unstyled dialog", () =>
	{
		vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
		vi.stubGlobal(
			"visualViewport",
			Object.assign(
				new EventTarget(),
				{
					height: 500,
					offsetTop: 0,
					scale: 1,
				},
			),
		);
		const topOf = (node: React.ReactNode) =>
		{
			const view = render(node);
			const field = screen.getByRole("textbox");
			field.focus();
			const popup = field.closest<HTMLElement>("[role]:not(input)");
			const top = popup?.style.top;
			view.unmount();
			return top;
		};
		const dialog = (unstyled: boolean) => (
			<Dialog.Root open>
				<Dialog.Portal>
					<DialogPopup unstyled={unstyled}>
						<input />
					</DialogPopup>
				</Dialog.Portal>
			</Dialog.Root>
		);
		const fitted = "calc(254px - max(8px, env(safe-area-inset-bottom, 0px)) / 2)";
		expect(
			{
				styled: topOf(dialog(false)),
				unstyled: topOf(dialog(true)),
				alert: topOf(
					<AlertDialog.Root open>
						<AlertDialog.Portal>
							<AlertDialogPopup>
								<input />
							</AlertDialogPopup>
						</AlertDialog.Portal>
					</AlertDialog.Root>,
				),
			},
		).toStrictEqual(
			{
				styled: fitted,
				unstyled: "",
				alert: fitted,
			},
		);
	});
});
