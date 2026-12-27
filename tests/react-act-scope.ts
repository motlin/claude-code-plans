import {act} from "react";

declare global
{
	/** Closes every open act() scope, kept on globalThis because a shared worker reruns the setup file but keeps React. */
	var ccbCloseActScopes: (() => void) | undefined;
}

/**
 * Opens an act() scope and returns what closes it. React keeps its scope depth in a private variable that only the end
 * of an act() sets, to the depth that act() started at, and closing the same scope again sets it again.
 */
function openActScope(): () => void
{
	let close: (() => void) | undefined;
	const callbackResult =
	{
		// React hands an async act()'s result the callbacks that end the scope. Rejecting only puts the depth back;
		// resolving would also flush the queue in a later task, inside the next test.
		// oxlint-disable-next-line unicorn/no-thenable -- a promise would end the scope once, and only in a microtask
		then: (_resolve: () => void, reject: () => void) =>
		{
			close = reject;
		},
	};
	void act(() => callbackResult).then(
		() => {},
		() => {},
	);
	if (close === undefined) throw new Error("React's act() did not wait for its callback's result");
	return close;
}

/** Remembers React's outermost act() scope the first time the setup file runs in a worker, before any test uses act(). */
export function captureActScope(): void
{
	if (globalThis.ccbCloseActScopes !== undefined) return;
	Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
	const close = openActScope();
	close();
	// Closing leaves the scope's queue in place, and React queues every render there instead of scheduling it, so a
	// worker's first test would never see a root it renders outside act(). An act() that ends takes the queue away.
	act(() => {});
	globalThis.ccbCloseActScopes = close;
}

/**
 * Closes the act() scopes a timed-out test left open and renders what they had queued. Vitest moves on without stopping
 * the test's body, so an act() it is still awaiting stays open, and React only queues the renders of every later act() in
 * the worker, as if nested in it: each later test finds an empty tree. A waitFor() it is still awaiting has the act
 * environment off, which a later test's own waitFor() would then put back as it found it.
 */
export function closeAbandonedActScopes(): void
{
	Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
	// Closing when nothing is open makes React report overlapping act() calls, so open a scope to close.
	openActScope();
	globalThis.ccbCloseActScopes?.();
	act(() => {});
}
