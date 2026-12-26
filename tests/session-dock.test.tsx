// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {useRef} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionDock} from "../src/components/session-dock";
import {SettingsProvider} from "../src/components/settings-provider";
import {useSettings} from "../src/components/settings-context";
import {CHAT_COLUMN_CLASS, TRANSCRIPT_WIDTH_PX, transcriptWidthStyle} from "../src/lib/transcript-width";

function setScrollMetrics(
	element: HTMLElement,
	metrics:
	{
		scrollTop: number;
		scrollHeight: number;
		clientHeight: number;
	},
)
{
	for (const [key, value] of Object.entries(metrics))
	{
		Object.defineProperty(
			element,
			key,
			{
				configurable: true,
				value,
				writable: true,
			},
		);
	}
}

function DockInScroller({needsInput = false}: {needsInput?: boolean})
{
	const anchorRef = useRef<HTMLDivElement>(null);
	return (
		<div
			data-testid="scroller"
			style={
			{
				overflowY: "auto",
			}}
		>
			<div data-approval-presentation="card" data-testid="question-card" />
			<div ref={anchorRef}>
				<SessionDock anchorRef={anchorRef} needsInput={needsInput}>
					<textarea aria-label="Fabricated composer" />
				</SessionDock>
			</div>
		</div>
	);
}

