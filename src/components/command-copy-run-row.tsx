import {useTimedFlag} from "../hooks/use-timed-flag";
import {writeClipboardText} from "../lib/clipboard";
import {CdsButton} from "./ui/button";
import {Icon} from "./ui/icon";
import {Tooltip} from "./ui/tooltip";

/** How long Copy shows "Copied" with a check: upstream's copy hook default. */
const COPIED_MS = 2000;

/**
 * Upstream's popover command row (ca90db1b7 `Y`): a command in mono on a tinted pill, with Run in terminal when the
 * caller has a terminal to run it in, then Copy command. After copying only the tooltip and icon change, not the name.
 */
export function CommandCopyRunRow({command, onRun}: {command: string; onRun?: (command: string) => void})
{
	const [copied, showCopied] = useTimedFlag(COPIED_MS);
	return (
		<div className="flex h-control items-center gap-sm rounded bg-alpha-1 ps-md pe-0.5">
			<code className="me-auto font-mono-ui text-code text-primary">{command}</code>
			{onRun !== undefined && (
				<Tooltip content="Run in terminal">
					<CdsButton
						variant="ghost"
						size="sm"
						iconOnly
						icon={<Icon name="Play" size="auto-sm" />}
						aria-label="Run in terminal"
						onClick={() =>
						{
							onRun(command);
						}}
					/>
				</Tooltip>
			)}
			<Tooltip content={copied ? "Copied" : "Copy command"} closeOnClick={false}>
				<CdsButton
					variant="ghost"
					size="sm"
					iconOnly
					icon={<Icon name={copied ? "Check" : "Copy"} size="auto-sm" />}
					aria-label="Copy command"
					onClick={() =>
					{
						void writeClipboardText(command).then((ok) =>
						{
							if (ok) showCopied();
						});
					}}
				/>
			</Tooltip>
		</div>
	);
}
