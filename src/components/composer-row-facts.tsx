import type {ReactNode} from "react";

import type {ComposerRowFacts as Facts} from "../lib/composer-row-facts";
import {useAfterMenuClose} from "./sidebar/use-after-menu-close";
import
{
	PLACE_CHIP_LABEL_CLASS,
	ROW_FACT_BUTTON_CLASS,
	ROW_FACT_BUTTON_WORDS_CLASS,
	ROW_FACT_MADE_UP_BRANCH_CLASS,
	ROW_FACT_NAMED_WIDTH_CLASS,
	ROW_FACT_PLACE_BESIDE_BRANCH_WIDTH_CLASS,
	ROW_FACT_PLACE_WIDTH_CLASS,
	ROW_FACT_PLAIN_CLASS,
	ROW_FACT_PLAIN_WORDS_CLASS,
	ROW_FACTS_CLASS,
} from "./composer-tokens";
import {Icon, type IconName} from "./ui/icon";
import {Menu, MenuContent, MenuTrigger} from "./ui/menu";
import {Tooltip} from "./ui/tooltip";

/**
 * A fact's menu rows. `later` holds an action that moves focus itself until the menu has closed; `leaveFocus` keeps
 * focus where an action has just put it.
 */
type RowFactMenu = (focus: Pick<ReturnType<typeof useAfterMenuClose>, "later" | "leaveFocus">) => ReactNode;

/** Whether a fact's words are cut short, or hidden down to the icon by a narrow row. */
function wordsClipped(button: HTMLElement): boolean
{
	const words = button.lastElementChild;
	const label = words?.firstElementChild;
	return [words, label].some(
		(element) =>
			element instanceof HTMLElement &&
			(element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight),
	);
}

/** One fact of the session chin: a ghost button opening its menu, or plain text when it offers nothing. */
function RowFact({
	fact,
	name,
	icon,
	label,
	widthClass,
	menu,
	onReach,
}: {
	/** The end of upstream's `composer-row-*` test id. */
	fact: "folder" | "environment" | "branch";
	name: string;
	icon: IconName;
	label: string;
	/** When the words narrow or hide. */
	widthClass: string;
	menu: RowFactMenu | undefined;
	/** The pointer or focus arrived on the button, so its menu may open next. */
	onReach?: (() => void) | undefined;
})
{
	const {later, leaveFocus, menuProps, contentProps} = useAfterMenuClose();
	const testId = `composer-row-${fact}`;
	const words = <span className={PLACE_CHIP_LABEL_CLASS}>{label}</span>;
	if (menu === undefined)
	{
		return (
			<span data-testid={testId} title={label} className={ROW_FACT_PLAIN_CLASS}>
				<span className="-mx-1 flex shrink-0">
					<Icon name={icon} size="sm" />
				</span>
				<span className={`${ROW_FACT_PLAIN_WORDS_CLASS} ${widthClass}`}>{words}</span>
			</span>
		);
	}
	return (
		<Menu {...menuProps}>
			<Tooltip content={label} side="top" openWhen={wordsClipped} suppressAfterPopup>
				<MenuTrigger
					data-cds="Button"
					data-testid={testId}
					aria-label={`${name}: ${label}`}
					className={ROW_FACT_BUTTON_CLASS}
					onPointerEnter={onReach}
					onFocus={onReach}
				>
					<span className="-ms-1 inline-flex">
						<Icon name={icon} size="sm" className="-me-1" />
					</span>
					<span className={`${ROW_FACT_BUTTON_WORDS_CLASS} ${widthClass}`}>{words}</span>
				</MenuTrigger>
			</Tooltip>
			<MenuContent side="top" align="start" {...contentProps}>
				{menu(
					{
						later,
						leaveFocus,
					},
				)}
			</MenuContent>
		</Menu>
	);
}

/** Upstream's `composer-row-facts`: the session's folder, place and branch at the start of its chin. */
export function ComposerRowFacts({
	facts: {folder, place, branch},
	menus,
	onReachBranch,
}: {
	facts: Facts;
	/** Each fact's menu rows; a fact without them is plain text. */
	menus?:
	{
		folder?: RowFactMenu | undefined;
		place?: RowFactMenu | undefined;
		branch?: RowFactMenu | undefined;
	};
	/** The pointer or focus arrived on the branch button. */
	onReachBranch?: () => void;
})
{
	return (
		<div data-testid="composer-row-facts" className={ROW_FACTS_CLASS}>
			{folder !== null && (
				<RowFact
					fact="folder"
					name="Folder"
					icon="Folder"
					label={folder.label}
					widthClass={ROW_FACT_NAMED_WIDTH_CLASS}
					menu={menus?.folder}
				/>
			)}
			<RowFact
				fact="environment"
				name="Environment"
				icon="Computer"
				label={place.label}
				widthClass={
					branch !== null && !branch.madeUp
						? ROW_FACT_PLACE_BESIDE_BRANCH_WIDTH_CLASS
						: ROW_FACT_PLACE_WIDTH_CLASS
				}
				menu={menus?.place}
			/>
			{branch !== null && (
				<RowFact
					fact="branch"
					name="Branch"
					icon="GitBranch"
					label={branch.label}
					widthClass={branch.madeUp ? ROW_FACT_MADE_UP_BRANCH_CLASS : ROW_FACT_NAMED_WIDTH_CLASS}
					menu={menus?.branch}
					onReach={onReachBranch}
				/>
			)}
		</div>
	);
}
