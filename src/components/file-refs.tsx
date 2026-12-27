import {noop, useQuery} from "@tanstack/react-query";
import {type MouseEvent, type ReactNode, type RefCallback, useCallback, useContext, useMemo} from "react";

import {type ArtifactSummary, artifactsQueryOptions} from "../lib/api/artifacts";
import {fileRefTexts, mentionsArtifactUrl} from "../lib/client-markdown";
import {requestFileOpen, requestFolderReveal} from "../lib/file-open-requests";
import type {FileRef} from "../lib/file-refs";
import type {SessionFiles} from "../lib/session-files";
import {MarkdownArticle, PlainTextArticle} from "./markdown-article";
import {BlockedFileRef} from "./blocked-file-ref";
import {RenderErrorBoundary} from "./render-error-boundary";
import {useFocusSlot} from "./use-focus-slot";
import {useSessionChipLinks} from "./use-session-chip-links";
import {usePaneHost} from "./panes/pane-host-context";
import {FileRefsContext, FileRefsProvider} from "./file-refs-context";
import
{
	type FileRefButtonProps,
	fileRefButtonProps,
	useChangesFileOpener,
	useCheckedOpen,
	useDefaultAppOpen,
	useFileRefs,
	useOpenFileRef,
	useOpensInChanges,
	useSessionReposLoader,
} from "./use-file-ref-link";

/**
 * Transcript file refs for a session page: clicking one opens the file as a
 * preview tab in the Files pane (a folder mention reveals the folder in its
 * tree), opening the pane first when it is closed.
 */
export function SessionFileRefs({
	sessionId,
	cwd,
	sessionFiles,
	children,
}: {
	sessionId: string;
	cwd: string | undefined;
	sessionFiles: SessionFiles;
	children: ReactNode;
})
{
	const host = usePaneHost();
	const {openPane} = host;
	const sessionPaths = useMemo(() => sessionFiles.files.map((file) => file.absolutePath), [sessionFiles]);
	const open = useCallback(
		(ref: FileRef) =>
		{
			requestFileOpen(sessionId, ref);
			openPane("files");
		},
		[sessionId, openPane],
	);
	const openFolder = useCallback(
		(path: string) =>
		{
			requestFolderReveal(sessionId, path);
			openPane("files");
		},
		[sessionId, openPane],
	);
	const value = useMemo(
		() => (
		{
			sessionId,
			cwd,
			sessionPaths,
			open,
			openFolder,
		}),
		[sessionId, cwd, sessionPaths, open, openFolder],
	);
	return <FileRefsProvider value={value}>{children}</FileRefsProvider>;
}

export type RenderFileRef = (props: FileRefButtonProps | null) => ReactNode;

/**
 * A tool path outside the file roots, which only the Changes pane can show: a link there when the session's
 * repository that holds it has a pane for it, else `blocked`.
 */
function OutsideFileRefTarget({
	fileRef,
	render,
	blocked,
	focusSlot,
}: {
	fileRef: FileRef;
	render: RenderFileRef;
	blocked: ReactNode;
	focusSlot: RefCallback<HTMLElement>;
}): ReactNode
{
	const opensInChanges = useOpensInChanges(fileRef.path);
	const openInChanges = useChangesFileOpener();
	const openDefaultApp = useDefaultAppOpen();
	if (!opensInChanges) return blocked;
	return render(
		{
			...fileRefButtonProps(
				fileRef,
				(target, element) =>
				{
					openInChanges(target.path, element, noop);
				},
				openDefaultApp,
			),
			ref: focusSlot,
		},
	);
}

function ResolvedFileRefTarget({
	path,
	open,
	render,
	wrapBlocked,
	preferDiff,
}: {
	path: string;
	open: (ref: FileRef) => void;
	render: RenderFileRef;
	wrapBlocked: boolean;
	preferDiff: boolean;
}): ReactNode
{
	const texts = useMemo(() => [path], [path]);
	const ref = useFileRefs(texts).get(path);
	const openDefaultApp = useDefaultAppOpen();
	const openInChanges = useChangesFileOpener();
	const focusSlot = useFocusSlot();
	const repos = useSessionReposLoader();
	const loadRepos = () =>
	{
		void repos.load();
	};
	if (ref === undefined) return render(null);
	if (ref.block !== undefined)
	{
		const mayUnblock = preferDiff && ref.block === "outside_roots";
		// A tap can beat the request its touch started: it then opens the link that the repositories turn this into.
		const openOnceLoaded = (event: MouseEvent<HTMLElement>) =>
		{
			if (!repos.pending()) return;
			event.stopPropagation();
			openInChanges(ref.path, event.currentTarget, noop);
		};
		const blocked = wrapBlocked ? (
			<BlockedFileRef
				path={ref.path}
				block={ref.block}
				focusSlot={focusSlot}
				onReach={mayUnblock ? loadRepos : undefined}
				onClick={mayUnblock ? openOnceLoaded : undefined}
			>
				{render(null)}
				{/* Focus loads the repositories, which can swap this wrapper for a link: the link then takes the focus. */}
				{mayUnblock && <span ref={focusSlot} hidden />}
			</BlockedFileRef>
		) : (
			render(null)
		);
		return mayUnblock ? (
			<OutsideFileRefTarget fileRef={ref} render={render} blocked={blocked} focusSlot={focusSlot} />
		) : (
			blocked
		);
	}
	return render(
		{
			...fileRefButtonProps(
				ref,
				(target, element) =>
				{
					const openFile = () =>
					{
						open(target);
					};
					if (preferDiff) openInChanges(target.path, element, openFile);
					else openFile();
				},
				openDefaultApp,
			),
			...(preferDiff &&
			{
				onPointerEnter: loadRepos,
				onFocus: loadRepos,
			}),
		},
	);
}

