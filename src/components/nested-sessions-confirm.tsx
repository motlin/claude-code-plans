import {archiveFamilyLabel, nestedArchiveDescription} from "../lib/nested-archive-copy";
import {useNestedArchivePrompt} from "../lib/nested-archive-prompt";
import {ConfirmDialog} from "./confirm-dialog";

/** Upstream `NestedSessionsConfirm`: asks what archiving a family head does to its nested sessions. Mounted once, at the root. */
export function NestedSessionsConfirm()
{
	const prompt = useNestedArchivePrompt();
	if (prompt === null) return null;
	const {facts, open, answer} = prompt;
	return (
		<ConfirmDialog
			open={open}
			onOpenChange={(next) =>
			{
				if (!next) answer(null);
			}}
			title="Archive session?"
			body={nestedArchiveDescription(facts)}
			size="md"
			alternative={
			{
				label: archiveFamilyLabel(facts.nestedCount),
				onSelect: () =>
				{
					answer("all");
				},
			}}
			confirmLabel="Archive this session"
			initialFocus="confirm"
			onConfirm={() =>
			{
				answer("only");
			}}
		/>
	);
}
