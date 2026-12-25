// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {inlinePathImages} from "../src/components/inline-path-images";
import {extractInlineImagePaths, isPathInsideAllowedImageRoot} from "../src/components/inline-image-paths";
import {SessionChat} from "../src/components/session-chat";
import {UserAttachments} from "../src/components/user-attachments";
import type {SentFile} from "../src/lib/prompt-parts";
import type {SessionLine} from "../src/lib/sessions";
import {stubSettings} from "./helpers/fake-settings";
import {brText} from "./helpers/br-text";
import {stubClaudeEvents} from "./helpers/fake-claude-events";
import {showLazyChunks} from "./helpers/lazy-chunks";

stubSettings(
	{
		codeThemeDark: "github-dark",
	},
);
stubClaudeEvents();

const ALLOWED_ROOT = "/tmp/test/images";

const SENT_FILES: SentFile[] = [
	{
		path: `${ALLOWED_ROOT}/alice shot.PNG`,
		fileName: "alice shot.PNG",
		isDirectory: false,
	},
	{
		path: "/tmp/test/outside/bob.png",
		fileName: "bob.png",
		isDirectory: false,
	},
	{
		path: `${ALLOWED_ROOT}/notes.txt`,
		fileName: "notes.txt",
		isDirectory: false,
	},
	{
		path: `${ALLOWED_ROOT}/album.png/`,
		fileName: "album.png",
		isDirectory: true,
	},
];

class FakeResizeObserver
{
	observe()
	{
	}
	unobserve()
	{
	}
	disconnect()
	{
	}
}