/**
 * Renders a tool path, handing `render` button props once the path is
 * confirmed to exist (null until then, for a blocked path, and always null
 * outside a provider). With `wrapBlocked`, a blocked path's fallback sits in
 * upstream's disabled-reason wrapper (`Ia` > `Jr`). With `preferDiff`, a file
 * in the session's diff opens in the Changes pane instead, even one outside the
 * file roots that the Files pane can't open.
 */
export function FileRefTarget({
	path,
	render,
	wrapBlocked = false,
	preferDiff = false,
}: {
	path: string;
	render: RenderFileRef;
	wrapBlocked?: boolean;
	preferDiff?: boolean;
}): ReactNode
{
	const open = useOpenFileRef();
	return open === null ? (
		render(null)
	) : (
		<ResolvedFileRefTarget
			path={path}
			open={open}
			render={render}
			wrapBlocked={wrapBlocked}
			preferDiff={preferDiff}
		/>
	);
}

function artifactTitlesById(artifacts: ArtifactSummary[]): ReadonlyMap<string, string>
{
	return new Map(artifacts.map((artifact) => [artifact.id, artifact.title]));
}

/** Indexed artifact titles, fetched only when the prose links to an artifact. */
function useArtifactTitles(markdown: string): ReadonlyMap<string, string> | undefined
{
	const {data} = useQuery(
		{
			...artifactsQueryOptions,
			enabled: mentionsArtifactUrl(markdown),
			select: artifactTitlesById,
		},
	);
	return data;
}

function LinkedProseMarkdown({
	markdown,
	sessionId,
	open,
	smartQuotes,
	diagrams,
	reply,
}: {
	markdown: string;
	sessionId: string;
	open: (ref: FileRef) => void;
	smartQuotes: boolean;
	diagrams: boolean;
	reply: boolean;
})
{
	const texts = useMemo(() => fileRefTexts(markdown), [markdown]);
	const refs = useFileRefs(texts, true);
	const checkedOpen = useCheckedOpen(sessionId, open);
	const openDefaultApp = useDefaultAppOpen();
	const artifactTitles = useArtifactTitles(markdown);
	const {sessionLinks, sessionRows} = useSessionChipLinks(markdown);
	return (
		<MarkdownArticle
			markdown={markdown}
			fileRefs={refs}
			onFileRef={checkedOpen}
			onFileRefDefaultApp={openDefaultApp}
			artifactTitles={artifactTitles}
			sessionLinks={sessionLinks}
			sessionRows={sessionRows}
			currentSessionId={sessionId}
			smartQuotes={smartQuotes}
			zonedTimes={smartQuotes}
			shortcodes
			diagrams={diagrams}
			reply={reply}
		/>
	);
}

/**
 * Assistant prose whose inline-code paths become clickable file refs and whose `:shortcodes:` draw as emoji; with
 * `smartQuotes`, its quotes curl and its zoned clock times underline as
 * upstream's assistant text does. With `diagrams` (upstream's "diagram" context, assistant transcript text
 * only), mermaid fences draw as diagrams. With `reply` (the assistant transcript reply), the root carries
 * upstream's flat reply Prose attributes.
 */
export function ProseMarkdown({
	markdown,
	smartQuotes = false,
	diagrams = false,
	reply = false,
}: {
	markdown: string;
	smartQuotes?: boolean;
	diagrams?: boolean;
	reply?: boolean;
})
{
	const context = useContext(FileRefsContext);
	// Upstream's ChatText boundary (`bS`): a markdown crash falls back to the plain text until the text changes.
	return (
		<RenderErrorBoundary
			resetOn={markdown}
			fallback={<PlainTextArticle text={markdown} reply={reply} />}
			report={reportProseCrash}
		>
			{context === null ? (
				<MarkdownArticle
					markdown={markdown}
					smartQuotes={smartQuotes}
					zonedTimes={smartQuotes}
					shortcodes
					diagrams={diagrams}
					reply={reply}
				/>
			) : (
				<LinkedProseMarkdown
					markdown={markdown}
					sessionId={context.sessionId}
					open={context.open}
					smartQuotes={smartQuotes}
					diagrams={diagrams}
					reply={reply}
				/>
			)}
		</RenderErrorBoundary>
	);
}

function reportProseCrash(error: unknown)
{
	console.error("[chat-text]", error);
}
