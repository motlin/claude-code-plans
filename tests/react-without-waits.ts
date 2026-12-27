import {createRequire} from "node:module";
import * as React from "react";

/** React's own "too many recent stacks" mark: past it, a new element shares one placeholder stack. */
const OWNER_STACK_LIMIT = 10_000;

/**
 * React's development build captures an Error stack for every element it creates (up to 10,000 a second), only to name
 * the element's creator in a warning's owner stack. That was 7% of the whole suite's CPU time, so report the limit as
 * already reached. Warnings still print, with their component names. React resets the count itself, so pin it.
 */
export function skipReactOwnerStacks(): void
{
	const internals: unknown = Reflect.get(React, "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE");
	if (typeof internals !== "object" || internals === null || !("recentlyCreatedOwnerStacks" in internals))
	{
		throw new Error(
			"React no longer counts owner stacks in recentlyCreatedOwnerStacks; update tests/react-without-waits.ts",
		);
	}
	Object.defineProperty(
		internals,
		"recentlyCreatedOwnerStacks",
		{
			configurable: true,
			get: () => OWNER_STACK_LIMIT,
			set: () =>
			{
			},
		},
	);
}

/**
 * React DOM holds a Suspense reveal back until 300ms after the last fallback showed, so a fast load does not flicker,
 * and every test that loads a lazy component or a suspended route waited that out for real. It waits with the
 * setTimeout it finds when it loads, and uses that for nothing else, so load it with one that never waits. The require
 * is synchronous, so nothing else sees that setTimeout; it fills the cache the later imports of react-dom read.
 */
export function loadReactDomWithoutRevealThrottle(): void
{
	const require = createRequire(import.meta.url);
	const reactDomPath = require.resolve("react-dom/client");
	// A shared worker reruns the setup for every file but loads React DOM once.
	if (reactDomPath in require.cache) return;
	// React DOM loads these too, and the scheduler keeps the setTimeout it finds for its own delays.
	createRequire(reactDomPath)("scheduler");
	const realSetTimeout = globalThis.setTimeout;
	Reflect.set(globalThis, "setTimeout", (callback: () => void) => realSetTimeout(callback, 0));
	try
	{
		require(reactDomPath);
	}
	finally
	{
		Reflect.set(globalThis, "setTimeout", realSetTimeout);
	}
}