function pillState(pill: HTMLElement)
{
	return {
		ariaHidden: pill.getAttribute("aria-hidden"),
		inert: pill.hasAttribute("inert"),
		tabIndex: pill.tabIndex,
		visible: pill.classList.contains("opacity-100"),
	};
}

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("SessionDock scroll-to-bottom pill", () =>
{
	it("shows only when away from the bottom and scrolls the transcript to the end on click", () =>
	{
		render(<DockInScroller />);
		const scroller = screen.getByTestId("scroller");
		const scrollTo = vi.fn<(options: ScrollToOptions) => void>();
		Object.defineProperty(
			scroller,
			"scrollTo",
			{
				configurable: true,
				value: scrollTo,
			},
		);
		const pill = screen.getByLabelText(
			"Scroll to bottom",
			{
				selector: "button",
			},
		);

		setScrollMetrics(
			scroller,
			{
				scrollTop: 4_000,
				scrollHeight: 5_000,
				clientHeight: 1_000,
			},
		);
		act(() =>
		{
			fireEvent.scroll(scroller);
		});
		const atBottom = pillState(pill);

		setScrollMetrics(
			scroller,
			{
				scrollTop: 1_000,
				scrollHeight: 5_000,
				clientHeight: 1_000,
			},
		);
		act(() =>
		{
			fireEvent.scroll(scroller);
		});
		const awayFromBottom = pillState(pill);

		fireEvent.click(pill);

		expect(
			{
				atBottom,
				awayFromBottom,
				scrollToCalls: scrollTo.mock.calls,
			},
		).toStrictEqual(
			{
				atBottom:
				{
					ariaHidden: "true",
					inert: true,
					tabIndex: -1,
					visible: false,
				},
				awayFromBottom:
				{
					ariaHidden: null,
					inert: false,
					tabIndex: 0,
					visible: true,
				},
				scrollToCalls: [
					[
						{
							top: 5_000,
							behavior: "smooth",
						},
					],
				],
			},
		);
	});

	it("waits until the end is 200px away, or 48px once a rest or a finished turn marks the place, and stays hidden while the transcript follows the end (upstream y0, iX)", async () =>
	{
		let endDistance = 100;
		class EndDistanceIntersectionObserver
		{
			constructor(
				private readonly callback: IntersectionObserverCallback,
				private readonly options: IntersectionObserverInit,
			)
			{
			}

			observe()
			{
				this.callback(
					[
						{
							isIntersecting: endDistance <= Number.parseInt(this.options.rootMargin!.split(" ")[2]!),
						} as IntersectionObserverEntry,
					],
					this as unknown as IntersectionObserver,
				);
			}

			disconnect()
			{
			}
		}
		class InertResizeObserver
		{
			observe()
			{
			}

			disconnect()
			{
			}
		}
		vi.stubGlobal("IntersectionObserver", EndDistanceIntersectionObserver);
		vi.stubGlobal("ResizeObserver", InertResizeObserver);
		const view = render(<DockInScroller />);
		const scroller = screen.getByTestId("scroller");
		const pill = screen.getByLabelText(
			"Scroll to bottom",
			{
				selector: "button",
			},
		);
		const visibleAt = (distance: number) =>
		{
			setScrollMetrics(
				scroller,
				{
					scrollTop: 4_000 - distance,
					scrollHeight: 5_000,
					clientHeight: 1_000,
				},
			);
			act(() =>
			{
				fireEvent.scroll(scroller);
			});
			return pillState(pill).visible;
		};
		const notFollowing = [visibleAt(150), visibleAt(250)];
		const transcript = document.createElement("div");
		transcript.setAttribute("data-transcript-following", "true");
		transcript.innerHTML = '<div data-testid="transcript-end-sentinel"></div>';
		scroller.prepend(transcript);
		const following = visibleAt(250);
		/** The dock hears of a mark from the attributes alone, without a scroll. */
		const visibleWith = async (followsEnd: boolean, marked: boolean) =>
		{
			await act(async () =>
			{
				transcript.setAttribute("data-transcript-following", String(followsEnd));
				if (marked) transcript.setAttribute("data-jump-near-end", String(scroller.scrollTop));
				else transcript.removeAttribute("data-jump-near-end");
				await Promise.resolve();
			});
			return pillState(pill).visible;
		};
		const unmarked = await visibleWith(false, false);
		const marked = await visibleWith(false, true);
		const followingAgain = await visibleWith(true, false);
		await visibleWith(false, true);
		view.unmount();
		const mountedMarkedAt = (distance: number) =>
		{
			endDistance = distance;
			const remounted = render(<DockInScroller />);
			const remountedScroller = screen.getByTestId("scroller");
			remountedScroller.prepend(transcript);
			fireEvent.scroll(remountedScroller);
			const {visible} = pillState(
				screen.getByLabelText(
					"Scroll to bottom",
					{
						selector: "button",
					},
				),
			);
			remounted.unmount();
			return visible;
		};

		expect(
			{
				notFollowing,
				following,
				unmarked,
				marked,
				followingAgain,
				mountedMarked: [mountedMarkedAt(100), mountedMarkedAt(40)],
			},
		).toStrictEqual(
			{
				notFollowing: [false, true],
				following: false,
				unmarked: false,
				marked: true,
				followingAgain: false,
				mountedMarked: [true, false],
			},
		);
	});

	it("measures every end margin from the sticky footer's top when the anchor is the footer's ancestor (as session-page passes it)", () =>
	{
		const rootMargins: string[] = [];
		class RecordingIntersectionObserver
		{
			constructor(_callback: IntersectionObserverCallback, options: IntersectionObserverInit)
			{
				rootMargins.push(options.rootMargin ?? "");
			}

			observe()
			{
			}

			disconnect()
			{
			}
		}
		class InertResizeObserver
		{
			observe()
			{
			}

			disconnect()
			{
			}
		}
		vi.stubGlobal("IntersectionObserver", RecordingIntersectionObserver);
		vi.stubGlobal("ResizeObserver", InertResizeObserver);
		const footerHeight = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
			this: HTMLElement,
		)
		{
			return {
				height: this.hasAttribute("data-session-footer") ? 137 : 0,
			} as DOMRect;
		});
		function DockUnderFooter()
		{
			const anchorRef = useRef<HTMLDivElement>(null);
			return (
				<div
					style={
					{
						overflowY: "auto",
					}}
				>
					<div ref={anchorRef}>
						<div data-testid="transcript-end-sentinel" />
						<div data-session-footer="">
							<SessionDock anchorRef={anchorRef}>
								<textarea aria-label="Fabricated composer" />
							</SessionDock>
						</div>
					</div>
				</div>
			);
		}
		render(<DockUnderFooter />);
		footerHeight.mockRestore();

		expect(rootMargins).toStrictEqual(["0px 0px -129px 0px", "0px 0px 63px 0px", "0px 0px -89px 0px"]);
	});

	it("positions the pill with a 20px gap above the dock, centered within its column", () =>
	{
		render(<DockInScroller />);
		const pill = screen.getByLabelText(
			"Scroll to bottom",
			{
				selector: "button",
			},
		);
		const column = pill.parentElement!;

		expect(
			{
				columnClassName: column.className,
				pillPositioning: [
					"absolute",
					"bottom-full",
					"mb-5",
					"-top-8",
					"left-1/2",
					"-translate-x-1/2",
					"fixed",
					"in-data-box-over:hidden",
				].map((className) => [className, pill.classList.contains(className)]),
				fades: pill.classList.contains("duration-150"),
				composerInColumn: column.contains(screen.getByLabelText("Fabricated composer")),
			},
		).toStrictEqual(
			{
				columnClassName:
					"chat-dock-column relative flex flex-col min-h-0 not-has-[.epitaxy-approval-card]:shrink-0 gap-2 [&>*]:shrink-0 [&_.epitaxy-approval-card]:shrink supports-[flex-basis:content]:[&_.epitaxy-approval-card]:basis-[content] supports-[flex-basis:content]:[&_.epitaxy-approval-card]:h-[var(--approval-dock-floor,144px)] [.epitaxy-chat-panel_&]:[@container_tile-slot_(max-width:500px)]:[--approval-dock-floor:208px]",
				pillPositioning: [
					["absolute", true],
					["bottom-full", true],
					["mb-5", true],
					["-top-8", false],
					["left-1/2", true],
					["-translate-x-1/2", true],
					["fixed", false],
					["in-data-box-over:hidden", true],
				],
				fades: true,
				composerInColumn: true,
			},
		);
	});
});

