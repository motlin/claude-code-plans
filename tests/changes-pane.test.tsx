// @vitest-environment jsdom

import type {ComponentProps} from "react";
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {disposeHighlighter} from "@pierre/diffs";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {ChangesPane, ChangesPaneView} from "../src/components/changes/changes-pane";
import {CiGlyph} from "../src/components/changes/ci-glyph";
import {TurnUndoSendContext} from "../src/components/turn-undo-send-context";
import {GoToFile} from "../src/components/changes/go-to-file";
import {isLargeDiff} from "../src/components/changes/large-diff";
import {PaneFilesContext, createPaneFiles} from "../src/components/panes/pane-host-context";
import {PanePagesContext} from "../src/components/panes/pane-pages-context";
import {TileHiddenContext} from "../src/components/panes/tile-hidden-context";
import {SessionRespondingContext} from "../src/components/session-responding-context";
import {SettingsProvider} from "../src/components/settings-provider";
import {DEFAULTS} from "../src/components/settings-context";
import {ToastProvider} from "../src/components/toast";
import
{
	refreshSessionDiff,
	sessionDiffFileQueryOptions,
	sessionDiffQueryOptions,
	sessionDiffScopesQueryOptions,
	type SessionDiffFile,
	type SessionDiffResponse,
	type SessionDiffScopesResponse,
} from "../src/lib/api/session-diff";
import {noteDiffLines} from "../src/lib/diff-auto-refresh";
import {type FetchSchedulerView, createFetchScheduler} from "../src/lib/diff-fetch-scheduler";
import type {FileRef} from "../src/lib/file-refs";
import {onFileOpenRequest} from "../src/lib/file-open-requests";
import {registerComposer, takeContextChips} from "../src/lib/context-attach";
import {installLocalStorage} from "./fake-storage";
import {sessionDetailQueryOptions, type SessionDetailData} from "../src/lib/api/sessions";
import type {GhStatus, PrStatus, PrStatusWithCheckRuns} from "../src/lib/pr-status";
import {type DiffMarkScope, fileMarkStatus, setFileMarked} from "../src/lib/diff-file-marks";
import {clearDiffComments, openDiffCommentDraft, saveDiffComment} from "../src/lib/diff-comments";
import {clearDiffScrollTarget, diffScrollTarget, scrollToDiffLine} from "../src/lib/diff-scroll-target";
import type {ReviewFinding} from "../src/lib/review-diff";
import {reviewQueryOptions, type ReviewBundle} from "../src/lib/api/reviews";
import {formatApplyFindingsPrompt, openReviewInChanges, transcriptReviewFindings} from "../src/lib/changes-review";
import {clearReviewFindingCursor} from "../src/lib/review-finding-cursor";
import {parseReportFindings} from "../src/lib/report-findings";
import
{
	clearReviewFindings,
	reloadReviewFindingsStore,
	REVIEW_FINDINGS_STORAGE_KEY,
	reviewFindingsSnapshot,
	setReviewFindings,
	toStoreFindings,
	unanchoredFindingIds,
} from "../src/lib/review-findings-store";
import {cdsButtonRootClass} from "../src/components/ui/cds-button";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

const reviewApi = vi.hoisted(() => (
{
	replace: vi.fn<(reviewId: string, findings: readonly unknown[]) => Promise<unknown>>(),
}));

vi.mock("../src/lib/api/reviews", async (importOriginal) => (
{
	...(await importOriginal<typeof import("../src/lib/api/reviews")>()),
	replaceReviewFindings: reviewApi.replace,
}));

const clipboard = vi.hoisted(() => (
{
	write: vi.fn<(text: string) => Promise<boolean>>(),
}));

vi.mock("../src/lib/clipboard", async (importOriginal) =>
{
	const actual = await importOriginal<typeof import("../src/lib/clipboard")>();
	clipboard.write.mockImplementation(async (text) => actual.writeClipboardText(text));
	return {
		...actual,
		writeClipboardText: clipboard.write,
	};
});

const GREET_PATCH = `diff --git a/src/greet.ts b/src/greet.ts
index 1111111..2222222 100644
--- a/src/greet.ts
+++ b/src/greet.ts
@@ -1,3 +1,4 @@
 export function greet(name: string) {
-  return "hi " + name;
+  const greeting = "hello";
+  return greeting + " " + name;
 }
`;

const GREET_FILE: SessionDiffFile =
{
	path: "src/greet.ts",
	status: "modified",
	additions: 2,
	deletions: 1,
	binary: false,
	patchLineCount: 10,
	patch: GREET_PATCH,
};

const LOGO_FILE: SessionDiffFile =
{
	path: "assets/logo.png",
	status: "added",
	additions: 0,
	deletions: 0,
	binary: true,
	patchLineCount: 0,
	patch: null,
};

const SCOPES: SessionDiffScopesResponse =
{
	kind: "git",
	base: "main",
	baseRef: "origin/main",
	mergeBase: "abc1234",
	head: null,
	uncommittedAvailable: true,
	commits: [],
	totalCommits: 0,
	repos: [],
};

/** `files` as the server lists them without their patches, beside one patched file that keeps the diff from being large. */
function withLazyPatches(files: readonly SessionDiffFile[]): SessionDiffFile[]
{
	return [
		...files.map((file) => (
		{
			...file,
			patch: null,
		})),
		GREET_FILE,
	];
}

function diffOf(files: SessionDiffFile[]): SessionDiffResponse
{
	return {
		scope: "branch",
		source: "git",
		root: "/repo",
		stats:
		{
			files: files.length,
			additions: files.reduce((sum, file) => sum + file.additions, 0),
			deletions: files.reduce((sum, file) => sum + file.deletions, 0),
		},
		files,
	};
}

function renderPane(files: SessionDiffFile[], source: SessionDiffResponse["source"] = "git")
{
	return render(
		<SettingsProvider>
			<ChangesPaneView
				diff={
				{
					...diffOf(files),
					source,
				}}
				scopes={SCOPES}
				controls={<button type="button">Close</button>}
				onRefresh={() =>
				{
				}}
			/>
		</SettingsProvider>,
	);
}

class FakeObserver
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
	takeRecords()
	{
		return [];
	}
}

class RecordingIntersectionObserver
{
	static readonly instances = new Set<RecordingIntersectionObserver>();
	readonly targets = new Set<Element>();
	readonly callback: IntersectionObserverCallback;
	constructor(callback: IntersectionObserverCallback)
	{
		this.callback = callback;
		RecordingIntersectionObserver.instances.add(this);
	}
	observe(target: Element)
	{
		this.targets.add(target);
	}
	unobserve(target: Element)
	{
		this.targets.delete(target);
	}
	disconnect()
	{
		this.targets.clear();
	}
	takeRecords()
	{
		return [];
	}
}

/** Reports a file root's intersection to every observer still watching it. */
function intersectFile(path: string, isIntersecting: boolean)
{
	const root = document.querySelector(`[data-diff-file-path="${path}"]`);
	if (root === null) throw new Error(`No file root for ${path}`);
	act(() =>
	{
		for (const observer of RecordingIntersectionObserver.instances)
		{
			if (!observer.targets.has(root)) continue;
			observer.callback(
				[
					{
						target: root,
						isIntersecting,
					} as unknown as IntersectionObserverEntry,
				],
				observer as unknown as IntersectionObserver,
			);
		}
	});
}

beforeEach(() =>
{
	installLocalStorage();
	RecordingIntersectionObserver.instances.clear();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.stubGlobal("IntersectionObserver", RecordingIntersectionObserver);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

/** The kind of element a jump scrolled, and the file it holds. */
function scrolledFile(element: Element):
{
	cds: string | null;
	path: string | null | undefined;
}
{
	return {
		cds: element.getAttribute("data-cds"),
		path: element.querySelector("[data-diff-file-header]")?.getAttribute("data-diff-file-header"),
	};
}

describe("ChangesPaneView occurrence highlight", () =>
{
	// Upstream c6e73333a `A`: `--code-theme-selection-match-bg` from the loaded code theme pair (c5d464fa3 `B`).
	it("sets the code themes' selection-match colour on the pane body", async () =>
	{
		renderPane([GREET_FILE]);
		await waitFor(() =>
		{
			expect(
				document
					.querySelector<HTMLElement>("[data-diff-pane-body]")
					?.style.getPropertyValue("--code-theme-selection-match-bg"),
			).toBe("light-dark(#0073e61a, #0099ff24)");
		});
	});

	// Upstream c44d00c7f `um` calls `jl(Ut, dn)` on the pane body: a selection in one row paints the others.
	it("paints other occurrences of a diff selection across the pane", async () =>
	{
		const registry = new Map<string, Set<AbstractRange>>();
		vi.stubGlobal(
			"Highlight",
			class extends Set<AbstractRange>
			{
				priority = 0;
			},
		);
		Object.defineProperty(
			CSS,
			"highlights",
			{
				configurable: true,
				value: registry,
			},
		);
		renderPane([GREET_FILE]);
		const row = await waitFor(() =>
		{
			const found = [
				...(document.querySelector("diffs-container")?.shadowRoot?.querySelectorAll("[data-line]") ?? []),
			].find((line) => line.textContent.includes("const greeting"));
			if (!found) throw new Error("no greeting row");
			return found;
		});
		const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
		const nodes: Text[] = [];
		for (let node = walker.nextNode(); node !== null; node = walker.nextNode())
		{
			if (node instanceof Text) nodes.push(node);
		}
		const text = nodes.find((node) => node.data.includes("greeting"));
		if (!text) throw new Error("no greeting text");
		const own = document.createRange();
		own.setStart(text, text.data.indexOf("greeting"));
		own.setEnd(text, text.data.indexOf("greeting") + 8);
		vi.spyOn(window, "getSelection").mockReturnValue(
			{
				getComposedRanges: () => [own],
				toString: () => own.toString(),
			} as unknown as Selection,
		);
		document.dispatchEvent(new Event("selectionchange"));
		await waitFor(() =>
		{
			expect(
				[...(registry.get("epitaxy-diff-occurrence") ?? [])].map((range) =>
				{
					const node = range.startContainer;
					return (node instanceof Element ? node : node.parentElement)?.closest("[data-line]")?.textContent;
				}),
			).toStrictEqual(['  return greeting + " " + name;']);
		});
		vi.restoreAllMocks();
	});
});

function headerButton(path: string): HTMLElement
{
	const header = document.querySelector(`[data-diff-file-header="${path}"] button[aria-expanded]`);
	if (!(header instanceof HTMLElement)) throw new Error(`No header for ${path}`);
	return header;
}

/** The header's title row buttons in order, how the scope label shrinks, and the note's copy in the body. */
function largeDiffHeader()
{
	const scopeLabel = document.querySelector("[data-diff-scope-label]");
	return {
		titleRow: [...(scopeLabel?.parentElement?.querySelectorAll("button") ?? [])].map(
			(button) => button.getAttribute("aria-label") ?? button.querySelector(".max-sm\\:sr-only")?.textContent,
		),
		scopeFit: scopeLabel?.className.split(" ").filter((name) => /shrink|min-w-/.test(name)),
		bodyCopy: [
			...document.querySelectorAll(
				"[data-diff-pane-body] [data-visually-hidden], [data-diff-pane-body] p.border-b",
			),
		].map((element) => (
		{
			tag: element.tagName,
			className: element.className,
			hidden: element.getAttribute("data-visually-hidden"),
			text: element.textContent,
		})),
	};
}

/** The plain title's outline: the wrapper's classes, then the span's tag, classes and text. */
const PLAIN_TITLE =
{
	wrapper: "-ms-[var(--pane-title-step,4px)] min-w-0",
	tag: "SPAN",
	className: "block min-w-0 truncate px-1 text-body font-control text-primary select-none",
	text: "Changes",
};

/** The header's title row in order: a button by its name, the plain title by its outline, and a badge group by its text. */
function titleRow()
{
	const row = document.querySelector(String.raw`[data-pane-corner-row] .ps-\[4px\]`);
	if (row === null) throw new Error("No title row");
	return [...row.children].map((child) =>
	{
		if (child.tagName === "BUTTON") return child.getAttribute("aria-label");
		const inner = child.firstElementChild;
		if (child.tagName !== "DIV" || inner === null) return child.textContent;
		return {
			wrapper: child.className,
			tag: inner.tagName,
			className: inner.className,
			text: inner.textContent,
		};
	});
}

async function openSettings()
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Changes settings",
			},
		),
	);
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

describe("isLargeDiff", () =>
{
	it("is large past 20,000 lines, when no changed file has a patch, or past 300 files with one missing and no hunks", () =>
	{
		const withLines = (additions: number, deletions: number): SessionDiffFile => (
		{
			...GREET_FILE,
			additions,
			deletions,
		});
		const withheld: SessionDiffFile =
		{
			...GREET_FILE,
			path: "src/withheld.ts",
			patch: null,
		};
		const renamed: SessionDiffFile =
		{
			...GREET_FILE,
			status: "renamed",
			additions: 0,
			deletions: 0,
			patchLineCount: 4,
			patch: `diff --git a/src/old.ts b/src/greet.ts
similarity index 100%
rename from src/old.ts
rename to src/greet.ts
`,
		};
		const copies = (file: SessionDiffFile, count: number): SessionDiffFile[] =>
			Array.from(
				{
					length: count,
				},
				(_, index) => (
				{
					...file,
					path: `src/f${index}.ts`,
				}),
			);
		expect(
			{
				noFiles: isLargeDiff([]),
				atLineLimit: isLargeDiff([withLines(12_000, 8000)]),
				overLineLimit: isLargeDiff([withLines(12_000, 8001)]),
				manyFilesWithHunks: isLargeDiff(copies(GREET_FILE, 301)),
				onlyFileWithheld: isLargeDiff([withheld]),
				oneOfTwoWithheld: isLargeDiff([withheld, GREET_FILE]),
				unchangedWithoutPatch: isLargeDiff([LOGO_FILE]),
				withheldAmong301Hunkless: isLargeDiff([withheld, ...copies(renamed, 300)]),
				withheldAmong300Hunkless: isLargeDiff([withheld, ...copies(renamed, 299)]),
				withheldAmong301WithOneHunk: isLargeDiff([withheld, GREET_FILE, ...copies(renamed, 299)]),
			},
		).toStrictEqual(
			{
				noFiles: false,
				atLineLimit: false,
				overLineLimit: true,
				manyFilesWithHunks: false,
				onlyFileWithheld: true,
				oneOfTwoWithheld: false,
				unchangedWithoutPatch: false,
				withheldAmong301Hunkless: true,
				withheldAmong300Hunkless: false,
				withheldAmong301WithOneHunk: false,
			},
		);
	});
});

