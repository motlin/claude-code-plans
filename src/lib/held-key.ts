export function swallow(event: Event): void
{
	event.preventDefault();
	event.stopPropagation();
}

/**
 * Upstream's `JG(key)`: the repeats of a key still held down do nothing, up to its release, a new press of it, or the
 * window losing focus. Another key pressed meanwhile, such as a modifier, does not stop the repeats, so it frees nothing.
 */
export function swallowHeldKey(key: string): void
{
	const listeners = new AbortController();
	const options =
	{
		capture: true,
		signal: listeners.signal,
	};
	window.addEventListener(
		"keydown",
		(event) =>
		{
			if (event.key !== key) return;
			if (event.repeat) swallow(event);
			else listeners.abort();
		},
		options,
	);
	window.addEventListener(
		"keyup",
		(event) =>
		{
			if (event.key === key) listeners.abort();
		},
		options,
	);
	window.addEventListener(
		"blur",
		(event) =>
		{
			// Focus moving inside the page passes here too.
			if (event.target === window) listeners.abort();
		},
		options,
	);
}
