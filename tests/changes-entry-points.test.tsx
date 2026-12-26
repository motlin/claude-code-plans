// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {BranchStrip} from "../src/components/branch-strip";
import {ChangesPaneView} from "../src/components/changes/changes-pane";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {STORAGE_KEYS} from "../src/components/settings-context";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToastProvider} from "../src/components/toast";
import {TurnChangesCard} from "../src/components/turn-changes-card";
import {WorkingCopyReviewBanner} from "../src/components/working-copy-review-banner";
import type {SessionDiffResponse} from "../src/lib/api/session-diff";
import {loadChangesReview, openReviewInChanges} from "../src/lib/changes-review";
import {CHANGES_SCOPE_REQUEST_EVENT} from "../src/lib/changes-scope-request";
import {loadChangesScope, saveChangesScope} from "../src/lib/pane-layout";
import type {ReviewFinding} from "../src/lib/review-diff";
import
{
	clearReviewFindingCursor,
	currentReviewFinding,
	setCurrentReviewFinding,
} from "../src/lib/review-finding-cursor";
import {installLocalStorage} from "./fake-storage";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

const reviewOffers = vi.hoisted(() => (
{
	listener: null as ((sessionId: string) => void) | null,
}));

vi.mock("../src/lib/hmr-persist", () => (
{
	hmrPersist: <T,>(_key: string, initialize: () => T): T => initialize(),
}));
vi.mock("../src/hooks/use-claude-events", () => (
{
	useClaudeEvents: () => (
	{
		failedTools: new Map(),
	}),
	useSubscribeReviewOffers: () => (listener: (sessionId: string) => void) =>
	{
		reviewOffers.listener = listener;
		return () =>
		{
			reviewOffers.listener = null;
		};
	},
}));
vi.mock("../src/lib/api/reviews", async (importOriginal) => (
{
	...(await importOriginal<typeof import("../src/lib/api/reviews")>()),
	createWorkingCopyReview: vi.fn<typeof import("../src/lib/api/reviews").createWorkingCopyReview>(async () =>
		Promise.resolve("review-1"),
	),
	runWorkingCopyReview: vi.fn<typeof import("../src/lib/api/reviews").runWorkingCopyReview>(async () =>
		Promise.resolve(
			{
				processId: "process-1",
				completion: Promise.resolve(""),
			},
		),
	),
	cancelWorkingCopyReview: vi.fn<typeof import("../src/lib/api/reviews").cancelWorkingCopyReview>(async () =>
		Promise.resolve(true),
	),
}));

class FakeObserver
{
	constructor(private readonly callback?: ResizeObserverCallback)
	{
	}
	observe(target: Element)
	{
		this.callback?.(
			[
				{
					target,
					contentRect:
					{
						width: 800,
					},
				} as unknown as ResizeObserverEntry,
			],
			this,
		);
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

class SilentObserver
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

let scopeRequests: unknown[] = [];
const recordScopeRequest = (event: Event) => scopeRequests.push((event as CustomEvent).detail);
let unregisterChanges: () => void = () =>
{
};

beforeEach(() =>
{
	installLocalStorage();
	sessionStorage.clear();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.stubGlobal("IntersectionObserver", FakeObserver);
	vi.stubGlobal("requestAnimationFrame", () => 0);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
		DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width: 1200,
				height: 800,
			},
		),
	);
	scopeRequests = [];
	window.addEventListener(CHANGES_SCOPE_REQUEST_EVENT, recordScopeRequest);
	unregisterChanges = registerPane(
		"changes",
		{
			title: "Changes",
			render: () => <div data-testid="changes-pane">Changes pane</div>,
		},
	);
});

