import {writeClipboardText} from "../lib/clipboard";
import {useToast} from "./toast-context";
import {MenuItem} from "./ui/menu";

/** The menu rows of a session bridged to claude.ai: open it there, or copy its link. */
export function RemoteControlLinkItems({url}: {url: string})
{
	const toast = useToast();
	return (
		<>
			<MenuItem
				onSelect={() =>
				{
					window.open(url, "_blank", "noopener,noreferrer");
				}}
			>
				Open in claude.ai
			</MenuItem>
			<MenuItem
				onSelect={() =>
				{
					// Upstream `Mv` stays silent when the copy fails.
					void writeClipboardText(url).then((copied) =>
					{
						if (copied)
							toast(
								{
									kind: "success",
									message: "Link copied",
								},
							);
					});
				}}
			>
				Copy link
			</MenuItem>
		</>
	);
}