describe("SessionDock needs-input pill", () =>
{
	it("turns into upstream's Needs your input pill while a question waits, scrolling to the card, and shows only once the card's actions are out of view (upstream iX)", async () =>
	{
		/** How far each watched element sits below the dock's top. */
		const distances = new Map<Element, number>();
		const observers = new Set<DistanceIntersectionObserver>();
		class DistanceIntersectionObserver
		{
			private target: Element | null = null;

			constructor(
				private readonly callback: IntersectionObserverCallback,
				private readonly options: IntersectionObserverInit,
			)
			{
			}

			observe(target: Element)
			{
				this.target = target;
				observers.add(this);
				this.report();
			}

			report()
			{
				this.callback(
					[
						{
							isIntersecting:
								distances.get(this.target!)! <=
								Number.parseInt(this.options.rootMargin!.split(" ")[2]!),
						} as IntersectionObserverEntry,
					],
					this as unknown as IntersectionObserver,
				);
			}

			disconnect()
			{
				observers.delete(this);
			}
		}
		class InertResizeObserver
		{
			observe()
			{
			}

			disconnect()
			{
			}
		}
		vi.stubGlobal("IntersectionObserver", DistanceIntersectionObserver);
		vi.stubGlobal("ResizeObserver", InertResizeObserver);
		render(<DockInScroller needsInput />);
		const scroller = screen.getByTestId("scroller");
		const scrollIntoView = vi.fn<(options?: ScrollIntoViewOptions) => void>();
		Object.defineProperty(
			screen.getByTestId("question-card"),
			"scrollIntoView",
			{
				configurable: true,
				value: scrollIntoView,
			},
		);
		setScrollMetrics(
			scroller,
			{
				scrollTop: 1_000,
				scrollHeight: 5_000,
				clientHeight: 1_000,
			},
		);
		act(() =>
		{
			fireEvent.scroll(scroller);
		});
		const pill = screen.getByRole(
			"button",
			{
				name: "Needs your input. Scroll to the request",
			},
		);
		fireEvent.click(pill);

		const transcript = document.createElement("div");
		transcript.setAttribute("data-transcript-following", "false");
		transcript.innerHTML =
			'<div data-transcript-cards=""><div data-inline-approval-slot=""></div></div><div data-testid="transcript-end-sentinel"></div>';
		const slot = transcript.querySelector("[data-inline-approval-slot]")!;
		const sentinel = transcript.querySelector('[data-testid="transcript-end-sentinel"]')!;
		const card = document.createElement("div");
		card.className = "epitaxy-approval-card";
		card.innerHTML = "<p></p><div></div>";
		const actions = card.lastElementChild!;
		const inertAt = (endDistance: number, actionsDistance: number) =>
		{
			distances.set(sentinel, endDistance);
			distances.set(actions, actionsDistance);
			act(() =>
			{
				for (const observer of observers) observer.report();
			});
			return pillState(pill).inert;
		};
		/** The dock hears of the card, and of the follow state, without a scroll. */
		const inertAfter = async (change: () => void) =>
		{
			await act(async () =>
			{
				change();
				await Promise.resolve();
			});
			return pillState(pill).inert;
		};
		distances.set(sentinel, 3_000);
		distances.set(actions, 0);
		scroller.prepend(transcript);
		act(() =>
		{
			fireEvent.scroll(scroller);
		});
		const inert =
		{
			noCardEndFar: pillState(pill).inert,
			cardArrivesInView: await inertAfter(() =>
			{
				slot.append(card);
			}),
			actionsBelowEndNear: inertAt(20, 9),
			actionsBelowEndWithin8: inertAt(8, 9),
			actionsBelowEndFar: inertAt(3_000, 9),
			following: await inertAfter(() =>
			{
				transcript.setAttribute("data-transcript-following", "true");
			}),
			notFollowing: await inertAfter(() =>
			{
				transcript.setAttribute("data-transcript-following", "false");
			}),
			actionsInViewEndFar: inertAt(3_000, 8),
			cardGoesEndFar: await inertAfter(() =>
			{
				card.remove();
			}),
		};

		expect(
			{
				inert,
				watchedAfterCardGoes: observers.size,
				text: pill.textContent,
				dot: pill.querySelector("span.rounded-full")?.className,
				shape: [
					"h-6",
					"rounded",
					"-top-8",
					"absolute",
					"left-1/2",
					"-translate-x-1/2",
					"in-data-box-over:hidden",
				].every((name) => pill.classList.contains(name)),
				scrolled: scrollIntoView.mock.calls,
			},
		).toStrictEqual(
			{
				inert:
				{
					noCardEndFar: false,
					cardArrivesInView: true,
					actionsBelowEndNear: false,
					actionsBelowEndWithin8: true,
					actionsBelowEndFar: false,
					following: true,
					notFollowing: false,
					actionsInViewEndFar: true,
					cardGoesEndFar: false,
				},
				// The end sentinel's three margins; the card's observers went with it.
				watchedAfterCardGoes: 3,
				text: "Needs your input",
				dot: "size-[6px] shrink-0 rounded-full bg-fill-accent",
				shape: true,
				scrolled: [
					[
						{
							behavior: "smooth",
							block: "center",
						},
					],
				],
			},
		);
	});
});

