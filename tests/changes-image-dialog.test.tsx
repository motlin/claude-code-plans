// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {useChangesImageDialog} from "../src/components/changes/use-changes-image-dialog";
import type {SessionDiffFile} from "../src/lib/api/session-diff";

const SESSION = "00000000-0000-4000-8000-000000000001";
const BEFORE = "data:image/png;base64,AAAA";
const AFTER = "data:image/png;base64,AAAAAA==";

const fetchStub = vi.fn<(url: string) => Promise<Response>>();

function imageFile(overrides: Partial<SessionDiffFile> = {}): SessionDiffFile
{
	return {
		path: "img/a.png",
		status: "modified",
		additions: 0,
		deletions: 0,
		binary: true,
		patchLineCount: 0,
		patch: null,
		...overrides,
	};
}

function Harness({file, scopeKey}: {file: SessionDiffFile; scopeKey: string})
{
	const {viewImage, dialog} = useChangesImageDialog(SESSION, scopeKey, undefined);
	return (
		<>
			<button
				type="button"
				onClick={() =>
				{
					viewImage?.(file);
				}}
			>
				open
			</button>
			{dialog}
		</>
	);
}

function renderOpened(file: SessionDiffFile)
{
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
				},
			},
		},
	);
	const tree = (scopeKey: string) => (
		<QueryClientProvider client={queryClient}>
			<Harness file={file} scopeKey={scopeKey} />
		</QueryClientProvider>
	);
	const {rerender} = render(tree("branch"));
	fireEvent.click(screen.getByText("open"));
	return (scopeKey: string) =>
	{
		rerender(tree(scopeKey));
	};
}

function answer(images: {before: string | null; after: string | null})
{
	fetchStub.mockImplementation(async () => Promise.resolve(Response.json(images)));
}

function shownDialog()
{
	const dialog = screen.getByRole("dialog");
	const grid = dialog.querySelector("[aria-busy]");
	return {
		title: dialog.querySelector("h2")?.textContent,
		description: dialog.querySelector("p")?.textContent,
		busy: grid?.getAttribute("aria-busy"),
		grid: grid?.className,
		figures: [...dialog.querySelectorAll("figure")].map((figure) => (
		{
			caption: [...figure.querySelectorAll("figcaption span:not(:has(span))")].map((span) => span.textContent),
			box: figure.querySelector("figcaption + div")?.textContent,
			image: figure.querySelector("img")?.alt,
		})),
	};
}

async function loadedImages(count: number)
{
	await waitFor(() =>
	{
		expect(document.querySelectorAll("figure img")).toHaveLength(count);
	});
	for (const image of document.querySelectorAll("figure img")) fireEvent.load(image);
}

beforeEach(() =>
{
	vi.stubGlobal("fetch", fetchStub);
	vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(1);
	vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(1);
});

afterEach(() =>
{
	cleanup();
	fetchStub.mockReset();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("useChangesImageDialog", () =>
{
	it("shows a modified image's sides with their sizes, closes on a scope change, and stays closed on the way back", async () =>
	{
		answer(
			{
				before: BEFORE,
				after: AFTER,
			},
		);
		const showScope = renderOpened(imageFile());
		const loading = shownDialog();
		await loadedImages(2);
		const loaded = shownDialog();
		showScope("uncommitted");
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		showScope("branch");
		expect(
			{
				loading,
				loaded,
				requests: fetchStub.mock.calls.map(([url]) => url),
				reopened: screen.queryByRole("dialog"),
			},
		).toStrictEqual(
			{
				loading:
				{
					title: "a.png",
					description: "img",
					busy: "true",
					grid: "grid grid-cols-1 gap-md sm:grid-cols-2",
					figures: [
						{
							caption: ["Before"],
							box: "Loading",
							image: undefined,
						},
						{
							caption: ["After"],
							box: "Loading",
							image: undefined,
						},
					],
				},
				loaded:
				{
					title: "a.png",
					description: "img",
					busy: "false",
					grid: "grid grid-cols-1 gap-md sm:grid-cols-2",
					figures: [
						{
							caption: ["Before", "1 × 1", "3 B"],
							box: "",
							image: "img/a.png before the change",
						},
						{
							caption: ["After", "1 × 1", "4 B"],
							box: "",
							image: "img/a.png after the change",
						},
					],
				},
				requests: [`/api/sessions/${SESSION}/diff/images?path=img%2Fa.png&scope=branch`],
				reopened: null,
			},
		);
	});

	it("shows an added or deleted image as one figure", async () =>
	{
		const shown: Record<string, ReturnType<typeof shownDialog>> = {};
		for (const status of ["added", "deleted"] as const)
		{
			answer(
				{
					before: status === "added" ? null : BEFORE,
					after: status === "added" ? AFTER : null,
				},
			);
			renderOpened(
				imageFile(
					{
						path: "a.png",
						status,
					},
				),
			);
			await loadedImages(1);
			shown[status] = shownDialog();
			cleanup();
		}
		const single =
		{
			title: "a.png",
			description: undefined,
			busy: "false",
			grid: "grid grid-cols-1 gap-md",
		};
		expect(shown).toStrictEqual(
			{
				added:
				{
					...single,
					figures: [
						{
							caption: ["Added", "1 × 1", "4 B"],
							box: "",
							image: "a.png",
						},
					],
				},
				deleted:
				{
					...single,
					figures: [
						{
							caption: ["Deleted", "1 × 1", "3 B"],
							box: "",
							image: "a.png",
						},
					],
				},
			},
		);
	});

	it("says a side is not available when the fetch fails or its image doesn't decode", async () =>
	{
		const figures = [
			{
				caption: ["Before"],
				box: "Image not available",
				image: undefined,
			},
			{
				caption: ["After"],
				box: "Image not available",
				image: undefined,
			},
		];
		fetchStub.mockRejectedValue(new Error("offline"));
		renderOpened(imageFile());
		await waitFor(() =>
		{
			expect(shownDialog().figures).toStrictEqual(figures);
		});
		cleanup();

		answer(
			{
				before: BEFORE,
				after: AFTER,
			},
		);
		renderOpened(imageFile());
		await waitFor(() =>
		{
			expect(document.querySelectorAll("figure img")).toHaveLength(2);
		});
		for (const image of document.querySelectorAll("figure img")) fireEvent.error(image);
		expect(shownDialog().figures).toStrictEqual(figures);
	});
});