describe("ChangesPaneView", () =>
{
	it("shows the empty copy and hides the file controls when there are no changes", () =>
	{
		renderPane([]);

		expect(
			{
				empty: screen.getByText("No changes to show").tagName,
				scope: screen.getByRole(
					"button",
					{
						name: "Diff scope: main → working tree",
					},
				).textContent,
				scopeGhost: screen
					.getByRole(
						"button",
						{
							name: "Diff scope: main → working tree",
						},
					)
					.hasAttribute("data-cds-ghost"),
				// Upstream `sP`: the button-led title row, which drops its 4px step when a ghost button leads it.
				titleRow: screen
					.getByRole(
						"button",
						{
							name: "Diff scope: main → working tree",
						},
					)
					.parentElement?.className.split(" "),
				showFiles: screen.queryByRole(
					"button",
					{
						name: "Show files",
					},
				),
				goToFile: screen.queryByRole(
					"button",
					{
						name: "Go to file",
					},
				),
				settings: screen.getByRole(
					"button",
					{
						name: "Changes settings",
					},
				).tagName,
				close: screen.getByRole(
					"button",
					{
						name: "Close",
					},
				).tagName,
			},
		).toEqual(
			{
				empty: "P",
				scope: "mainworking tree",
				scopeGhost: true,
				titleRow: [
					"relative",
					"z-[1]",
					"flex",
					"min-w-0",
					"items-center",
					"gap-1",
					"ps-[4px]",
					"has-[>[data-cds-ghost]:nth-child(1_of_:not([data-base-ui-focus-guard]))]:ps-0",
					"has-[>[data-cds-ghost]:nth-child(1_of_:not([data-base-ui-focus-guard]))]:[--pane-title-step:0px]",
				],
				showFiles: null,
				goToFile: null,
				settings: "BUTTON",
				close: "BUTTON",
			},
		);
	});

	function renderState(props: Partial<ComponentProps<typeof ChangesPaneView>>)
	{
		return render(
			<SettingsProvider>
				<ChangesPaneView
					diff={undefined}
					scopes={SCOPES}
					controls={<button type="button">Close</button>}
					onRefresh={() =>
					{
					}}
					{...props}
				/>
			</SettingsProvider>,
		);
	}

	it("shows upstream's large Loading changes spinner, not text, while the diff loads", () =>
	{
		const view = renderState({});
		const status = screen.getByRole(
			"status",
			{
				name: "Loading changes",
			},
		);
		expect(
			{
				spinner: status.querySelector("svg")?.getAttribute("class")?.split(" ").includes("animate-spin"),
				text: status.textContent,
				titleRow: titleRow(),
			},
		).toStrictEqual(
			{
				spinner: true,
				text: "",
				titleRow: ["Diff scope: main → working tree"],
			},
		);
		view.unmount();
		renderState(
			{
				scopes: undefined,
			},
		);
		expect(titleRow()).toStrictEqual([]);
	});

	it("says it will try again on its own while the load is retrying", () =>
	{
		const failure =
		{
			retrying: true,
			onRetry: () =>
			{
			},
		};
		const view = renderState(
			{
				failure,
			},
		);
		const alert = screen.getByRole("alert");
		expect(
			{
				text: alert.textContent,
				retry: within(alert).queryByRole(
					"button",
					{
						name: "Try again",
					},
				),
				icon: alert.querySelector("svg") !== null,
				titleRow: titleRow(),
			},
		).toStrictEqual(
			{
				text: "Couldn’t load the changesIt will try again on its own.",
				retry: null,
				icon: true,
				titleRow: ["Diff scope: main → working tree"],
			},
		);
		view.unmount();
		renderState(
			{
				failure,
				scopes: undefined,
			},
		);
		expect(titleRow()).toStrictEqual([PLAIN_TITLE]);
	});

	it("offers Try again once retrying stops", () =>
	{
		const onRetry = vi.fn<() => void>();
		const failure =
		{
			retrying: false,
			onRetry,
		};
		const view = renderState(
			{
				failure,
			},
		);
		fireEvent.click(
			within(screen.getByRole("alert")).getByRole(
				"button",
				{
					name: "Try again",
				},
			),
		);
		expect(onRetry).toHaveBeenCalledTimes(1);
		const withScopes = titleRow();
		view.unmount();
		renderState(
			{
				failure,
				scopes: undefined,
			},
		);
		expect(
			{
				withScopes,
				withoutScopes: titleRow(),
			},
		).toStrictEqual(
			{
				withScopes: ["Diff scope: main → working tree"],
				withoutScopes: [PLAIN_TITLE],
			},
		);
	});

	it("explains a missing repository when no git checkout and no session edits are found", () =>
	{
		renderState(
			{
				diff:
				{
					...diffOf([]),
					scope: "session",
					source: "session-edits",
				},
				scopes:
				{
					kind: "no-git",
					repos: [],
				},
			},
		);
		expect(
			{
				detail: screen.getByText("Changes need a Git repository").nextElementSibling?.textContent,
				titleRow: titleRow(),
			},
		).toStrictEqual(
			{
				detail: "None was found for this session, or its folder couldn’t be reached.",
				titleRow: [PLAIN_TITLE],
			},
		);
	});

	it("titles session edits Changes when there is no diff scope to choose, and keeps the scope button in a git repository", () =>
	{
		const titleRowOf = (scope: string, scopes: SessionDiffScopesResponse | undefined) =>
		{
			const view = renderState(
				{
					diff:
					{
						...diffOf([GREET_FILE]),
						scope,
						source: "session-edits",
					},
					scope,
					scopes,
				},
			);
			const row = titleRow();
			view.unmount();
			return row;
		};
		expect(
			{
				noGit: titleRowOf(
					"session",
					{
						kind: "no-git",
						repos: [],
					},
				),
				unknownScopes: titleRowOf("branch", undefined),
				git: titleRowOf("session", SCOPES),
			},
		).toStrictEqual(
			{
				noGit: ["Show files", PLAIN_TITLE, "Claude’s edits only"],
				unknownScopes: ["Show files", PLAIN_TITLE, "Claude’s edits only"],
				git: ["Show files", "Diff scope: Session edits", "Claude’s edits only"],
			},
		);
	});

	it("says No uncommitted changes for an empty uncommitted scope", () =>
	{
		renderState(
			{
				diff:
				{
					...diffOf([]),
					scope: "uncommitted",
				},
				scope: "uncommitted",
			},
		);
		expect(screen.getByText("No uncommitted changes").tagName).toBe("P");
	});

	it("shows the file controls when there are changes", () =>
	{
		renderPane([GREET_FILE]);

		expect(
			{
				showFiles: screen
					.getByRole(
						"button",
						{
							name: "Show files",
						},
					)
					.getAttribute("aria-pressed"),
				goToFile: screen.getByRole(
					"button",
					{
						name: "Go to file",
					},
				).tagName,
				empty: screen.queryByText("No changes to show"),
			},
		).toEqual(
			{
				showFiles: "false",
				goToFile: "BUTTON",
				empty: null,
			},
		);
	});

	it("toggles a file's aria-expanded when its header is clicked", async () =>
	{
		renderPane([GREET_FILE]);

		await waitFor(() =>
		{
			expect(headerButton("src/greet.ts").getAttribute("aria-expanded")).toBe("true");
		});
		fireEvent.click(headerButton("src/greet.ts"));
		expect(headerButton("src/greet.ts").getAttribute("aria-expanded")).toBe("false");
		fireEvent.click(headerButton("src/greet.ts"));
		expect(headerButton("src/greet.ts").getAttribute("aria-expanded")).toBe("true");
	});

	it("flips the Show files toggle label when pressed", () =>
	{
		renderPane([GREET_FILE]);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show files",
				},
			),
		);
		expect(
			screen
				.getByRole(
					"button",
					{
						name: "Hide files",
					},
				)
				.getAttribute("aria-pressed"),
		).toBe("true");
	});

	it("keeps the Show files toggle and the file list's resize and edge handles in step", () =>
	{
		renderPane([GREET_FILE]);
		const hiddenAtStart =
		{
			edge: screen
				.getByRole(
					"separator",
					{
						name: "Resize file list",
					},
				)
				.getAttribute("aria-valuenow"),
			list: document.querySelector<HTMLElement>("[data-changed-files-list]")?.hidden,
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show files",
				},
			),
		);
		const handle = screen.getByRole(
			"separator",
			{
				name: "Resize file list",
			},
		);
		const shown =
		{
			toggle: screen
				.getByRole(
					"button",
					{
						name: "Hide files",
					},
				)
				.getAttribute("aria-pressed"),
			valuenow: handle.getAttribute("aria-valuenow"),
		};
		fireEvent.pointerDown(
			handle,
			{
				button: 0,
				clientX: 240,
			},
		);
		fireEvent.pointerUp(
			handle,
			{
				clientX: 240,
			},
		);

		expect(
			{
				hiddenAtStart,
				shown,
				toggle: screen
					.getByRole(
						"button",
						{
							name: "Show files",
						},
					)
					.getAttribute("aria-pressed"),
				edge: screen
					.getByRole(
						"separator",
						{
							name: "Resize file list",
						},
					)
					.getAttribute("aria-valuenow"),
			},
		).toStrictEqual(
			{
				hiddenAtStart:
				{
					edge: "0",
					list: true,
				},
				shown:
				{
					toggle: "true",
					valuenow: "240",
				},
				toggle: "false",
				edge: "0",
			},
		);
	});

	it("paints the pressed Hide files toggle with upstream's selected paint", () =>
	{
		renderPane([GREET_FILE]);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show files",
				},
			),
		);
		const toggle = screen.getByRole(
			"button",
			{
				name: "Hide files",
			},
		);
		expect(
			{
				pressed: toggle.getAttribute("aria-pressed"),
				pressedVariant: toggle.getAttribute("data-cds-pressed-variant"),
				anatomy: cdsButtonAnatomy(toggle),
			},
		).toStrictEqual(
			{
				pressed: "true",
				pressedVariant: "selected",
				anatomy: restingCdsButton("ghost", "", "default", undefined, true, true, true),
			},
		);
	});

	describe("bodyless file headers (upstream c44d00c7f of, Vs, Ji)", () =>
	{
		function headerState(path: string)
		{
			const root = document.querySelector(`[data-diff-file-header="${path}"]`);
			const button = root?.querySelector(":scope > button");
			if (!(button instanceof HTMLElement)) throw new Error(`No header for ${path}`);
			return {
				text: button.textContent,
				name: button.querySelector('[dir="ltr"]')?.parentElement?.className,
				disabled: button.getAttribute("aria-disabled"),
				expanded: button.getAttribute("aria-expanded"),
				body: root?.closest("[data-cds=FileDiff]") !== null,
			};
		}

		it("shows a binary file as a disabled header with its notes and no +0 −0", () =>
		{
			renderPane([
				{
					...LOGO_FILE,
					patchLineCount: 4,
					patch: "diff --git a/assets/logo.png b/assets/logo.png\nnew file mode 100644\nindex 0000000..7777777\nBinary files /dev/null and b/assets/logo.png differ\n",
				},
			]);

			expect(headerState("assets/logo.png")).toStrictEqual(
				{
					text: "logo.pngassetsNew fileBinary file",
					name: "flex min-w-0 text-body text-success",
					disabled: "true",
					expanded: null,
					body: false,
				},
			);
		});

		it("shows a mode-only file as a disabled Made executable header with no diff body", () =>
		{
			renderPane([
				{
					path: "run.sh",
					status: "modified",
					additions: 0,
					deletions: 0,
					binary: false,
					modeChange:
					{
						previous: "100644",
						next: "100755",
					},
					patchLineCount: 3,
					patch: "diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n",
				},
			]);

			expect(
				{
					header: headerState("run.sh"),
					containers: document.querySelectorAll("diffs-container").length,
				},
			).toStrictEqual(
				{
					header:
					{
						text: "run.shMade executable",
						name: "flex min-w-0 text-body text-secondary",
						disabled: "true",
						expanded: null,
						body: false,
					},
					containers: 0,
				},
			);
		});

		it("keeps a whitespace-only file's unfolded counts beside a disabled Whitespace only header", () =>
		{
			renderPane([
				{
					path: "ws.txt",
					status: "modified",
					additions: 1,
					deletions: 1,
					binary: false,
					whitespaceOnly: true,
					patchLineCount: 0,
					patch: "",
				},
			]);

			expect(headerState("ws.txt")).toStrictEqual(
				{
					text: "ws.txtWhitespace only+1−11 added, 1 removed",
					name: "flex min-w-0 text-body text-secondary",
					disabled: "true",
					expanded: null,
					body: false,
				},
			);
		});

		it("says Too large to show for a patch with no hunks despite non-zero counts", () =>
		{
			renderPane([
				{
					path: "big.txt",
					status: "modified",
					additions: 3,
					deletions: 2,
					binary: false,
					patchLineCount: 2,
					patch: "diff --git a/big.txt b/big.txt\nindex 1111111..2222222 100644\n",
				},
			]);

			expect(headerState("big.txt")).toStrictEqual(
				{
					text: "big.txtToo large to show+3−23 added, 2 removed",
					name: "flex min-w-0 text-body text-secondary",
					disabled: "true",
					expanded: null,
					body: false,
				},
			);
		});

		it("adds the mode note to a file that also has hunks, keeping it expandable", () =>
		{
			renderPane([
				{
					...GREET_FILE,
					modeChange:
					{
						previous: "100755",
						next: "100644",
					},
				},
			]);

			expect(
				{
					text: headerButton("src/greet.ts").textContent,
					disabled: headerButton("src/greet.ts").getAttribute("aria-disabled"),
				},
			).toStrictEqual(
				{
					text: "greet.tssrcNo longer executable+2−12 added, 1 removed",
					disabled: null,
				},
			);
		});
	});

	it("counts files whose diff content is unavailable", () =>
	{
		renderPane([GREET_FILE, LOGO_FILE]);

		expect(screen.getByText("Diff content unavailable for 1 file.").tagName).toBe("P");
	});

	it("says a list of session edits is partial, beside the Large diff badge, with one note open at a time", async () =>
	{
		const largeFile: SessionDiffFile =
		{
			...GREET_FILE,
			additions: 20_001,
		};
		const badgesOf = (files: SessionDiffFile[], source: SessionDiffResponse["source"]) =>
		{
			renderPane(files, source);
			const badges = [...document.querySelectorAll("[data-cds='InfoTipText']")].map((button) => (
			{
				name: button.querySelector(".max-sm\\:sr-only")?.textContent,
				givesWayFirst: button.classList.contains("shrink-[99999]"),
			}));
			const {scopeFit} = largeDiffHeader();
			cleanup();
			return {
				badges,
				scopeFit,
			};
		};
		const alone = ["shrink", "min-w-0"];
		const besideBadge = ["shrink-[99999]", "min-w-[min(8rem,40%)]", "max-sm:shrink", "max-sm:min-w-0"];
		const partial =
		{
			name: "Claude’s edits only",
			givesWayFirst: false,
		};
		expect(
			{
				sessionEdits: badgesOf([GREET_FILE], "session-edits"),
				git: badgesOf([GREET_FILE], "git"),
				noFiles: badgesOf([], "session-edits"),
				largeSessionEdits: badgesOf([largeFile], "session-edits"),
			},
		).toStrictEqual(
			{
				sessionEdits:
				{
					badges: [partial],
					scopeFit: besideBadge,
				},
				git:
				{
					badges: [],
					scopeFit: alone,
				},
				noFiles:
				{
					badges: [],
					scopeFit: alone,
				},
				largeSessionEdits:
				{
					badges: [
						partial,
						{
							name: "Large diff",
							givesWayFirst: true,
						},
					],
					scopeFit: besideBadge,
				},
			},
		);

		renderPane([largeFile], "session-edits");
		const openNotes = () => screen.queryAllByRole("dialog").map((dialog) => dialog.textContent);
		const clickBadge = (name: string) =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name,
					},
				),
			);
		};
		clickBadge("Claude’s edits only");
		await waitFor(() =>
		{
			expect(openNotes()).toStrictEqual(["Only Claude’s edits are shown, not changes from commands Claude ran."]);
		});
		clickBadge("Large diff");
		await waitFor(() =>
		{
			expect(openNotes()).toStrictEqual(["Files are collapsed for large diffs. Select a file to expand it."]);
		});
		clickBadge("Claude’s edits only");
		await waitFor(() =>
		{
			expect(openNotes()).toStrictEqual(["Only Claude’s edits are shown, not changes from commands Claude ran."]);
		});
	});

	it("collapses every file, shows the Large diff badge and disables Expand all with a tooltip when large", async () =>
	{
		renderPane([GREET_FILE]);
		expect(largeDiffHeader()).toStrictEqual(
			{
				titleRow: ["Show files", "Diff scope: main → working tree"],
				scopeFit: ["shrink", "min-w-0"],
				bodyCopy: [],
			},
		);
		cleanup();

		renderPane([
			{
				...GREET_FILE,
				additions: 20_001,
			},
		]);

		await waitFor(() =>
		{
			expect(headerButton("src/greet.ts").getAttribute("aria-expanded")).toBe("false");
		});
		expect(largeDiffHeader()).toStrictEqual(
			{
				titleRow: ["Show files", "Diff scope: main → working tree", "Large diff"],
				scopeFit: ["shrink-[99999]", "min-w-[min(8rem,40%)]", "max-sm:shrink", "max-sm:min-w-0"],
				bodyCopy: [
					{
						tag: "DIV",
						className: "sr-only",
						hidden: "true",
						text: "Files are collapsed for large diffs. Select a file to expand it.",
					},
				],
			},
		);
		const badge = screen.getByRole(
			"button",
			{
				name: "Large diff",
			},
		);
		expect(badge.className.split(" ").slice(-4)).toStrictEqual([
			"min-w-10",
			"max-sm:min-w-0",
			"max-sm:shrink-0",
			"shrink-[99999]",
		]);
		fireEvent.click(badge);
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Large diff",
			},
		);
		expect(dialog.textContent).toBe("Files are collapsed for large diffs. Select a file to expand it.");
		fireEvent.click(badge);
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBe(null);
		});

		await openSettings();
		const expandAll = screen.getByRole(
			"menuitem",
			{
				name: "Expand all files",
			},
		);
		expect(
			{
				parentRole: expandAll.parentElement?.getAttribute("role"),
				description: document.getElementById(expandAll.getAttribute("aria-describedby") ?? "")?.textContent,
				disabled: expandAll.getAttribute("aria-disabled"),
				collapseDisabled: screen
					.getByRole(
						"menuitem",
						{
							name: "Collapse all files",
						},
					)
					.getAttribute("aria-disabled"),
				itemContextMenuPrevented: !fireEvent.contextMenu(screen.getAllByRole("menuitemcheckbox")[0]!),
				popupContextMenuPrevented: !fireEvent.contextMenu(screen.getByRole("menu")),
			},
		).toStrictEqual(
			{
				parentRole: "none",
				description: "This diff is too large to expand at once. Select a file to expand it.",
				disabled: "true",
				collapseDisabled: null,
				itemContextMenuPrevented: true,
				popupContextMenuPrevented: true,
			},
		);

		vi.useFakeTimers();
		fireEvent.pointerEnter(expandAll.parentElement ?? expandAll);
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});
		expect(screen.getByRole("tooltip").textContent).toBe(
			"This diff is too large to expand at once. Select a file to expand it.",
		);
	});

	it("collapses and expands every file from the settings menu", async () =>
	{
		renderPane([GREET_FILE]);
		await waitFor(() =>
		{
			expect(headerButton("src/greet.ts").getAttribute("aria-expanded")).toBe("true");
		});

		await openSettings();
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Collapse all files",
				},
			),
		);
		expect(headerButton("src/greet.ts").getAttribute("aria-expanded")).toBe("false");

		await openSettings();
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Expand all files",
				},
			),
		);
		expect(headerButton("src/greet.ts").getAttribute("aria-expanded")).toBe("true");
	});
});