describe("SessionDock column overflow", () =>
{
	it("marks the column while the dock overflows it and pins the scroll when the prompt moves down, like upstream's S7 and h7e", () =>
	{
		const observers:
		{
			callback: ResizeObserverCallback;
			observed: Element[];
			disconnected: boolean;
		}[] = [];
		class CapturingResizeObserver
		{
			private readonly entry:
			{
				callback: ResizeObserverCallback;
				observed: Element[];
				disconnected: boolean;
			};

			constructor(callback: ResizeObserverCallback)
			{
				this.entry =
				{
					callback,
					observed: [],
					disconnected: false,
				};
				observers.push(this.entry);
			}

			observe(target: Element)
			{
				this.entry.observed.push(target);
			}

			unobserve()
			{
			}

			disconnect()
			{
				this.entry.disconnected = true;
			}
		}
		vi.stubGlobal("ResizeObserver", CapturingResizeObserver);
		const {unmount} = render(
			<div data-testid="scroller">
				<SessionDock
					anchorRef={
					{
						current: null,
					}}
				>
					<div data-testid="strip" />
					<div data-cds="ChatComposer" data-testid="prompt" />
				</SessionDock>
			</div>,
		);
		const dock = document.querySelector<HTMLElement>("[data-epitaxy-chat-column]")!;
		const column = dock.parentElement!;
		const prompt = screen.getByTestId("prompt");
		const define = (element: HTMLElement, values: Record<string, unknown>) =>
		{
			for (const [key, value] of Object.entries(values))
				Object.defineProperty(
					element,
					key,
					{
						configurable: true,
						value,
						writable: true,
					},
				);
		};
		define(
			column,
			{
				clientHeight: 300,
				scrollHeight: 500,
				scrollTop: 0,
			},
		);
		define(
			dock,
			{
				offsetTop: 0,
				offsetHeight: 280,
				offsetParent: column,
			},
		);
		define(
			prompt,
			{
				offsetTop: 100,
				offsetHeight: 60,
				offsetParent: dock,
			},
		);
		const fire = () =>
		{
			act(() =>
			{
				observers[0]!.callback([], observers[0] as unknown as ResizeObserver);
			});
		};
		const snapshot = () => (
		{
			overflows: column.hasAttribute("data-column-overflows"),
			scrollTop: column.scrollTop,
		});

		fire();
		const fits = snapshot();
		define(
			dock,
			{
				offsetHeight: 400,
			},
		);
		fire();
		const overflowing = snapshot();
		column.scrollTop = -120;
		define(
			prompt,
			{
				offsetTop: 101,
			},
		);
		fire();
		const nudged = snapshot();
		define(
			prompt,
			{
				offsetTop: 180,
			},
		);
		fire();
		const promptMovedDown = snapshot();
		define(
			dock,
			{
				offsetHeight: 200,
			},
		);
		fire();
		const fitsAgain = snapshot();
		unmount();

		expect(
			{
				columnClassName: column.className,
				observed: observers[0]!.observed,
				fits,
				overflowing,
				nudged,
				promptMovedDown,
				fitsAgain,
				disconnected: observers[0]!.disconnected,
			},
		).toStrictEqual(
			{
				columnClassName:
					"relative flex min-h-0 flex-col u-hidden-scrollbar scroll-pt-2 scroll-pb-14 data-[column-overflows]:pointer-events-auto data-[column-overflows]:-mb-2 data-[column-overflows]:flex-col-reverse data-[column-overflows]:overflow-x-hidden data-[column-overflows]:overflow-y-auto data-[column-overflows]:pb-2",
				observed: [column, dock, dock],
				fits:
				{
					overflows: false,
					scrollTop: 0,
				},
				// The prompt sits 100px down the dock: the first overflow pins the column to its start.
				overflowing:
				{
					overflows: true,
					scrollTop: -500,
				},
				// The reader scrolled away and the prompt moved under 2px: the scroll is left alone.
				nudged:
				{
					overflows: true,
					scrollTop: -120,
				},
				promptMovedDown:
				{
					overflows: true,
					scrollTop: -500,
				},
				fitsAgain:
				{
					overflows: false,
					scrollTop: -500,
				},
				disconnected: true,
			},
		);
	});
});

