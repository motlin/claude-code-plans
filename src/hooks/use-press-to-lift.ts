import {useEffect, useEffectEvent, useState} from "react";

/** Upstream's `sa`: the keys that leave a lift alone. */
const KEYS_THAT_KEEP_THE_LIFT = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Insert"]);

function swallow(event: Event): void
{
	event.preventDefault();
	event.stopPropagation();
}

/** Upstream's `JG("Escape")`: the repeats of an Escape still held down do nothing, up to its release or a new press. */
function swallowHeldEscape(): void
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
			if (event.key === "Escape" && event.repeat) swallow(event);
			else listeners.abort();
		},
		options,
	);
	window.addEventListener(
		"keyup",
		(event) =>
		{
			if (event.key === "Escape") listeners.abort();
		},
		options,
	);
}

export interface PressToLiftOptions<Id extends string>
{
	/** The list's items; a lift ends silently when its item leaves them. */
	ids: readonly Id[];
	/** The attribute that marks an item's element and holds its id. */
	attribute: string;
	onLift: (id: Id) => void;
	/** `target` is the item clicked, which is `id` itself when it stays put. */
	onDrop: (id: Id, target: Id) => void;
	onCancel: (id: Id) => void;
}

/**
 * Upstream's `M` (shared-646): move an item without dragging. `lift` picks it up, the next click on an item
 * places it there and does nothing else, and a click elsewhere, a right-click or a key cancels. The listeners
 * sit on the window in the capture phase, ahead of any on the document, so a cancelling Escape reaches nothing else.
 */
export function usePressToLift<Id extends string>({
	ids,
	attribute,
	onLift,
	onDrop,
	onCancel,
}: PressToLiftOptions<Id>):
{
	lifted: Id | null;
	lift: (id: Id) => void;
}
{
	const [lifted, setLifted] = useState<Id | null>(null);
	if (lifted !== null && !ids.includes(lifted)) setLifted(null);

	const itemAt = useEffectEvent((event: Event): Id | undefined =>
	{
		if (!(event.target instanceof Element)) return undefined;
		const marked = event.target.closest(`[${attribute}]`)?.getAttribute(attribute);
		return ids.find((id) => id === marked);
	});
	const drop = useEffectEvent(onDrop);
	const cancel = useEffectEvent(onCancel);

	useEffect(() =>
	{
		if (lifted === null) return undefined;
		const listeners = new AbortController();
		const options =
		{
			capture: true,
			signal: listeners.signal,
		};
		const end = () =>
		{
			listeners.abort();
			setLifted(null);
		};
		const onPress = (event: Event) =>
		{
			if (itemAt(event) !== undefined) swallow(event);
		};
		window.addEventListener("pointerdown", onPress, options);
		window.addEventListener("mousedown", onPress, options);
		window.addEventListener("dblclick", onPress, options);
		window.addEventListener(
			"click",
			(event) =>
			{
				const target = itemAt(event);
				end();
				if (target === undefined)
				{
					cancel(lifted);
					return;
				}
				swallow(event);
				drop(lifted, target);
			},
			options,
		);
		window.addEventListener(
			"contextmenu",
			() =>
			{
				end();
				cancel(lifted);
			},
			options,
		);
		window.addEventListener(
			"keydown",
			(event) =>
			{
				if (KEYS_THAT_KEEP_THE_LIFT.has(event.key)) return;
				if (event.key === "Escape")
				{
					swallow(event);
					swallowHeldEscape();
				}
				end();
				cancel(lifted);
			},
			options,
		);
		return () =>
		{
			listeners.abort();
		};
	}, [lifted]);

	return {
		lifted,
		lift: (id) =>
		{
			setLifted(id);
			onLift(id);
		},
	};
}