describe("ChangesPaneView file list", () =>
{
	const COMMIT =
	{
		sha: "07bc05d1111111111111111111111111111111111",
		shortSha: "07bc05d",
		subject: "Fetch logs",
		author: "Craig",
		date: "2026-09-14T20:29:26.000Z",
	};

	it("shows the Changed files tree and commit list, marking the selected file active", () =>
	{
		Element.prototype.scrollIntoView = vi.fn<Element["scrollIntoView"]>();
		const onSelectScope = vi.fn<(scope: string) => void>();
		render(
			<SettingsProvider>
				<ChangesPaneView
					diff={diffOf([GREET_FILE, LOGO_FILE])}
					scopes={
					{
						...SCOPES,
						commits: [COMMIT],
						totalCommits: 1,
					}}
					controls={null}
					onRefresh={() =>
					{
					}}
					scope="branch"
					onSelectScope={onSelectScope}
				/>
			</SettingsProvider>,
		);
		expect(
			screen.queryByRole(
				"tree",
				{
					name: "Changed files",
				},
			),
		).toBeNull();

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show files",
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"treeitem",
				{
					name: /^greet\.ts/,
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^Fetch logs/,
				},
			),
		);

		expect(
			{
				rows: screen.getAllByRole("treeitem").map((row) => [row.textContent, row.getAttribute("aria-current")]),
				selectedScopes: onSelectScope.mock.calls,
			},
		).toEqual(
			{
				rows: [
					["assets", null],
					["logo.png+0−0", null],
					["src", null],
					["greet.ts+2−1", "true"],
				],
				selectedScopes: [["commit:07bc05d1111111111111111111111111111111111"]],
			},
		);
	});

	describe("Go to file", () =>
	{
		function openGoToFile()
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Go to file",
					},
				),
			);
			return screen.getByRole(
				"combobox",
				{
					name: "Search changed files",
				},
			);
		}

		function optionTexts()
		{
			return screen.queryAllByRole("option").map((option) => option.textContent);
		}

		it("highlights matched characters and hides non-matching files", () =>
		{
			renderPane([GREET_FILE, LOGO_FILE]);
			fireEvent.change(
				openGoToFile(),
				{
					target:
					{
						value: "grt",
					},
				},
			);

			expect(
				{
					options: optionTexts(),
					lit: [...document.querySelectorAll("[role=option] span[data-lit]")].map((span) => [
						span.textContent,
						span.className,
					]),
				},
			).toEqual(
				{
					options: ["greet.tssrc+2−1"],
					lit: [
						["gr", "font-semibold text-primary"],
						["t", "font-semibold text-primary"],
					],
				},
			);
		});

		it("draws upstream's 12px file-type icon on each result under a non-Claude code theme", () =>
		{
			localStorage.setItem("ccp-code-theme-light", "github-light");
			renderPane([GREET_FILE]);
			openGoToFile();
			const svg = screen.getByRole("option").querySelector("svg");

			expect(
				{
					fileTypeIcon: svg?.hasAttribute("data-file-type-icon"),
					width: svg?.style.width,
					className: svg?.getAttribute("class"),
					fill: svg?.querySelector("path")?.getAttribute("fill"),
				},
			).toStrictEqual(
				{
					fileTypeIcon: true,
					width: "12px",
					className: "shrink-0 text-ink-muted",
					fill: "var(--fti-typescript)",
				},
			);
		});

		it("draws the monochrome glyph on each result under the default Claude Light code theme", () =>
		{
			renderPane([GREET_FILE]);
			openGoToFile();
			const option = screen.getByRole("option");

			expect(
				{
					coloured: option.querySelector("[data-file-type-icon]") !== null,
					className: option.querySelector("svg")?.getAttribute("class"),
				},
			).toStrictEqual(
				{
					coloured: false,
					className: "lucide lucide-code-xml lucide-code-2 shrink-0 text-ink-muted",
				},
			);
		});
		it("shows No matching files when nothing matches", () =>
		{
			renderPane([GREET_FILE]);
			fireEvent.change(
				openGoToFile(),
				{
					target:
					{
						value: "zzz",
					},
				},
			);

			expect(
				{
					options: optionTexts(),
					empty: screen.getByText("No matching files").tagName,
				},
			).toEqual(
				{
					options: [],
					empty: "P",
				},
			);
		});

		it("caps the list at 100 files with a keep-typing footer", () =>
		{
			// GoToFile alone: the full pane would mount 103 collapsed diffs that the cap never touches.
			const files = Array.from(
				{
					length: 103,
				},
				(_, index) => (
				{
					path: `src/f${index}.ts`,
					additions: 2,
					deletions: 1,
				}),
			);
			render(
				<SettingsProvider>
					<GoToFile
						files={files}
						onSelectFile={() =>
						{
						}}
					/>
				</SettingsProvider>,
			);
			openGoToFile();

			expect(
				{
					count: optionTexts().length,
					footer: screen.getByText("3 more files. Keep typing to narrow.").tagName,
				},
			).toEqual(
				{
					count: 100,
					footer: "P",
				},
			);
		});

		it("scrolls to the file, marks it active and closes on Enter", () =>
		{
			const scrollIntoView = vi.fn<Element["scrollIntoView"]>();
			Element.prototype.scrollIntoView = scrollIntoView;
			renderPane([LOGO_FILE, GREET_FILE]);
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Show files",
					},
				),
			);
			const input = openGoToFile();
			fireEvent.change(
				input,
				{
					target:
					{
						value: "greet",
					},
				},
			);
			fireEvent.keyDown(
				input,
				{
					key: "Enter",
				},
			);

			expect(
				{
					scrolled: scrollIntoView.mock.contexts.map((element) => scrolledFile(element as Element)),
					active: screen
						.getAllByRole("treeitem")
						.filter((row) => row.getAttribute("aria-current") === "true")
						.map((row) => row.textContent),
					open: screen.queryByRole(
						"combobox",
						{
							name: "Search changed files",
						},
					),
				},
			).toEqual(
				{
					scrolled: [
						{
							cds: "FileDiff",
							path: "src/greet.ts",
						},
					],
					active: ["greet.ts+2−1"],
					open: null,
				},
			);
		});

		it("moves the highlighted row with the arrow keys", () =>
		{
			renderPane([GREET_FILE, LOGO_FILE]);
			const input = openGoToFile();
			fireEvent.keyDown(
				input,
				{
					key: "ArrowDown",
				},
			);

			expect(
				screen
					.getAllByRole("option")
					.map((option) => [option.textContent, option.getAttribute("aria-selected")]),
			).toEqual([
				["greet.tssrc+2−1", "false"],
				["logo.pngassets+0−0", "true"],
			]);
		});

		it("opens on Ctrl+P (⌘P on mac) and prevents the print dialog, and leaves the keys alone while its panel is hidden", () =>
		{
			const press = (key: string, code: string, shiftKey: boolean) =>
			{
				const event = new KeyboardEvent(
					"keydown",
					{
						key,
						code,
						ctrlKey: true,
						shiftKey,
						bubbles: true,
						cancelable: true,
					},
				);
				act(() =>
				{
					document.body.dispatchEvent(event);
				});
				return event.defaultPrevented;
			};
			render(
				<SettingsProvider>
					<PanePagesContext
						value={
						{
							register: () =>
							{
							},
							shown: false,
							panelHidden: true,
						}}
					>
						<ChangesPaneView
							diff={diffOf([GREET_FILE])}
							scopes={SCOPES}
							controls={null}
							onRefresh={() =>
							{
							}}
						/>
					</PanePagesContext>
				</SettingsProvider>,
			);
			const hidden =
			{
				goToFile: press("p", "KeyP", false),
				fileList: press("y", "KeyY", true),
				open: screen.queryByRole("combobox"),
			};
			cleanup();
			renderPane([GREET_FILE]);

			expect(
				{
					hidden,
					fileList: press("y", "KeyY", true),
					prevented: press("p", "KeyP", false),
					open: screen.getByRole(
						"combobox",
						{
							name: "Search changed files",
						},
					).tagName,
				},
			).toStrictEqual(
				{
					hidden:
					{
						goToFile: false,
						fileList: false,
						open: null,
					},
					fileList: true,
					prevented: true,
					open: "INPUT",
				},
			);
		});
	});
});

describe("ChangesPane file actions", () =>
{
	const SESSION = "session-file-actions";
	const DELETED_FILE: SessionDiffFile =
	{
		path: "src/old.ts",
		status: "deleted",
		additions: 0,
		deletions: 1,
		binary: false,
		patchLineCount: 7,
		patch: `diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
index 3333333..0000000
--- a/src/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-export const old = 1;
`,
	};

	function renderChangesPane(files: SessionDiffFile[], staleTime = 0)
	{
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
						staleTime,
					},
				},
			},
		);
		queryClient.setQueryData(
			sessionDiffQueryOptions(
				SESSION,
				"branch",
				{
					hideWhitespace: DEFAULTS.diffHideWhitespace,
				},
			).queryKey,
			diffOf(files),
		);
		queryClient.setQueryData(sessionDiffScopesQueryOptions(SESSION).queryKey, SCOPES);
		render(
			<QueryClientProvider client={queryClient}>
				<SettingsProvider>
					<ToastProvider>
						<ChangesPane
							sessionId={SESSION}
							cwd="/repo"
							chrome={
							{
								moveHandle: null,
								controls: null,
							}}
						/>
					</ToastProvider>
				</SettingsProvider>
			</QueryClientProvider>,
		);
		return {
			queryClient,
		};
	}

	function openButton(path: string): HTMLElement | null
	{
		return document.querySelector(`[data-diff-file-header="${path}"] button[aria-label="Open file"]`);
	}

	async function headerMenuRows(path: string): Promise<string[]>
	{
		fireEvent.contextMenu(
			headerButton(path),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		const menu = await screen.findByRole("menu");
		return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
			row.getAttribute("role") === "separator" ? "─" : (row.firstElementChild?.textContent ?? row.textContent),
		);
	}

	it("offers View image on a git diff's bodyless images alone, disabled while the diff refetches", async () =>
	{
		const requests: string[] = [];
		vi.stubGlobal("fetch", async (url: string) =>
		{
			requests.push(url);
			// Never answers, so the pane stays refetching.
			return new Promise<Response>(() => {});
		});
		const files: SessionDiffFile[] = [
			GREET_FILE,
			LOGO_FILE,
			{
				...LOGO_FILE,
				path: "assets/data.bin",
			},
		];
		const imageButtons = () =>
			screen
				.queryAllByRole<HTMLButtonElement>(
					"button",
					{
						name: "View image",
					},
				)
				.map((button) => (
				{
					path: button.closest("[data-diff-file-header]")?.getAttribute("data-diff-file-header"),
					disabled: button.disabled,
				}));
		const {queryClient} = renderChangesPane(files, Infinity);
		const settled = imageButtons();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "View image",
				},
			),
		);
		const title = (await screen.findByRole("dialog")).querySelector("h2")?.textContent;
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
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		act(() =>
		{
			void refreshSessionDiff(queryClient, SESSION);
		});
		await waitFor(() =>
		{
			expect(imageButtons()).toStrictEqual([
				{
					path: "assets/logo.png",
					disabled: true,
				},
			]);
		});
		expect(
			{
				settled,
				title,
				imageRequests: requests.filter((url) => url.includes("/diff/images")),
			},
		).toStrictEqual(
			{
				settled: [
					{
						path: "assets/logo.png",
						disabled: false,
					},
				],
				title: "logo.png",
				imageRequests: [`/api/sessions/${SESSION}/diff/images?path=assets%2Flogo.png&scope=branch`],
			},
		);
	});

	it("opens the file's absolute path in the Files pane from the header button and the menu", async () =>
	{
		const opened: FileRef[] = [];
		const stop = onFileOpenRequest(SESSION, (ref) =>
		{
			opened.push(ref);
		});
		renderChangesPane([GREET_FILE]);
		const button = openButton("src/greet.ts");
		button?.click();
		const rows = await headerMenuRows("src/greet.ts");
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Open file",
				},
			),
		);
		stop();

		expect(
			{
				rows,
				opened,
			},
		).toStrictEqual(
			{
				rows: [
					"Attach as context",
					"Copy",
					"─",
					"Show whole file",
					"Mark as viewed",
					"─",
					"Open file",
					"Open in",
					"Show in Finder",
				],
				opened: [
					{
						path: "/repo/src/greet.ts",
					},
					{
						path: "/repo/src/greet.ts",
					},
				],
			},
		);
	});

	it("disables a deleted file's Open file button and leaves Open file, Open in and Show in Finder out of its menu", async () =>
	{
		renderChangesPane([DELETED_FILE]);

		expect(
			{
				disabled: openButton("src/old.ts")?.hasAttribute("disabled"),
				rows: await headerMenuRows("src/old.ts"),
			},
		).toStrictEqual(
			{
				disabled: true,
				rows: ["Attach as context", "Copy", "─", "Mark as viewed"],
			},
		);
	});

	function treeRow(path: string): HTMLElement
	{
		const row = document.querySelector(`[data-diff-tree-row][title="${path}"]`);
		if (!(row instanceof HTMLElement)) throw new Error(`no tree row ${path}`);
		return row;
	}

	async function treeMenuRows(path: string): Promise<string[]>
	{
		fireEvent.contextMenu(
			treeRow(path),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		const menu = await screen.findByRole("menu");
		return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
			row.getAttribute("role") === "separator" ? "─" : (row.firstElementChild?.textContent ?? row.textContent),
		);
	}

	it("gives a tree file row upstream's fp menu, with Open file on cmd+enter", async () =>
	{
		const opened: FileRef[] = [];
		const stop = onFileOpenRequest(SESSION, (ref) =>
		{
			opened.push(ref);
		});
		renderChangesPane([GREET_FILE]);
		const rows = await treeMenuRows("src/greet.ts");
		const popupPrevented = !fireEvent.contextMenu(screen.getAllByRole("menuitem")[0]!);
		const openFile = screen.getByRole(
			"menuitem",
			{
				name: /^Open file/,
			},
		);
		const shortcut = openFile.getAttribute("aria-keyshortcuts");
		fireEvent.click(openFile);
		stop();

		expect(
			{
				rows,
				popupPrevented,
				shortcut,
				opened,
			},
		).toStrictEqual(
			{
				rows: [
					"Attach as context",
					"Copy",
					"─",
					"Mark as viewed",
					"─",
					"Open file",
					"Open in",
					"Show in Finder",
				],
				popupPrevented: true,
				shortcut: "Control+Enter",
				opened: [
					{
						path: "/repo/src/greet.ts",
					},
				],
			},
		);
	});

	it("gives a tree folder row the folder menu: no Open file, VS Code, and a trailing-slash attach", async () =>
	{
		const mentions: string[] = [];
		const stopComposer = registerComposer(
			SESSION,
			{
				insertText: () =>
				{
				},
				focus: () =>
				{
				},
				insertMention: (path) =>
				{
					mentions.push(path);
				},
			},
		);
		renderChangesPane([GREET_FILE]);
		const rows = await treeMenuRows("src");
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Open in",
				},
			),
		);
		const openIn = await waitFor(() =>
		{
			const menus = screen.getAllByRole("menu");
			if (menus.length < 2) throw new Error("Open in ▸ not open");
			return [...(menus.at(-1)?.querySelectorAll('[role="menuitem"]') ?? [])].map(
				(row) => row.firstElementChild?.textContent ?? row.textContent,
			);
		});
		cleanup();
		renderChangesPane([GREET_FILE]);
		await treeMenuRows("src");
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Attach as context",
				},
			),
		);
		stopComposer();

		expect(
			{
				rows,
				openIn,
				mentions,
				chips: takeContextChips(SESSION),
			},
		).toStrictEqual(
			{
				rows: ["Attach as context", "Copy", "─", "Open in", "Show in Finder"],
				openIn: ["VS Code"],
				mentions: ["src/"],
				chips: [],
			},
		);
	});

	it("opens the absolute path in VS Code and reveals it in Finder", async () =>
	{
		const open = vi.spyOn(window, "open").mockReturnValue(null);
		const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
			Promise.resolve(
				Response.json(
					{
						ok: true,
					},
				),
			),
		);
		vi.stubGlobal("fetch", fetchMock);
		renderChangesPane([GREET_FILE]);
		await headerMenuRows("src/greet.ts");
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Open in",
				},
			),
		);
		fireEvent.click(
			await screen.findByRole(
				"menuitem",
				{
					name: "VS Code",
				},
			),
		);
		cleanup();
		renderChangesPane([GREET_FILE]);
		await headerMenuRows("src/greet.ts");
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Show in Finder",
				},
			),
		);

		await waitFor(() =>
		{
			expect(
				{
					opened: open.mock.calls,
					revealed: fetchMock.mock.calls
						.filter(([url]) => url === "/api/reveal-in-finder")
						.map(([, init]) => init?.body),
				},
			).toStrictEqual(
				{
					opened: [["vscode://file/repo/src/greet.ts", "_self"]],
					revealed: [
						JSON.stringify(
							{
								path: "/repo/src/greet.ts",
							},
						),
					],
				},
			);
		});
	});
});

