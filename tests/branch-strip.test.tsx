// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, type RenderResult, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {BranchStrip} from "../src/components/branch-strip";
import {type BranchStripSession, branchStripVisible, middleTruncate} from "../src/components/branch-strip-model";
import type {BranchStripTerminal} from "../src/components/github-cli-status";
import {ToastProvider} from "../src/components/toast";
import {sessionDetailQueryOptions, sessionOpenInQueryOptions} from "../src/lib/api/sessions";
import {installFrameQueue, stubReducedMotion} from "./helpers/frame-queue";

let stripWidth = 800;

/** Reports `stripWidth` as the strip container's width as soon as it is observed. */
class WidthObserver
{
	constructor(private readonly callback: ResizeObserverCallback)
	{
	}
	observe(target: Element)
	{
		this.callback(
			[
				{
					target,
					contentRect:
					{
						width: stripWidth,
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

const SESSION: BranchStripSession =
{
	projectName: "claude-code-plans",
	projectPath: "/work/claude-code-plans",
	cwd: "/work/claude-code-plans",
	gitBranch: "feature/branch-strip",
};

const EXAMPLE_PR =
{
	number: 100,
	url: "https://github.com/alice/example-repo/pull/100",
	repository: "alice/example-repo",
};

const STATUSLINE =
{
	cost:
	{
		total_lines_added: 3093,
		total_lines_removed: 1,
	},
};

function renderStrip(
	session: BranchStripSession = SESSION,
	sessionId = "session-1",
	statusline: Record<string, unknown> | null = STATUSLINE,
	terminal?: BranchStripTerminal,
): RenderResult &
{
	queryClient: QueryClient;
	setTerminal: (next: BranchStripTerminal) => void;
	setStatusline: (next: Record<string, unknown>) => void;
}
{
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
					staleTime: Infinity,
					gcTime: Infinity,
					refetchOnMount: false,
				},
			},
		},
	);
	queryClient.setQueryData(
		sessionOpenInQueryOptions(sessionId).queryKey,
		{
			cwd: session.cwd,
			bridgeSessionId: null,
			remoteControl: null,
			remoteHistory: null,
			githubUrl: null,
		},
	);
	const tree = (line: Record<string, unknown> | null, pane = terminal) => (
		<QueryClientProvider client={queryClient}>
			<ToastProvider>
				<BranchStrip sessionId={sessionId} session={session} statusline={line} terminal={pane} />
			</ToastProvider>
		</QueryClientProvider>
	);
	const view = render(tree(statusline));
	return {
		...view,
		queryClient,
		setTerminal: (next) =>
		{
			view.rerender(tree(statusline, next));
		},
		setStatusline: (next) =>
		{
			view.rerender(tree(next));
		},
	};
}

function strip(view: RenderResult): Element | null
{
	return view.container.querySelector("[data-branch-strip]");
}

beforeEach(() =>
{
	stripWidth = 800;
	globalThis.ResizeObserver = WidthObserver;
	sessionStorage.clear();
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("BranchStrip", () =>
{
	it.each([
		{
			...SESSION,
			pr: EXAMPLE_PR,
		},
		{
			...SESSION,
			prStatus:
			{
				number: 100,
				state: "open" as const,
			},
		},
	])("exposes PR controls as a named native navigation landmark: %j", (session) =>
	{
		const view = renderStrip(session);
		const landmark = view.getByRole(
			"navigation",
			{
				name: "Repository and pull request controls",
			},
		);
		expect(
			{
				tag: landmark.tagName,
				label: landmark.getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				tag: "NAV",
				label: "Repository and pull request controls",
			},
		);
	});

	it("keeps ordinary branch controls in an unlabeled div without a navigation landmark", () =>
	{
		const view = renderStrip();
		expect(
			{
				navigation: view.queryAllByRole("navigation"),
				tag: strip(view)?.tagName,
				label: strip(view)?.getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				navigation: [],
				tag: "DIV",
				label: null,
			},
		);
	});

	it("shows the statusline line counts with an sr-only description", () =>
	{
		const view = renderStrip();
		const button = view.getByRole(
			"button",
			{
				name: "3,093 additions, 1 deletion",
			},
		);
		expect(
			{
				visible: button.querySelector("[aria-hidden]")?.textContent,
				sr: button.querySelector(".sr-only")?.textContent,
			},
		).toStrictEqual(
			{
				visible: "+3093−1",
				sr: "3,093 additions, 1 deletion",
			},
		);
	});

	it("renders the counts as upstream's animated env-bar stat inside a View changes button", () =>
	{
		const view = renderStrip();
		const button = view.getByRole(
			"button",
			{
				name: "3,093 additions, 1 deletion",
			},
		);
		expect(
			{
				dir: button.getAttribute("dir"),
				title: button.getAttribute("title"),
				stat: button.innerHTML,
			},
		).toStrictEqual(
			{
				dir: "ltr",
				title: "View changes",
				stat: '<span dir="ltr" class="tabular-nums [font-feature-settings:\'case\'] contents text-body-medium"><span class="sr-only">3,093 additions, 1 deletion</span><span aria-hidden="true" class="contents"><span class="text-git-added">+3093</span><span class="text-git-removed">−1</span></span></span>',
			},
		);
	});

	it("eases the visible counts to a new statusline total while the sr line reads the total at once", () =>
	{
		const frames = installFrameQueue();
		stubReducedMotion(false);
		const view = renderStrip(
			SESSION,
			"session-1",
			{
				cost:
				{
					total_lines_added: 10,
					total_lines_removed: 1,
				},
			},
		);
		act(() =>
		{
			view.setStatusline(
				{
					cost:
					{
						total_lines_added: 110,
						total_lines_removed: 1,
					},
				},
			);
		});
		const read = () =>
		{
			const button = view.getByRole(
				"button",
				{
					name: /additions?/,
				},
			);
			return {
				visible: button.querySelector("[aria-hidden]")?.textContent,
				sr: button.querySelector(".sr-only")?.textContent,
			};
		};
		const seen = [read()];
		for (const ts of [200, 400])
		{
			act(() =>
			{
				frames.frame(ts);
			});
			seen.push(read());
		}
		expect(
			{
				seen,
				pending: frames.pending(),
			},
		).toStrictEqual(
			{
				seen: [
					{
						visible: "+10−1",
						sr: "110 additions, 1 deletion",
					},
					{
						visible: "+98−1",
						sr: "110 additions, 1 deletion",
					},
					{
						visible: "+110−1",
						sr: "110 additions, 1 deletion",
					},
				],
				pending: [],
			},
		);
	});

	it("shows the project and the full branch name", () =>
	{
		const view = renderStrip();
		expect(
			{
				project: view.getByRole(
					"button",
					{
						name: "claude-code-plans",
					},
				).textContent,
				branch: view.container.querySelector("[data-branch-name]")?.getAttribute("title"),
			},
		).toStrictEqual(
			{
				project: "claude-code-plans",
				branch: "feature/branch-strip",
			},
		);
	});

	it("stays dismissed for that session only", () =>
	{
		const first = renderStrip();
		fireEvent.click(
			first.getByRole(
				"button",
				{
					name: "Dismiss",
				},
			),
		);
		expect(strip(first)).toBeNull();
		cleanup();

		expect(strip(renderStrip())).toBeNull();
		cleanup();

		expect(strip(renderStrip(SESSION, "session-2"))).not.toBeNull();
	});

	it("hides at a container width of 320px or less", () =>
	{
		stripWidth = 320;
		expect(strip(renderStrip())).toBeNull();
		cleanup();

		stripWidth = 321;
		expect(strip(renderStrip())).not.toBeNull();
	});

	it("renders nothing without a branch or line counts", () =>
	{
		const view = renderStrip(
			{
				...SESSION,
				gitBranch: null,
			},
			"session-1",
			null,
		);
		expect(strip(view)).toBeNull();
	});

	it.each([
		{
			state: "open" as const,
			label: "Open",
			icon: "lucide-git-pull-request",
			color: "var(--color-git-opened)",
		},
		{
			state: "draft" as const,
			label: "Draft",
			icon: "lucide-git-pull-request-draft",
			color: "var(--color-git-draft)",
		},
		{
			state: "merged" as const,
			label: "Merged",
			icon: "lucide-git-merge",
			color: "var(--color-git-merged)",
		},
		{
			state: "closed" as const,
			label: "Closed",
			icon: "lucide-git-pull-request-closed",
			color: "var(--color-git-closed)",
		},
		{
			state: "open" as const,
			conflicting: true,
			label: "Merge conflicts",
			icon: "lucide-git-merge-conflict",
			color: "var(--color-git-conflicting)",
		},
		{
			state: "open" as const,
			review: "APPROVED" as const,
			label: "Approved",
			icon: "lucide-circle-check",
			color: "var(--color-git-opened)",
		},
		{
			state: "open" as const,
			review: "CHANGES_REQUESTED" as const,
			conflicting: true,
			label: "Changes requested",
			icon: "lucide-circle-x",
			color: "var(--color-git-closed)",
		},
	])(
		"shows the known $label PR without misrepresenting session branch or edit totals",
		({label, icon, color, ...status}) =>
		{
			const view = renderStrip(
				{
					...SESSION,
					gitBranch: "main",
					pr: EXAMPLE_PR,
					prStatus:
					{
						number: EXAMPLE_PR.number,
						url: EXAMPLE_PR.url,
						...status,
					},
				},
				"session-alice",
				STATUSLINE,
			);
			const link = view.getByRole(
				"link",
				{
					name: "#100",
				},
			);
			expect(
				{
					href: link.getAttribute("href"),
					repo: view
						.getByRole(
							"button",
							{
								name: "Repository alice/example-repo",
							},
						)
						.getAttribute("title"),
					state: view.getByText(label).textContent,
					stateColor: view.getByText(label).style.color,
					icon: [...(strip(view)?.querySelector("svg")?.classList ?? [])].includes(icon),
					branch: view.container.querySelector("[data-branch-name]"),
					changes: view.queryByRole(
						"button",
						{
							name: "3,093 additions, 1 deletion",
						},
					),
				},
			).toStrictEqual(
				{
					href: EXAMPLE_PR.url,
					repo: EXAMPLE_PR.repository,
					state: label,
					stateColor: color,
					icon: true,
					branch: null,
					changes: null,
				},
			);
		},
	);

	it.each([
		undefined,
		{
			number: 200,
			state: "merged" as const,
			url: EXAMPLE_PR.url,
		},
		{
			number: 100,
			state: "merged" as const,
			url: "https://github.com/bob/other-repo/pull/100",
		},
		{
			number: 100,
			state: "merged" as const,
		},
	])("does not apply unproven status to the linked PR: %j", (prStatus) =>
	{
		const view = renderStrip(
			{
				...SESSION,
				pr: EXAMPLE_PR,
				...(prStatus === undefined
					? {}
					:
						{
							prStatus,
						}),
			},
		);
		expect(
			{
				href: view
					.getByRole(
						"link",
						{
							name: "#100",
						},
					)
					.getAttribute("href"),
				state: view.getByText("Status unknown").textContent,
			},
		).toStrictEqual(
			{
				href: EXAMPLE_PR.url,
				state: "Status unknown",
			},
		);
	});

	it("shows a status-only PR without fabricating a link or repository", () =>
	{
		const view = renderStrip(
			{
				...SESSION,
				prStatus:
				{
					number: 100,
					state: "merged",
				},
			},
			"session-alice",
			STATUSLINE,
		);
		expect(
			{
				number: view.getByText("#100").textContent,
				state: view.getByText("Merged").textContent,
				links: view.queryAllByRole("link"),
				project: view.queryByRole(
					"button",
					{
						name: SESSION.projectName,
					},
				),
				branch: view.container.querySelector("[data-branch-name]"),
			},
		).toStrictEqual(
			{
				number: "#100",
				state: "Merged",
				links: [],
				project: null,
				branch: null,
			},
		);
	});

	it("shows why gh can't report PRs, and checks gh again when that popover opens", async () =>
	{
		const fetchMock = vi.fn<typeof fetch>(async () => Promise.resolve(Response.json(null)));
		vi.stubGlobal("fetch", fetchMock);
		const names = (fields: Partial<BranchStripSession>) =>
		{
			const view = renderStrip(
				{
					...SESSION,
					githubRemote: true,
					...fields,
				},
			);
			const found = view.queryAllByRole(
				"button",
				{
					name: /GitHub CLI/,
				},
			);
			cleanup();
			return found.map((button) => button.textContent);
		};
		const nextFrame = async () =>
			act(async () =>
			{
				await new Promise((resolve) =>
				{
					requestAnimationFrame(resolve);
				});
			});
		const run = vi.fn<BranchStripTerminal["run"]>();
		const runInTerminal = async () =>
		{
			fetchMock.mockClear();
			const view = renderStrip(
				{
					...SESSION,
					githubRemote: true,
					ghStatus: "auth",
				},
				"session-1",
				STATUSLINE,
				{
					busy: false,
					run,
				},
			);
			const setBusy = async (busy: boolean) =>
			{
				view.setTerminal(
					{
						busy,
						run,
					},
				);
				await nextFrame();
				return fetchMock.mock.calls.length;
			};
			fireEvent.click(
				view.getByRole(
					"button",
					{
						name: /GitHub CLI/,
					},
				),
			);
			await nextFrame();
			const buttons = () =>
				[...screen.getByRole("dialog").querySelectorAll("button")].map((button) =>
					button.getAttribute("aria-label"),
				);
			const idleButtons = buttons();
			// A turn that ends before anything was run is not the sign-in ending.
			await setBusy(true);
			const busyButtons = buttons();
			const beforeRun = await setBusy(false);
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Run in terminal",
					},
				),
			);
			await nextFrame();
			const shape =
			{
				idleButtons,
				busyButtons,
				ran: run.mock.calls,
				open: screen.queryByRole("dialog") !== null,
				checks:
				{
					beforeRun,
					afterRun: fetchMock.mock.calls.length,
					running: await setBusy(true),
					finished: await setBusy(false),
					stillIdle: await setBusy(false),
				},
				lastRequest: fetchMock.mock.lastCall?.[0],
			};
			cleanup();
			return shape;
		};
		const open = async (ghStatus: "missing" | "auth") =>
		{
			fetchMock.mockClear();
			const view = renderStrip(
				{
					...SESSION,
					githubRemote: true,
					ghStatus,
				},
			);
			const trigger = view.getByRole(
				"button",
				{
					name: /GitHub CLI/,
				},
			);
			await act(async () =>
			{
				fireEvent.click(trigger);
				// Base UI focuses the popup on the next frame.
				await new Promise((resolve) =>
				{
					requestAnimationFrame(resolve);
				});
			});
			await act(async () =>
			{
				await new Promise((resolve) =>
				{
					requestAnimationFrame(resolve);
				});
			});
			const popup = screen.getByRole("dialog");
			const link = popup.querySelector("a");
			const shape =
			{
				trigger: trigger.textContent,
				triggerClasses: trigger.className.endsWith(
					" shrink-0 text-muted hover:text-secondary @max-[699px]/branch-row:hidden",
				),
				// Tailwind emits text-primary after text-muted, so the variant's own ink would win.
				primaryInk: trigger.classList.contains("text-primary"),
				container: strip(view)?.classList.contains("@container/branch-row"),
				title: popup.querySelector("h2")?.textContent,
				width: popup.classList.contains("w-72"),
				focused: document.activeElement === popup,
				offset: popup.parentElement?.getAttribute("data-side-offset"),
				command: popup.querySelector("code")?.textContent,
				buttons: [...popup.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
				link: link && [link.textContent, link.href, link.target],
				requests: fetchMock.mock.calls.map(([input]) => input),
				detail: view.queryClient.getQueryData(sessionDetailQueryOptions("session-1").queryKey),
			};
			cleanup();
			return shape;
		};
		const shared =
		{
			triggerClasses: true,
			primaryInk: false,
			container: true,
			width: true,
			focused: true,
			offset: "8",
			requests: ["/api/sessions/session-1?refreshGh=1"],
			detail: null,
		};
		expect(
			{
				ok: names(
					{
						ghStatus: "ok",
					},
				),
				unknown: names({}),
				withPr: names(
					{
						ghStatus: "auth",
						pr: EXAMPLE_PR,
					},
				),
				noGithubRemote: names(
					{
						ghStatus: "auth",
						githubRemote: false,
					},
				),
				auth: await open("auth"),
				missing: await open("missing"),
				runInTerminal: await runInTerminal(),
			},
		).toStrictEqual(
			{
				ok: [],
				unknown: [],
				withPr: [],
				noGithubRemote: [],
				auth:
				{
					...shared,
					trigger: "GitHub CLI signed out",
					title: "Sign in to the GitHub CLI to see existing pull requests, CI status, and auto-fix for this branch.",
					command: "gh auth login",
					buttons: ["Copy command"],
					link: null,
				},
				missing:
				{
					...shared,
					trigger: "GitHub CLI unavailable",
					title: "Set up the GitHub CLI to see existing pull requests, CI status, and auto-fix for this branch.",
					command: undefined,
					buttons: [],
					link: ["Install GitHub CLI", "https://cli.github.com/", "_blank"],
				},
				runInTerminal:
				{
					idleButtons: ["Run in terminal", "Copy command"],
					busyButtons: ["Copy command"],
					ran: [["gh auth login"]],
					open: false,
					// The first check is the popover opening.
					checks:
					{
						beforeRun: 1,
						afterRun: 1,
						running: 1,
						finished: 2,
						stillIdle: 2,
					},
					lastRequest: "/api/sessions/session-1?refreshGh=1",
				},
			},
		);
	});
});

describe("branchStripVisible", () =>
{
	const PR = EXAMPLE_PR;
	const COMMITTED =
	{
		additions: 178,
		deletions: 34,
	};
	const status = (state: "open" | "draft" | "merged" | "closed") => (
	{
		number: 100,
		state,
		url: PR.url,
	});

	it.each([
		[
			"no PR, uncommitted changes (upstream: strip with Create PR)",
			{
				gitBranch: "b",
			},
			COMMITTED,
			true,
		],
		[
			"no PR, branch only",
			{
				gitBranch: "b",
			},
			null,
			true,
		],
		[
			"no PR, line counts without a branch",
			{
				gitBranch: null,
			},
			COMMITTED,
			true,
		],
		[
			"no PR, no branch, no line counts",
			{
				gitBranch: null,
			},
			null,
			false,
		],
		[
			"open PR, committed changes",
			{
				gitBranch: "b",
				pr: PR,
				prStatus: status("open"),
			},
			COMMITTED,
			true,
		],
		[
			"pr-link without a known state",
			{
				gitBranch: "b",
				pr: PR,
			},
			COMMITTED,
			true,
		],
		[
			"draft PR",
			{
				gitBranch: "b",
				pr: PR,
				prStatus: status("draft"),
			},
			COMMITTED,
			true,
		],
		[
			"merged PR",
			{
				gitBranch: "b",
				pr: PR,
				prStatus: status("merged"),
			},
			null,
			true,
		],
		[
			"PR status from gh without a pr-link",
			{
				gitBranch: "b",
				prStatus: status("open"),
			},
			COMMITTED,
			true,
		],
	] as const)("%s", (_state, fields, counts, expected) =>
	{
		expect(
			branchStripVisible(
				{
					...SESSION,
					...fields,
				},
				counts,
			),
		).toBe(expected);
	});
});

describe("middleTruncate", () =>
{
	it("keeps short names whole", () =>
	{
		expect(middleTruncate("main", 10)).toBe("main");
	});

	it("keeps the start and end of long names", () =>
	{
		expect(middleTruncate("feature/abcdefghijklmnop-end", 12)).toBe("featur…p-end");
	});
});

describe("BranchStrip project menu", () =>
{
	const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
	const writeText = vi.fn<(text: string) => Promise<void>>();
	const openMock = vi.fn<typeof window.open>();
	async function flush()
	{
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 0);
			});
		});
	}

	async function openProjectMenu(): Promise<string[]>
	{
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "claude-code-plans",
				},
			),
		);
		await flush();
		return screen.getAllByRole("menuitem").map((item) => item.textContent);
	}

	beforeEach(() =>
	{
		vi.stubGlobal("fetch", fetchMock);
		vi.stubGlobal("open", openMock);
		fetchMock.mockReset();
		fetchMock.mockImplementation(async () =>
			Promise.resolve(
				Response.json(
					{
						ok: true,
					},
				),
			),
		);
		writeText.mockReset();
		writeText.mockResolvedValue(undefined);
		openMock.mockReset();
		openMock.mockReturnValue(null);
		Object.defineProperty(
			navigator,
			"clipboard",
			{
				value:
				{
					writeText,
				},
				configurable: true,
			},
		);
	});

	afterEach(() =>
	{
		vi.unstubAllGlobals();
	});

	it("offers Finder, path and branch", async () =>
	{
		renderStrip();

		expect(await openProjectMenu()).toStrictEqual(["Open in Finder", "Copy path", "Copy branch name"]);
	});

	it("opens the project menu on right-click", async () =>
	{
		renderStrip();
		const trigger = screen.getByRole(
			"button",
			{
				name: "claude-code-plans",
			},
		);
		const prevented = !fireEvent.contextMenu(trigger);
		await flush();

		expect(
			{
				prevented,
				kind: screen.getByRole("menu").getAttribute("data-cds"),
				items: screen.getAllByRole("menuitem").map((item) => item.textContent),
			},
		).toStrictEqual(
			{
				prevented: true,
				kind: "Menu",
				items: ["Open in Finder", "Copy path", "Copy branch name"],
			},
		);
	});

	it("opens the PR strip's repository menu on right-click", async () =>
	{
		const view = renderStrip(
			{
				...SESSION,
				pr: EXAMPLE_PR,
			},
		);
		const prevented = !fireEvent.contextMenu(
			view.getByRole(
				"button",
				{
					name: `Repository ${EXAMPLE_PR.repository}`,
				},
			),
		);
		await flush();

		expect(
			{
				prevented,
				items: screen.getAllByRole("menuitem").map((item) => item.textContent),
			},
		).toStrictEqual(
			{
				prevented: true,
				items: ["Open in Finder", "Copy path", "Copy branch name", "Open repository on GitHub"],
			},
		);
	});

	it("drops the branch item when the session has no branch", async () =>
	{
		renderStrip(
			{
				...SESSION,
				gitBranch: null,
			},
		);

		expect(await openProjectMenu()).toStrictEqual(["Open in Finder", "Copy path"]);
	});

	it("wires each item to its action", async () =>
	{
		renderStrip();

		for (const item of ["Copy path", "Copy branch name", "Open in Finder"])
		{
			await openProjectMenu();
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name: item,
					},
				),
			);
			await flush();
		}

		expect(
			{
				clipboard: writeText.mock.calls,
				opened: openMock.mock.calls,
				posts: fetchMock.mock.calls
					.filter(([, init]) => init?.method === "POST")
					.map(([input, init]) => [typeof input === "string" ? input : "", init?.body]),
			},
		).toStrictEqual(
			{
				clipboard: [["/work/claude-code-plans"], ["feature/branch-strip"]],
				opened: [],
				posts: [
					[
						"/api/open-in-finder",
						JSON.stringify(
							{
								sessionId: "session-1",
							},
						),
					],
				],
			},
		);
	});
});
it.each(["", "   ", "alice/", "alice/   "])("omits an empty remote repository caption: %j", (repository) =>
{
	const view = renderStrip(
		{
			...SESSION,
			pr:
			{
				...EXAMPLE_PR,
				repository,
			},
		},
	);
	expect(
		{
			number: view
				.getByRole(
					"link",
					{
						name: "#100",
					},
				)
				.getAttribute("href"),
			repositoryButtons: view
				.queryAllByRole("button")
				.filter((button) => button.getAttribute("title") === repository),
		},
	).toStrictEqual(
		{
			number: EXAMPLE_PR.url,
			repositoryButtons: [],
		},
	);
});

