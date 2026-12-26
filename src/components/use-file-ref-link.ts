import {noop, type QueryClient, useQuery, useQueryClient} from "@tanstack/react-query";
import
{
	type KeyboardEvent,
	type MouseEvent,
	type RefCallback,
	useCallback,
	useContext,
	useMemo,
	useSyncExternalStore,
} from "react";

import {type FileRefStatus, fileRefStatusQueryOptions} from "../lib/api/file-refs";
import {sessionDiffQueryOptions, sessionDiffScopesQueryOptions, type SessionRepo} from "../lib/api/session-diff";
import {changesFileFor, scrollToDiffLine} from "../lib/diff-scroll-target";
import {type FileRef, type FileRefParser, folderMentionPath, parseFileRefText} from "../lib/file-refs";
import {markFileRefMissing, missingFileRefs, subscribeMissingFileRefs} from "../lib/missing-file-refs";
import {changesTileId, type DiffTileId, loadChangesScope} from "../lib/pane-layout";
import {relativeToCwd} from "./files/mention-path";
import {useOpenInDefaultApp} from "./use-open-in-default-app";
import {FileRefsContext, useFileRefsCwd} from "./file-refs-context";
import {useOptionalPaneHost} from "./panes/pane-host-context";
import {useSettings} from "./settings-context";
import {useResolvedFileRefs, EMPTY_REFS} from "./use-resolved-file-refs";

const NO_PATHS: readonly string[] = [];

const NO_SESSION = "";

/**
 * {@link useResolvedFileRefs} against the surrounding {@link FileRefsProvider};
 * empty outside one. With `linkMissing`, paths not found inside the roots link
 * too, until a click finds them missing.
 */
export function useFileRefs(
	texts: readonly string[],
	linkMissing = false,
	parse: FileRefParser = parseFileRefText,
): ReadonlyMap<string, FileRef>
{
	const context = useContext(FileRefsContext);
	const sessionId = context?.sessionId ?? NO_SESSION;
	const missingFiles = useSyncExternalStore(
		subscribeMissingFileRefs,
		() => missingFileRefs(sessionId),
		() => missingFileRefs(sessionId),
	);
	const refs = useResolvedFileRefs(
		context === null ? NO_PATHS : texts,
		context?.sessionPaths ?? NO_PATHS,
		[context?.cwd],
		{
			linkMissing,
			missingFiles,
			parse,
		},
	);
	return context === null ? EMPTY_REFS : refs;
}

/** Upstream's 150ms before a slow existence check marks the clicked ref busy. */
const BUSY_DELAY_MS = 150;

/** Settles as `work` does, marking `element` `aria-busy` if that takes over {@link BUSY_DELAY_MS}. */
async function whileBusy<T>(element: HTMLElement, work: Promise<T>): Promise<T>
{
	const busy = setTimeout(() =>
	{
		element.setAttribute("aria-busy", "true");
	}, BUSY_DELAY_MS);
	try
	{
		return await work;
	}
	finally
	{
		clearTimeout(busy);
		element.removeAttribute("aria-busy");
	}
}

export type CheckedOpenResult = "opened" | "missing" | "outside";

/**
 * Upstream's `rr` click for an optimistically linked ref: a file already known
 * to exist opens at once; otherwise its existence is rechecked (the ref turns
 * `aria-busy` if that takes over 150ms), then it opens or joins the session's
 * missing files, which re-renders it blocked.
 */
