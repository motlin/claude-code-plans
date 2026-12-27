import {type QueryKey, useQueryClient} from "@tanstack/react-query";
import {type RefObject, useCallback, useEffect, useMemo, useRef, useState} from "react";

import {useUnloadGuard} from "../../hooks/use-unload-guard";
import {FileSaveError, saveFileText} from "../../lib/api/file-edit";
import
{
	createSaveQueue,
	detachedSaveMessage,
	reportsDirty,
	retryEtag,
	type SaveError,
	type SaveReason,
} from "../../lib/source-save";
import {useToast} from "../toast-context";
import type {SourceEditorHandle} from "./source-editor";

/** Upstream's per-browser autosave preference (`useLocalStorage("epitaxy-thimble", true)`); no UI sets it. */
const AUTO_SAVE_PREF_KEY = "epitaxy-thimble";

function readAutoSavePref(): boolean
{
	try
	{
		const raw = localStorage.getItem(AUTO_SAVE_PREF_KEY);
		return raw === null || JSON.parse(raw) !== false;
	}
	catch
	{
		return true;
	}
}

function baseName(path: string): string
{
	return path.slice(path.lastIndexOf("/") + 1) || path;
}

interface DiskFile
{
	content: string;
	etag: string | null;
}

/**
 * Saving the Files source editor, upstream's shared viewer (`cd2efac6e`): the editor's flushes
 * go through upstream `gS`'s queue to `PUT /api/file/$` with the loaded version as `If-Match`,
 * a save updates the file query in place, and the pane's unsaved guard hears only upstream `om`
 * (dirty while autosave is off, or after a failed save).
 */