afterEach(() =>
{
	cleanup();
	unregisterChanges();
	window.removeEventListener(CHANGES_SCOPE_REQUEST_EVENT, recordScopeRequest);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function inHost(sessionId: string, children: React.ReactNode)
{
	return render(
		<SettingsProvider>
			<ToastProvider>
				<TileHost
					sessionId={sessionId}
					onExpandWithoutPane={() =>
					{
					}}
				>
					{children}
				</TileHost>
			</ToastProvider>
		</SettingsProvider>,
	);
}

describe("Changes entry points", () =>
{
	it("opens Changes on the branch scope from the branch strip's +N −M", () =>
	{
		saveChangesScope("strip-session", "changes", "uncommitted");
		inHost(
			"strip-session",
			<BranchStrip
				sessionId="strip-session"
				session={
				{
					projectName: "demo",
					projectPath: "/work/demo",
					cwd: "/work/demo",
					gitBranch: "feature/x",
				}}
				statusline={
				{
					cost:
					{
						total_lines_added: 12,
						total_lines_removed: 3,
					},
				}}
			/>,
		);
		const before = screen.queryByTestId("changes-pane");
		act(() =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "12 additions, 3 deletions",
					},
				),
			);
		});

		expect(
			{
				before,
				opened: screen.queryByTestId("changes-pane")?.textContent,
				scope: loadChangesScope("strip-session", "changes"),
				scopeRequests,
			},
		).toStrictEqual(
			{
				before: null,
				opened: "Changes pane",
				scope: "branch",
				scopeRequests: [
					{
						sessionId: "strip-session",
						scope: "branch",
					},
				],
			},
		);
	});

	it("opens Changes on the turn scope from a single-file turn card row", () =>
	{
		inHost(
			"turn-session",
			<TurnChangesCard
				undoable
				sessionId="turn-session"
				changes={
				{
					turnUuid: "u-7",
					anchorLineIndex: 0,
					added: 1,
					removed: 0,
					files: [
						{
							path: "/repo/a.ts",
							added: 1,
							removed: 0,
							created: false,
						},
					],
					soleVisibleEditToolRow: false,
				}}
			/>,
		);
		act(() =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: /^a\.ts/,
					},
				),
			);
		});

		expect(
			{
				opened: screen.queryByTestId("changes-pane")?.textContent,
				scope: loadChangesScope("turn-session", "changes"),
				scopeRequests,
			},
		).toStrictEqual(
			{
				opened: "Changes pane",
				scope: "turn:u-7",
				scopeRequests: [
					{
						sessionId: "turn-session",
						scope: "turn:u-7",
					},
				],
			},
		);
	});

	it("points the review banner's View findings at the session's Changes pane on the Uncommitted scope", async () =>
	{
		localStorage.setItem(STORAGE_KEYS.offerWorkingCopyReview, "true");
		render(
			<SettingsProvider>
				<WorkingCopyReviewBanner
					capability={
					{
						enabled: true,
						config:
						{
							offerMode: "offer",
						},
						installed: true,
						available: true,
						unavailabilityReason: null,
					}}
				/>
			</SettingsProvider>,
		);
		act(() =>
		{
			reviewOffers.listener?.("banner-session");
		});
		act(() =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Review",
					},
				),
			);
		});
		const link = await screen.findByRole(
			"link",
			{
				name: "View findings",
			},
		);
		act(() =>
		{
			link.addEventListener("click", (event) =>
			{
				event.preventDefault();
			});
			fireEvent.click(link);
		});

		expect(
			{
				href: link.getAttribute("href"),
				scope: loadChangesScope("banner-session", "changes"),
				review: loadChangesReview("banner-session"),
				scopeRequests,
			},
		).toStrictEqual(
			{
				href: "/session/banner-session?pane=changes",
				scope: "uncommitted",
				review: "review-1",
				scopeRequests: [
					{
						sessionId: "banner-session",
						scope: "uncommitted",
					},
				],
			},
		);
	});

	it("turns the /review/$reviewId deep link into the session with the Changes pane open", () =>
	{
		const target = openReviewInChanges("deep-session", "review-9");

		expect(
			{
				target,
				scope: loadChangesScope("deep-session", "changes"),
				review: loadChangesReview("deep-session"),
			},
		).toStrictEqual(
			{
				target:
				{
					to: "/session/$id",
					params:
					{
						id: "deep-session",
					},
					search:
					{
						pane: "changes",
					},
				},
				scope: "uncommitted",
				review: "review-9",
			},
		);
	});
});

