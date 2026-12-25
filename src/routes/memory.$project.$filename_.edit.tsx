import {pageTitle} from "../lib/route-title";
import {createFileRoute, Link, useNavigate} from "@tanstack/react-router";
import {useSuspenseQuery} from "@tanstack/react-query";
import {memoryDetailQueryOptions} from "../lib/api/memories";
import {useMarkdownDraft} from "../hooks/use-markdown-draft";
import {fromMdSlug} from "../lib/md-slug";
import {SaveErrorBanner} from "../components/files/save-error-banner";
import {LeavePageGuard} from "../components/leave-session-guard";
import {lazy, Suspense, useRef} from "react";

const MarkdownEditor = lazy(async () =>
	import("../components/markdown-editor").then((m) => (
	{
		default: m.MarkdownEditor,
	})),
);

export const Route = createFileRoute("/memory/$project/$filename_/edit")(
	{
		component: MemoryEditPage,
		// Another file starts its own draft, so unsaved text is never saved to it.
		remountDeps: ({params}) => params,
		loader: async ({context: {queryClient}, params}) =>
			queryClient.query(
				{
					...memoryDetailQueryOptions(params.project, params.filename),
					staleTime: "static",
				},
			),
		head: ({params}) => (
		{
			meta: [pageTitle(`Edit: ${fromMdSlug(params.filename)}`)],
		}),
	},
);

function MemoryEditPage()
{
	const {project, filename: slug} = Route.useParams();
	const {data} = useSuspenseQuery(memoryDetailQueryOptions(project, slug));
	const draft = useMarkdownDraft(
		{
			file: data,
			target:
			{
				kind: "memory",
				url: `/api/projects/${encodeURIComponent(project)}/memories/${encodeURIComponent(slug)}`,
			},
			invalidates: ["projects", project, "memories"],
		},
	);
	const editorRef = useRef<HTMLDivElement>(null);
	const navigate = useNavigate();

	const handlePreview = async () =>
	{
		if (!(await draft.save())) return;
		void navigate(
			{
				to: "/memory/$project/$filename",
				params:
				{
					project,
					filename: slug,
				},
			},
		);
	};

	if (draft.missing)
	{
		return (
			<div>
				<Link to="/memories" className="text-sm text-accent-100 hover:underline">
					&larr; All Memories
				</Link>
				<h1 className="mt-4 text-lg font-semibold">Memory Not Found</h1>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-4">
			<div className="flex items-center gap-4">
				<Link to="/memories" className="text-sm text-accent-100 hover:underline">
					&larr; All Memories
				</Link>
				<button
					type="button"
					onClick={() =>
					{
						void handlePreview();
					}}
					className="text-sm text-accent-100 hover:underline"
				>
					Preview
				</button>
				<span className="text-xs text-t6">{data?.projectName}</span>
				<button
					type="button"
					onClick={() =>
					{
						void draft.save();
					}}
					disabled={draft.saving || draft.error !== null}
					className="rounded bg-accent-100 px-3 py-1 text-sm text-on-primary hover:bg-accent-100/90 disabled:opacity-50"
				>
					{draft.saving ? "Saving..." : "Save"}
				</button>
				{draft.saved && draft.error === null && <span className="text-sm text-success-000">Saved</span>}
			</div>
			{draft.error !== null && (
				<SaveErrorBanner
					error={draft.error}
					busy={draft.saving}
					inPaneHeaderLine={false}
					onDiscard={draft.discard}
					onRetry={() => void draft.retry()}
				/>
			)}
			<div ref={editorRef}>
				<Suspense fallback={<div className="text-t6 text-sm">Loading editor...</div>}>
					<MarkdownEditor key={draft.editorKey} markdown={draft.initial} onChange={draft.change} />
				</Suspense>
			</div>
			{draft.dirty && <LeavePageGuard name={fromMdSlug(slug)} viewerRef={editorRef} onDiscard={draft.discard} />}
		</div>
	);
}