export function useCheckedOpen(
	sessionId: string,
	open: (ref: FileRef) => void,
): (ref: FileRef, element: HTMLElement) => Promise<CheckedOpenResult>
{
	const queryClient = useQueryClient();
	return useCallback(
		async (ref, element) =>
		{
			const options = fileRefStatusQueryOptions(ref.path);
			if (queryClient.getQueryData(options.queryKey) === "exists")
			{
				open(ref);
				return "opened";
			}
			let status: FileRefStatus;
			try
			{
				status = await whileBusy(
					element,
					queryClient.query(
						{
							...options,
							staleTime: 0,
						},
					),
				);
			}
			catch
			{
				// A failed check opens anyway; the Files pane reports what went wrong.
				status = "exists";
			}
			if (status === "exists")
			{
				open(ref);
				return "opened";
			}
			if (status === "outside") return "outside";
			markFileRefMissing(sessionId, ref.path);
			return "missing";
		},
		[queryClient, sessionId, open],
	);
}

/**
 * Upstream `Yn`'s ⌘/Ctrl-click: a ref inside the cwd opens with its default
 * app instead of the Files pane. Returns whether it took the click.
 */
export function useDefaultAppOpen(): (ref: FileRef) => boolean
{
	const cwd = useFileRefsCwd();
	const openInDefaultApp = useOpenInDefaultApp();
	return useCallback(
		(ref) =>
		{
			if (relativeToCwd(ref.path, cwd) === null) return false;
			openInDefaultApp(ref.path);
			return true;
		},
		[cwd, openInDefaultApp],
	);
}

/** The repository that holds `path`: the innermost, since a worktree may sit inside another repository. */
function repoHolding(path: string, repos: readonly SessionRepo[]): SessionRepo | undefined
{
	return repos
		.filter(({root}) => relativeToCwd(path, root) !== null)
		.toSorted((left, right) => right.root.length - left.root.length)[0];
}

/** Whether a Changes scope lists files by their exact path; the others match a unique path ending in it. */
function isExactScope(scope: string): boolean
{
	return scope === "uncommitted";
}

interface ChangesFile
{
	tileId: DiffTileId;
	/** Relative to its repository's root. */
	file: string;
	fuzzy: boolean;
}

/**
 * Upstream `Oq`'s lookup: the Changes pane and file that show `path`, or null when none does. It reads the cached diff
 * of the pane's scope and never fetches one. As upstream, a scope other than Uncommitted counts a diff that isn't
 * loaded, or is out of date, as listing the file; the pane loads it once open.
 */
function cachedChangesFile(
	queryClient: QueryClient,
	sessionId: string,
	path: string,
	hideWhitespace: boolean,
): ChangesFile | null
{
	const repos = queryClient.getQueryData(sessionDiffScopesQueryOptions(sessionId).queryKey)?.repos ?? [];
	const holder = repoHolding(path, repos);
	const repo = holder?.primary === false ? holder.root : undefined;
	const tileId = repo === undefined ? "changes" : changesTileId(repo);
	const scope = loadChangesScope(sessionId, tileId);
	const exact = isExactScope(scope);
	const diff = queryClient.getQueryState(
		sessionDiffQueryOptions(
			sessionId,
			scope,
			{
				hideWhitespace,
				repo,
			},
		).queryKey,
	);
	// The diff's paths are relative to its own root, which is above the cwd of a session in a subfolder.
	const listed =
		diff?.data === undefined
			? null
			: changesFileFor(
					path,
					diff.data.root,
					diff.data.files.map((candidate) => candidate.path),
					{
						exact,
					},
				);
	const unknown = diff?.data === undefined || diff.isInvalidated;
	const assumed = !exact && unknown && holder !== undefined ? relativeToCwd(path, holder.root) : null;
	const file = listed ?? assumed;
	return file === null
		? null
		:
			{
				tileId,
				file,
				fuzzy: !exact,
			};
}

interface SessionReposLoader
{
	/** Whether the repositories are still to load, so a file can't be placed yet; never outside a pane host. */
	pending: () => boolean;
	/** Loads them unless the rail or the pane already has, sharing a request under way; settles even when it fails. */
	load: () => Promise<void>;
}

/**
 * The session's repositories, which place a file in its Changes pane. For reaching a link (pointer or focus) or
 * clicking it rather than drawing it: the request reads the transcript and git.
 */
