import {type QueryClient, useQueryClient} from "@tanstack/react-query";
import {useCallback, useLayoutEffect, useRef} from "react";

import {fileRefStatusQueryOptions} from "../../lib/api/file-refs";
import {type CodeLinkOpener, isPathLink} from "../../lib/code-links";
import {joinPath} from "../../lib/file-refs";
import type {BreadcrumbFolder} from "./breadcrumb-folder-popover";

/** Upstream's `Ku`: what an import may leave off its file's name, tried in order. */
const PATH_SUFFIXES = ["", ".ts", ".tsx", ".js", ".jsx"];

/** The file that `link` names from `directory`, or null when there is none. `fresh` skips cached answers. */
async function findLinkedFile(
	queryClient: QueryClient,
	directory: string,
	link: string,
	fresh: boolean,
): Promise<string | null>
{
	if (link.endsWith("/")) return null;
	const path = joinPath(link.startsWith("/") ? "/" : directory, link);
	if (path === null) return null;
	const candidates = PATH_SUFFIXES.map((suffix) => `${path}${suffix}`);
	const statuses = await Promise.all(
		candidates.map(async (candidate) =>
		{
			const options = fileRefStatusQueryOptions(candidate);
			return queryClient.query(
				fresh
					?
						{
							...options,
							staleTime: 0,
						}
					: options,
			);
		}),
	);
	return candidates[statuses.indexOf("exists")] ?? null;
}

/**
 * Upstream's `Ju` (chunk cd2efac6e): opens the source view's URLs in a new tab, and its quoted paths, resolved against
 * `directory`, with `onOpenFile`. Without `onOpenFile` only URLs open.
 */
export function useCodeLinkOpener(
	path: string,
	directory: string,
	sessionId: string | undefined,
	onOpenFile: BreadcrumbFolder["onOpenFile"] | undefined,
): CodeLinkOpener
{
	const queryClient = useQueryClient();
	/** A new object for each file and session shown; null once the viewer is gone. */
	const shown = useRef<object | null>(null);
	useLayoutEffect(() =>
	{
		shown.current = {};
		return () =>
		{
			shown.current = null;
		};
	}, [path, sessionId]);
	// The editor asks again whenever this function changes.
	const findsPath = useCallback(
		async (link: string) => (await findLinkedFile(queryClient, directory, link, false)) !== null,
		[queryClient, directory],
	);

	const open = async (link: string): Promise<boolean> =>
	{
		if (!isPathLink(link))
		{
			window.open(link, "_blank", "noopener,noreferrer");
			return true;
		}
		const pressedIn = shown.current;
		// Like upstream, a failed lookup opens nothing.
		const file = await findLinkedFile(queryClient, directory, link, true).catch(() => null);
		if (file === null || onOpenFile === undefined || shown.current !== pressedIn) return false;
		onOpenFile(
			file,
			{
				pin: false,
			},
		);
		return true;
	};

	return {
		open,
		findsPath,
		opensPaths: onOpenFile !== undefined,
	};
}
