import {useEffect} from "react";

import type {SplitPinned} from "../../lib/pinned-sessions";
import {customGroupKey, type SessionGroup, type SidebarSectionGroups} from "../../lib/session-groups";
import type {SidebarSection} from "../../lib/sidebar-sections";
import {useToast} from "../toast-context";
import {clearRevealRow, useRevealRow} from "./reveal-row-store";
import type {SidebarSessionRow} from "./sidebar-session-row";

/** Every row of a section, past its Show more too, with its nested sessions. */
export function everyRow(group: SessionGroup<SidebarSessionRow>): SidebarSessionRow[]
{
	return [...group.sorted, ...[...group.allNested.values()].flat()];
}

/**
 * Upstream `Ur`: a hidden manual section leaves the list, unless one of its sessions is open, waits for you or
 * has failed. `temporaryKeys` holds the group keys of the hidden sections still listed, and `offScreen` each
 * session in the others with its section's name.
 */
export function dropHiddenSections(
	built: SidebarSectionGroups<SidebarSessionRow> | undefined,
	sections: readonly SidebarSection[],
	activeItemId: string | null,
):
{
	built: SidebarSectionGroups<SidebarSessionRow> | undefined;
	temporaryKeys: ReadonlySet<string>;
	offScreen: ReadonlyMap<string, string>;
}
{
	const temporaryKeys = new Set<string>();
	const offScreen = new Map<string, string>();
	if (built === undefined)
	{
		return {
			built,
			temporaryKeys,
			offScreen,
		};
	}
	const hiddenIds = new Set(sections.filter((section) => !section.shown).map((section) => section.id));
	const manual = built.manual.filter((section) =>
	{
		if (!hiddenIds.has(section.id)) return true;
		const rows = everyRow(section.group);
		// The blocked bucket holds both the rows waiting for input and the failed ones.
		if (rows.some((row) => row.sessionId === activeItemId || row.bucket === "blocked"))
		{
			temporaryKeys.add(section.group.key);
			return true;
		}
		for (const row of rows) offScreen.set(row.sessionId, section.group.label);
		return false;
	});
	return {
		built:
		{
			...built,
			manual,
		},
		temporaryKeys,
		offScreen,
	};
}

/** Whether a section on screen holds the row, shown or past its Show more, and so will reveal it. */
function isListed(
	sessionId: string,
	split: SplitPinned<SidebarSessionRow>,
	built: SidebarSectionGroups<SidebarSessionRow>,
): boolean
{
	const rows = [
		...split.pinned,
		...[...split.nested.values()].flat(),
		...built.manual.flatMap((section) => everyRow(section.group)),
		...built.sessions.flatMap((group) => everyRow(group)),
	];
	return rows.some((row) => row.sessionId === sessionId);
}

/**
 * Upstream `eT`: a row moved into a hidden section has nowhere to be revealed, so a toast says where it went.
 * Upstream leaves a request for a row that is not loaded pending until the row loads, however much later. Here the
 * section it is filed in answers at once when hidden, and any other request no section can meet is dropped as soon
 * as the list has loaded.
 */
export function useHiddenSectionLanding({
	split,
	built,
	sections,
	assignments,
	temporaryKeys,
	offScreen,
	loaded,
}: {
	split: SplitPinned<SidebarSessionRow> | undefined;
	built: SidebarSectionGroups<SidebarSessionRow> | undefined;
	sections: readonly SidebarSection[];
	assignments: Readonly<Record<string, string>>;
	temporaryKeys: ReadonlySet<string>;
	offScreen: ReadonlyMap<string, string>;
	/** False while the list's rows are still on their way. */
	loaded: boolean;
}): void
{
	const toast = useToast();
	const revealId = useRevealRow()?.id;
	const listed =
		revealId !== undefined && split !== undefined && built !== undefined && isListed(revealId, split, built);
	let name: string | undefined;
	if (revealId !== undefined && !listed)
	{
		const filedIn = sections.find((section) => section.id === assignments[revealId]);
		const filedOffScreen =
			filedIn !== undefined && !filedIn.shown && !temporaryKeys.has(customGroupKey(filedIn.id));
		name = offScreen.get(revealId) ?? (filedOffScreen ? filedIn.name : undefined);
	}
	const unmet = revealId !== undefined && !listed && (name !== undefined || loaded);
	useEffect(() =>
	{
		if (!unmet) return;
		clearRevealRow(revealId);
		if (name === undefined) return;
		toast(
			{
				kind: "success",
				message: `Moved to hidden section “${name}”`,
				description: "To show the section, check it under Group and sort → Show.",
				uniqueKey: `landed-in-hidden-section:${revealId}`,
			},
		);
	}, [unmet, revealId, name, toast]);
}