describe("ChangesPaneView viewed marks (upstream mm/gs/Ms/Is/vp)", () =>
{
	const SESSION = "session-marks";
	const BRANCH_MARKS: DiffMarkScope =
	{
		sessionId: SESSION,
		repo: "/repo",
		diff: JSON.stringify(["branch", "main", null]),
	};
	const OTHER_FILE: SessionDiffFile =
	{
		...GREET_FILE,
		path: "src/other.ts",
		patch: GREET_PATCH.replaceAll("greet.ts", "other.ts"),
	};

	function paneProps(
		files: SessionDiffFile[],
		{
			scope = "branch",
			source = "git",
			sessionId = SESSION,
		}:
		{
			scope?: string;
			source?: "git" | "session-edits";
			sessionId?: string | null;
		} = {},
	): ComponentProps<typeof ChangesPaneView>
	{
		return {
			diff:
			{
				...diffOf(files),
				scope,
				source,
			},
			scopes: SCOPES,
			controls: null,
			onRefresh: () =>
			{
			},
			scope,
			...(sessionId === null
				? {}
				:
					{
						sessionId,
					}),
		};
	}

	function renderMarks(...args: Parameters<typeof paneProps>)
	{
		const view = render(
			<SettingsProvider>
				<ToastProvider>
					<ChangesPaneView {...paneProps(...args)} />
				</ToastProvider>
			</SettingsProvider>,
		);
		return {
			rerender: (...next: Parameters<typeof paneProps>) =>
			{
				view.rerender(
					<SettingsProvider>
						<ToastProvider>
							<ChangesPaneView {...paneProps(...next)} />
						</ToastProvider>
					</SettingsProvider>,
				);
			},
		};
	}

	function viewedButton(path: string): HTMLButtonElement | null
	{
		return document.querySelector(`[data-diff-file-header="${path}"] button[aria-label="Viewed"]`);
	}

	function viewedButtons(): string[]
	{
		return [...document.querySelectorAll<HTMLButtonElement>('button[aria-label="Viewed"]')].map(
			(button) =>
				`${button.closest("[data-diff-file-header]")?.getAttribute("data-diff-file-header") ?? "?"}${button.disabled ? " (disabled)" : ""}`,
		);
	}

	function expanded(path: string): string | null
	{
		return headerButton(path).getAttribute("aria-expanded");
	}

	it("gives each file header a Viewed check in a local git scope, disabled for a file it can't mark", () =>
	{
		const shown: Record<string, string[]> = {};
		for (const scope of ["branch", "uncommitted", "commit:07bc05d1111111111111111111111111111111111"])
		{
			renderMarks(
				[GREET_FILE, LOGO_FILE],
				{
					scope,
				},
			);
			shown[scope] = viewedButtons();
			cleanup();
		}
		expect(shown).toStrictEqual(
			{
				branch: ["src/greet.ts", "assets/logo.png (disabled)"],
				uncommitted: ["src/greet.ts", "assets/logo.png (disabled)"],
				"commit:07bc05d1111111111111111111111111111111111": ["src/greet.ts", "assets/logo.png (disabled)"],
			},
		);
	});

	it("shows no Viewed check for session edits, a turn, a diff with nothing markable, or no session", () =>
	{
		const shown: string[][] = [];
		for (const args of [
			[
				[GREET_FILE],
				{
					scope: "session",
					source: "session-edits",
				},
			],
			[
				[GREET_FILE],
				{
					scope: "turn:turn-uuid",
					source: "session-edits",
				},
			],
			[
				[
					{
						...GREET_FILE,
						patch: null,
					},
					LOGO_FILE,
				],
				{},
			],
			[
				[GREET_FILE],
				{
					sessionId: null,
				},
			],
		] as const)
		{
			renderMarks(...(args as unknown as Parameters<typeof paneProps>));
			shown.push(viewedButtons());
			cleanup();
		}
		expect(shown).toStrictEqual([[], [], [], []]);
	});

	it("starts a marked file collapsed, collapses on Viewed and expands on a second click", async () =>
	{
		setFileMarked(BRANCH_MARKS, "src/greet.ts", GREET_PATCH, true);
		renderMarks([GREET_FILE, OTHER_FILE]);
		await waitFor(() =>
		{
			expect(expanded("src/other.ts")).toBe("true");
		});
		const initial =
		{
			greet: expanded("src/greet.ts"),
			other: expanded("src/other.ts"),
		};
		fireEvent.click(viewedButton("src/other.ts") ?? document.body);
		const afterMark =
		{
			other: expanded("src/other.ts"),
			pressed: viewedButton("src/other.ts")?.getAttribute("aria-pressed"),
		};
		fireEvent.click(viewedButton("src/other.ts") ?? document.body);
		expect(
			{
				initial,
				afterMark,
				afterUnmark:
				{
					other: expanded("src/other.ts"),
					status: fileMarkStatus(BRANCH_MARKS, "src/other.ts", OTHER_FILE.patch),
				},
			},
		).toStrictEqual(
			{
				initial:
				{
					greet: "false",
					other: "true",
				},
				afterMark:
				{
					other: "false",
					pressed: "true",
				},
				afterUnmark:
				{
					other: "true",
					status: "none",
				},
			},
		);
	});

	it("expands a marked file whose patch changed, and reads it stale", async () =>
	{
		const view = renderMarks([GREET_FILE]);
		fireEvent.click(viewedButton("src/greet.ts") ?? document.body);
		const collapsed = expanded("src/greet.ts");
		view.rerender([
			{
				...GREET_FILE,
				patch: `${GREET_PATCH}+export const later = 1;\n`,
			},
		]);
		await waitFor(() =>
		{
			expect(expanded("src/greet.ts")).toBe("true");
		});
		const button = viewedButton("src/greet.ts");
		expect(
			{
				collapsed,
				described: document.getElementById(button?.getAttribute("aria-describedby") ?? "")?.textContent,
			},
		).toStrictEqual(
			{
				collapsed: "false",
				described: "Changed since you viewed it",
			},
		);
	});

	it("still expands marked files with Expand all files", async () =>
	{
		setFileMarked(BRANCH_MARKS, "src/greet.ts", GREET_PATCH, true);
		renderMarks([GREET_FILE]);
		await openSettings();
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Expand all files",
				},
			),
		);
		expect(expanded("src/greet.ts")).toBe("true");
	});

	it("offers Mark as viewed in the header menu and shows the More button", async () =>
	{
		renderMarks([GREET_FILE]);
		const more = document.querySelector('[data-diff-file-header="src/greet.ts"] button[aria-label="More actions"]');
		fireEvent.contextMenu(
			headerButton("src/greet.ts"),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		fireEvent.click(
			await screen.findByRole(
				"menuitem",
				{
					name: "Mark as viewed",
				},
			),
		);
		expect(
			{
				more: more !== null,
				status: fileMarkStatus(BRANCH_MARKS, "src/greet.ts", GREET_PATCH),
			},
		).toStrictEqual(
			{
				more: true,
				status: "marked",
			},
		);
	});

	it("adds the can't-be-marked sentence to the large-diff note only when nothing in a git diff is markable", () =>
	{
		const note = () =>
		{
			const copy = screen.getByText(
				"Files are collapsed for large diffs. Select a file to expand it.",
			).parentElement;
			return [...(copy?.childNodes ?? [])].map((node) =>
				node.nodeType === Node.TEXT_NODE ? `text:${node.textContent ?? ""}` : node.textContent,
			);
		};
		const large =
		{
			...GREET_FILE,
			additions: 20_001,
		};
		const notes: (string | null)[][] = [];
		for (const args of [
			[
				[
					{
						...large,
						patch: null,
					},
				],
				{},
			],
			[[large], {}],
			[
				[
					{
						...large,
						patch: null,
					},
				],
				{
					scope: "session",
					source: "session-edits",
				},
			],
		] as const)
		{
			renderMarks(...(args as unknown as Parameters<typeof paneProps>));
			notes.push(note());
			cleanup();
		}
		expect(notes).toStrictEqual([
			[
				"Files are collapsed for large diffs. Select a file to expand it.",
				"text: ",
				"Files in a diff this large can’t be marked as viewed.",
			],
			["Files are collapsed for large diffs. Select a file to expand it."],
			["Files are collapsed for large diffs. Select a file to expand it."],
		]);
	});

	it("can mark a binary file by its full index ids (upstream fs's ids: form)", () =>
	{
		const logo =
		{
			...LOGO_FILE,
			patchLineCount: 3,
			patch: `diff --git a/assets/logo.png b/assets/logo.png\nindex ${"1".repeat(40)}..${"2".repeat(40)} 100644\nBinary files a/assets/logo.png and b/assets/logo.png differ\n`,
		};
		renderMarks([GREET_FILE, logo]);
		const shown = viewedButtons();
		fireEvent.click(viewedButton("assets/logo.png") ?? document.body);
		expect(
			{
				shown,
				status: fileMarkStatus(BRANCH_MARKS, "assets/logo.png", logo.patch),
			},
		).toStrictEqual(
			{
				shown: ["src/greet.ts", "assets/logo.png"],
				status: "marked",
			},
		);
	});

	/**
	 * Fake layout for upstream CodeView's held anchor: the files' scroller shows 0-400px at scrollTop 200, each
	 * header sits at `headers[path]`, and each file's root (its cds FileDiff) at `roots[path]`.
	 */
	function stubLayout(headers: Record<string, number>, roots: Record<string, number>)
	{
		const scroller = document.querySelector("[data-diff-file-header]")?.closest(".overflow-y-auto");
		if (!(scroller instanceof HTMLElement)) throw new Error("No diff scroller");
		scroller.style.overflowY = "auto";
		Object.defineProperty(
			scroller,
			"scrollHeight",
			{
				configurable: true,
				value: 2000,
			},
		);
		Object.defineProperty(
			scroller,
			"clientHeight",
			{
				configurable: true,
				value: 400,
			},
		);
		Object.defineProperty(
			scroller,
			"scrollTop",
			{
				configurable: true,
				writable: true,
				value: 200,
			},
		);
		const box = (top: number, height: number) =>
			DOMRect.fromRect(
				{
					x: 0,
					y: top,
					width: 300,
					height,
				},
			);
		vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
		{
			if (this === scroller) return box(0, 400);
			const header = this.getAttribute("data-diff-file-header");
			if (header !== null) return box(headers[header] ?? 0, 32);
			const root = this.matches('[data-cds="FileDiff"]')
				? this.querySelector("[data-diff-file-header]")?.getAttribute("data-diff-file-header")
				: null;
			return root == null ? box(0, 0) : box(roots[root] ?? 0, 32);
		});
		return scroller;
	}

	it("holds a marked header's place: the collapsed file's top lands where the header was (upstream Jt/Sc)", async () =>
	{
		renderMarks([GREET_FILE, OTHER_FILE]);
		await waitFor(() =>
		{
			expect(expanded("src/other.ts")).toBe("true");
		});
		const scrolled: number[] = [];
		try
		{
			const scroller = stubLayout(
				{
					"src/other.ts": 100,
				},
				{
					"src/other.ts": 40,
				},
			);
			fireEvent.click(viewedButton("src/other.ts") ?? document.body);
			scrolled.push(scroller.scrollTop);
			// Off screen (below the scroller's 400px), unmarking leaves the scroll alone.
			stubLayout(
				{
					"src/other.ts": 500,
				},
				{
					"src/other.ts": 440,
				},
			);
			fireEvent.click(viewedButton("src/other.ts") ?? document.body);
			scrolled.push(scroller.scrollTop);
			// The header's chevron holds its place too, on or off screen (upstream gt).
			stubLayout(
				{
					"src/other.ts": 100,
				},
				{
					"src/other.ts": 40,
				},
			);
			fireEvent.click(headerButton("src/other.ts"));
			scrolled.push(scroller.scrollTop);
		}
		finally
		{
			vi.restoreAllMocks();
		}
		expect(
			{
				scrolled,
				other: expanded("src/other.ts"),
			},
		).toStrictEqual(
			{
				scrolled: [140, 200, 140],
				other: "false",
			},
		);
	});

	it("publishes upstream's file in view (shared-944 d1): the jumped-to file, else the first or second unfolded one", async () =>
	{
		const paneFiles = createPaneFiles();
		const view = render(
			<PaneFilesContext value={paneFiles}>
				<SettingsProvider>
					<ToastProvider>
						<ChangesPaneView {...paneProps([GREET_FILE, OTHER_FILE])} />
					</ToastProvider>
				</SettingsProvider>
			</PaneFilesContext>,
		);
		await waitFor(() =>
		{
			expect(expanded("src/other.ts")).toBe("true");
		});
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show files",
				},
			),
		);
		const scroller = document.querySelector("[data-diff-file-path]")?.closest(".overflow-y-auto");
		if (!(scroller instanceof HTMLElement)) throw new Error("No diff scroller");
		scroller.style.overflowY = "auto";
		vi.spyOn(scroller, "scrollHeight", "get").mockReturnValue(2000);
		vi.spyOn(scroller, "clientHeight", "get").mockReturnValue(400);
		// The files' scroller shows 100-500px; each file spans its [top, bottom] from the scroller's top.
		let spans: Record<string, readonly [number, number]> = {};
		vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
		{
			if (this === scroller) return new DOMRect(0, 100, 300, 400);
			const [top, bottom] = spans[this.getAttribute("data-diff-file-path") ?? ""] ?? [0, 0];
			return new DOMRect(0, 100 + top, 300, bottom - top);
		});
		/** The file list's current row after each scroll; the headers have no box here, as when pierre leaves them undrawn. */
		const listed: string[][] = [];
		const inViewAt = (greet: readonly [number, number], other: readonly [number, number]) =>
		{
			spans =
			{
				"src/greet.ts": greet,
				"src/other.ts": other,
			};
			fireEvent.scroll(scroller);
			listed.push(
				screen
					.getAllByRole("treeitem")
					.filter((row) => row.getAttribute("aria-current") === "true")
					.map((row) => row.textContent),
			);
			return paneFiles.get("changes");
		};
		const seen: Record<string, string | null> = {};
		try
		{
			seen["17px above, less left than the second"] = inViewAt([-17, 100], [100, 900]);
			seen["16px above"] = inViewAt([-16, 100], [100, 900]);
			seen["17px above, more left than the second"] = inViewAt([-17, 300], [300, 900]);
			seen["scrolled past"] = inViewAt([-500, 0], [0, 900]);
			Element.prototype.scrollIntoView = vi.fn<Element["scrollIntoView"]>();
			spans =
			{
				"src/greet.ts": [0, 300],
				"src/other.ts": [300, 900],
			};
			Object.defineProperty(
				HTMLElement.prototype,
				"offsetParent",
				{
					configurable: true,
					get: () => document.body,
				},
			);
			act(() =>
			{
				scrollToDiffLine(SESSION, "src/other.ts");
			});
			seen["jumped to the second"] = paneFiles.get("changes");
			seen["jumped-to file off screen"] = inViewAt([0, 400], [400, 900]);
			inViewAt([0, 300], [300, 900]);
			fireEvent.click(headerButton("src/other.ts"));
			seen["jumped-to file folded"] = paneFiles.get("changes");
			fireEvent.click(headerButton("src/greet.ts"));
			seen["all folded"] = paneFiles.get("changes");
			fireEvent.click(headerButton("src/greet.ts"));
			seen["unfolded again"] = paneFiles.get("changes");
			view.unmount();
			seen["unmounted"] = paneFiles.get("changes");
		}
		finally
		{
			Reflect.deleteProperty(HTMLElement.prototype, "offsetParent");
			vi.restoreAllMocks();
		}
		expect(seen).toStrictEqual(
			{
				"17px above, less left than the second": "src/other.ts",
				"16px above": "src/greet.ts",
				"17px above, more left than the second": "src/greet.ts",
				"scrolled past": "src/other.ts",
				"jumped to the second": "src/other.ts",
				"jumped-to file off screen": "src/greet.ts",
				"jumped-to file folded": "src/greet.ts",
				"all folded": null,
				"unfolded again": "src/greet.ts",
				unmounted: null,
			},
		);
		expect(listed).toStrictEqual([
			["greet.ts+2−1"],
			["greet.ts+2−1"],
			["greet.ts+2−1"],
			["other.ts+2−1"],
			["greet.ts+2−1"],
			["greet.ts+2−1"],
		]);
	});

	it("holds only the first on-screen header when a patch change expands several marked files at once", async () =>
	{
		setFileMarked(BRANCH_MARKS, "src/greet.ts", GREET_PATCH, true);
		setFileMarked(BRANCH_MARKS, "src/other.ts", OTHER_FILE.patch, true);
		const view = renderMarks([GREET_FILE, OTHER_FILE]);
		let scrollTop: number | undefined;
		try
		{
			const scroller = stubLayout(
				{
					"src/greet.ts": 50,
					"src/other.ts": 100,
				},
				{
					"src/greet.ts": 20,
					"src/other.ts": 40,
				},
			);
			view.rerender([
				{
					...GREET_FILE,
					patch: `${GREET_PATCH}+export const later = 1;\n`,
				},
				{
					...OTHER_FILE,
					patch: `${OTHER_FILE.patch ?? ""}+export const later = 1;\n`,
				},
			]);
			await waitFor(() =>
			{
				expect([expanded("src/greet.ts"), expanded("src/other.ts")]).toStrictEqual(["true", "true"]);
			});
			scrollTop = scroller.scrollTop;
		}
		finally
		{
			vi.restoreAllMocks();
		}
		expect(scrollTop).toBe(170);
	});
});

