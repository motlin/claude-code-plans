import {pageTitle} from "../lib/route-title";
import {noop} from "@tanstack/react-query";
import {createFileRoute, useNavigate} from "@tanstack/react-router";
import {useRef, useState} from "react";
import {FileView} from "../components/files/file-view";
import {LeavePageGuard} from "../components/leave-session-guard";
import {decodeFilePath, encodeFilePath, fileViewQueryOptions} from "../lib/api/file";
import {imageContentType} from "../lib/file-preview";

export const Route = createFileRoute("/file/$")(
	{
		component: FileViewerPage,
		loader: async ({context: {queryClient}, params}) =>
		{
			const path = decodeFilePath(params._splat ?? "");
			if (path !== null && imageContentType(path) === null)
			{
				await queryClient.query(fileViewQueryOptions(path)).catch(noop);
			}
		},
		head: ({params}) =>
		{
			const path = decodeFilePath(params._splat ?? "");
			const filename = path?.split("/").at(-1) ?? "Invalid path";
			return {
				meta: [pageTitle(`File: ${filename}`)],
			};
		},
	},
);

function FileViewerPage()
{
	const {_splat: pathToken = ""} = Route.useParams();
	const navigate = useNavigate();
	const path = decodeFilePath(pathToken);
	const viewerRef = useRef<HTMLDivElement>(null);
	const [dirty, setDirty] = useState(false);

	if (path === null)
	{
		return <main className="p-6 text-body text-primary">A valid encoded file path is required.</main>;
	}
	return (
		<main className="mx-auto flex h-full max-w-[min(100%,96rem)] flex-col p-3">
			<FileView
				key={path}
				path={path}
				hashNavigation
				viewerRef={viewerRef}
				onDirtyChange={setDirty}
				onOpenFile={(sibling) =>
					void navigate(
						{
							to: "/file/$",
							params:
							{
								_splat: encodeFilePath(sibling),
							},
						},
					)
				}
			/>
			{dirty && (
				<LeavePageGuard
					name={path.slice(path.lastIndexOf("/") + 1)}
					viewerRef={viewerRef}
					onDiscard={() =>
					{
						setDirty(false);
					}}
				/>
			)}
		</main>
	);
}
