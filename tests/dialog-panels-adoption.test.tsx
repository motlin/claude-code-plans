// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, render, screen} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {ConfirmDialog} from "../src/components/confirm-dialog";
import {DiagramLightbox} from "../src/components/diagram-lightbox";
import {MemoryDialog} from "../src/components/memory-dialog";
import {NewGroupDialog} from "../src/components/new-group-dialog";
import {RewindConfirm} from "../src/components/rewind-confirm";
import {RewindPicker} from "../src/components/rewind-picker";
import {SavedDraftDialog} from "../src/components/saved-draft-dialog";
import {SessionRenameDialog} from "../src/components/session-rename-dialog";
import {TextPreviewDialog} from "../src/components/text-preview-dialog";
import {DIALOG_BAND_BODY_CLASS} from "../src/components/ui/dialog-band";
import {DIALOG_BODY_CLASS} from "../src/components/ui/dialog-classes";
import {createDiagramLightboxStore, figureOf} from "../src/lib/diagram-lightbox";
import {mockTallWindow} from "./tall-window";

let restore: (() => void) | undefined;
afterEach(() =>
{
	restore?.();
	restore = undefined;
});

function noop()
{
}

function openDiagramStore()
{
	const store = createDiagramLightboxStore();
	store.getState().show(figureOf(document.createElementNS("http://www.w3.org/2000/svg", "svg")));
	return store;
}

const pick = (element: Element | null | undefined, names: string[]) =>
	names.filter((name) => (element?.className.split(" ") ?? []).includes(name));

/* Upstream yB: m-[var(--cds-ring-inner)] on the body. */
const RING = "m-[var(--ring-inner)]";

const DIALOGS: Record<
	string,
	{
		node: () => ReactNode;
		body: (popup: HTMLElement) => Element | null;
	}
> =
{
	"New section":
	{
		node: () => <NewGroupDialog open onOpenChange={noop} onCreate={noop} />,
		body: (popup) => popup.querySelector("form"),
	},
	Rename:
	{
		node: () => <SessionRenameDialog open initialName="a" onClose={noop} onRename={noop} />,
		body: (popup) => popup.querySelector("form"),
	},
	"Text preview":
	{
		node: () => <TextPreviewDialog open title="t" text="x" variant="excerpt" onClose={noop} />,
		body: (popup) => popup.firstElementChild,
	},
	"Rewind confirm":
	{
		node: () => (
			<RewindConfirm
				text="hi"
				preview="none"
				conversation
				onClose={noop}
				onConfirm={async () =>
				{
				}}
			/>
		),
		body: (popup) => popup.firstElementChild,
	},
	"Rewind picker":
	{
		node: () => (
			<RewindPicker
				open
				turns={[
					{
						uuid: "u1",
						text: "a",
					},
				]}
				onClose={noop}
				onSelect={noop}
			/>
		),
		body: (popup) => popup.firstElementChild,
	},
	Memory:
	{
		node: () => (
			<QueryClientProvider client={new QueryClient()}>
				<MemoryDialog
					sessionId="abc"
					cwd="/Users/alice/proj"
					home="/Users/alice"
					memoryFiles={[]}
					load="ready"
					onClose={noop}
				/>
			</QueryClientProvider>
		),
		body: (popup) => popup.firstElementChild,
	},
	"Saved draft":
	{
		node: () => (
			<SavedDraftDialog
				text="a"
				readOnly={false}
				onSave={noop}
				onRemove={noop}
				onClose={noop}
				finalFocus={() => false}
			/>
		),
		body: (popup) => popup.firstElementChild,
	},
	Diagram:
	{
		node: () => <DiagramLightbox store={openDiagramStore()} />,
		body: (popup) => popup.firstElementChild,
	},
};

async function popupOf(node: ReactNode)
{
	render(node);
	return screen.findByRole("dialog");
}

describe("dialog bodies carry upstream's Xn scroll-fade-y (menu-scroll-fade-utility)", () =>
{
	for (const [name, {node, body}] of Object.entries(DIALOGS))
	{
		it(`${name}: the body is upstream's Xn, scroll-fade-y included`, async () =>
		{
			const popup = await popupOf(node());
			expect(body(popup)?.className).toStrictEqual(`${DIALOG_BODY_CLASS} p-4 ${RING} ${DIALOG_BAND_BODY_CLASS}`);
		});
	}
});