describe("ChangesPaneView whole-file context (upstream c44d00c7f expandUnchanged, Id, Fo wholeFile, Jt)", () =>
{
	const SESSION = "session-whole-file";
	const FILE_LINES = (changed: readonly number[] = []) =>
		Array.from(
			{
				length: 40,
			},
			(_, index) => (changed.includes(index + 1) ? `LINE ${index + 1}\n` : `line ${index + 1}\n`),
		).join("");
	const patchFor = (path: string) => `diff --git a/${path} b/${path}
index 1111111..2222222 100644
--- a/${path}
+++ b/${path}
@@ -14,3 +14,3 @@
 line 14
-line 15
+LINE 15
 line 16
@@ -20,3 +20,3 @@
 line 20
-line 21
+LINE 21
 line 22
`;
	const fileAt = (path: string): SessionDiffFile => (
	{
		path,
		status: "modified",
		additions: 2,
		deletions: 2,
		binary: false,
		patchLineCount: 16,
		patch: patchFor(path),
	});
	const A = fileAt("src/a.ts");
	const B = fileAt("src/b.ts");
	const SIDES =
	{
		oldText: FILE_LINES(),
		newText: FILE_LINES([15, 21]),
	};
	const FINDING_ON_A: ReviewFinding =
	{
		id: "f-whole",
		file: "src/a.ts",
		side: "new",
		line: 15,
		severity: "medium",
		title: "Fake finding",
		body: "Fake finding body.",
		resolved: false,
	};

	let scheduler: FetchSchedulerView;
	beforeEach(() =>
	{
		scheduler = createFetchScheduler().attach();
	});

	afterEach(() =>
	{
		clearDiffComments(SESSION);
	});

	interface Options
	{
		scope?: string;
		source?: "git" | "session-edits";
		findings?: ReviewFinding[];
		fetchContext?:
		{
			sessionId: string;
			scope: string;
		};
		load?: (
			path: string,
			patch: string,
		) => Promise<
		{
			oldText: string | null;
			newText: string | null;
		}>;
	}

	function element(
		{scope = "branch", source = "git", findings = [], fetchContext, load}: Options,
		files: SessionDiffFile[],
	)
	{
		return (
			<SettingsProvider>
				<ToastProvider>
					<ChangesPaneView
						diff={
						{
							...diffOf(files),
							scope,
							source,
						}}
						scopes={SCOPES}
						controls={null}
						onRefresh={() =>
						{
						}}
						scope={scope}
						sessionId={SESSION}
						findings={findings}
						{...(fetchContext === undefined
							? {}
							:
								{
									fetchContext:
									{
										...fetchContext,
										scheduler,
									},
								})}
						{...(load === undefined
							? {}
							:
								{
									loadFileSides: async (file: SessionDiffFile, patch: string) =>
										load(file.path, patch),
								})}
					/>
				</ToastProvider>
			</SettingsProvider>
		);
	}

	function loader(
		sides:
		{
			oldText: string | null;
			newText: string | null;
		} = SIDES,
	)
	{
		return vi.fn<(path: string, patch: string) => Promise<typeof sides>>(async (_path: string, _patch: string) =>
			Promise.resolve(sides),
		);
	}

	function separatorCount(path: string): number | undefined
	{
		const host = document.querySelector(`[data-diff-file-header="${path}"]`)?.closest("diffs-container");
		return host?.shadowRoot?.querySelectorAll("[data-gutter] > [data-separator]").length;
	}

	async function menuItem(path: string): Promise<
	{
		label: string;
		disabled: boolean;
		reason: string | null;
	} | null>
	{
		fireEvent.contextMenu(
			headerButton(path),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		const menu = await screen.findByRole("menu");
		const item = [...menu.querySelectorAll('[role="menuitem"]')].find((row) =>
			/^Show (whole file|changes only)/.test(row.textContent),
		);
		const result =
			item === undefined
				? null
				:
					{
						label: item.firstElementChild?.textContent ?? item.textContent,
						disabled: item.getAttribute("aria-disabled") === "true" || item.hasAttribute("data-disabled"),
						reason:
							document.getElementById(item.getAttribute("aria-describedby") ?? "")?.textContent ?? null,
					};
		fireEvent.keyDown(
			menu,
			{
				key: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("menu")).toBeNull();
		});
		return result;
	}

	async function chooseMenuItem(path: string, name: string)
	{
		fireEvent.contextMenu(
			headerButton(path),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		fireEvent.click(
			await screen.findByRole(
				"menuitem",
				{
					name,
				},
			),
		);
	}

	it("shows a file with a finding whole, loading it without a click, and leaves the others folded", async () =>
	{
		const load = loader();
		render(
			element(
				{
					findings: [FINDING_ON_A],
					load,
				},
				[A, B],
			),
		);

		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(0);
		});
		expect(
			{
				calls: load.mock.calls.map(([path]) => path),
				b: separatorCount("src/b.ts"),
			},
		).toStrictEqual(
			{
				calls: ["src/a.ts"],
				b: 3,
			},
		);
	});

	it("passes no loader, and so keeps the separators, for session edits", async () =>
	{
		const load = loader();
		render(
			element(
				{
					source: "session-edits",
					findings: [FINDING_ON_A],
					load,
				},
				[A],
			),
		);

		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(2);
		});
		expect(load).not.toHaveBeenCalled();
	});

	it("shows a file whole for a comment on an unmodified line, but not for one inside a hunk", async () =>
	{
		const draft = openDiffCommentDraft(
			SESSION,
			{
				path: "src/a.ts",
				side: "additions",
				line: 30,
			},
		);
		saveDiffComment(SESSION, draft, "Fake comment on line 30");
		openDiffCommentDraft(
			SESSION,
			{
				path: "src/b.ts",
				side: "additions",
				line: 15,
			},
		);
		const load = loader();
		render(
			element(
				{
					load,
				},
				[A, B],
			),
		);

		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(0);
		});
		expect(
			{
				calls: load.mock.calls.map(([path]) => path),
				b: separatorCount("src/b.ts"),
			},
		).toStrictEqual(
			{
				calls: ["src/a.ts"],
				b: 3,
			},
		);
	});

	it("shows a file whole for a draft on an unmodified line", async () =>
	{
		openDiffCommentDraft(
			SESSION,
			{
				path: "src/a.ts",
				side: "deletions",
				line: 3,
			},
		);
		const load = loader();
		render(
			element(
				{
					load,
				},
				[A],
			),
		);

		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(0);
		});
		expect(load.mock.calls.map(([path]) => path)).toStrictEqual(["src/a.ts"]);
	});

	it("toggles Show whole file and Show changes only from the file menu, with the More button offered", async () =>
	{
		const load = loader();
		render(
			element(
				{
					load,
				},
				[A],
			),
		);
		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(3);
		});
		const more = document.querySelector('[data-diff-file-header="src/a.ts"] button[aria-label="More actions"]');
		const folded = await menuItem("src/a.ts");

		await chooseMenuItem("src/a.ts", "Show whole file");
		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(0);
		});
		const shown = await menuItem("src/a.ts");

		await chooseMenuItem("src/a.ts", "Show changes only");
		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBeGreaterThan(0);
		});

		expect(
			{
				more: more !== null,
				folded,
				shown,
				calls: load.mock.calls.length,
			},
		).toStrictEqual(
			{
				more: true,
				folded:
				{
					label: "Show whole file",
					disabled: false,
					reason: null,
				},
				shown:
				{
					label: "Show changes only",
					disabled: false,
					reason: null,
				},
				calls: 1,
			},
		);
	});

	it("locks a file with a finding on Show changes only, and offers nothing for added files or session edits", async () =>
	{
		const added: SessionDiffFile =
		{
			...fileAt("src/new.ts"),
			status: "added",
		};
		const view = render(
			element(
				{
					findings: [FINDING_ON_A],
					load: loader(),
				},
				[A, added],
			),
		);
		const locked = await menuItem("src/a.ts");
		const forAdded = await menuItem("src/new.ts");
		view.unmount();

		render(
			element(
				{
					source: "session-edits",
					load: loader(),
				},
				[B],
			),
		);
		const sessionEdits = await menuItem("src/b.ts");

		expect(
			{
				locked,
				forAdded,
				sessionEdits,
			},
		).toStrictEqual(
			{
				locked:
				{
					label: "Show changes only",
					disabled: true,
					reason: "This file has a review finding, or a comment on an unmodified line. Dismiss the finding or delete the comment to show changes only.",
				},
				forAdded: null,
				sessionEdits: null,
			},
		);
	});

	it("disables Show whole file once the loader gives up on a drifted file", async () =>
	{
		const load = loader(
			{
				oldText: `${FILE_LINES()}extra\n`,
				newText: FILE_LINES([15, 21]),
			},
		);
		render(
			element(
				{
					load,
				},
				[A],
			),
		);
		await chooseMenuItem("src/a.ts", "Show whole file");
		await waitFor(() =>
		{
			expect(load).toHaveBeenCalledTimes(1);
		});

		await waitFor(async () =>
		{
			expect(await menuItem("src/a.ts")).toStrictEqual(
				{
					label: "Show whole file",
					disabled: true,
					reason: "This file changed after its diff was loaded.",
				},
			);
		});
	});

	describe("scroll targets (upstream scrollToAnnotation consumers: c44d00c7f yi, of and the card's Ac loop)", () =>
	{
		const scrolled:
		{
			line: string | null;
			options: unknown;
		}[] = [];

		beforeEach(() =>
		{
			scrolled.length = 0;
			// jsdom lays nothing out: every element is visible, and the Changes body scrolls.
			Object.defineProperty(
				HTMLElement.prototype,
				"offsetParent",
				{
					configurable: true,
					get: () => document.body,
				},
			);
			Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options?: unknown)
			{
				scrolled.push(
					{
						line: this.getAttribute("data-line"),
						options,
					},
				);
			};
		});

		afterEach(() =>
		{
			Reflect.deleteProperty(HTMLElement.prototype, "offsetParent");
			clearDiffScrollTarget(SESSION);
		});

		function makeBodyScroll()
		{
			const scroller = document.querySelector("[data-diff-file-path]")?.closest(".overflow-y-auto");
			if (!(scroller instanceof HTMLElement)) throw new Error("no Changes scroller");
			scroller.style.overflowY = "auto";
			Object.defineProperty(
				scroller,
				"scrollHeight",
				{
					configurable: true,
					value: 5000,
				},
			);
			// A zero-height client box puts every unlaid-out row at its centre, so the loop lands without recentring.
			Object.defineProperty(
				scroller,
				"clientHeight",
				{
					configurable: true,
					value: 0,
				},
			);
		}

		it("shows a file whole to reach a line hidden in a collapsed gap, and clears the target", async () =>
		{
			const load = loader();
			render(
				element(
					{
						load,
					},
					[A, B],
				),
			);
			await waitFor(() =>
			{
				expect(separatorCount("src/b.ts")).toBe(3);
			});

			act(() =>
			{
				scrollToDiffLine(
					SESSION,
					"src/b.ts",
					{
						anchor:
						{
							side: "additions",
							line: 30,
						},
					},
				);
			});
			await waitFor(() =>
			{
				expect(separatorCount("src/b.ts")).toBe(0);
			});

			expect(
				{
					target: diffScrollTarget(SESSION),
					calls: load.mock.calls.map(([path]) => path),
					a: separatorCount("src/a.ts"),
				},
			).toStrictEqual(
				{
					target: undefined,
					calls: ["src/b.ts"],
					a: 3,
				},
			);
		});

		it("centres a shown line without loading the file, again for a repeat request, and expands a collapsed file", async () =>
		{
			const load = loader();
			render(
				element(
					{
						load,
					},
					[A, B],
				),
			);
			await waitFor(() =>
			{
				expect(separatorCount("src/b.ts")).toBe(3);
			});
			makeBodyScroll();
			fireEvent.click(headerButton("src/b.ts"));

			act(() =>
			{
				scrollToDiffLine(
					SESSION,
					"src/b.ts",
					{
						anchor:
						{
							side: "additions",
							line: 21,
						},
					},
				);
			});
			await waitFor(() =>
			{
				expect(scrolled).toStrictEqual([
					{
						line: "21",
						options:
						{
							behavior: "instant",
							block: "center",
						},
					},
				]);
			});
			act(() =>
			{
				scrollToDiffLine(
					SESSION,
					"src/b.ts",
					{
						anchor:
						{
							side: "additions",
							line: 21,
						},
					},
				);
			});
			await waitFor(() =>
			{
				expect(scrolled).toHaveLength(2);
			});

			expect(
				{
					expanded: headerButton("src/b.ts").getAttribute("aria-expanded"),
					separators: separatorCount("src/b.ts"),
					calls: load.mock.calls.length,
				},
			).toStrictEqual(
				{
					expanded: "true",
					separators: 3,
					calls: 0,
				},
			);
		});

		it("resolves a fuzzy path to its one suffix match, and drops an unknown one", async () =>
		{
			const load = loader();
			render(
				element(
					{
						load,
					},
					[A, B],
				),
			);
			await waitFor(() =>
			{
				expect(separatorCount("src/a.ts")).toBe(3);
			});

			act(() =>
			{
				scrollToDiffLine(
					SESSION,
					"nowhere.ts",
					{
						fuzzy: true,
						anchor:
						{
							side: "additions",
							line: 30,
						},
					},
				);
			});
			const unknown = diffScrollTarget(SESSION);
			act(() =>
			{
				scrollToDiffLine(
					SESSION,
					"a.ts",
					{
						fuzzy: true,
						anchor:
						{
							side: "additions",
							line: 30,
						},
					},
				);
			});
			await waitFor(() =>
			{
				expect(separatorCount("src/a.ts")).toBe(0);
			});

			expect(
				{
					unknown,
					target: diffScrollTarget(SESSION),
					b: separatorCount("src/b.ts"),
				},
			).toStrictEqual(
				{
					unknown: undefined,
					target: undefined,
					b: 3,
				},
			);
		});

		it("scrolls an anchorless target's file root to the top, since its header is undrawn while out of view", async () =>
		{
			const scrollIntoView = vi.fn<Element["scrollIntoView"]>();
			Element.prototype.scrollIntoView = scrollIntoView;
			render(
				element(
					{
						load: loader(),
					},
					[A, B],
				),
			);
			act(() =>
			{
				scrollToDiffLine(SESSION, "src/b.ts");
			});
			await waitFor(() =>
			{
				expect(
					scrollIntoView.mock.contexts.map((element, index) => (
					{
						...scrolledFile(element as Element),
						options: scrollIntoView.mock.calls[index],
					})),
				).toStrictEqual([
					{
						cds: "FileDiff",
						path: "src/b.ts",
						options: [
							{
								block: "start",
							},
						],
					},
				]);
			});
		});
	});

	it("shows a lazily fetched file whole for a comment on an unmodified line once its patch arrives", async () =>
	{
		const draft = openDiffCommentDraft(
			SESSION,
			{
				path: "src/a.ts",
				side: "additions",
				line: 30,
			},
		);
		saveDiffComment(SESSION, draft, "Fake comment on line 30");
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
		queryClient.setQueryData(
			sessionDiffFileQueryOptions(
				SESSION,
				"branch",
				"src/a.ts",
				{
					contentKey: "modified:2:2:",
				},
			).queryKey,
			{
				scope: "branch",
				root: "/repo",
				file: A,
			},
		);
		const load = loader();
		render(
			<QueryClientProvider client={queryClient}>
				{element(
					{
						load,
						fetchContext:
						{
							sessionId: SESSION,
							scope: "branch",
						},
					},
					withLazyPatches([A]),
				)}
			</QueryClientProvider>,
		);

		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(0);
		});
		expect(
			{
				calls: load.mock.calls.map(([path]) => path),
				menu: await menuItem("src/a.ts"),
			},
		).toStrictEqual(
			{
				calls: ["src/a.ts"],
				menu:
				{
					label: "Show changes only",
					disabled: true,
					reason: "This file has a review finding, or a comment on an unmodified line. Dismiss the finding or delete the comment to show changes only.",
				},
			},
		);
	});

	it.each([
		{
			status: "pending",
			fetchPatch: async () => new Promise<never>(() => {}),
		},
		{
			status: "error",
			fetchPatch: async () => Promise.reject(new Error("Fake patch failure")),
		},
	])("draws only a live header for a lazy file whose patch is $status", async ({status, fetchPatch}) =>
	{
		vi.stubGlobal("fetch", fetchPatch);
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
		render(
			<QueryClientProvider client={queryClient}>
				{element(
					{
						fetchContext:
						{
							sessionId: SESSION,
							scope: "branch",
						},
					},
					withLazyPatches([A]),
				)}
			</QueryClientProvider>,
		);
		intersectFile("src/a.ts", true);
		const {queryKey} = sessionDiffFileQueryOptions(
			SESSION,
			"branch",
			"src/a.ts",
			{
				contentKey: "modified:2:2:",
			},
		);
		await waitFor(() =>
		{
			expect(queryClient.getQueryState(queryKey)?.status).toBe(status);
		});

		const toggle = headerButton("src/a.ts");
		expect(
			{
				expanded: toggle.getAttribute("aria-expanded"),
				disabled: toggle.hasAttribute("disabled"),
				loadingText: screen.queryByText("Loading diff…"),
				errorText: screen.queryByText("Couldn't load this file's diff."),
			},
		).toStrictEqual(
			{
				expanded: "true",
				disabled: false,
				loadingText: null,
				errorText: null,
			},
		);
	});

	it("keeps a changed lazy file's previous patch drawn, but neither locks comments nor loads lines from it", async () =>
	{
		const changed: SessionDiffFile =
		{
			...A,
			additions: 3,
			patch: patchFor("src/a.ts").replace("2222222", "3333333"),
		};
		let respond: (response: Response) => void = () =>
		{
		};
		const pending = new Promise<Response>((resolve) =>
		{
			respond = resolve;
		});
		const fetched: string[] = [];
		vi.stubGlobal("fetch", async (input: string) =>
		{
			fetched.push(input);
			return await pending;
		});
		const queryClient = new QueryClient();
		queryClient.setQueryData(
			sessionDiffFileQueryOptions(
				SESSION,
				"branch",
				"src/a.ts",
				{
					contentKey: "modified:2:2:",
				},
			).queryKey,
			{
				scope: "branch",
				root: "/repo",
				file: A,
			},
		);
		const load = loader();
		const pane = (scope: string, file: SessionDiffFile) => (
			<QueryClientProvider client={queryClient}>
				{element(
					{
						scope,
						load,
						fetchContext:
						{
							sessionId: SESSION,
							scope,
						},
					},
					withLazyPatches([file]),
				)}
			</QueryClientProvider>
		);
		const view = render(pane("branch", A));
		intersectFile("src/a.ts", true);
		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(3);
		});

		view.rerender(pane("uncommitted", changed));
		await waitFor(() =>
		{
			expect(fetched).toHaveLength(1);
		});
		act(() =>
		{
			saveDiffComment(
				SESSION,
				openDiffCommentDraft(
					SESSION,
					{
						path: "src/a.ts",
						side: "additions",
						line: 30,
					},
				),
				"Fake comment on line 30",
			);
		});
		const menuWhilePlaceholder = await menuItem("src/a.ts");
		await chooseMenuItem("src/a.ts", "Show whole file");
		const whilePlaceholder =
		{
			menu: menuWhilePlaceholder,
			separators: separatorCount("src/a.ts"),
			calls: [...load.mock.calls],
		};

		respond(
			Response.json(
				{
					scope: "uncommitted",
					root: "/repo",
					file: changed,
				},
			),
		);
		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(0);
		});

		expect(
			{
				whilePlaceholder,
				fetched,
				calls: load.mock.calls,
				menu: await menuItem("src/a.ts"),
			},
		).toStrictEqual(
			{
				whilePlaceholder:
				{
					menu:
					{
						label: "Show whole file",
						disabled: false,
						reason: null,
					},
					// The stale patch has no loader, so its trailing "Show more lines" separator is gone.
					separators: 2,
					calls: [],
				},
				fetched: [`/api/sessions/${SESSION}/diff?scope=uncommitted&ws=0&file=src%2Fa.ts`],
				calls: [["src/a.ts", changed.patch]],
				menu:
				{
					label: "Show changes only",
					disabled: true,
					reason: "This file has a review finding, or a comment on an unmodified line. Dismiss the finding or delete the comment to show changes only.",
				},
			},
		);
	});

	it("fetches an expanded lazy file's patch once, when its file root first nears the viewport", async () =>
	{
		const fetched: (string | null)[] = [];
		vi.stubGlobal("fetch", async (input: string) =>
		{
			fetched.push(new URL(input, "http://localhost").searchParams.get("file"));
			return Promise.resolve(
				Response.json(
					{
						scope: "branch",
						root: "/repo",
						file: B,
					},
				),
			);
		});
		const queryClient = new QueryClient();
		const pane = () => (
			<QueryClientProvider client={queryClient}>
				{element(
					{
						fetchContext:
						{
							sessionId: SESSION,
							scope: "branch",
						},
					},
					withLazyPatches([A, B]),
				)}
			</QueryClientProvider>
		);
		const view = render(pane());
		const beforeSeen = [...fetched];

		intersectFile("src/b.ts", true);
		await waitFor(() =>
		{
			expect(separatorCount("src/b.ts")).toBeGreaterThan(0);
		});
		const afterSeen = [...fetched];

		for (const isIntersecting of [false, true])
		{
			intersectFile("src/b.ts", isIntersecting);
			view.rerender(pane());
		}

		expect(
			{
				beforeSeen,
				afterSeen,
				afterLeaving: fetched,
			},
		).toStrictEqual(
			{
				beforeSeen: [],
				afterSeen: ["src/b.ts"],
				afterLeaving: ["src/b.ts"],
			},
		);
	});

	it("runs four of the pane's patch and line fetches at once, starting an expanded file ahead of the visible ones", async () =>
	{
		const files = ["1", "2", "3", "4", "5", "6", "7"].map((name) => fileAt(`src/${name}.ts`));
		const started: string[] = [];
		const responses = new Map<string, (response: Response) => void>();
		vi.stubGlobal("fetch", async (input: string) =>
		{
			const parameters = new URL(input, "http://localhost").searchParams;
			const path = parameters.get("file");
			if (path === null) return new Promise<never>(() => {});
			const name = `${path} ${parameters.has("lines") ? "lines" : "patch"}`;
			started.push(name);
			return new Promise<Response>((resolve) =>
			{
				responses.set(name, resolve);
			});
		});
		const respond = async (name: string, body: object) =>
		{
			await act(async () =>
			{
				responses.get(name)?.(Response.json(body));
				await new Promise((resolve) =>
				{
					setImmediate(resolve);
				});
			});
		};
		const respondPatch = async (file: SessionDiffFile) =>
			respond(
				`${file.path} patch`,
				{
					scope: "branch",
					root: "/repo",
					file,
				},
			);
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						staleTime: Infinity,
					},
				},
			},
		);
		queryClient.setQueryData(
			sessionDiffQueryOptions(
				SESSION,
				"branch",
				{
					hideWhitespace: DEFAULTS.diffHideWhitespace,
				},
			).queryKey,
			diffOf(withLazyPatches(files)),
		);
		queryClient.setQueryData(sessionDiffScopesQueryOptions(SESSION).queryKey, SCOPES);
		render(
			<QueryClientProvider client={queryClient}>
				<SettingsProvider>
					<ToastProvider>
						<ChangesPane
							sessionId={SESSION}
							cwd="/repo"
							chrome={
							{
								moveHandle: null,
								controls: null,
							}}
						/>
					</ToastProvider>
				</SettingsProvider>
			</QueryClientProvider>,
		);
		for (const file of files.slice(0, 6)) intersectFile(file.path, true);
		const whenVisible = [...started];

		const [first, second, third] = files;
		if (first === undefined || second === undefined || third === undefined) throw new Error("Too few files");
		await respondPatch(first);
		const afterFirst = [...started];

		// The seventh file is off screen: folding and expanding it asks for it.
		fireEvent.click(headerButton("src/7.ts"));
		fireEvent.click(headerButton("src/7.ts"));
		await respondPatch(second);
		const afterExpanding = [...started];

		await chooseMenuItem("src/1.ts", "Show whole file");
		await respondPatch(third);

		expect(
			{
				whenVisible,
				afterFirst,
				afterExpanding,
				afterShowWhole: started,
			},
		).toStrictEqual(
			{
				whenVisible: ["src/1.ts patch", "src/2.ts patch", "src/3.ts patch", "src/4.ts patch"],
				afterFirst: ["src/1.ts patch", "src/2.ts patch", "src/3.ts patch", "src/4.ts patch", "src/5.ts patch"],
				afterExpanding: [
					"src/1.ts patch",
					"src/2.ts patch",
					"src/3.ts patch",
					"src/4.ts patch",
					"src/5.ts patch",
					"src/7.ts patch",
				],
				afterShowWhole: [
					"src/1.ts patch",
					"src/2.ts patch",
					"src/3.ts patch",
					"src/4.ts patch",
					"src/5.ts patch",
					"src/7.ts patch",
					"src/1.ts lines",
				],
			},
		);
	});

	const EDIT_RESULT =
	{
		type: "user",
		toolUseResult:
		{
			filePath: "/repo/src/visible.ts",
		},
	};

	it.each([
		{
			trigger: "Refresh",
			refresh: async () =>
			{
				await openSettings();
				fireEvent.click(
					screen.getByRole(
						"menuitem",
						{
							name: "Refresh",
						},
					),
				);
			},
		},
		{
			trigger: "an edit's result",
			refresh: async () =>
			{
				noteDiffLines(SESSION, [EDIT_RESULT]);
				return Promise.resolve();
			},
		},
	])(
		"refetches the lazy patches on $trigger: visible files at once, the rest when next seen, drawing the old patch meanwhile",
		async ({refresh}) =>
		{
			const files = ["visible", "hidden", "collapsed"].map((name) => fileAt(`src/${name}.ts`));
			let edited = "LINE 21";
			let held: Promise<void> = Promise.resolve();
			let fetched: string[] = [];
			vi.stubGlobal("fetch", async (input: string) =>
			{
				const url = new URL(input, "http://localhost");
				const path = url.searchParams.get("file");
				fetched.push(path ?? url.pathname);
				if (url.pathname.endsWith("/scopes")) return Response.json(SCOPES);
				if (path === null)
				{
					return Response.json(diffOf(withLazyPatches(files)));
				}
				await held;
				return Response.json(
					{
						scope: "branch",
						root: "/repo",
						file:
						{
							...fileAt(path),
							patch: patchFor(path).replace("LINE 21", edited),
						},
					},
				);
			});
			const drawn = (path: string) =>
				document
					.querySelector(`[data-diff-file-header="${path}"]`)
					?.closest("diffs-container")
					?.shadowRoot?.textContent.match(/(?:LINE|EDITED) 21/)?.[0];
			const takeFetched = () =>
			{
				const taken = fetched.toSorted();
				fetched = [];
				return taken;
			};
			const queryClient = new QueryClient();
			queryClient.setQueryData(sessionDetailQueryOptions(SESSION).queryKey, null);
			queryClient.setQueryDefaults(
				sessionDetailQueryOptions(SESSION).queryKey,
				{
					staleTime: Infinity,
				},
			);
			render(
				<QueryClientProvider client={queryClient}>
					<SettingsProvider>
						<ToastProvider>
							<ChangesPane
								sessionId={SESSION}
								cwd="/repo"
								chrome={
								{
									moveHandle: null,
									controls: null,
								}}
							/>
						</ToastProvider>
					</SettingsProvider>
				</QueryClientProvider>,
			);
			await waitFor(() =>
			{
				expect(document.querySelectorAll("[data-diff-file-path]")).toHaveLength(4);
			});
			for (const file of files) intersectFile(file.path, true);
			await waitFor(() =>
			{
				expect(files.map((file) => drawn(file.path))).toStrictEqual(["LINE 21", "LINE 21", "LINE 21"]);
			});
			intersectFile("src/hidden.ts", false);
			fireEvent.click(headerButton("src/collapsed.ts"));
			const onOpen = takeFetched();

			edited = "EDITED 21";
			let release: () => void = () =>
			{
			};
			held = new Promise((resolve) =>
			{
				release = resolve;
			});
			await refresh();
			await waitFor(() =>
			{
				expect(fetched).toContain("src/visible.ts");
			});
			const whileRefetching = drawn("src/visible.ts");
			release();
			await waitFor(() =>
			{
				expect(drawn("src/visible.ts")).toBe("EDITED 21");
			});
			const onRefresh = takeFetched();
			const hiddenAfterRefresh = drawn("src/hidden.ts");

			intersectFile("src/hidden.ts", true);
			fireEvent.click(headerButton("src/collapsed.ts"));
			await waitFor(() =>
			{
				expect(["src/hidden.ts", "src/collapsed.ts"].map((path) => drawn(path))).toStrictEqual([
					"EDITED 21",
					"EDITED 21",
				]);
			});

			const diffPath = `/api/sessions/${SESSION}/diff`;
			expect(
				{
					onOpen,
					whileRefetching,
					onRefresh,
					hiddenAfterRefresh,
					whenSeen: takeFetched(),
				},
			).toStrictEqual(
				{
					onOpen: [diffPath, `${diffPath}/scopes`, "src/collapsed.ts", "src/hidden.ts", "src/visible.ts"],
					whileRefetching: "LINE 21",
					onRefresh: [diffPath, `${diffPath}/scopes`, "src/visible.ts"],
					hiddenAfterRefresh: "LINE 21",
					whenSeen: ["src/collapsed.ts", "src/hidden.ts"],
				},
			);
		},
	);

	it("rereads the diff by itself when a turn ends and when the pane or the app is shown again, never while out of sight", async () =>
	{
		vi.useFakeTimers();
		let visibility: DocumentVisibilityState = "visible";
		vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
		let reads = 0;
		vi.stubGlobal("fetch", async (input: string) =>
		{
			const url = new URL(input, "http://localhost");
			if (url.pathname.endsWith("/scopes")) return Promise.resolve(Response.json(SCOPES));
			reads += 1;
			return Promise.resolve(Response.json(diffOf([A])));
		});
		const queryClient = new QueryClient();
		queryClient.setQueryData(sessionDetailQueryOptions(SESSION).queryKey, null);
		queryClient.setQueryDefaults(
			sessionDetailQueryOptions(SESSION).queryKey,
			{
				staleTime: Infinity,
			},
		);
		const pane = ({responding = false, tileHidden = false, panelHidden = false}) => (
			<QueryClientProvider client={queryClient}>
				<SettingsProvider>
					<ToastProvider>
						<SessionRespondingContext value={responding}>
							<TileHiddenContext value={tileHidden}>
								<PanePagesContext
									value={
									{
										register: () => undefined,
										shown: !panelHidden,
										panelHidden,
									}}
								>
									<ChangesPane
										sessionId={SESSION}
										cwd="/repo"
										chrome={
										{
											moveHandle: null,
											controls: null,
										}}
									/>
								</PanePagesContext>
							</TileHiddenContext>
						</SessionRespondingContext>
					</ToastProvider>
				</SettingsProvider>
			</QueryClientProvider>
		);
		const readsAfter = async (milliseconds: number, change: () => void) =>
		{
			reads = 0;
			act(change);
			await act(async () =>
			{
				await vi.advanceTimersByTimeAsync(milliseconds);
			});
			return reads;
		};
		const setVisibility = (next: DocumentVisibilityState) => () =>
		{
			visibility = next;
			document.dispatchEvent(new Event("visibilitychange"));
		};
		const editFile = () =>
		{
			noteDiffLines(SESSION, [EDIT_RESULT]);
		};
		let view: ReturnType<typeof render> | undefined;
		const show = (props: Parameters<typeof pane>[0]) => () =>
		{
			view?.rerender(pane(props));
		};

		expect(
			{
				opened: await readsAfter(100, () =>
				{
					view = render(pane({}));
				}),
				turnStarted: await readsAfter(
					100,
					show(
						{
							responding: true,
						},
					),
				),
				turnEnded: await readsAfter(100, show({})),
				tileHidden: await readsAfter(
					100,
					show(
						{
							tileHidden: true,
						},
					),
				),
				editedWhileTileHidden: await readsAfter(100, editFile),
				tileShown: await readsAfter(100, show({})),
				panelHidden: await readsAfter(
					100,
					show(
						{
							panelHidden: true,
						},
					),
				),
				editedWhilePanelHidden: await readsAfter(100, editFile),
				panelShown: await readsAfter(100, show({})),
				appHidden: await readsAfter(100, setVisibility("hidden")),
				editedWhileAppHidden: await readsAfter(100, editFile),
				appShown: await readsAfter(499, setVisibility("visible")),
				halfASecondLater: await readsAfter(1, () => undefined),
			},
		).toStrictEqual(
			{
				opened: 1,
				turnStarted: 0,
				turnEnded: 1,
				tileHidden: 0,
				editedWhileTileHidden: 0,
				tileShown: 1,
				panelHidden: 0,
				editedWhilePanelHidden: 0,
				panelShown: 1,
				appHidden: 0,
				editedWhileAppHidden: 0,
				appShown: 0,
				halfASecondLater: 1,
			},
		);
	});

	it("reserves a known patch's estimated height until its body draws, and nothing under an unfetched file", async () =>
	{
		// Without a loaded highlighter, pierre's first draw is empty until the theme arrives.
		await disposeHighlighter();
		const queryClient = new QueryClient();
		const addedLines = Array.from(
			{
				length: 600,
			},
			(_, index) => `+fake line ${index + 1}`,
		).join("\n");
		render(
			<QueryClientProvider client={queryClient}>
				{element(
					{
						fetchContext:
						{
							sessionId: SESSION,
							scope: "branch",
						},
					},
					[
						{
							...A,
							status: "added",
							additions: 600,
							deletions: 0,
							patchLineCount: 606,
							patch: `diff --git a/src/a.ts b/src/a.ts
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/src/a.ts
@@ -0,0 +1,600 @@
${addedLines}
`,
						},
						{
							...B,
							additions: 2200,
							deletions: 0,
							patchLineCount: 2206,
							patch: null,
						},
					],
				)}
			</QueryClientProvider>,
		);
		const reserved = () =>
			Object.fromEntries(
				["src/a.ts", "src/b.ts"].map((path) => [
					path,
					[...document.querySelectorAll<HTMLElement>(`[data-diff-file-path="${path}"] diffs-container`)].map(
						(host) => host.style.minHeight,
					),
				]),
			);
		const atFirstDraw = reserved();
		await waitFor(() =>
		{
			expect(
				document
					.querySelector('[data-diff-file-path="src/a.ts"] diffs-container')
					?.shadowRoot?.querySelector("[data-diffs-header]"),
			).toBeInstanceOf(HTMLElement);
		});

		expect(
			{
				atFirstDraw,
				onceDrawn: reserved(),
			},
		).toStrictEqual(
			{
				// The 32px header, 600 rows of 20px and 8px below them.
				atFirstDraw:
				{
					"src/a.ts": ["12040px"],
					"src/b.ts": [],
				},
				onceDrawn:
				{
					"src/a.ts": [""],
					"src/b.ts": [],
				},
			},
		);
	});

	it("expands a collapsed file when Show whole file is chosen, and forgets every toggle on a new scope", async () =>
	{
		const load = loader();
		const view = render(
			element(
				{
					load,
				},
				[A],
			),
		);
		fireEvent.click(headerButton("src/a.ts"));
		expect(headerButton("src/a.ts").getAttribute("aria-expanded")).toBe("false");

		await chooseMenuItem("src/a.ts", "Show whole file");
		await waitFor(() =>
		{
			expect(separatorCount("src/a.ts")).toBe(0);
		});
		const expanded = headerButton("src/a.ts").getAttribute("aria-expanded");

		view.rerender(
			element(
				{
					scope: "uncommitted",
					load,
				},
				[A],
			),
		);
		const afterScope = await menuItem("src/a.ts");

		expect(
			{
				expanded,
				afterScope,
			},
		).toStrictEqual(
			{
				expanded: "true",
				afterScope:
				{
					label: "Show whole file",
					disabled: false,
					reason: null,
				},
			},
		);
	});
});

