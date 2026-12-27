// @vitest-environment jsdom

import {EditorView} from "@codemirror/view";
import {describe, expect, it} from "vite-plus/test";

import {captureDomGlobals, restoreDomGlobals} from "./dom-globals";

describe("restoreDomGlobals", () =>
{
	it("puts back the DOM a file patched by hand: prototype overrides, deleted natives, added APIs and globals", () =>
	{
		captureDomGlobals();
		const offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
		const innerHeight = Object.getOwnPropertyDescriptor(globalThis, "innerHeight");
		const requestAnimationFrame = globalThis.requestAnimationFrame;
		Object.defineProperty(
			HTMLElement.prototype,
			"offsetParent",
			{
				configurable: true,
				get: () => document.body,
			},
		);
		Reflect.deleteProperty(HTMLElement.prototype, "offsetParent");
		Reflect.set(HTMLElement.prototype, "animate", undefined);
		// tests/setup.ts already supplies Range rects, so add an API jsdom never has.
		Reflect.set(Range.prototype, "getBoxQuads", () => []);
		Object.defineProperty(
			navigator,
			"clipboard",
			{
				configurable: true,
				value: {},
			},
		);
		Reflect.set(document, "startViewTransition", () => undefined);
		// CodeMirror keeps its style set on document and the set's <style> in the head.
		new EditorView().destroy();
		Reflect.set(globalThis, "ResizeObserver", () => undefined);
		Object.defineProperty(
			globalThis,
			"innerHeight",
			{
				configurable: true,
				value: 1,
			},
		);

		// jsdom's window globals are accessors, so assigning one (as fake timers' uninstall does) keeps the descriptor.
		globalThis.requestAnimationFrame = () => 0;

		restoreDomGlobals();

		expect(
			{
				offsetParent: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent"),
				innerHeight: Object.getOwnPropertyDescriptor(globalThis, "innerHeight"),
				requestAnimationFrame: globalThis.requestAnimationFrame === requestAnimationFrame,
				added: [
					Object.hasOwn(HTMLElement.prototype, "animate"),
					Object.hasOwn(Range.prototype, "getBoxQuads"),
					Object.hasOwn(navigator, "clipboard"),
					Object.hasOwn(document, "startViewTransition"),
					Object.hasOwn(globalThis, "ResizeObserver"),
					[...document.head.querySelectorAll("style")].some(({textContent}) => textContent.includes(".ͼ")),
				],
			},
		).toStrictEqual(
			{
				offsetParent,
				innerHeight,
				requestAnimationFrame: true,
				added: [false, false, false, false, false, false],
			},
		);
	});
});