const PATCH = `diff --git a/src/greet.ts b/src/greet.ts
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

const DIFF: SessionDiffResponse =
{
	scope: "uncommitted",
	source: "git",
	root: "/repo",
	stats:
	{
		files: 1,
		additions: 2,
		deletions: 1,
	},
	files: [
		{
			path: "src/greet.ts",
			status: "modified",
			additions: 2,
			deletions: 1,
			binary: false,
			patchLineCount: 10,
			patch: PATCH,
		},
	],
};

const FINDING: ReviewFinding =
{
	id: "f-1",
	file: "src/greet.ts",
	side: "new",
	line: 2,
	severity: "medium",
	title: "Greeting is hard-coded",
	body: "Move it to a constant.",
	resolved: false,
};

describe("Changes pane review findings", () =>
{
	it("renders unresolved findings inline on their diff line with Fix this one and Dismiss finding", () =>
	{
		vi.stubGlobal("ResizeObserver", SilentObserver);
		const onFix = vi.fn<(finding: ReviewFinding) => void>();
		const onDismiss = vi.fn<(finding: ReviewFinding) => void>();
		const {container} = render(
			<SettingsProvider>
				<ToastProvider>
					<ChangesPaneView
						diff={DIFF}
						scopes={undefined}
						controls={null}
						onRefresh={() =>
						{
						}}
						scope="uncommitted"
						findings={[
							FINDING,
							{
								...FINDING,
								id: "f-2",
								title: "Already handled",
								resolved: true,
							},
						]}
						onFixFinding={onFix}
						onDismissFinding={onDismiss}
					/>
				</ToastProvider>
			</SettingsProvider>,
		);
		const slot = container.querySelector('[slot="annotation-additions-2"]');
		expect(slot).not.toBeNull();
		const card = within(slot as HTMLElement);
		fireEvent.click(
			card.getByRole(
				"button",
				{
					name: "Fix this one",
				},
			),
		);
		fireEvent.click(
			card.getByRole(
				"button",
				{
					name: "Dismiss finding",
				},
			),
		);

		expect(
			{
				titles: [...container.querySelectorAll("[data-finding-title]")].map((el) => el.textContent),
				fixed: onFix.mock.calls,
				dismissed: onDismiss.mock.calls,
			},
		).toStrictEqual(
			{
				titles: ["Greeting is hard-coded"],
				fixed: [[FINDING]],
				dismissed: [[FINDING]],
			},
		);
	});

	it("rings the current finding and steps each card to the next one, wrapping (upstream c44d00c7f as)", () =>
	{
		vi.stubGlobal("ResizeObserver", SilentObserver);
		const session = "finding-ring-session";
		const second: ReviewFinding =
		{
			...FINDING,
			id: "f-2",
			line: 3,
			title: "Second finding",
		};
		function renderFindings(findings: readonly ReviewFinding[])
		{
			return render(
				<SettingsProvider>
					<ToastProvider>
						<ChangesPaneView
							diff={DIFF}
							scopes={undefined}
							controls={null}
							onRefresh={() =>
							{
							}}
							scope="uncommitted"
							sessionId={session}
							findings={findings}
						/>
					</ToastProvider>
				</SettingsProvider>,
			);
		}
		setCurrentReviewFinding(session, "f-1");
		const {container, unmount} = renderFindings([FINDING, second]);
		const cards = () =>
			[...container.querySelectorAll("[data-review-finding]")].map((card) => (
			{
				id: card.getAttribute("data-review-finding"),
				current: card.getAttribute("aria-current"),
				ring: card.querySelector("[data-finding-card]")?.className.includes("ring-upstream-accent"),
				next:
					card.querySelector('button[aria-label^="Next finding after"]')?.getAttribute("aria-label") ?? null,
			}));
		const before = cards();
		const nextFinding = screen.getByRole(
			"button",
			{
				name: "Next finding after the one on line 2",
			},
		);
		const nextAnatomy = cdsButtonAnatomy(nextFinding);
		fireEvent.click(nextFinding);
		const stepped = currentReviewFinding(session);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Next finding after the one on line 3",
				},
			),
		);
		const wrapped = currentReviewFinding(session);
		unmount();
		const single = renderFindings([FINDING]).container.querySelector('button[aria-label^="Next finding after"]');
		clearReviewFindingCursor(session);

		expect(
			{
				before,
				nextAnatomy,
				stepped,
				wrapped,
				single,
			},
		).toStrictEqual(
			{
				before: [
					{
						id: "f-1",
						current: "true",
						ring: true,
						next: "Next finding after the one on line 2",
					},
					{
						id: "f-2",
						current: null,
						ring: false,
						next: "Next finding after the one on line 3",
					},
				],
				nextAnatomy: restingCdsButton("ghost", "", "xs", undefined, true),
				stepped: "f-2",
				wrapped: "f-1",
				single: null,
			},
		);
	});
});