export function useSourceFileSave({
	path,
	queryKey,
	file,
	editable,
	lossy,
	editorRef,
	onEditStart,
	onDirtyChange,
	onSaved,
	write = saveFileText,
}: {
	path: string;
	queryKey: QueryKey;
	file: DiskFile | undefined;
	editable: boolean;
	lossy: boolean;
	editorRef: RefObject<SourceEditorHandle | null>;
	onEditStart: (() => void) | undefined;
	onDirtyChange: ((dirty: boolean) => void) | undefined;
	/** Runs after each write that reached the disk. */
	onSaved?: () => void;
	/** Where a save goes; the Files viewer's `PUT /api/file/$` unless the caller has its own route. */
	write?: (path: string, text: string, etag: string | null) => Promise<string | null>;
})
{
	const queryClient = useQueryClient();
	const toast = useToast();
	const [autoSavePref] = useState(readAutoSavePref);
	const autoSave = autoSavePref && !lossy;
	const [dirty, setDirty] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<SaveError | null>(null);

	// The version the editor started from; a refetch only moves it while there is no draft.
	const disk = useRef<DiskFile | null>(file ?? null);
	const dirtyRef = useRef(false);
	const errorRef = useRef<SaveError | null>(null);
	if (file !== undefined && (disk.current === null || !dirtyRef.current)) disk.current = file;
	// The `If-Match` for the next write when it is a banner retry rather than a save from the disk version.
	const retryIfMatch = useRef<
	{
		etag: string | null;
	} | null>(null);
	/** The editor whose text was last handed to the queue; null for an unmount flush, whose editor is gone. */
	const savedFrom = useRef<SourceEditorHandle | null>(null);
	const mounted = useRef(true);
	useEffect(() =>
	{
		mounted.current = true;
		return () =>
		{
			mounted.current = false;
		};
	}, []);

	const latest = useRef(
		{
			path,
			queryKey,
			file,
			onEditStart,
			onDirtyChange,
			onSaved,
			write,
		},
	);
	useEffect(() =>
	{
		latest.current =
		{
			path,
			queryKey,
			file,
			onEditStart,
			onDirtyChange,
			onSaved,
			write,
		};
	});

	const queue = useMemo(
		() =>
			createSaveQueue(
				{
					diskText: () => disk.current?.content ?? "",
					write: async (text) =>
					{
						const {path: target, queryKey: key, write: writeText} = latest.current;
						const ifMatch =
							retryIfMatch.current === null ? (disk.current?.etag ?? null) : retryIfMatch.current.etag;
						retryIfMatch.current = null;
						// The queue keeps only the latest text, so what it writes now came from this editor.
						const editor = savedFrom.current;
						editor?.saveStart();
						setSaving(true);
						try
						{
							const etag = await writeText(target, text, ifMatch);
							// A read that began before the write would bring the older text back.
							await queryClient.cancelQueries(
								{
									queryKey: key,
									exact: true,
								},
							);
							disk.current =
							{
								content: text,
								etag,
							};
							errorRef.current = null;
							setError(null);
							// Before the query changes, so the editor doesn't take its own save for a disk change.
							editor?.saveEnd(text);
							queryClient.setQueryData(key, (old: unknown) =>
								typeof old === "object" && old !== null && "content" in old
									?
										{
											...old,
											content: text,
											...(etag === null
												? {}
												:
													{
														etag,
													}),
										}
									: old,
							);
							latest.current.onSaved?.();
						}
						catch (failure)
						{
							const saveError =
								failure instanceof FileSaveError
									? failure.error
									:
										{
											kind: "writeFailed" as const,
											etag: ifMatch,
										};
							// Upstream `hS`: with the editor gone (an unmount flush), toast; otherwise the banner shows.
							if (mounted.current)
							{
								errorRef.current = saveError;
								setError(saveError);
							}
							else
							{
								toast(
									{
										kind: "error",
										message: detachedSaveMessage(saveError, baseName(target)),
									},
								);
							}
							editor?.saveEnd(null);
							throw failure;
						}
						finally
						{
							setSaving(false);
						}
					},
				},
			),
		[queryClient, toast],
	);
	const enqueue = useCallback(
		(text: string, reason: SaveReason) =>
		{
			savedFrom.current = editorRef.current;
			queue.save(text, reason);
		},
		[editorRef, queue],
	);

	const onChange = useCallback((nowDirty: boolean) =>
	{
		if (nowDirty && !dirtyRef.current) latest.current.onEditStart?.();
		dirtyRef.current = nowDirty;
		setDirty(nowDirty);
	}, []);

	const onSave = useCallback(
		(text: string, reason: SaveReason) =>
		{
			// Upstream `gS` stops saving (⌘S included) while a save error shows, until Discard or a retry.
			if (!editable || errorRef.current !== null) return;
			enqueue(text, reason);
		},
		[editable, enqueue],
	);

	const save = useCallback(() =>
	{
		const text = editorRef.current?.getValue();
		if (text !== undefined) onSave(text, "explicit");
	}, [editorRef, onSave]);

	/** Upstream `_S`: write the editor's text with the banner's `If-Match` (Try again / Override / Save anyway). */
	const retry = useCallback(() =>
	{
		const failed = errorRef.current;
		const text = editorRef.current?.getValue();
		if (!editable || failed === null || text === undefined) return;
		retryIfMatch.current =
		{
			etag: retryEtag(failed),
		};
		enqueue(text, "explicit");
	}, [editable, editorRef, enqueue]);

	// Upstream's missing → conflict flip: once the deleted file is back on disk, Override guards its new version.
	const fileEtag = file?.etag ?? null;
	useEffect(() =>
	{
		const readEtag = disk.current?.etag ?? null;
		if (error?.kind !== "missing" || fileEtag === null || fileEtag === readEtag) return;
		const flipped: SaveError =
		{
			kind: "conflict",
			etag: fileEtag,
		};
		errorRef.current = flipped;
		setError(flipped);
	}, [error, fileEtag]);

	/** Upstream `cS`: back to the disk contents, as last read even if that was under the draft, clearing the error. */
	const discard = useCallback(() =>
	{
		disk.current = latest.current.file ?? disk.current;
		editorRef.current?.reset(disk.current?.content ?? "");
		errorRef.current = null;
		setError(null);
		dirtyRef.current = false;
		setDirty(false);
	}, [editorRef]);

	const reported = editable && reportsDirty(dirty, autoSave, error);
	useUnloadGuard(reported);
	const reportedRef = useRef(false);
	useEffect(() =>
	{
		if (reportedRef.current === reported) return;
		reportedRef.current = reported;
		latest.current.onDirtyChange?.(reported);
	}, [reported]);
	useEffect(
		() => () =>
		{
			if (reportedRef.current) latest.current.onDirtyChange?.(false);
		},
		[],
	);

	return {
		autoSavePref,
		autoSave,
		dirty,
		saving,
		error,
		onChange,
		onSave,
		save,
		retry,
		discard,
	};
}
