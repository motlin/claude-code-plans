import {createContext, useCallback, useContext, type RefCallback, type UIEvent} from "react";

/** The session's tool region scroll offsets, keyed `callId.slot.top` and `callId.slot.left`; an absent key is 0. */
export const ToolOutputScrollStoreContext = createContext<Map<string, number> | null>(null);

/** The id of the call whose body is rendering, or a `!command`'s transcript entry, which scopes its regions' scroll offsets. */
export const ToolCallIdContext = createContext<string | null>(null);

function remember(store: Map<string, number>, key: string, offset: number)
{
	if (offset === 0) store.delete(key);
	else store.set(key, offset);
}

/**
 * Upstream `l3`: keeps a tool region's scroll offsets across remounts, under a slot that is unique within its call's
 * body. Restores once, when the element attaches: a settled body already has its full height then, so upstream's
 * per-frame retry isn't ported. Does nothing outside a transcript tool body.
 */
export function useToolOutputScroll(slot: string):
{
	ref: RefCallback<Element>;
	onScroll: (event: UIEvent) => void;
}
{
	const store = useContext(ToolOutputScrollStoreContext);
	const callId = useContext(ToolCallIdContext);
	const topKey = `${callId}.${slot}.top`;
	const leftKey = `${callId}.${slot}.left`;
	const ref = useCallback(
		(element: Element | null) =>
		{
			if (element === null || store === null || callId === null) return;
			const top = store.get(topKey);
			const left = store.get(leftKey);
			if (top !== undefined) element.scrollTop = top;
			if (left !== undefined) element.scrollLeft = left;
		},
		[store, callId, topKey, leftKey],
	);
	const onScroll = useCallback(
		({currentTarget}: UIEvent) =>
		{
			if (store === null || callId === null) return;
			remember(store, topKey, currentTarget.scrollTop);
			remember(store, leftKey, currentTarget.scrollLeft);
		},
		[store, callId, topKey, leftKey],
	);
	return {
		ref,
		onScroll,
	};
}