describe("SessionDock scroll-to-bottom pill style", () =>
{
	it("draws upstream's 36px translucent blurred pill with a 20px luminosity-blended arrow", () =>
	{
		render(<DockInScroller />);
		const pill = screen.getByLabelText(
			"Scroll to bottom",
			{
				selector: "button",
			},
		);
		const shape = [
			"size-9",
			"p-1",
			"h-6",
			"w-5",
			"px-1",
			"rounded-r5",
			"bg-surface-3",
			"shadow-[inset_0_0_0_1px_var(--color-border),0_1px_2px_rgb(0_0_0/0.05)]",
			"bg-[oklab(0.243_0_0/0.8)]",
			"border-[0.5px]",
			"border-white/10",
			"backdrop-blur-[8px]",
			"text-secondary",
			"size-6",
			"rounded-full",
			"border",
			"shadow-panel-sm",
			"hover:text-primary",
		];
		const icon = pill.querySelector("svg")!;

		expect(
			{
				shape: shape.map((className) => [className, pill.classList.contains(className)]),
				iconClassName: icon.getAttribute("class"),
				title: pill.getAttribute("title"),
			},
		).toStrictEqual(
			{
				shape: [
					["size-9", true],
					["p-1", true],
					["h-6", false],
					["w-5", false],
					["px-1", false],
					["rounded-r5", false],
					["bg-surface-3", false],
					["shadow-[inset_0_0_0_1px_var(--color-border),0_1px_2px_rgb(0_0_0/0.05)]", false],
					["bg-[oklab(0.243_0_0/0.8)]", true],
					["border-[0.5px]", true],
					["border-white/10", true],
					["backdrop-blur-[8px]", true],
					["text-secondary", true],
					["size-6", false],
					["rounded-full", true],
					["border", false],
					["shadow-panel-sm", false],
					["hover:text-primary", false],
				],
				iconClassName: "lucide lucide-arrow-down size-5 mix-blend-luminosity",
				title: null,
			},
		);
	});
});

