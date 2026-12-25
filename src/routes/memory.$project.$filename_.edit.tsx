import {pageTitle} from "../lib/route-title";
import {createFileRoute, Link, useNavigate} from "@tanstack/react-router";
import {useSuspenseQuery} from "@tanstack/react-query";
import {memoryDetailQueryOptions, useSaveMemory} from "../lib/api/memories";
import {useMarkdownDraft} from "../hooks/use-markdown-draft";
import {fromMdSlug} from "../lib/md-slug";
import {LeavePageGuard} from "../components/leave-session-guard";
import {lazy, Suspense, useCallback, useRef, useState} from "react";

const MarkdownEditor = lazy(async () =>
	import("../components/markdown-editor").then((m) => (
	{
		default: m.MarkdownEditor,
	})),
);

export const Route = createFileRoute("/memory/$project/$filename_/edit")(
	{
		component: MemoryEditPage,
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
	const saveMutation = useSaveMemory(project, slug);
	const saving = saveMutation.isPending;

	const initialMarkdown = data?.markdown ?? "";
	const draft = useMarkdownDraft(initialMarkdown, saveMutation.mutateAsync);
	const editorRef = useRef<HTMLDivElement>(null);
	const [feedback, setFeedback] = useState<string | null>(null);

	const navigate = useNavigate();

	const handleSave = useCallback(async () =>
	{
		setFeedback(null);
		try
		{
			await draft.save();
			setFeedback("Saved");
		}
		catch
		{
			setFeedback("Failed to save");
		}
	}, [draft]);

	const handlePreview = useCallback(async () =>
	{
		try
		{
			await draft.save();
		}
		catch
		{
			setFeedback("Failed to save");
			return;
		}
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
	}, [draft, navigate, project, slug]);

	if (!data)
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
				<span className="text-xs text-t6">{data.projectName}</span>
				<button
					type="button"
					onClick={() =>
					{
						void handleSave();
					}}
					disabled={saving}
					className="rounded bg-accent-100 px-3 py-1 text-sm text-on-primary hover:bg-accent-100/90 disabled:opacity-50"
				>
					{saving ? "Saving..." : "Save"}
				</button>
				{feedback && (
					<span className={`text-sm ${feedback === "Saved" ? "text-success-000" : "text-danger-000"}`}>
						{feedback}
					</span>
				)}
			</div>
			<div ref={editorRef}>
				<Suspense fallback={<div className="text-t6 text-sm">Loading editor...</div>}>
					<MarkdownEditor key={initialMarkdown} markdown={initialMarkdown} onChange={draft.change} />
				</Suspense>
			</div>
			{draft.dirty && <LeavePageGuard name={fromMdSlug(slug)} viewerRef={editorRef} onDiscard={draft.discard} />}
		</div>
	);
}