describe("ChangesPane review findings bar (upstream c9bd7af9c zw)", () =>
{
	const SESSION = "session-findings-bar";
	const REVIEW = "review-findings-bar";
	const finding = (id: string, extra: Partial<ReviewFinding> = {}): ReviewFinding => (
	{
		id,
		file: "src/greet.ts",
		side: "new",
		line: 2,
		severity: "medium",
		title: `Fake finding ${id}`,
		body: "Fake body.",
		resolved: false,
		...extra,
	});
	const FINDINGS = [
		finding("a"),
		finding(
			"x",
			{
				resolved: true,
			},
		),
		finding(
			"b",
			{
				line: 3,
			},
		),
	];
	const BUNDLE: ReviewBundle =
	{
		reviewId: REVIEW,
		sessionId: SESSION,
		cwd: "/repo",
		diff: GREET_PATCH,
		summary: null,
		findings: FINDINGS,
		generatedAt: "2026-11-16T00:00:00.000Z",
	};

	afterEach(() =>
	{
		clearReviewFindingCursor(SESSION);
		clearDiffScrollTarget(SESSION);
		reviewApi.replace.mockReset();
	});

	function renderReviewPane()
	{
		// The diff hydrates its file through fetch; a failed read retries 2s later, after this file ends, into whatever
		// fetch the next file in a shared worker stubbed. Hold the read open instead: these tests show only the patch.
		vi.stubGlobal("fetch", async () => new Promise<never>(() => {}));
		openReviewInChanges(SESSION, REVIEW);
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
						staleTime: Infinity,
					},
				},
			},
		);
		queryClient.setQueryData(
			sessionDiffQueryOptions(
				SESSION,
				"uncommitted",
				{
					hideWhitespace: DEFAULTS.diffHideWhitespace,
				},
			).queryKey,
			{
				...diffOf([GREET_FILE]),
				scope: "uncommitted",
			},
		);
		queryClient.setQueryData(sessionDiffScopesQueryOptions(SESSION).queryKey, SCOPES);
		queryClient.setQueryData(reviewQueryOptions(REVIEW).queryKey, BUNDLE);
		return render(
			<QueryClientProvider client={queryClient}>
				<SettingsProvider>
					<ToastProvider>
						<ChangesPane
							sessionId={SESSION}
							cwd="/repo"
							chrome={
							{
								moveHandle: null,
								controls: null,
							}}
						/>
					</ToastProvider>
				</SettingsProvider>
			</QueryClientProvider>,
		);
	}

	function shown(container: HTMLElement)
	{
		return {
			status: container.querySelector('.epitaxy-panel-subheader [role="status"]')?.textContent ?? null,
			cards: [...container.querySelectorAll("[data-review-finding]")].map((card) =>
				card.getAttribute("data-review-finding"),
			),
		};
	}

	it("counts the unresolved findings and moves to the neighbour when the current one is dismissed", async () =>
	{
		reviewApi.replace.mockImplementation(async (_reviewId, findings) =>
			Promise.resolve(
				{
					...BUNDLE,
					findings,
				},
			),
		);
		const {container} = renderReviewPane();
		const before = await waitFor(() =>
		{
			const state = shown(container);
			if (state.status === null) throw new Error("No findings bar yet");
			return state;
		});
		const first = container.querySelector('[data-review-finding="a"]');
		fireEvent.click(
			within(first as HTMLElement).getByRole(
				"button",
				{
					name: "Dismiss finding",
				},
			),
		);
		await waitFor(() =>
		{
			if (reviewApi.replace.mock.calls.length === 0) throw new Error("Not dismissed yet");
		});
		await act(async () =>
		{
			await Promise.resolve();
		});

		expect(
			{
				before,
				body: container.querySelector("[data-diff-pane-body]") !== null,
				after: shown(container),
				current: container.querySelector('[aria-current="true"]')?.getAttribute("data-review-finding"),
				target: diffScrollTarget(SESSION)?.anchor,
			},
		).toStrictEqual(
			{
				before:
				{
					status: "Finding 1 of 2",
					cards: ["a", "b"],
				},
				body: true,
				after:
				{
					status: "Finding 1 of 1",
					cards: ["b"],
				},
				current: "b",
				target:
				{
					side: "additions",
					line: 3,
				},
			},
		);
	});

	it("hides the findings on Close without resolving them until the review is opened again", async () =>
	{
		const {container} = renderReviewPane();
		const close = await screen.findByRole(
			"button",
			{
				name: "Close findings bar",
			},
		);
		fireEvent.click(close);
		const closed = shown(container);
		act(() =>
		{
			openReviewInChanges(SESSION, REVIEW);
		});

		expect(
			{
				closed,
				saved: reviewApi.replace.mock.calls,
				reopened: shown(container),
			},
		).toStrictEqual(
			{
				closed:
				{
					status: null,
					cards: [],
				},
				saved: [],
				reopened:
				{
					status: "Finding 1 of 2",
					cards: ["a", "b"],
				},
			},
		);
	});

	it("inserts the unresolved findings' Apply fixes prompt into the chat input", async () =>
	{
		const inserted: string[] = [];
		const stopComposer = registerComposer(
			SESSION,
			{
				insertText: (text) =>
				{
					inserted.push(text);
				},
				focus: () =>
				{
				},
			},
		);
		renderReviewPane();
		fireEvent.click(
			await screen.findByRole(
				"button",
				{
					name: "Apply fixes",
				},
			),
		);
		stopComposer();

		expect(inserted).toStrictEqual([
			formatApplyFindingsPrompt(FINDINGS.filter((candidate) => !candidate.resolved)),
		]);
	});
});

