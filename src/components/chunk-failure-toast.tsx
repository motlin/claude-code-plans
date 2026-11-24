import {useContext, useEffect, useLayoutEffect, useRef, useSyncExternalStore} from "react";

import
{
	chunkErrorNoticeAction,
	chunkErrorNoticeCopy,
	chunkErrorNotices,
	dismissChunkErrorNotices,
	mountChunkErrorToastHost,
	serverChunkErrorNotices,
	subscribeChunkErrorNotices,
} from "../lib/chunk-error-notices";
import {ToastContext} from "./toast-context";

/**
 * Upstream `yn`: the page's one chunk-failure toast. Control-sized ErrorViews hand it their copy; it shows while
 * any of them does, persistent and neutral, with a Retry (or Reload) for all of them, and closing it keeps it
 * away for two minutes unless a new file fails.
 */
export function ChunkFailureToast()
{
	const toast = useContext(ToastContext);
	const notices = useSyncExternalStore(subscribeChunkErrorNotices, chunkErrorNotices, serverChunkErrorNotices);
	useLayoutEffect(mountChunkErrorToastHost, []);
	const online = typeof navigator === "undefined" || navigator.onLine;
	const copy = chunkErrorNoticeCopy(notices, online);
	const action = chunkErrorNoticeAction(notices, online);
	const run = useRef(action.run);
	run.current = action.run;
	const showing = notices.length > 0;
	useEffect(() =>
	{
		if (!showing || toast === null) return undefined;
		const controller = new AbortController();
		toast(
			{
				message: copy,
				kind: "success",
				durationMs: null,
				uniqueKey: "chunk-failure",
				signal: controller.signal,
				action:
				{
					label: action.label,
					onAction: () =>
					{
						run.current();
					},
				},
				onClose: dismissChunkErrorNotices,
			},
		);
		return () =>
		{
			controller.abort();
		};
	}, [showing, copy, action.label, toast]);
	return null;
}
