import {useQuery} from "@tanstack/react-query";
import {type RefObject, useState} from "react";

import {sessionBranchesQueryOptions} from "../lib/api/session-branches";
import {composerHoldsDraft, prefillEmptyComposer} from "../lib/context-attach";
import {useToast} from "./toast-context";
import {MenuItem, MenuRadioGroup, MenuRadioItem, MenuSub, MenuSubContent, MenuSubTrigger} from "./ui/menu";
import {MenuSearch, MenuSearchList, MenuSearchProvider} from "./ui/menu-search";
import {POPUP_NOTE_CLASS} from "./ui/popup-list-classes";

/** Upstream's refusal toasts, by prefill result; `refused` is a name outside `SAFE_BRANCH_NAME`. */
const SWITCH_BRANCH_REFUSALS =
{
	has_draft: "Can’t switch branches while the message box has a draft. You can send or clear it first.",
	unavailable: "Can’t switch branches until the message box is ready. Try again in a moment.",
	refused: "Couldn’t switch to that branch from here. You can ask Claude in the message box.",
} as const;

/** Upstream's `pt`: the branch names that may go into a prompt as they are. */
const SAFE_BRANCH_NAME = /^(?!.*\p{Default_Ignorable_Code_Point})[\p{Ll}\p{Lu}\p{Lo}\p{N}_./+#@=%,:-]{1,250}$/u;

/** The submenu's rows, mounted (and so fetched) only while it is open. */
function BranchRows({sessionId, onPick}: {sessionId: string; onPick: (branch: string) => void})
{
	const {data, isError} = useQuery(sessionBranchesQueryOptions(sessionId));
	if (data === undefined)
	{
		return (
			<div role="status" className={POPUP_NOTE_CLASS}>
				{isError ? "Couldn’t load branches." : "Loading branches…"}
			</div>
		);
	}
	const {branches, current} = data;
	return (
		<MenuSearchList emptyMessage="No branches match">
			<MenuRadioGroup
				value={current}
				onValueChange={(branch: string) =>
				{
					if (branch !== current) onPick(branch);
				}}
			>
				{branches.map((branch) => (
					<MenuRadioItem key={branch} value={branch} closeOnClick>
						{branch}
					</MenuRadioItem>
				))}
			</MenuRadioGroup>
		</MenuSearchList>
	);
}

/**
 * Upstream's Switch branch row: a pick puts the request into the empty message box, unsent, and never runs git. While
 * the box holds a draft it is a plain row that says why it can't.
 */
export function SwitchBranchMenu({
	sessionId,
	lastInserted,
	leaveFocus,
}: {
	sessionId: string;
	/** The text of the last pick, which the next one may replace; it outlives the menu. */
	lastInserted: RefObject<string | undefined>;
	/** Keeps focus in the message box when the menu closes. */
	leaveFocus: () => void;
})
{
	const toast = useToast();
	// Read once, as the menu opens.
	const [holdsDraft] = useState(() => composerHoldsDraft(sessionId, lastInserted.current));
	const refuse = (reason: keyof typeof SWITCH_BRANCH_REFUSALS) =>
	{
		toast(
			{
				kind: "warning",
				uniqueKey: "row-switch-branch-blocked",
				message: SWITCH_BRANCH_REFUSALS[reason],
			},
		);
	};
	if (holdsDraft)
	{
		return (
			<MenuItem
				onSelect={() =>
				{
					refuse("has_draft");
				}}
			>
				Switch branch
			</MenuItem>
		);
	}
	const pick = (branch: string) =>
	{
		if (!SAFE_BRANCH_NAME.test(branch))
		{
			refuse("refused");
			return;
		}
		const text = `Switch to the branch \`${branch}\`.`;
		const result = prefillEmptyComposer(
			sessionId,
			text,
			{
				replaceable: lastInserted.current,
				ignoreStrayEnter: true,
			},
		);
		if (result !== "inserted")
		{
			refuse(result);
			return;
		}
		lastInserted.current = text;
		leaveFocus();
	};
	return (
		<MenuSearchProvider>
			<MenuSub>
				<MenuSubTrigger value="Asks Claude">Switch branch</MenuSubTrigger>
				<MenuSubContent className="w-80" header={<MenuSearch label="Search branches…" />}>
					<BranchRows sessionId={sessionId} onPick={pick} />
				</MenuSubContent>
			</MenuSub>
		</MenuSearchProvider>
	);
}