export function useSessionReposLoader(): SessionReposLoader
{
	const sessionId = useContext(FileRefsContext)?.sessionId;
	const canOpenPane = useOptionalPaneHost() !== null;
	const queryClient = useQueryClient();
	return useMemo(() =>
	{
		if (sessionId === undefined || !canOpenPane)
			return {
				pending: () => false,
				load: async () =>
				{
				},
			};
		const options = sessionDiffScopesQueryOptions(sessionId);
		return {
			pending: () => queryClient.getQueryData(options.queryKey) === undefined,
			load: async () =>
				queryClient
					.query(
						{
							...options,
							staleTime: Infinity,
						},
					)
					.then(noop, noop),
		};
	}, [sessionId, canOpenPane, queryClient]);
}

/**
 * Upstream `Oq`: opens the Changes pane of the file's repository scrolled to the file, or runs `otherwise` when
 * {@link cachedChangesFile} finds no pane for it. A click that beats the session's repositories waits for them first,
 * with `element` busy as in {@link useCheckedOpen}.
 */
export function useChangesFileOpener(): (path: string, element: HTMLElement, otherwise: () => void) => void
{
	const sessionId = useContext(FileRefsContext)?.sessionId;
	const openPane = useOptionalPaneHost()?.openPane;
	const hideWhitespace = useSettings().settings.diffHideWhitespace;
	const queryClient = useQueryClient();
	const repos = useSessionReposLoader();
	return useCallback(
		(path, element, otherwise) =>
		{
			if (sessionId === undefined || openPane === undefined)
			{
				otherwise();
				return;
			}
			const open = () =>
			{
				const target = cachedChangesFile(queryClient, sessionId, path, hideWhitespace);
				if (target === null)
				{
					otherwise();
					return;
				}
				const {tileId, file, fuzzy} = target;
				scrollToDiffLine(
					sessionId,
					file,
					{
						tileId: tileId === "changes" ? undefined : tileId,
						fuzzy,
					},
				);
				openPane(tileId);
			};
			if (repos.pending()) void whileBusy(element, repos.load()).then(open);
			else open();
		},
		[sessionId, openPane, hideWhitespace, queryClient, repos],
	);
}

/**
 * Whether {@link useChangesFileOpener} would open `path` (upstream `Oq`'s `probe`), kept current as the session's
 * repositories and diffs load.
 */
export function useOpensInChanges(path: string): boolean
{
	const sessionId = useContext(FileRefsContext)?.sessionId ?? NO_SESSION;
	const canOpenPane = useOptionalPaneHost() !== null;
	const hideWhitespace = useSettings().settings.diffHideWhitespace;
	const queryClient = useQueryClient();
	const subscribe = useCallback(
		(listener: () => void) => queryClient.getQueryCache().subscribe(listener),
		[queryClient],
	);
	return useSyncExternalStore(
		subscribe,
		() => canOpenPane && cachedChangesFile(queryClient, sessionId, path, hideWhitespace) !== null,
		() => false,
	);
}

/** The open handler of the surrounding {@link FileRefsProvider}, if any. */
export function useOpenFileRef(): ((ref: FileRef) => void) | null
{
	return useContext(FileRefsContext)?.open ?? null;
}

