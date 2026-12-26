import {writeClipboardText} from "../../lib/clipboard";
import {type ToastOptions, useToast} from "../toast-context";
import type {LoadedText} from "./use-download-file";

/** Upstream's warning after copying lossy file contents, which it skips where the editor shows the lossy notice. */
export function lossyCopyWarning({lossy, editable}: LoadedText): ToastOptions | undefined
{
	if (!lossy || editable) return undefined;
	return {
		kind: "warning",
		message: "Some characters in this file couldn’t be read, so the copy has \uFFFD in their place.",
	};
}

/**
 * Upstream `we`: one success toast for every Copy row, which a `warning` replaces. The failure toast is a local extra.
 */
export function useCopyToClipboard(): (text: string, warning?: ToastOptions) => void
{
	const toast = useToast();
	return (text, warning) =>
	{
		void writeClipboardText(text).then((copied) =>
		{
			toast(
				copied
					? (warning ??
						{
							kind: "success",
							message: "Copied to clipboard.",
						})
					:
						{
							kind: "error",
							message: "Couldn’t copy to clipboard.",
						},
			);
		});
	};
}