describe("transcript width setting", () =>
{
	it("maps narrow, medium and wide to the --max-content-width CSS variable", () =>
	{
		expect(
			{
				px: TRANSCRIPT_WIDTH_PX,
				narrow: transcriptWidthStyle("narrow"),
				medium: transcriptWidthStyle("medium"),
				wide: transcriptWidthStyle("wide"),
			},
		).toStrictEqual(
			{
				px:
				{
					narrow: 768,
					medium: 960,
					wide: 1280,
				},
				narrow:
				{
					"--max-content-width": "768px",
				},
				medium:
				{
					"--max-content-width": "960px",
				},
				wide:
				{
					"--max-content-width": "1280px",
				},
			},
		);
	});

	it("allows shell gutter overrides while defaulting to 32px desktop and 16px phone gutters", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8");
		const rules = [...styles.matchAll(/\.chat-column\s*\{([^}]+)\}/g)].map(([, declarations]) =>
			declarations!.trim().split(/;\s*/).filter(Boolean),
		);
		expect(
			{
				className: CHAT_COLUMN_CLASS,
				rules,
			},
		).toStrictEqual(
			{
				className: "chat-column",
				rules: [
					[
						"margin-inline: auto",
						"width: 100%",
						"max-width: calc(var(--max-content-width, 768px) + var(--chat-column-extra, 64px))",
						"padding-inline-start: var(--chat-column-start, 16px)",
						"padding-inline-end: var(--chat-column-end, 16px)",
					],
					[
						"padding-inline-start: var(--chat-column-start, 32px)",
						"padding-inline-end: var(--chat-column-end, 32px)",
					],
				],
			},
		);
	});

	it("insets the phone tile's chat column 24px a side inside the 9px card so prose starts at x=33 at 390px, as upstream does", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8");
		const shell = styles.match(/\[data-route-tile-shell\]\s*\{([^}]+)\}/)?.[1] ?? "";
		const gutters = Object.fromEntries(
			[...shell.matchAll(/(--chat-column-[a-z]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]),
		);
		expect(gutters).toStrictEqual(
			{
				"--chat-column-extra": "48px",
				"--chat-column-start": "24px",
				"--chat-column-end": "24px",
			},
		);
	});

	it("insets the phone session tile 9px top, bottom and start and 1px at the end, as upstream's chat card sits at 9,9 380x716 at 390x734", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8");
		const phone =
			styles.match(/@media \(width < 40rem\)\s*\{\s*\[data-route-tile-shell="session"\]\s*\{([^}]+)\}/)?.[1] ??
			"";
		expect(
			phone
				.split("\n")
				.map((line) => line.trim())
				.filter((line) => line !== "" && !line.startsWith("/*")),
		).toStrictEqual([
			"padding: 9px 1px 9px 9px;",
			"--tile-title-start: max(0px, calc(var(--top-left-clearance-start, 0px) - 9px));",
			"--session-dock-bottom: max(0px, calc(env(safe-area-inset-bottom) - 9px));",
		]);
	});

	it("defaults to narrow, reads a stored width, and ignores an unknown stored value", () =>
	{
		function Readout()
		{
			const {settings, loaded} = useSettings();
			return <output aria-label="width">{loaded ? settings.transcriptWidth : "loading"}</output>;
		}
		const storage = new Map<string, string>();
		vi.stubGlobal(
			"localStorage",
			{
				getItem: (key: string) => storage.get(key) ?? null,
				setItem: (key: string, value: string) => storage.set(key, value),
				removeItem: (key: string) => storage.delete(key),
			},
		);

		const readWidth = (): string =>
		{
			const view = render(
				<SettingsProvider>
					<Readout />
				</SettingsProvider>,
			);
			const value = screen.getByLabelText("width").textContent;
			view.unmount();
			return value;
		};

		const unset = readWidth();
		storage.set("ccp-transcript-width", "wide");
		const stored = readWidth();
		storage.set("ccp-transcript-width", "enormous");
		const unknown = readWidth();

		expect(
			{
				unset,
				stored,
				unknown,
			},
		).toStrictEqual(
			{
				unset: "narrow",
				stored: "wide",
				unknown: "narrow",
			},
		);
	});
});

