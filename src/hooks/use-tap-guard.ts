import {useState} from "react";

/** Upstream's `od`: a click this soon after the send cell's face changed is the same press landing twice. */
export const TAP_GUARD_MS = 500;

export interface TapGuard
{
	/** Starts the guard's window, over again when it is already running. */
	arm: () => void;
	/** Whether a click now falls inside the window, so it should do nothing. */
	blocks: () => boolean;
}

function createTapGuard(): TapGuard
{
	let armedAt = Number.NEGATIVE_INFINITY;
	return {
		arm: () =>
		{
			armedAt = Date.now();
		},
		blocks: () => Date.now() - armedAt < TAP_GUARD_MS,
	};
}

/** Keeps a double-click on Send or Stop from also pressing the face that takes its place. */
export function useTapGuard(): TapGuard
{
	const [guard] = useState(createTapGuard);
	return guard;
}
