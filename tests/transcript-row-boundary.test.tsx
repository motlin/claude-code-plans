// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, within} from "@testing-library/react";
import {Component, type ReactNode} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {TranscriptRowBoundary} from "../src/components/transcript-row-boundary";
import {Icon} from "../src/components/ui/icon";

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() =>
{
	consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

let crashSerial = 0;

/** Each test throws from its own call site name so the module-wide report dedupe sees a new crash. */
function crash(message: string): Error
{
	crashSerial += 1;
	const error = new Error(message);
	error.name = `RowCrash${crashSerial}`;
	return error;
}

function Thrower({error}: {error: Error}): ReactNode
{
	throw error;
}

class Outer extends Component<
	{
		children: ReactNode;
	},
	{
		caught: boolean;
	}
>
{
	override state =
	{
		caught: false,
	};
	static getDerivedStateFromError()
	{
		return {
			caught: true,
		};
	}
	override render(): ReactNode
	{
		return this.state.caught ? <p>outer caught</p> : this.props.children;
	}
}

let root: HTMLElement = document.body;

/** Renders into a fresh container; the shared DOM pool can hold other files' leftovers in the body. */
function mount(ui: ReactNode)
{
	const view = render(ui);
	root = view.container;
	return view;
}

const screen =
{
	getByText: (text: string) => within(root).getByText(text),
	queryByText: (text: string) => within(root).queryByText(text),
	getAllByRole: (role: string) => within(root).getAllByRole(role),
	getByRole: (
		role: string,
		options:
		{
			name: string;
		},
	) => within(root).getByRole(role, options),
	getByTestId: (id: string) => within(root).getByTestId(id),
};

function rowLogs(): number
{
	return consoleError.mock.calls.filter((args: unknown[]) => args[0] === "[transcript-row]").length;
}

describe("TranscriptRowBoundary", () =>
{
	it("replaces only the crashed row with upstream's warning banner", () =>
	{
		const error = crash("boom");
		const {container} = mount(
			<div>
				<TranscriptRowBoundary kind="row" resetOn="a" announce>
					<Thrower error={error} />
				</TranscriptRowBoundary>
				<span>sibling row</span>
			</div>,
		);
		expect(screen.getByText("sibling row").textContent).toEqual("sibling row");
		const wrapper = container.querySelector("[data-transcript-row-crashed]");
		expect(wrapper?.getAttribute("data-transcript-row-crashed")).toEqual("row");
		expect(wrapper?.className).toEqual("py-sm");
		const banner = wrapper?.querySelector('[data-cds="Banner"]');
		expect(banner?.getAttribute("role")).toEqual("status");
		expect(banner?.getAttribute("data-banner-variant")).toEqual("warning");
		// Upstream's warning Banner default glyph: WarningFilled md in the warning fill ink.
		const iconSlot = banner?.children[0];
		expect(iconSlot?.className).toEqual("flex min-h-[1lh] shrink-0 items-center text-fill-warning");
		expect(iconSlot?.innerHTML).toEqual(render(<Icon name="WarningFilled" size="md" />).container.innerHTML);
		expect(banner?.textContent).toEqual("Couldn’t load this.Try again");
		const buttons = screen.getAllByRole("button");
		expect(buttons.map((button) => button.textContent)).toEqual(["Try again"]);
		const message = screen.getByText("Couldn’t load this.");
		expect(message.id === "").toEqual(false);
		expect(buttons[0]?.getAttribute("aria-describedby")).toEqual(message.id);
		expect(screen.queryByText("boom")).toBeNull();
	});

	it("words an assistant reply's crash as a response", () =>
	{
		mount(
			<TranscriptRowBoundary kind="reply" resetOn="a">
				<Thrower error={crash("boom")} />
			</TranscriptRowBoundary>,
		);
		expect(
			root.querySelector("[data-transcript-row-crashed]")?.getAttribute("data-transcript-row-crashed"),
		).toEqual("reply");
		expect(screen.getByText("This response didn’t load.").tagName).toEqual("SPAN");
		// Upstream `Tb`: a banner that doesn't announce gets `role: "none"`, which renders no role.
		expect(root.querySelector('[data-cds="Banner"]')?.getAttribute("role")).toBeNull();
	});

	it("shows upstream's Reload stage at once for a reload-worthy error, like `ag(error)`, and Try again otherwise", () =>
	{
		const reload = vi.fn<() => void>();
		const stageOf = (error: Error) =>
		{
			const view = mount(
				<Outer>
					<TranscriptRowBoundary kind="row" resetOn="a" announce reload={reload}>
						<Thrower error={error} />
					</TranscriptRowBoundary>
				</Outer>,
			);
			const wrapper = root.querySelector("[data-transcript-row-crashed]");
			const result =
			{
				stage: wrapper?.getAttribute("data-transcript-row-stage") ?? null,
				text: wrapper?.textContent ?? null,
			};
			view.unmount();
			return result;
		};
		const parse = new SyntaxError("Unexpected end of input");
		const otherSyntax = new SyntaxError("Unexpected token '<'");
		const reloadStage =
		{
			stage: "reload",
			text: "Couldn’t load this. Reload the page to continue.Reload",
		};
		expect([
			stageOf(new Error("Failed to fetch dynamically imported module: /assets/x.js")),
			stageOf(new TypeError("Importing a module script failed.")),
			stageOf(parse),
			stageOf(otherSyntax),
			stageOf(crash("boom")),
		]).toEqual([
			reloadStage,
			reloadStage,
			reloadStage,
			{
				stage: null,
				text: "Couldn’t load this.Try again",
			},
			{
				stage: null,
				text: "Couldn’t load this.Try again",
			},
		]);
	});

	it("announces a reload-worthy crash once from a row that doesn't announce, like upstream `Tb`", () =>
	{
		const stale = () => new Error("Failed to fetch dynamically imported module: /assets/y.js");
		for (const kind of ["row", "reply"] as const)
		{
			const view = mount(
				<TranscriptRowBoundary kind={kind} resetOn="a">
					<Thrower error={stale()} />
				</TranscriptRowBoundary>,
			);
			view.unmount();
		}
		const region = document.getElementById("live-announcer");
		expect([...(region?.children ?? [])].map((child) => child.textContent)).toEqual([
			"Couldn’t load this. Reload the page to continue.",
		]);
	});

	it("logs the same crash once", () =>
	{
		const error = crash("boom");
		const {rerender} = mount(
			<TranscriptRowBoundary kind="row" resetOn="a">
				<Thrower error={error} />
			</TranscriptRowBoundary>,
		);
		rerender(
			<TranscriptRowBoundary kind="row" resetOn="b">
				<Thrower error={error} />
			</TranscriptRowBoundary>,
		);
		expect(screen.getByText("Couldn’t load this.").tagName).toEqual("SPAN");
		expect(rowLogs()).toEqual(1);
	});

	it("redraws the row when its data changes", () =>
	{
		const {rerender} = mount(
			<TranscriptRowBoundary kind="row" resetOn="a">
				<Thrower error={crash("boom")} />
			</TranscriptRowBoundary>,
		);
		rerender(
			<TranscriptRowBoundary kind="row" resetOn="b">
				<span>row body</span>
			</TranscriptRowBoundary>,
		);
		expect(screen.getByText("row body").tagName).toEqual("SPAN");
	});

	it("draws the row again after Try again", () =>
	{
		let fail = true;
		const error = crash("boom");
		function Flaky()
		{
			if (fail) throw error;
			return <span>row body</span>;
		}
		mount(
			<TranscriptRowBoundary kind="row" resetOn="a">
				<Flaky />
			</TranscriptRowBoundary>,
		);
		fail = false;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Try again",
				},
			),
		);
		expect(screen.getByText("row body").tagName).toEqual("SPAN");
	});

	it("turns Try again into upstream's Reload stage when the retry crashes again", () =>
	{
		vi.useFakeTimers();
		const reload = vi.fn<() => void>();
		const error = crash("boom");
		const {container, rerender} = mount(
			<TranscriptRowBoundary kind="reply" resetOn="a" reload={reload}>
				<Thrower error={error} />
			</TranscriptRowBoundary>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Try again",
				},
			),
		);
		const expectReloadStage = () =>
		{
			const wrapper = container.querySelector("[data-transcript-row-crashed]");
			expect(wrapper?.getAttribute("data-transcript-row-stage")).toEqual("reload");
			const message = screen.getByText("Couldn’t load this. Reload the page to continue.");
			expect(message.textContent).toEqual("Couldn’t load this. Reload the page to continue.");
			const buttons = screen.getAllByRole("button");
			expect(buttons.map((button) => button.textContent)).toEqual(["Reload"]);
			expect(buttons[0]?.getAttribute("aria-describedby")).toEqual(message.id);
			return buttons[0];
		};
		expectReloadStage();

		// A crash that outlasts the 10 s window keeps the Reload stage.
		act(() =>
		{
			vi.advanceTimersByTime(10_001);
		});
		const reloadButton = expectReloadStage();
		if (reloadButton !== undefined) fireEvent.click(reloadButton);
		expect(reload.mock.calls).toEqual([[]]);

		// New row data returns to Try again with no stage.
		rerender(
			<TranscriptRowBoundary kind="reply" resetOn="b" reload={reload}>
				<Thrower error={error} />
			</TranscriptRowBoundary>,
		);
		expect(
			container.querySelector("[data-transcript-row-crashed]")?.hasAttribute("data-transcript-row-stage"),
		).toEqual(false);
		expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Try again"]);
	});

	it("keeps Try again when the retry's crash comes after 10 seconds", () =>
	{
		vi.useFakeTimers();
		let fail = true;
		const error = crash("boom");
		function Later()
		{
			if (fail) throw error;
			return <span>row body</span>;
		}
		const {container, rerender} = mount(
			<TranscriptRowBoundary kind="row" resetOn="a">
				<Later />
			</TranscriptRowBoundary>,
		);
		fail = false;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Try again",
				},
			),
		);
		act(() =>
		{
			vi.advanceTimersByTime(10_001);
		});
		fail = true;
		rerender(
			<TranscriptRowBoundary kind="row" resetOn="a">
				<Later />
			</TranscriptRowBoundary>,
		);
		expect(
			container.querySelector("[data-transcript-row-crashed]")?.hasAttribute("data-transcript-row-stage"),
		).toEqual(false);
		expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Try again"]);
	});

	it("returns focus to the row article after Try again", () =>
	{
		const frames: FrameRequestCallback[] = [];
		vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
		{
			frames.push(callback);
			return frames.length;
		});
		mount(
			<div tabIndex={-1} data-testid="article">
				<TranscriptRowBoundary kind="row" resetOn="a">
					<Thrower error={crash("boom")} />
				</TranscriptRowBoundary>
			</div>,
		);
		const article = screen.getByTestId("article");
		const focus = vi.spyOn(article, "focus");
		const button = screen.getByRole(
			"button",
			{
				name: "Try again",
			},
		);
		button.focus();
		fireEvent.click(button);
		expect(document.activeElement).toEqual(document.body);
		act(() =>
		{
			for (const frame of frames) frame(0);
		});
		expect(focus.mock.calls).toEqual([
			[
				{
					preventScroll: true,
				},
			],
		]);
		expect(document.activeElement).toEqual(article);
	});
});