it.each([undefined, EXAMPLE_PR.url])("shows status-only identity with its optional URL: %s", (url) =>
{
	const view = renderStrip(
		{
			...SESSION,
			prStatus:
			{
				number: 100,
				state: "closed",
				...(url === undefined
					? {}
					:
						{
							url,
						}),
			},
		},
	);
	expect(
		{
			label: view.getByText("#100").textContent,
			href: view
				.queryByRole(
					"link",
					{
						name: "#100",
					},
				)
				?.getAttribute("href"),
			state: view.getByText("Closed").textContent,
			repository: view.queryByRole(
				"button",
				{
					name: SESSION.projectName,
				},
			),
		},
	).toStrictEqual(
		{
			label: "#100",
			href: url,
			state: "Closed",
			repository: null,
		},
	);
});

it("retains the full long repository title", () =>
{
	const repository = "alice/example-repository-with-a-deliberately-long-fabricated-name";
	const view = renderStrip(
		{
			...SESSION,
			pr:
			{
				...EXAMPLE_PR,
				repository,
			},
		},
	);
	expect(
		view
			.getByRole(
				"button",
				{
					name: `Repository ${repository}`,
				},
			)
			.getAttribute("title"),
	).toBe(repository);
});

it("dismisses a PR only for its session UUID", () =>
{
	const session =
	{
		...SESSION,
		pr: EXAMPLE_PR,
	};
	const view = renderStrip(session, "session-alice");
	fireEvent.click(
		view.getByRole(
			"button",
			{
				name: "Dismiss",
			},
		),
	);
	expect(
		{
			strip: strip(view),
			saved: sessionStorage.getItem("branch-strip-dismissed:session-alice"),
		},
	).toStrictEqual(
		{
			strip: null,
			saved: "1",
		},
	);
	cleanup();
	expect(strip(renderStrip(session, "session-alice"))).toBeNull();
	cleanup();
	expect(
		renderStrip(session, "session-bob")
			.getByRole(
				"link",
				{
					name: "#100",
				},
			)
			.getAttribute("href"),
	).toBe(EXAMPLE_PR.url);
});

it.each([300, 320, 321])("keeps the PR width threshold at %spx", (width) =>
{
	stripWidth = width;
	const view = renderStrip(
		{
			...SESSION,
			gitBranch: null,
			pr: EXAMPLE_PR,
		},
		"session-alice",
		null,
	);
	expect(
		view
			.queryByRole(
				"link",
				{
					name: "#100",
				},
			)
			?.getAttribute("href"),
	).toBe(width <= 320 ? undefined : EXAMPLE_PR.url);
});