beforeEach(() =>
{
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	vi.stubGlobal(
		"requestAnimationFrame",
		vi.fn(() => 1),
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("inline path extraction", () =>
{
	it("extracts multiple absolute image paths, removes @ sigils, and deduplicates in first-use order", () =>
	{
		const text =
			"Compare @/tmp/test/images/alice.png with /tmp/test/images/bob.JPEG and /tmp/test/images/alice.png";

		expect(extractInlineImagePaths(text)).toStrictEqual([
			"/tmp/test/images/alice.png",
			"/tmp/test/images/bob.JPEG",
		]);
	});

	it("ignores relative paths and unsupported extensions", () =>
	{
		const text = "Compare images/alice.png and /tmp/test/images/notes.txt";

		expect(
			{
				extractedPaths: extractInlineImagePaths(text),
				images: inlinePathImages(text, [], [ALLOWED_ROOT]),
			},
		).toStrictEqual(
			{
				extractedPaths: [],
				images:
				{
					images: [],
					undrawnFiles: [],
				},
			},
		);
	});

	it("resets the module-level regular expression before every scan", () =>
	{
		const text = "/tmp/test/images/alice.png /tmp/test/images/bob.webp";
		const expected = ["/tmp/test/images/alice.png", "/tmp/test/images/bob.webp"];

		expect([extractInlineImagePaths(text), extractInlineImagePaths(text)]).toStrictEqual([expected, expected]);
	});
});

describe("client-side image root filtering", () =>
{
	it("suppresses paths clearly outside configured roots without resolving symlinks client-side", () =>
	{
		const cases = [
			"/tmp/test/images/alice.png",
			"/tmp/test/images-link/alice.png",
			"/tmp/test/images/../outside/alice.png",
			"/tmp/test/images/symlink/alice.png",
			"tmp/test/images/alice.png",
		];

		expect(cases.map((path) => isPathInsideAllowedImageRoot(path, [ALLOWED_ROOT]))).toStrictEqual([
			true,
			false,
			false,
			true,
			false,
		]);
	});

	it("attaches only allowed paths, once each, with encoded byte URLs, and hands back the sent files it does not draw", () =>
	{
		expect(
			inlinePathImages(
				"Open /tmp/test/images/alice+detail.png, @/tmp/test/images/bob.gif, /tmp/test/images/alice+detail.png again, and /tmp/test/outside/charlie.webp",
				SENT_FILES,
				[ALLOWED_ROOT],
			),
		).toStrictEqual(
			{
				images: [
					{
						key: "path:/tmp/test/images/alice shot.PNG",
						src: "/api/image?path=%2Ftmp%2Ftest%2Fimages%2Falice%20shot.PNG",
						label: "Referenced file /tmp/test/images/alice shot.PNG",
						path: "/tmp/test/images/alice shot.PNG",
					},
					{
						key: "path:/tmp/test/images/alice+detail.png",
						src: "/api/image?path=%2Ftmp%2Ftest%2Fimages%2Falice%2Bdetail.png",
						label: "Referenced file /tmp/test/images/alice+detail.png",
						path: "/tmp/test/images/alice+detail.png",
					},
					{
						key: "path:/tmp/test/images/bob.gif",
						src: "/api/image?path=%2Ftmp%2Ftest%2Fimages%2Fbob.gif",
						label: "Referenced file /tmp/test/images/bob.gif",
						path: "/tmp/test/images/bob.gif",
					},
				],
				undrawnFiles: SENT_FILES.slice(1),
			},
		);
	});
});

/** Each sent tile: a picture that opens the viewer, or upstream's failed tile. */
function sentTiles(container: HTMLElement)
{
	return [...container.querySelectorAll("[data-attachment-tile]")].map((tile) =>
	{
		const media = tile.firstElementChild;
		const image = tile.querySelector("img");
		return {
			className: tile.className,
			control: tile.querySelector("[role=button]")?.getAttribute("aria-label"),
			tabIndex: media?.getAttribute("tabindex"),
			src: image?.getAttribute("src"),
			alt: image?.getAttribute("alt"),
			glyphs: tile.querySelectorAll("[data-cds=Icon]").length,
			text: tile.textContent,
		};
	});
}

describe("SessionChat integration", () =>
{
	function chatWith(content: unknown[])
	{
		const lines: SessionLine[] = [
			{
				type: "user",
				uuid: "user-record-100",
				lineIndex: 0,
				message:
				{
					role: "user",
					content,
				},
			},
			{
				type: "assistant",
				uuid: "assistant-record-100",
				lineIndex: 1,
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Generated /tmp/test/images/bob.png",
						},
					],
				},
			},
		] as SessionLine[];
		return render(
			<SessionChat
				sessionId="session-100"
				lines={lines}
				toolResultMap={new Map()}
				allowedImageRoots={[ALLOWED_ROOT]}
				shouldScrollToEnd={false}
			/>,
		).container;
	}
	const pasted =
	{
		type: "image",
		source:
		{
			type: "base64",
			media_type: "image/png",
			data: "ZmFrZQ==",
		},
	};

	it("draws a message's pasted and referenced images as upstream's tile strip above the bubble, ignoring assistant paths, and a failed one as upstream's failed tile", () =>
	{
		const container = chatWith([
			{
				type: "text",
				text: "Review /tmp/test/images/alice.png",
			},
			pasted,
		]);
		const pastedTile =
		{
			className: "attachment-tile",
			control: "Open Attached image",
			tabIndex: "0",
			src: "data:image/png;base64,ZmFrZQ==",
			alt: "",
			glyphs: 0,
			text: "",
		};
		const referencedTile =
		{
			...pastedTile,
			control: `Open Referenced file ${ALLOWED_ROOT}/alice.png`,
			src: "/api/image?path=%2Ftmp%2Ftest%2Fimages%2Falice.png",
		};
		const strip = container.querySelector("[data-attachments]");
		const bubble = container.querySelector(".user-message-bubble");

		expect(
			{
				strip: strip?.className,
				aboveBubble:
					strip !== null &&
					bubble !== null &&
					Boolean(strip.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING),
				tiles: sentTiles(container),
				allImages: container.querySelectorAll("img").length,
			},
		).toStrictEqual(
			{
				strip: "attachment-strip",
				aboveBubble: true,
				tiles: [pastedTile, referencedTile],
				allImages: 2,
			},
		);

		const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
		const image = strip!.querySelector("img")!;
		fireEvent.error(image);
		const incomplete = sentTiles(container);
		complete.mockReturnValue(true);
		fireEvent.error(image);
		fireEvent.click(strip!.querySelector("[data-attachment-tile]")!.firstElementChild!);

		expect(
			{
				incomplete,
				failed: sentTiles(container),
				viewer: screen.queryByRole("dialog"),
			},
		).toStrictEqual(
			{
				incomplete: [pastedTile, referencedTile],
				failed: [
					{
						...pastedTile,
						control: undefined,
						tabIndex: "-1",
						alt: "Attached image",
						glyphs: 1,
						text: "This image can’t be shown.",
					},
					referencedTile,
				],
				viewer: null,
			},
		);
	});

	it("draws the failed tile for an image that broke before React listened, until its src changes", async () =>
	{
		const broken = "data:image/png;base64,QlJPS0VO";
		vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(function (this: HTMLImageElement)
		{
			return this.getAttribute("src") === broken;
		});
		HTMLImageElement.prototype.decode = async () => Promise.reject(new Error("EncodingError"));
		const attachments = (src: string) => (
			<UserAttachments
				images={[
					{
						key: "a",
						src,
						label: "Alpha",
					},
				]}
			/>
		);
		try
		{
			const {container, rerender} = render(attachments(broken));
			await screen.findByText("This image can’t be shown.");
			const failed = sentTiles(container);
			rerender(attachments("/a2.png"));

			expect(
				{
					failed,
					replaced: sentTiles(container),
				},
			).toStrictEqual(
				{
					failed: [
						{
							className: "attachment-tile",
							control: undefined,
							tabIndex: "-1",
							src: broken,
							alt: "Alpha",
							glyphs: 1,
							text: "This image can’t be shown.",
						},
					],
					replaced: [
						{
							className: "attachment-tile",
							control: "Open Alpha",
							tabIndex: "0",
							src: "/a2.png",
							alt: "",
							glyphs: 0,
							text: "",
						},
					],
				},
			);
		}
		finally
		{
			Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
		}
	});

	it("draws a leading quoted image path as an image only, and the other leading files as tiles", () =>
	{
		const container = chatWith([
			{
				type: "text",
				text: `@"${ALLOWED_ROOT}/alice shot.png" @"src/bob.ts"\nhi`,
			},
		]);

		expect(
			{
				images: [...container.querySelectorAll("img")].map((image) => image.getAttribute("src")),
				files: [...container.querySelectorAll("[data-cds=MessageAttachmentsFile] .sr-only")].map(
					(name) => name.textContent,
				),
				bubble: brText(container.querySelector(".user-message-bubble")),
			},
		).toStrictEqual(
			{
				images: ["/api/image?path=%2Ftmp%2Ftest%2Fimages%2Falice%20shot.png"],
				files: ["src/bob.ts"],
				bubble: "hi",
			},
		);
	});

	it("opens a tile in upstream's carousel viewer, steps through the message's images, and closes", async () =>
	{
		const container = chatWith([
			{
				type: "text",
				text: "Review /tmp/test/images/alice.png",
			},
			pasted,
		]);
		fireEvent.click(container.querySelectorAll("[data-attachment-tile] [role=button]")[0]!);
		await showLazyChunks();
		const viewer = await screen.findByRole(
			"dialog",
			{
				name: "Image preview",
			},
		);
		const shown = () => (
		{
			image: viewer.querySelector("[data-viewer-slide]:not([aria-hidden=true]) img")?.getAttribute("alt"),
			slides: viewer.querySelectorAll("[data-viewer-slide]").length,
			count: viewer.textContent.match(/\d+ of \d+/)?.[0],
		});
		const first = shown();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Next image",
				},
			),
		);
		const second = shown();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Close",
				},
			),
		);

		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Image preview",
					},
				),
			).toBeNull();
		});
		expect(
			{
				first,
				second,
			},
		).toStrictEqual(
			{
				first:
				{
					image: "Attached image",
					slides: 2,
					count: "1 of 2",
				},
				second:
				{
					image: `Referenced file ${ALLOWED_ROOT}/alice.png`,
					slides: 2,
					count: "2 of 2",
				},
			},
		);
	});
});
