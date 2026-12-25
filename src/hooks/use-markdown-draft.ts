import {type QueryKey, useQueryClient} from "@tanstack/react-query";
import {useState} from "react";
import {flushSync} from "react-dom";

import {FileSaveError, saveEditableMarkdown} from "../lib/api/file-edit";
import {type EditableMarkdownTarget, mtimeEtag} from "../lib/file-edit";
import {retryEtag, type SaveError} from "../lib/source-save";
import {useUnloadGuard} from "./use-unload-guard";

/** The file as its query last read it; null when it is not on disk. */
type MarkdownFile =
{
	markdown: string;
	mtime: string | null;
} | null;

interface Version
{
	markdown: string;
	etag: string | null;
}

interface DraftState
{
	/** The last query result taken into account. */
	seen: MarkdownFile;
	/** The version the draft started from, which a save must still find on disk. */
	base: Version | null;
	/** The newest version known to be on disk; differs from `base` once the file changed under unsaved text. */
	disk: Version | null;
	draft: string;
	/** What the editor was mounted with; `editorKey` changes with it to remount the editor. */
	initial: string;
	editorKey: number;
	saving: boolean;
	/** Whether the last save went through. */
	saved: boolean;
	/** Why the draft can't be saved as is; saves stop until Discard or a retry. */
	error: SaveError | null;
}

function versionOf(file: MarkdownFile): Version | null
{
	return (
		file &&
		{
			markdown: file.markdown,
			etag: file.mtime === null ? null : mtimeEtag(new Date(file.mtime)),
		}
	);
}

function isDirty({base, draft}: DraftState): boolean
{
	return base !== null && draft !== base.markdown;
}

/** Drops the draft for what is on disk. */
function startFromDisk(state: DraftState): DraftState
{
	const markdown = state.disk?.markdown ?? "";
	return {
		...state,
		base: state.disk,
		draft: markdown,
		initial: markdown,
		editorKey: state.editorKey + 1,
		saved: false,
		error: null,
	};
}

/** Takes in a new query result: it replaces a clean draft, and leaves unsaved text alone but flags the change. */
function readFromDisk(state: DraftState, file: MarkdownFile): DraftState
{
	const disk = versionOf(file);
	const next =
	{
		...state,
		seen: file,
		disk,
	};
	if (disk !== null && (disk.markdown === state.base?.markdown || disk.markdown === state.draft))
		return {
			...next,
			base: disk,
			error: null,
		};
	if (!isDirty(state)) return startFromDisk(next);
	return {
		...next,
		error:
			disk === null
				?
					{
						kind: "missing",
					}
				:
					{
						kind: "conflict",
						etag: disk.etag,
					},
	};
}

/**
 * The unsaved text of a markdown edit page. A save sends the version the text started from as `If-Match`, so it never
 * replaces a newer file; `error` is what the save banner shows then, or as soon as `file` changes under unsaved text.
 * While `dirty`, reloading or closing the tab asks first.
 */
export function useMarkdownDraft({
	file,
	target,
	invalidates,
}: {
	file: MarkdownFile;
	target: EditableMarkdownTarget;
	/** The queries to read again once a save shows what is on disk. */
	invalidates: QueryKey;
}):
{
	/** Whether there is neither a file nor unsaved text to show. */
	missing: boolean;
	dirty: boolean;
	saving: boolean;
	saved: boolean;
	error: SaveError | null;
	initial: string;
	editorKey: number;
	change: (draft: string) => void;
	/** Goes back to what is on disk. */
	discard: () => void;
	/** Resolves to whether the file now holds the text; does nothing when it already did, or while `error` shows. */
	save: () => Promise<boolean>;
	/** The banner's Try again, Override or Save anyway. */
	retry: () => Promise<boolean>;
}
{
	const queryClient = useQueryClient();
	const [state, setState] = useState<DraftState>(() =>
	{
		const version = versionOf(file);
		const markdown = version?.markdown ?? "";
		return {
			seen: file,
			base: version,
			disk: version,
			draft: markdown,
			initial: markdown,
			editorKey: 0,
			saving: false,
			saved: false,
			error: null,
		};
	});
	// A result that arrives during a save may already hold the saved text, so it waits for the save to settle.
	if (file !== state.seen && !state.saving) setState(readFromDisk(state, file));

	const dirty = isDirty(state);
	useUnloadGuard(dirty);

	const write = async (ifMatch: string | null): Promise<boolean> =>
	{
		const {draft} = state;
		setState((current) => (
		{
			...current,
			saving: true,
			saved: false,
		}));
		let error: SaveError | null = null;
		let etag: string | null = null;
		try
		{
			etag = await saveEditableMarkdown(target, draft, ifMatch);
		}
		catch (failure)
		{
			if (!(failure instanceof FileSaveError)) throw failure;
			({error} = failure);
		}
		const version =
		{
			markdown: draft,
			etag,
		};
		// Drawn before the caller goes on, so its own navigation isn't asked about.
		flushSync(() =>
		{
			setState((current) => (
			{
				...current,
				...(error === null
					?
						{
							base: version,
							disk: version,
							saved: true,
						}
					: {}),
				saving: false,
				error,
			}));
		});
		void queryClient.invalidateQueries(
			{
				queryKey: invalidates,
			},
		);
		return error === null;
	};

	return {
		missing: state.base === null,
		dirty,
		saving: state.saving,
		saved: state.saved,
		error: dirty ? state.error : null,
		initial: state.initial,
		editorKey: state.editorKey,
		change: (draft) =>
		{
			setState((current) => (
			{
				...current,
				draft,
			}));
		},
		discard: () =>
		{
			setState(startFromDisk);
		},
		save: async () =>
		{
			if (state.saving) return false;
			if (!dirty)
			{
				setState((current) => (
				{
					...current,
					saved: true,
				}));
				return true;
			}
			return state.error === null && write(state.base?.etag ?? null);
		},
		retry: async () => state.error !== null && !state.saving && write(retryEtag(state.error)),
	};
}