export interface FileRefActivationProps
{
	role: "button";
	tabIndex: 0;
	onClick: (event: MouseEvent<HTMLElement>) => void;
	onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/** A file ref's button behavior: click and Enter/Space open it, ⌘/Ctrl-click tries its default app first. */
export function fileRefActivationProps(
	ref: FileRef,
	open: (ref: FileRef, element: HTMLElement) => void,
	openDefaultApp: (ref: FileRef) => boolean,
): FileRefActivationProps
{
	return {
		role: "button",
		tabIndex: 0,
		onClick: (event) =>
		{
			event.stopPropagation();
			if ((event.metaKey || event.ctrlKey) && openDefaultApp(ref)) return;
			open(ref, event.currentTarget);
		},
		onKeyDown: (event) =>
		{
			if (event.key !== "Enter" && event.key !== " ") return;
			event.preventDefault();
			event.stopPropagation();
			open(ref, event.currentTarget);
		},
	};
}

export interface FileRefButtonProps extends FileRefActivationProps
{
	"data-file-ref": "";
	"data-testid": "file-ref-link";
	"data-file-path": string;
	"data-file-line"?: number;
	ref?: RefCallback<HTMLElement>;
	onPointerEnter?: () => void;
	onFocus?: () => void;
}

export function fileRefButtonProps(
	ref: FileRef,
	open: (ref: FileRef, element: HTMLElement) => void,
	openDefaultApp: (ref: FileRef) => boolean,
): FileRefButtonProps
{
	return {
		...fileRefActivationProps(ref, open, openDefaultApp),
		"data-file-ref": "",
		"data-testid": "file-ref-link",
		"data-file-path": ref.path,
		...(ref.line === undefined
			? {}
			:
				{
					"data-file-line": ref.line,
				}),
	};
}

const NO_REF = undefined;

/**
 * Upstream `Ir`'s state for one user-row code span, or an `@path` mention with `parseMentionPath` as
 * `parse`, inside a {@link FileRefsProvider}: its resolved ref (undefined until resolved or when it names no file), linked
 * optimistically until a click finds it missing, with button props whose click
 * and Enter/Space recheck existence (busy after 150ms).
 */
export function useUserCodeFileRef(
	text: string,
	parse: FileRefParser = parseFileRefText,
):
{
	ref: FileRef | undefined;
	buttonProps: (element: () => HTMLElement | null) => FileRefButtonProps | null;
}
{
	const context = useContext(FileRefsContext);
	const texts = useMemo(() => [text], [text]);
	const ref = useFileRefs(texts, true, parse).get(text) ?? NO_REF;
	const checkedOpen = useCheckedOpen(context?.sessionId ?? NO_SESSION, context?.open ?? noOpen);
	const openDefaultApp = useDefaultAppOpen();
	return {
		ref,
		buttonProps: (element) =>
			ref === undefined || ref.block !== undefined
				? null
				: fileRefButtonProps(
						ref,
						(target) =>
						{
							const node = element();
							if (node !== null) void checkedOpen(target, node);
						},
						openDefaultApp,
					),
	};
}

function noOpen()
{
}

/** Upstream `Cn`: a path ending in `/` never goes to the default app, so ⌘/Ctrl-click falls through to the plain open. */
function noDefaultApp(): boolean
{
	return false;
}

/**
 * Upstream `Fr`'s reveal path for a ref ending in `/`, for one user-row `@folder/` mention inside a
 * {@link FileRefsProvider} that can reveal folders: undefined until the server places the folder, then a
 * linked ref (click, ⌘/Ctrl-click and Enter/Space all reveal it in the Files tree), or a
 * ref blocked as outside the roots or missing.
 */
export function useUserFolderRef(target: string):
{
	ref: FileRef | undefined;
	buttonProps: FileRefButtonProps | null;
}
{
	const context = useContext(FileRefsContext);
	const openFolder = context?.openFolder;
	const path = openFolder === undefined ? null : folderMentionPath(target, context?.cwd);
	const {data: status} = useQuery(
		{
			...fileRefStatusQueryOptions(path ?? ""),
			enabled: path !== null,
		},
	);
	if (path === null || openFolder === undefined || status === undefined)
		return {
			ref: NO_REF,
			buttonProps: null,
		};
	if (status !== "folder")
		return {
			ref:
			{
				path,
				block: status === "outside" ? "outside_roots" : "missing",
			},
			buttonProps: null,
		};
	const ref: FileRef =
	{
		path,
	};
	return {
		ref,
		buttonProps: fileRefButtonProps(
			ref,
			() =>
			{
				openFolder(path);
			},
			noDefaultApp,
		),
	};
}
