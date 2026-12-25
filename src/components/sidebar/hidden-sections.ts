import {useEffect} from "react";

import type {ManualSectionGroups, SidebarSectionGroups} from "../../lib/session-groups";
import type {SidebarSection} from "../../lib/sidebar-sections";
import {useToast} from "../toast-context";
import {clearRevealRow, useRevealRow} from "./reveal-row-store";
import type {SidebarSessionRow} from "./sidebar-session-row";

/** Every row of a section, past its Show more too, with its nested sessions. */
function everyRow({group}: ManualSectionGroups<SidebarSessionRow>): SidebarSessionRow[]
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
		const rows = everyRow(section);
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

/** Upstream `eT`: a row moved into a hidden section has nowhere to be revealed, so a toast says where it went. */
export function useHiddenSectionLanding(offScreen: ReadonlyMap<string, string>): void
{
	const toast = useToast();
	const revealId = useRevealRow()?.id;
	const name = revealId === undefined ? undefined : offScreen.get(revealId);
	useEffect(() =>
	{
		if (revealId === undefined || name === undefined) return;
		clearRevealRow(revealId);
		toast(
			{
				kind: "success",
				message: `Moved to hidden section “${name}”`,
				description: "To show the section, check it under Group and sort → Show.",
				uniqueKey: `landed-in-hidden-section:${revealId}`,
			},
		);
	}, [revealId, name, toast]);
}
