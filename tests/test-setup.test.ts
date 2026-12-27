// @vitest-environment jsdom

import {AnimationFrame} from "@base-ui/utils/useAnimationFrame";
import {act, fireEvent, render, waitFor} from "@testing-library/react";
import {createElement, lazy, Suspense, useEffect, useState} from "react";
import {createRoot} from "react-dom/client";
import {afterAll, describe, expect, it, vi} from "vite-plus/test";

function Counter()
{
	const [count, setCount] = useState(0);
	const [effect, setEffect] = useState("effect pending");
	useEffect(() =>
	{
		setEffect("effect ran");
	}, []);
	return createElement(
		"button",
		{
			onClick: () =>
			{
				setCount(count + 1);
			},
		},
		`${count}, ${effect}`,
	);
}

async function timerTurns(count: number): Promise<void>
{
	for (let turn = 0; turn < count; turn++)
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	}
}

describe("jsdom test setup", () =>
{
	it("provides navigator.sendBeacon, which the perf journey tracker's flush timer calls and jsdom lacks", () =>
	{
		expect(typeof navigator.sendBeacon).toBe("function");
	});

	it("lets a worker's first test render outside act(), and reveals what suspended without React's 300ms throttle", async () =>
	{
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
		const container = document.createElement("div");
		const root = createRoot(container);
		interface LazyModule
		{
			default: () => string;
		}
		let finishDownload!: (module: LazyModule) => void;
		const download = new Promise<LazyModule>((resolve) =>
		{
			finishDownload = resolve;
		});
		// oxlint-disable-next-line typescript/promise-function-async -- hands React the download itself
		const Lazy = lazy(() => download);

		root.render(
			createElement(
				Suspense,
				{
					fallback: "Loading",
				},
				createElement(Lazy),
			),
		);
		await timerTurns(20);
		const suspended = container.textContent;
		finishDownload(
			{
				default: () => "Loaded",
			},
		);
		// Turns rather than a deadline: a busy machine makes each one longer, but React needs no more of them.
		await timerTurns(20);
		const revealed = container.textContent;
		root.unmount();
		vi.unstubAllGlobals();

		expect(
			{
				suspended,
				revealed,
			},
		).toStrictEqual(
			{
				suspended: "Loading",
				revealed: "Loaded",
			},
		);
	});

	describe("the document selection", () =>
	{
		it("ends a test with a range selected", () =>
		{
			const text = document.createElement("p");
			text.textContent = "selected text";
			document.body.append(text);
			const range = document.createRange();
			range.selectNodeContents(text);
			document.getSelection()?.addRange(range);
		});

		// addRange is ignored while the selection already holds a range, so a range left behind breaks a later test's.
		it("starts the next test with nothing selected", () =>
		{
			expect(document.getSelection()?.rangeCount).toBe(0);
		});
	});

	describe("Base UI's shared animation frame scheduler", () =>
	{
		it("ends a test with the scheduler's frame still queued", () =>
		{
			AnimationFrame.request(() => {});
		});

		// The setup cancels the frame the previous test left queued; the scheduler must not stay marked as scheduled.
		it("still runs a frame callback in the next test", async () =>
		{
			const ran = await new Promise<string>((resolve) =>
			{
				AnimationFrame.request(() =>
				{
					resolve("ran");
				});
				window.setTimeout(() =>
				{
					resolve("never ran");
				}, 200);
			});
			expect(ran).toBe("ran");
		});
	});

	// jsdom 31 arms one rendering interval for animation frames and focus fixups. Armed under fake timers, it is gone once
	// they are uninstalled, and the focus fixup it never ran kept jsdom from arming another (patches/jsdom@31.0.0.patch).
	describe("jsdom's animation frames after fake timers", () =>
	{
		it("ends a test with a focus fixup queued under fake timers", () =>
		{
			vi.useFakeTimers();
			const button = document.createElement("button");
			document.body.append(button);
			button.focus();
			document.body.append(document.createElement("div"));
			vi.useRealTimers();
		});

		// Base UI's enqueueFocus cancels the last frame id it was given, kept in its module, so an id a stubbed
		// requestAnimationFrame handed it in one file (1, 2, ...) reaches the real cancelAnimationFrame in a later one.
		it("still runs an animation frame in the next test, whatever frame ids an earlier file's stub left to cancel", async () =>
		{
			const ran = await new Promise<string>((resolve) =>
			{
				window.requestAnimationFrame(() =>
				{
					resolve("ran");
				});
				for (let stubId = 1; stubId <= 1000; stubId++) window.cancelAnimationFrame(stubId);
				window.setTimeout(() =>
				{
					resolve("never ran");
				}, 200);
			});
			expect(ran).toBe("ran");
		});
	});

	// Vitest doesn't stop a timed-out test's body, so what it was awaiting is still open while the next tests run.
	describe("React's act scope after a timed-out test", () =>
	{
		let testsRan = false;
		let abandonedWait: Promise<void> | undefined;

		// End the wait here: it puts the act environment back when it ends, which must not happen inside a later file.
		afterAll(async () =>
		{
			testsRan = true;
			await abandonedWait;
		});

		it.fails(
			"times out inside an act that never ends",
			{
				timeout: 20,
			},
			async () =>
			{
				render(createElement(Counter));
				await act(async () =>
				{
					await new Promise<void>(() => {});
				});
			},
		);

		it.fails(
			"times out inside a waitFor, which turns the act environment off",
			{
				timeout: 20,
			},
			async () =>
			{
				abandonedWait = waitFor(() =>
				{
					expect(testsRan).toBe(true);
				});
				await abandonedWait;
			},
		);

		it("renders, runs effects and handles events in the next test", () =>
		{
			const actEnvironment: unknown = Reflect.get(globalThis, "IS_REACT_ACT_ENVIRONMENT");
			render(createElement(Counter));
			const rendered = document.body.textContent;
			// Not getByRole: with the act scope stuck there is no button, and the comparison below should say so.
			for (const button of document.querySelectorAll("button")) fireEvent.click(button);

			expect(
				{
					actEnvironment,
					rendered,
					clicked: document.body.textContent,
				},
			).toStrictEqual(
				{
					actEnvironment: true,
					rendered: "0, effect ran",
					clicked: "1, effect ran",
				},
			);
		});
	});
});
