import {useTimedFlag} from "../../hooks/use-timed-flag";
import {fileContentUrl} from "../../lib/api/file";
import {writeClipboardText} from "../../lib/clipboard";
import {PANE_HEADER_ICON_BUTTON_CLASS} from "../panes/pane-classes";
import {useToast} from "../toast-context";
import {CdsButton} from "../ui/button";
import {Icon} from "../ui/icon";
import {Tooltip} from "../ui/tooltip";

const COPIED_MS = 1500;

function CopyContentsButton({copyText}: {copyText: () => string})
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
					void writeClipboardText(copyText()).then((ok) =>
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

/** The viewer's Download file and Copy file contents icon buttons. Copy is absent without `copyText`, as for an image. */
export function FileButtons({path, copyText}: {path: string; copyText: (() => string) | undefined})
{
	return (
		<>
			<Tooltip content="Download file">
				<a
					href={fileContentUrl(
						path,
						{
							download: true,
						},
					)}
					download
					aria-label="Download file"
					className={PANE_HEADER_ICON_BUTTON_CLASS}
				>
					<Icon name="Download" size="sm" />
				</a>
			</Tooltip>
			{copyText !== undefined && <CopyContentsButton copyText={copyText} />}
		</>
	);
}