it.each([undefined, -1, 0])(
	"hands focused pill activation to the stable scroll host before it becomes inert (tabindex=%s)",
	(tabIndex) =>
	{
		render(<DockInScroller />);
		const scroller = screen.getByTestId("scroller");
		if (tabIndex !== undefined) scroller.tabIndex = tabIndex;
		const focus = vi.spyOn(scroller, "focus");
		const scrollTo = vi.fn<(options: ScrollToOptions) => boolean>(() => document.activeElement === scroller);
		Object.defineProperty(
			scroller,
			"scrollTo",
			{
				configurable: true,
				value: scrollTo,
			},
		);
		setScrollMetrics(
			scroller,
			{
				scrollTop: 1000,
				scrollHeight: 5000,
				clientHeight: 1000,
			},
		);
		fireEvent.scroll(scroller);
		const pill = screen.getByRole(
			"button",
			{
				name: "Scroll to bottom",
			},
		);
		pill.focus();
		fireEvent.click(pill);
		// The real browser crosses this threshold while its smooth animation is still running.
		setScrollMetrics(
			scroller,
			{
				scrollTop: 3933,
				scrollHeight: 5000,
				clientHeight: 1000,
			},
		);
		fireEvent.scroll(scroller);
		expect(
			{
				focusCalls: focus.mock.calls,
				scrollCalls: scrollTo.mock.calls,
				focusedBeforeScroll: scrollTo.mock.results.map((result) => result.value),
				retainedHostFocus: document.activeElement === scroller,
				tabIndex: scroller.getAttribute("tabindex"),
				pill: pillState(pill),
			},
		).toStrictEqual(
			{
				focusCalls: [
					[
						{
							preventScroll: true,
						},
					],
				],
				scrollCalls: [
					[
						{
							top: 5000,
							behavior: "smooth",
						},
					],
				],
				focusedBeforeScroll: [true],
				retainedHostFocus: true,
				tabIndex: String(tabIndex ?? -1),
				pill:
				{
					ariaHidden: "true",
					inert: true,
					tabIndex: -1,
					visible: false,
				},
			},
		);
	},
);

it("preserves another focused control when the pill is activated without taking focus", () =>
{
	render(<DockInScroller />);
	const scroller = screen.getByTestId("scroller");
	const scrollTo = vi.fn<(options: ScrollToOptions) => void>();
	Object.defineProperty(
		scroller,
		"scrollTo",
		{
			configurable: true,
			value: scrollTo,
		},
	);
	setScrollMetrics(
		scroller,
		{
			scrollTop: 1000,
			scrollHeight: 5000,
			clientHeight: 1000,
		},
	);
	fireEvent.scroll(scroller);
	const composer = screen.getByLabelText("Fabricated composer");
	composer.focus();
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Scroll to bottom",
			},
		),
	);
	expect(
		{
			composerFocused: document.activeElement === composer,
			tabIndex: scroller.getAttribute("tabindex"),
			calls: scrollTo.mock.calls,
		},
	).toStrictEqual(
		{
			composerFocused: true,
			tabIndex: null,
			calls: [
				[
					{
						top: 5000,
						behavior: "smooth",
					},
				],
			],
		},
	);
});