describe("ChangesPane transcript review findings (upstream cc8941b7b setReviewFindings on any scope)", () =>
{
	const SESSION = "session-transcript-findings";

	function seed(files: readonly string[], level?: "high")
	{
		const parsed = parseReportFindings(
			{
				findings: files.map((file, index) => (
				{
					file,
					line: index + 2,
					summary: `Fake summary ${index}`,
					failure_scenario: `Fake scenario ${index}`,
					verdict: "CONFIRMED",
				})),
			},
		);
		if (parsed === undefined) throw new Error("unparsed");
		setReviewFindings(
			SESSION,
			toStoreFindings("tool-1", parsed, 1),
			{
				toolId: "tool-1",
				level,
			},
		);
	}

	afterEach(() =>
	{
		clearReviewFindings(SESSION, false);
		clearReviewFindingCursor(SESSION);
		clearDiffScrollTarget(SESSION);
		reviewApi.replace.mockReset();
	});

	function renderPane(send: ((text: string) => void) | null = null)
	{
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
						staleTime: Infinity,
					},
				},
			},
		);
		queryClient.setQueryData(
			sessionDiffQueryOptions(
				SESSION,
				"branch",
				{
					hideWhitespace: DEFAULTS.diffHideWhitespace,
				},
			).queryKey,
			diffOf([GREET_FILE]),
		);
		queryClient.setQueryData(sessionDiffScopesQueryOptions(SESSION).queryKey, SCOPES);
		return render(
			<QueryClientProvider client={queryClient}>
				<SettingsProvider>
					<ToastProvider>
						<TurnUndoSendContext.Provider value={send}>
							<ChangesPane
								sessionId={SESSION}
								cwd="/repo"
								chrome={
								{
									moveHandle: null,
									controls: null,
								}}
							/>
						</TurnUndoSendContext.Provider>
					</ToastProvider>
				</SettingsProvider>
			</QueryClientProvider>,
		);
	}

	const cards = (container: HTMLElement) =>
		[...container.querySelectorAll("[data-review-finding]")].map((card) =>
			card.getAttribute("data-review-finding"),
		);

	it("shows seeded findings on All changes, fuzzy-matched to diff paths, and dismisses them in the store", async () =>
	{
		seed(["greet.ts", "src/greet.ts"]);
		const {container} = renderPane();
		await waitFor(() =>
		{
			if (cards(container).length === 0) throw new Error("No findings yet");
		});
		const before = cards(container);
		fireEvent.click(
			within(container.querySelector<HTMLElement>('[data-review-finding="finding-tool-1-0"]')!).getByRole(
				"button",
				{
					name: "Dismiss finding",
				},
			),
		);

		expect(
			{
				before,
				after: cards(container),
				saved: reviewApi.replace.mock.calls,
				status: reviewFindingsSnapshot().findingStatusBySession[SESSION],
			},
		).toStrictEqual(
			{
				before: ["finding-tool-1-0", "finding-tool-1-1"],
				after: ["finding-tool-1-1"],
				saved: [],
				status:
				{
					"finding-tool-1-0": "dismissed",
				},
			},
		);
	});

	it("resolves the seeded findings against the scope's files, leaving absent files unanchored", async () =>
	{
		seed(["greet.ts", "z.ts"]);
		renderPane();
		await waitFor(() =>
		{
			if (unanchoredFindingIds(SESSION) === null) throw new Error("Not resolved yet");
		});

		expect(unanchoredFindingIds(SESSION)).toStrictEqual(new Set(["finding-tool-1-1"]));
	});

	it("keeps the findings bar once every finding is settled, re-running the review at its level", async () =>
	{
		seed(["greet.ts", "src/greet.ts"], "high");
		const saved = JSON.parse(localStorage.getItem(REVIEW_FINDINGS_STORAGE_KEY) ?? "{}");
		saved.findingStatusBySession[SESSION] =
		{
			"finding-tool-1-0": "addressed",
			"finding-tool-1-1": "addressed",
		};
		localStorage.setItem(REVIEW_FINDINGS_STORAGE_KEY, JSON.stringify(saved));
		reloadReviewFindingsStore();
		const send = vi.fn<(text: string) => void>();
		renderPane(send);
		const rerun = await screen.findByRole(
			"button",
			{
				name: "Re-run review",
			},
		);
		fireEvent.click(rerun);

		expect(
			{
				label: screen
					.getByRole(
						"toolbar",
						{
							name: "Code review controls",
						},
					)
					.querySelector("[role=status]")?.textContent,
				sent: send.mock.calls,
			},
		).toStrictEqual(
			{
				label: "Fixes applied",
				sent: [["/code-review high"]],
			},
		);
	});

	it("sends Apply fixes through the live terminal for the open findings and marks them fixing", async () =>
	{
		seed(["greet.ts", "src/greet.ts", "greet.ts"]);
		const saved = JSON.parse(localStorage.getItem(REVIEW_FINDINGS_STORAGE_KEY) ?? "{}");
		saved.findingStatusBySession[SESSION] =
		{
			"finding-tool-1-2": "fixing",
		};
		localStorage.setItem(REVIEW_FINDINGS_STORAGE_KEY, JSON.stringify(saved));
		reloadReviewFindingsStore();
		const send = vi.fn<(text: string) => void>();
		renderPane(send);
		fireEvent.click(
			await screen.findByRole(
				"button",
				{
					name: "Apply fixes",
				},
			),
		);
		const open = transcriptReviewFindings(reviewFindingsSnapshot().findingsBySession[SESSION] ?? [], {}, [
			"src/greet.ts",
		]).slice(0, 2);

		expect(
			{
				sent: send.mock.calls,
				statuses: reviewFindingsSnapshot().findingStatusBySession[SESSION],
				label: screen
					.getByRole(
						"toolbar",
						{
							name: "Code review controls",
						},
					)
					.querySelector("[role=status]")?.textContent,
			},
		).toStrictEqual(
			{
				sent: [[formatApplyFindingsPrompt(open)]],
				statuses:
				{
					"finding-tool-1-0": "fixing",
					"finding-tool-1-1": "fixing",
					"finding-tool-1-2": "fixing",
				},
				label: "Applying fixes…",
			},
		);
	});

	it("reopens the findings and toasts when the Apply fixes send fails", async () =>
	{
		seed(["greet.ts"]);
		const send = vi.fn<(text: string) => void>(() =>
		{
			throw new Error("terminal gone");
		});
		renderPane(send);
		fireEvent.click(
			await screen.findByRole(
				"button",
				{
					name: "Apply fixes",
				},
			),
		);

		expect(
			{
				statuses: reviewFindingsSnapshot().findingStatusBySession[SESSION],
				toast: (await screen.findByText("Couldn’t send the fixes. Try again.")).textContent,
			},
		).toStrictEqual(
			{
				statuses:
				{
					"finding-tool-1-0": "open",
				},
				toast: "Couldn’t send the fixes. Try again.",
			},
		);
	});

	it("drops the transcript findings when a working-copy review opens", () =>
	{
		seed(["greet.ts"]);
		openReviewInChanges(SESSION, "review-x");

		expect(reviewFindingsSnapshot().findingsBySession[SESSION]).toBe(undefined);
	});
});

