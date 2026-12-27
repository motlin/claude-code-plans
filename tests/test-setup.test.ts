// @vitest-environment jsdom

import {AnimationFrame} from "@base-ui/utils/useAnimationFrame";
import {describe, expect, it, vi} from "vite-plus/test";

describe("jsdom test setup", () =>
{
	it("provides navigator.sendBeacon, which the perf journey tracker's flush timer calls and jsdom lacks", () =>
	{
		expect(typeof navigator.sendBeacon).toBe("function");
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
});
