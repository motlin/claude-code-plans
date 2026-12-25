import {pageTitle} from "../lib/route-title";
import {createFileRoute, Link, useNavigate} from "@tanstack/react-router";
import {useSuspenseQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {z} from "zod";
import {planQueryOptions} from "../lib/api/plans";
import {apiFetch} from "../lib/api/client";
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

const PlanSaveResponse = z.object(
	{
		title: z.string(),
	},
);

export const Route = createFileRoute("/plan/$filename_/edit")(
	{
		component: PlanEditPage,
		loader: async ({context: {queryClient}, params}) =>
			queryClient.query(
				{
					...planQueryOptions(params.filename),
					staleTime: "static",
				},
			),
		head: ({loaderData}) => (
		{
			meta: [pageTitle(loaderData ? `Edit: ${loaderData.title}` : "Plan Not Found")],
		}),
	},
);

function PlanEditPage()
{
	const {filename: slug} = Route.useParams();
	const {data} = useSuspenseQuery(planQueryOptions(slug));
	const queryClient = useQueryClient();

	const initialMarkdown = data?.markdown ?? "";
	const editorRef = useRef<HTMLDivElement>(null);
	const [feedback, setFeedback] = useState<string | null>(null);

	const navigate = useNavigate();

	const saveMutation = useMutation(
		{
			mutationFn: async (markdown: string) =>
				apiFetch(
					`/api/plans/${encodeURIComponent(slug)}`,
					PlanSaveResponse,
					{
						method: "PUT",
						headers:
						{
							"Content-Type": "text/plain",
						},
						body: markdown,
					},
				),
			onSuccess: () =>
			{
				void queryClient.invalidateQueries(
					{
						queryKey: ["plans"],
					},
				);
				void queryClient.invalidateQueries(
					{
						queryKey: ["plans", slug],
					},
				);
			},
		},
	);

	const draft = useMarkdownDraft(initialMarkdown, saveMutation.mutateAsync);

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
			void navigate(
				{
					to: "/plan/$filename",
					params:
					{
						filename: slug,
					},
				},
			);
		}
		catch
		{
			setFeedback("Failed to save");
		}
	}, [draft, navigate, slug]);

	if (!data)
	{
		return (
			<div>
				<Link to="/plans" className="text-sm text-accent-100 hover:underline">
					&larr; All Plans
				</Link>
				<h1 className="mt-4 text-lg font-semibold">Plan Not Found</h1>
			</div>
		);
	}

	const saving = saveMutation.isPending;

	return (
		<div className="flex flex-col gap-4">
			<div className="flex items-center gap-4">
				<Link to="/plans" className="text-sm text-accent-100 hover:underline">
					&larr; All Plans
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