describe("dialog popups and pads (dialog-panels-pad-lg)", () =>
{
	for (const [name, {node, body}] of Object.entries(DIALOGS))
	{
		it(`${name}: data-cds markers and a 16px ring-inset body`, async () =>
		{
			restore = mockTallWindow(true).restore;
			const popup = await popupOf(node());
			expect(
				{
					cds: popup.getAttribute("data-cds"),
					fizzy: popup.getAttribute("data-cds-fizzy"),
					tall: popup.getAttribute("data-cds-tall-window"),
					pad: pick(body(popup), ["p-4", "p-5", "p-6", RING]),
					popupPad: pick(popup, ["p-4", "p-5", "p-6"]),
				},
			).toStrictEqual(
				{
					cds: "Dialog",
					fizzy: "",
					tall: "",
					pad: ["p-4", RING],
					popupPad: [],
				},
			);
		});
	}

	it("Rewind picker: the 16px list bleed and last-row scroll margin", async () =>
	{
		await popupOf(DIALOGS["Rewind picker"]?.node());
		expect(
			{
				list: pick(screen.getByRole("listbox"), ["-mx-4", "-mb-4", "px-4", "pb-4", "max-h-[calc(50vh+16px)]"]),
				option: pick(screen.getByRole("option"), ["last:scroll-mb-4"]),
			},
		).toStrictEqual(
			{
				list: ["-mx-4", "-mb-4", "px-4", "pb-4", "max-h-[calc(50vh+16px)]"],
				option: ["last:scroll-mb-4"],
			},
		);
	});

	it("puts every footer 16px below the body (upstream RQ mt-pad-lg)", async () =>
	{
		const footers: Record<string, string[]> = {};
		const footerOf = (label: string) =>
			screen.getByRole(
				"button",
				{
					name: label,
				},
			).parentElement;
		const cases: [string, () => ReactNode, string][] = [
			["New section", DIALOGS["New section"]!.node, "Create section"],
			["Rename", DIALOGS["Rename"]!.node, "Save"],
			["Rewind confirm", DIALOGS["Rewind confirm"]!.node, "Rewind"],
			[
				"Confirm",
				() => <ConfirmDialog open onOpenChange={noop} title="t" confirmLabel="Go" onConfirm={noop} />,
				"Go",
			],
		];
		for (const [name, node, label] of cases)
		{
			render(node());
			await screen.findByRole(
				"button",
				{
					name: label,
				},
			);
			footers[name] = pick(footerOf(label), ["mt-4", "mt-6"]);
			cleanup();
		}
		expect(footers).toStrictEqual(
			{
				"New section": ["mt-4"],
				Rename: ["mt-4"],
				"Rewind confirm": ["mt-4"],
				Confirm: ["mt-4"],
			},
		);
	});
});

function bandSummary(popup: HTMLElement)
{
	const heading = popup.querySelector("h2");
	const band = heading?.parentElement;
	return {
		part: band?.getAttribute("data-cds-part") ?? null,
		children: [...(band?.children ?? [])].map((child) => child.tagName),
		title: heading?.textContent,
		close:
			screen.queryByRole(
				"button",
				{
					name: "Close",
				},
			)?.parentElement === band
				? "band"
				: null,
		next: band?.nextElementSibling?.tagName,
		nextClass: band?.nextElementSibling?.className,
	};
}

describe("dialog header band (dialog-header-panels-band)", () =>
{
	it("Rename and New section: a title-only band in a band body", async () =>
	{
		const rename = await popupOf(DIALOGS["Rename"]?.node());
		const renameOn =
		{
			band: bandSummary(rename).part,
			children: bandSummary(rename).children,
			title: bandSummary(rename).title,
			body: rename.querySelector("form")?.className.includes(DIALOG_BAND_BODY_CLASS),
		};
		cleanup();
		const group = await popupOf(DIALOGS["New section"]?.node());
		const groupOn =
		{
			band: bandSummary(group).part,
			children: bandSummary(group).children,
			title: bandSummary(group).title,
		};
		expect(
			{
				renameOn,
				groupOn,
			},
		).toStrictEqual(
			{
				renameOn:
				{
					band: "band",
					children: ["H2"],
					title: "Rename session",
					body: true,
				},
				groupOn:
				{
					band: "band",
					children: ["H2"],
					title: "New section",
				},
			},
		);
	});

	it("Rewind picker: band Rewind + Close, the description, then the listbox", async () =>
	{
		const popup = await popupOf(DIALOGS["Rewind picker"]?.node());
		const summary = bandSummary(popup);
		const description = popup.querySelector("[data-cds-part=band] + p");
		expect(
			{
				...summary,
				afterDescription: description?.nextElementSibling?.getAttribute("role"),
				body: popup.firstElementChild?.className.includes(DIALOG_BAND_BODY_CLASS),
			},
		).toStrictEqual(
			{
				part: "band",
				children: ["H2", "BUTTON"],
				title: "Rewind",
				close: "band",
				next: "P",
				nextClass: "text-body font-normal text-secondary break-words mb-4",
				afterDescription: "listbox",
				body: true,
			},
		);
	});

	it("Rewind confirm: a padded inner scroller, a title-only band, then the body with no top margin", async () =>
	{
		const popup = await popupOf(DIALOGS["Rewind confirm"]?.node());
		const scroller = popup.firstElementChild;
		expect(
			{
				scroller: pick(scroller, [
					"isolate",
					"flex",
					"min-h-0",
					"flex-1",
					"flex-col",
					"overflow-y-auto",
					"p-4",
				]),
				...bandSummary(popup),
			},
		).toStrictEqual(
			{
				scroller: ["isolate", "flex", "min-h-0", "flex-1", "flex-col", "overflow-y-auto", "p-4"],
				part: "band",
				children: ["H2"],
				title: "Rewind to this message?",
				close: null,
				next: "DIV",
				nextClass: "flex flex-col gap-3",
			},
		);
	});

	it("Text preview: band title + Close with the metadata line as the description", async () =>
	{
		const popup = await popupOf(
			<TextPreviewDialog open title="a.ts" text={"one\ntwo"} variant="file" onClose={noop} />,
		);
		const summary = bandSummary(popup);
		const description = popup.querySelector("[data-cds-part=band] + p");
		expect(
			{
				...summary,
				nextClass: undefined,
				title: popup.querySelector("h2")?.className,
				description: description?.className,
				line: description?.firstElementChild?.className,
				body: popup.firstElementChild?.className.includes(DIALOG_BAND_BODY_CLASS),
			},
		).toStrictEqual(
			{
				part: "band",
				children: ["H2", "BUTTON"],
				title: "pointer-events-auto min-w-0 flex-1 last:me-2 text-[15px]/[20px] font-[520] break-words text-primary",
				close: "band",
				next: "P",
				nextClass: undefined,
				description: "text-body font-normal text-secondary break-words mb-4",
				line: "flex flex-wrap items-center gap-x-1.5 gap-y-2 text-xs",
				body: true,
			},
		);
	});
});
