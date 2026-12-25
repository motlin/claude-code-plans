import {Menu as BaseMenu} from "@base-ui/react/menu";
import type {ReactNode} from "react";

import {POPUP_NOTE_CLASS, POPUP_SEARCH_CLASS} from "./popup-list-classes";

/** Makes the `MenuSub` inside it searchable: a `MenuSearch` as its content's header, over a `MenuSearchList`. */
export function MenuSearchProvider({children}: {children: ReactNode})
{
	return <BaseMenu.FilterProvider autoHighlight>{children}</BaseMenu.FilterProvider>;
}

/** The search field, which keeps focus while the arrow keys move through the rows. */
export function MenuSearch({label}: {label: string})
{
	return <BaseMenu.Input aria-label={label} placeholder={label} className={POPUP_SEARCH_CLASS} />;
}

/** The rows the search filters, and what to say when none match. */
export function MenuSearchList({children, emptyMessage}: {children: ReactNode; emptyMessage: string})
{
	return (
		<>
			<BaseMenu.List className="outline-none">{children}</BaseMenu.List>
			<BaseMenu.Empty className={POPUP_NOTE_CLASS}>{emptyMessage}</BaseMenu.Empty>
		</>
	);
}
