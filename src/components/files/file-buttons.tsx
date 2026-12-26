import {useTimedFlag} from "../../hooks/use-timed-flag";
import {writeClipboardText} from "../../lib/clipboard";
import {useToast} from "../toast-context";
import {CdsButton} from "../ui/button";
import {Icon} from "../ui/icon";
import {Tooltip} from "../ui/tooltip";
import {type LoadedText, useDownloadFile} from "./use-download-file";

const COPIED_MS = 1500;

function CopyContentsButton({readLoaded}: {readLoaded: () => LoadedText})
{
	const [copied, showCopied] = useTimedFlag(COPIED_MS);
	const toast = useToast();
	return (
		<Tooltip content="Copy file contents">
			<CdsButton
				variant="ghost"
				iconOnly
				icon={<Icon name={copied ? "Check" : "Copy"} size="sm" />}
				aria-label="Copy file contents"
				onClick={() =>
				{
					void writeClipboardText(readLoaded().text).then((ok) =>
					{
						if (ok) showCopied();
						else
							toast(
								{
									kind: "error",
									message: "Couldn’t copy to clipboard.",
								},
							);
					});
				}}
			/>
		</Tooltip>
	);
}

/**
 * The viewer's Download file and Copy file contents icon buttons. `readLoaded` reads the shown text at the click; Copy
 * is absent without it, as for an image.
 */
export function FileButtons({path, readLoaded}: {path: string; readLoaded: (() => LoadedText) | undefined})
{
	const download = useDownloadFile();
	return (
		<>
			<Tooltip content="Download file">
				<CdsButton
					variant="ghost"
					iconOnly
					icon={<Icon name="Download" size="sm" />}
					aria-label="Download file"
					onClick={() =>
					{
						download(path, readLoaded?.());
					}}
				/>
			</Tooltip>
			{readLoaded !== undefined && <CopyContentsButton readLoaded={readLoaded} />}
		</>
	);
}
