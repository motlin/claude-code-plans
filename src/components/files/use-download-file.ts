import {fileContentUrl} from "../../lib/api/file";
import {saveBlob, saveUrl} from "../../lib/save-download";
import {useToast} from "../toast-context";

/** A file's text as the viewer shows it, with any unsaved edits. */
export interface LoadedText
{
	text: string;
	/** Decoding replaced invalid UTF-8, so the text is not the file's exact contents. */
	lossy: boolean;
	/** The source editor can save the file, so the viewer already shows a notice about lossy text. */
	editable: boolean;
}

/** Upstream's description of a failed read, by the status the file API answered; null when it could not be reached. */
function failureDescription(status: number | null): string
{
	if (status === 404) return "This file is no longer available.";
	if (status === 403)
		return "This file is outside this session’s folders. You can ask Claude to copy it into one of them, then download the copy.";
	return "Couldn’t read this file. You can try again, or ask Claude to check it.";
}

/**
 * Download file, as upstream's `dh`: exact loaded text is saved as shown, without a request. For anything else the
 * local server has the exact bytes, so it streams them; lossy text is only the fallback for when it can't.
 */
export function useDownloadFile(): (path: string, loaded?: LoadedText) => void
{
	const toast = useToast();
	return (path, loaded) =>
	{
		const name = path.slice(path.lastIndexOf("/") + 1);
		const saveText = (text: string) =>
		{
			saveBlob(
				new Blob(
					[text],
					{
						type: "application/octet-stream",
					},
				),
				name,
			);
		};
		if (loaded !== undefined && !loaded.lossy)
		{
			saveText(loaded.text);
			return;
		}

		const url = fileContentUrl(
			path,
			{
				download: true,
			},
		);
		const reportFailure = (status: number | null) =>
		{
			if (loaded !== undefined)
			{
				saveText(loaded.text);
				toast(
					{
						kind: "warning",
						message:
							"Some characters in this file couldn’t be read, so the download has \uFFFD in their place.",
					},
				);
				return;
			}
			toast(
				{
					kind: "error",
					message: `Couldn’t download ${name}`,
					description: failureDescription(status),
					uniqueKey: `epitaxy-download-failed:pane:${name}`,
				},
			);
		};
		// A failed `<a download>` says nothing in the page, so ask first.
		void fetch(
			url,
			{
				method: "HEAD",
				credentials: "same-origin",
			},
		).then(
			(response) =>
			{
				if (response.ok) saveUrl(url);
				else reportFailure(response.status);
			},
			() =>
			{
				reportFailure(null);
			},
		);
	};
}
