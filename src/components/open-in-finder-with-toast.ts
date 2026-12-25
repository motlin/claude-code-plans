import {openSessionInFinder} from "../lib/api/sessions";
import type {useToast} from "./toast-context";

/** Opens the session's own directory in Finder, with a toast when that fails. */
export function openInFinderWithToast(toast: ReturnType<typeof useToast>, sessionId: string): void
{
	openSessionInFinder(sessionId).catch(() =>
	{
		toast(
			{
				kind: "error",
				message: "Couldn’t open the folder in Finder.",
			},
		);
	});
}
