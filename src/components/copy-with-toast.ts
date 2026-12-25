import {writeClipboardText} from "../lib/clipboard";
import type {useToast} from "./toast-context";

type Toast = ReturnType<typeof useToast>;

/** Copies text and says so, naming what was copied. */
export async function copyWithToast(toast: Toast, text: string, what: string): Promise<void>
{
	const copied = await writeClipboardText(text);
	toast(
		copied
			?
				{
					kind: "success",
					message: `${what} copied to clipboard.`,
				}
			:
				{
					kind: "error",
					message: `Couldn’t copy the ${what.toLowerCase()}. Try again.`,
				},
	);
}