// Upstream `jC` → `FC` → `IC`: the Changes header's PR chip after the scope label, sized by `PC`.
describe("ChangesPane PR chip", () =>
{
	const SESSION = "session-pr-chip";

	afterEach(() =>
	{
		vi.restoreAllMocks();
	});

	const URL_56 = "https://github.com/o/r/pull/56";

	function detailWith(prStatus: PrStatusWithCheckRuns | undefined, ghStatus?: GhStatus): SessionDetailData
	{
		return {
			title: "PR chip",
			projectName: "repo",
			projectId: "repo",
			homeRoot: "/users/dev",
			imageRoots: [],
			archived: false,
			summary: null,
			projectPath: "/repo",
			gitBranch: "feature",
			cwd: "/repo",
			gitSha: null,
			gitClean: null,
			messageCount: 1,
			pendingTaskCount: 0,
			viewedState:
			{
				currentMessageIndex: 0,
				lastViewedMessageIndex: 0,
				reviewTargetMessageIndex: 0,
				newMessageCount: 0,
				viewedInCcp: true,
				viewedInHerdr: false,
				viewedAnywhere: true,
			},
			...(prStatus === undefined
				? {}
				:
					{
						prStatus,
					}),
			...(ghStatus === undefined
				? {}
				:
					{
						ghStatus,
					}),
		};
	}

	function renderWithPr(
		prStatus: PrStatusWithCheckRuns | undefined,
		file: SessionDiffFile = GREET_FILE,
		ghStatus?: GhStatus,
	)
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
		queryClient.setQueryData(
			sessionDiffQueryOptions(
				SESSION,
				"branch",
				{
					hideWhitespace: DEFAULTS.diffHideWhitespace,
				},
			).queryKey,
			diffOf([file]),
		);
		queryClient.setQueryData(sessionDiffScopesQueryOptions(SESSION).queryKey, SCOPES);
		queryClient.setQueryData(sessionDetailQueryOptions(SESSION).queryKey, detailWith(prStatus, ghStatus));
		return render(
			<QueryClientProvider client={queryClient}>
				<SettingsProvider>
					<ToastProvider>
						<ChangesPane
							sessionId={SESSION}
							cwd="/repo"
							chrome={
							{
								moveHandle: null,
								controls: null,
							}}
						/>
					</ToastProvider>
				</SettingsProvider>
			</QueryClientProvider>,
		);
	}

	const DRAFT_56: PrStatus =
	{
		number: 56,
		state: "draft",
		url: URL_56,
		checks:
		{
			passed: 3,
			failed: 0,
			pending: 0,
		},
	};

	function chipLink(): HTMLElement
	{
		return screen.getByRole(
			"link",
			{
				name: "#56 · Draft",
			},
		);
	}

	function openChipMenu(link: HTMLElement): string[]
	{
		fireEvent.contextMenu(
			link,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		const menu = screen.getByRole("menu");
		return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
			row.getAttribute("role") === "separator" ? "─" : (row.firstElementChild?.textContent ?? row.textContent),
		);
	}

	it("links the PR with its number and CI glyph in the number state", () =>
	{
		const view = renderWithPr(DRAFT_56);
		const link = chipLink();
		const room = view.container.querySelector("[data-chip-room]");
		const ci = screen.getByRole(
			"button",
			{
				name: "CI: all checks passed",
			},
		);

		expect(
			{
				href: link.getAttribute("href"),
				target: link.getAttribute("target"),
				rel: link.getAttribute("rel"),
				tabIndex: link.getAttribute("tabindex"),
				number: link.querySelector("bdi")?.textContent,
				room: room?.getAttribute("data-chip-room"),
				roomAfterScope: room?.previousElementSibling?.hasAttribute("data-diff-scope-label"),
				ci:
				{
					haspopup: ci.getAttribute("aria-haspopup"),
					tabIndex: ci.getAttribute("tabindex"),
					className: ci.className,
					text: ci.textContent,
				},
				ciFollowsLink: ci.previousElementSibling?.contains(link),
			},
		).toStrictEqual(
			{
				href: URL_56,
				target: "_blank",
				rel: "noopener",
				tabIndex: "-1",
				number: "#56",
				room: "number",
				roomAfterScope: true,
				ci:
				{
					haspopup: "dialog",
					tabIndex: "-1",
					className: cdsButtonRootClass("ghost", "sm", false, "-me-1.5 tabular-nums text-secondary"),
					text: "",
				},
				ciFollowsLink: true,
			},
		);
	});

	it("insets the chip further after the Large diff badge", () =>
	{
		const chips = [
			GREET_FILE,
			{
				...GREET_FILE,
				additions: 20_001,
			},
		].map((file) =>
		{
			const view = renderWithPr(DRAFT_56, file);
			const room = view.container.querySelector("[data-chip-room]");
			const chip =
			{
				before: room?.previousElementSibling?.textContent,
				parts: room?.lastElementChild?.className,
			};
			view.unmount();
			return chip;
		});
		expect(chips).toStrictEqual([
			{
				before: "mainworking tree",
				parts: "ps-1 flex h-full shrink-0 items-center",
			},
			{
				before: "Large diff",
				parts: "ps-3 flex h-full shrink-0 items-center",
			},
		]);
	});

	it("labels failing and in-progress checks, keeps a plain mark on another forge, hides CI on a merged or closed PR, and draws a conflicting or reviewed PR as one", () =>
	{
		const labels = [
			{
				...DRAFT_56,
				checks:
				{
					passed: 1,
					failed: 1,
					pending: 1,
				},
			},
			{
				...DRAFT_56,
				checks:
				{
					passed: 1,
					failed: 0,
					pending: 1,
				},
			},
			{
				...DRAFT_56,
				url: "https://gitlab.example.com/o/r/-/merge_requests/56",
			},
			{
				...DRAFT_56,
				state: "merged" as const,
			},
			{
				...DRAFT_56,
				state: "closed" as const,
			},
			{
				...DRAFT_56,
				state: "open" as const,
				conflicting: true,
			},
			{
				...DRAFT_56,
				state: "open" as const,
				review: "APPROVED" as const,
			},
			{
				...DRAFT_56,
				state: "open" as const,
				review: "CHANGES_REQUESTED" as const,
			},
		].map((pr) =>
		{
			const view = renderWithPr(pr);
			const found = [...view.container.querySelectorAll('[aria-label^="CI:"]')].map((ci) => [
				ci.getAttribute("role") ?? ci.tagName,
				ci.getAttribute("aria-label"),
				ci.querySelector("svg")?.classList[1] ??
					ci.querySelector<HTMLElement>('[data-cds="Pulse"]')?.style.background,
				ci.querySelector("span.text-footnote.text-secondary")?.textContent,
			]);
			const link = view.container.querySelector("[data-chip-room] a");
			const icon = link?.querySelector("svg");
			const result = [link?.getAttribute("aria-label"), icon?.classList[1], icon?.style.color, found];
			view.unmount();
			return result;
		});

		expect(labels).toStrictEqual([
			[
				"#56 · Draft",
				"lucide-git-pull-request-draft",
				"var(--color-git-draft)",
				[["BUTTON", "CI: 1 check failing", "lucide-x", "1"]],
			],
			[
				"#56 · Draft",
				"lucide-git-pull-request-draft",
				"var(--color-git-draft)",
				[["BUTTON", "CI: checks in progress", "var(--cds-text-secondary)", "1/2"]],
			],
			[
				"#56 · Draft",
				"lucide-git-pull-request-draft",
				"var(--color-git-draft)",
				[["img", "CI: all checks passed", "var(--color-git-added)", undefined]],
			],
			["#56 · Merged", "lucide-git-merge", "var(--color-git-merged)", []],
			["#56 · Closed", "lucide-git-pull-request-closed", "var(--color-git-closed)", []],
			[
				"#56 · Merge conflicts",
				"lucide-git-merge-conflict",
				"var(--color-git-conflicting)",
				[["BUTTON", "CI: all checks passed", "var(--color-git-added)", undefined]],
			],
			[
				"#56 · Approved",
				"lucide-circle-check",
				"var(--color-git-opened)",
				[["BUTTON", "CI: all checks passed", "var(--color-git-added)", undefined]],
			],
			[
				"#56 · Changes requested",
				"lucide-circle-x",
				"var(--color-git-closed)",
				[["BUTTON", "CI: all checks passed", "var(--color-git-added)", undefined]],
			],
		]);
	});

	type CheckRun = NonNullable<PrStatusWithCheckRuns["checkRuns"]>["runs"][number];

	function runs(bucket: CheckRun["bucket"], count: number): CheckRun[]
	{
		return Array.from(
			{
				length: count,
			},
			(_, index) => (
			{
				name: `${bucket}-${index}`,
				bucket,
				url: `https://example.com/${bucket}/${index}`,
			}),
		);
	}

	/** Opens the checks popover and reads its lines under the header, a link as `[text, href]`. */
	async function openChecks(pr: PrStatusWithCheckRuns, ghStatus?: GhStatus)
	{
		const view = renderWithPr(pr, GREET_FILE, ghStatus);
		fireEvent.click(view.container.querySelector('[aria-label^="CI:"]')!);
		const popup = await screen.findByRole(
			"dialog",
			{
				name: "Checks",
			},
		);
		const [, ...body] = popup.firstElementChild!.children;
		const lines = body
			.flatMap((part) => (part.matches(".flex-col") ? [...part.children] : [part]))
			.map((line) =>
			{
				const link = line.querySelector("a");
				return link === null ? line.textContent : [line.textContent, link.getAttribute("href")];
			});
		return {
			view,
			popup,
			lines,
		};
	}

	it("lists the checks in a popover", async () =>
	{
		const {checks: _checks, ...unchecked} = DRAFT_56;
		const withRuns = (list: CheckRun[], truncated = false): PrStatusWithCheckRuns => (
		{
			...DRAFT_56,
			checkRuns:
			{
				truncated,
				runs: list,
			},
		});
		const bodies: unknown[] = [];
		for (const pr of [
			withRuns([...runs("pending", 1), ...runs("pass", 2), ...runs("skipping", 1)]),
			withRuns([...runs("fail", 5), ...runs("pending", 2), ...runs("pass", 10)]),
			withRuns([
				{
					name: "status",
					bucket: "fail",
					// oxlint-disable-next-line no-script-url -- a status context's link is free text
					url: "javascript:alert(1)",
				},
				{
					name: "linkless",
					bucket: "fail",
				},
				{
					name: "malformed",
					bucket: "fail",
					url: "https://[",
				},
			]),
			withRuns([]),
			withRuns(runs("cancel", 2)),
			withRuns(runs("pass", 2), true),
			{
				...DRAFT_56,
				checks:
				{
					passed: 1,
					failed: 2,
					pending: 0,
				},
				// Counts a cancelled check as failing, so the popover never reads it.
				failingChecks: ["cancelled check"],
			},
			unchecked,
		])
		{
			const {view, lines} = await openChecks(pr);
			bodies.push(lines);
			view.unmount();
		}

		expect(bodies).toStrictEqual([
			["In progress1", "Passed2", "Skipped1"],
			[
				["Failed fail-0", "https://example.com/fail/0"],
				["Failed fail-1", "https://example.com/fail/1"],
				["Failed fail-2", "https://example.com/fail/2"],
				["2 more", `${URL_56}/checks`],
				"2 in progress, 10 passed",
			],
			["Failed status", "Failed linkless", ["Failed malformed", "https://["]],
			["No checks reported yet."],
			["Checks cancelled."],
			["Passed2", "Some checks aren’t shown. Open on GitHub for the full list."],
			["Failed2", "Passed1"],
			["CI checks unavailable."],
		]);
	});

	it("says why the checks are unavailable, and asks gh again on open while it is missing or signed out", async () =>
	{
		const {checks: _checks, ...unchecked} = DRAFT_56;
		const fetchMock = vi.fn<typeof fetch>(async () =>
			Promise.resolve(
				Response.json(
					detailWith(
						{
							...unchecked,
							checkRunsPending: true,
						},
						"ok",
					),
				),
			),
		);
		vi.stubGlobal("fetch", fetchMock);
		const opened: unknown[] = [];
		for (const ghStatus of ["missing", "auth", "ok", undefined] as const)
		{
			fetchMock.mockClear();
			const {view, popup, lines} = await openChecks(unchecked, ghStatus);
			const requests = () =>
				fetchMock.mock.calls.map(([input]) => input).filter((input) => String(input).includes("refreshGh"));
			const asked = requests();
			if (asked.length > 0)
			{
				// The answer finds gh working and the checks asked for, so the reason gives way to the loading row.
				await waitFor(() =>
				{
					expect(popup.querySelector("[data-spinner]")).not.toBeNull();
				});
			}
			opened.push([
				lines,
				asked,
				[...popup.firstElementChild!.children]
					.slice(1)
					.map(({className, textContent}) => [className, textContent]),
			]);
			view.unmount();
		}

		const request = `/api/sessions/${SESSION}?refreshGh=1`;
		const loading = ["flex min-h-control items-center gap-sm px-2.5", ""];
		const unknown = ["max-w-56 px-2.5 py-0.75 text-footnote text-secondary", "CI checks unavailable."];
		expect(opened).toStrictEqual([
			[
				[
					[
						"CI checks unavailableGitHub CLI (gh) isn’t installed on this computer. Get it at cli.github.com.",
						"https://cli.github.com",
					],
				],
				[request],
				[loading],
			],
			[["CI checks unavailableRun gh auth login to authenticate."], [request], [loading]],
			[["CI checks unavailable."], [], [unknown]],
			[["CI checks unavailable."], [], [unknown]],
		]);
	});

	it("opens the PR's checks page from the popover, which takes focus, and a check's link from its right-click menu", async () =>
	{
		const open = vi.fn<typeof window.open>(() => null);
		vi.stubGlobal("open", open);
		const githubCheck = "https://github.com/o/r/actions/runs/1";
		const {view, popup} = await openChecks(
			{
				...DRAFT_56,
				checkRuns:
				{
					truncated: false,
					runs: [
						{
							name: "on GitHub",
							bucket: "fail",
							url: githubCheck,
						},
						{
							name: "linkless",
							bucket: "fail",
						},
						...runs("fail", 2),
					],
				},
			},
		);
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(popup);
		});
		fireEvent.click(
			within(popup).getByRole(
				"button",
				{
					name: "Open checks on GitHub",
				},
			),
		);

		const linklessPrevented = !fireEvent.contextMenu(within(popup).getByText("linkless"));
		const menuFromLinkless = screen.queryByRole("menu");
		const menus: string[][] = [];
		/** Picks a row once the menu has taken focus, and waits for it to close, as a person would. */
		const pick = async (name: string) =>
		{
			await waitFor(() =>
			{
				expect(screen.getByRole("menu").contains(document.activeElement)).toBe(true);
			});
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name,
					},
				),
			);
			await waitFor(() =>
			{
				expect(screen.queryByRole("menu")).toBe(null);
			});
		};
		menus.push(openChipMenu(within(popup).getByText("on GitHub")));
		const insidePrevented = !fireEvent.contextMenu(screen.getAllByRole("menuitem")[0]!);
		await pick("Open on GitHub");
		menus.push(openChipMenu(within(popup).getByText("fail-0")));
		await pick("Open link");
		menus.push(openChipMenu(within(popup).getByText("1 more")));
		await pick("Open on GitHub");
		clipboard.write.mockResolvedValueOnce(true);
		openChipMenu(within(popup).getByText("fail-0"));
		await pick("Copy link");
		const toast = await screen.findByText("Link copied to clipboard.");
		const popoverStaysOpen = popup.isConnected && popup.hasAttribute("data-open");
		view.unmount();

		const counted = await openChecks(DRAFT_56);
		const countPrevented = !fireEvent.contextMenu(within(counted.popup).getByText("Passed"));

		expect(
			{
				opened: open.mock.calls,
				linklessPrevented,
				menuFromLinkless,
				menus,
				insidePrevented,
				copied: clipboard.write.mock.calls.at(-1),
				toast: toast.textContent,
				popoverStaysOpen,
				countPrevented,
				menuFromCount: screen.queryByRole("menu"),
			},
		).toStrictEqual(
			{
				opened: [
					[`${URL_56}/checks`, "_blank", "noopener"],
					[githubCheck, "_blank", "noopener"],
					["https://example.com/fail/0", "_blank", "noopener"],
					[`${URL_56}/checks`, "_blank", "noopener"],
				],
				linklessPrevented: false,
				menuFromLinkless: null,
				menus: [
					["Copy link", "Open on GitHub"],
					["Copy link", "Open link"],
					["Copy link", "Open on GitHub"],
				],
				insidePrevented: true,
				copied: ["https://example.com/fail/0"],
				toast: "Link copied to clipboard.",
				popoverStaysOpen: true,
				countPrevented: false,
				menuFromCount: null,
			},
		);
	});

	it("draws each CI status with upstream's glyph", () =>
	{
		const glyphs = (["passed", "failed", "pending", "skipped", "unavailable"] as const).map((status) =>
		{
			const view = render(<CiGlyph status={status} />);
			const glyph = view.container.firstElementChild;
			const pulse = glyph?.getAttribute("data-cds") === "Pulse" ? (glyph as HTMLElement) : null;
			const icon = glyph?.querySelector("svg");
			const result =
			{
				status,
				box: pulse === null ? glyph?.className : null,
				icon: icon?.getAttribute("class"),
				background: pulse?.style.background,
				ring: pulse?.style.boxShadow,
				blinks: pulse?.classList.contains("df-tab-dot-running"),
				pulses: pulse?.classList.contains("motion-safe:animate-pulse"),
			};
			view.unmount();
			return result;
		});

		const groundRing = "0 0 0 0.5px var(--cds-ground, var(--cds-page-bg))";
		const hollow =
		{
			box: null,
			icon: undefined,
			background: "",
			ring: `inset 0 0 0 1px var(--upstream-alpha-5), ${groundRing}`,
			blinks: false,
			pulses: false,
		};
		expect(glyphs).toStrictEqual([
			{
				status: "passed",
				box: null,
				icon: undefined,
				background: "var(--color-git-added)",
				ring: groundRing,
				blinks: false,
				pulses: false,
			},
			{
				status: "failed",
				box: "flex size-[calc(0.375rem*var(--cds-rem-scale,1))] shrink-0 items-center justify-center",
				icon: "lucide lucide-x me-0.5 shrink-0 text-git-removed",
				background: undefined,
				ring: undefined,
				blinks: undefined,
				pulses: undefined,
			},
			{
				status: "pending",
				box: null,
				icon: undefined,
				background: "var(--cds-text-secondary)",
				ring: groundRing,
				blinks: true,
				pulses: false,
			},
			{
				status: "skipped",
				...hollow,
			},
			{
				status: "unavailable",
				...hollow,
			},
		]);
	});

	it("renders no chip without an http(s) PR url", () =>
	{
		const {url: _url, ...urlless} = DRAFT_56;
		const views = [
			urlless,
			{
				...DRAFT_56,
				url: "ftp://example.com/56",
			},
			undefined,
		].map((pr) =>
		{
			const view = renderWithPr(pr);
			const room = view.container.querySelector("[data-chip-room]");
			view.unmount();
			return room;
		});

		expect(views).toStrictEqual([null, null, null]);
	});

	// Upstream `vr`/`Og`: Open on GitHub │ Copy link at the pointer; the trigger is marked while the menu is open.
	it("opens Open on GitHub and Copy link from a right-click on the link only", async () =>
	{
		const open = vi.fn<typeof window.open>(() => null);
		vi.stubGlobal("open", open);
		renderWithPr(DRAFT_56);
		const link = chipLink();
		const ciPrevented = !fireEvent.contextMenu(
			screen.getByRole(
				"button",
				{
					name: "CI: all checks passed",
				},
			),
		);
		const menuFromCi = screen.queryByRole("menu");
		const rows = openChipMenu(link);
		const marked = link.closest("[data-popup-open]") !== null;
		const insidePrevented = !fireEvent.contextMenu(screen.getAllByRole("menuitem")[0]!);
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Open on GitHub",
				},
			),
		);
		const opened = open.mock.calls;

		clipboard.write.mockResolvedValueOnce(true);
		openChipMenu(link);
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Copy link",
				},
			),
		);
		const toast = await screen.findByText("Link copied to clipboard.");

		expect(
			{
				ciPrevented,
				menuFromCi,
				rows,
				marked,
				insidePrevented,
				opened,
				copied: clipboard.write.mock.calls.at(-1),
				toast: toast.textContent,
			},
		).toStrictEqual(
			{
				ciPrevented: false,
				menuFromCi: null,
				rows: ["Open on GitHub", "─", "Copy link"],
				marked: true,
				insidePrevented: true,
				opened: [[URL_56, "_blank", "noopener"]],
				copied: [URL_56],
				toast: "Link copied to clipboard.",
			},
		);
	});

	it("stays silent when copying the link fails", async () =>
	{
		renderWithPr(DRAFT_56);
		clipboard.write.mockResolvedValueOnce(false);
		openChipMenu(chipLink());
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Copy link",
				},
			),
		);
		await act(async () =>
		{
			await Promise.resolve();
		});

		expect(screen.queryByText("Link copied to clipboard.")).toBe(null);
	});

	// The gap-y-12 / flex-wrap / overflow-y-clip trick: `none` collapses the room, focus or a popup reopens it.
	it("collapses the room to w-0 in the none state, reopened by focus-visible or an open popup", async () =>
	{
		// No free room in the row and the scope label below its 8rem floor: the fit lands on none.
		vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement)
		{
			return this.querySelector(":scope > * > [data-chip-room]") === null ? 0 : 200;
		});
		vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement)
		{
			if (this.querySelector(":scope > [data-chip-room]") !== null) return 200;
			return this.hasAttribute("data-diff-scope-label") ? 100 : 0;
		});
		const view = renderWithPr(DRAFT_56);
		const room = () => view.container.querySelector("[data-chip-room]");
		await waitFor(() =>
		{
			expect(room()?.getAttribute("data-chip-room")).toBe("none");
		});

		expect(room()?.className.split(" ")).toEqual(
			expect.arrayContaining([
				"w-0",
				"flex-wrap",
				"gap-y-12",
				"overflow-y-clip",
				"has-[:focus-visible]:w-auto",
				"has-[:focus-visible]:overflow-y-visible",
				"has-[[data-popup-open]]:w-auto",
			]),
		);
	});
});
