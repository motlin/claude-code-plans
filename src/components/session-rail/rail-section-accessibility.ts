import type {Announcements, ScreenReaderInstructions, UniqueIdentifier} from "@dnd-kit/core";

import {RAIL_SECTION_TITLES, RailSectionIdSchema, type RailSectionId} from "../../lib/session-rail-store";

/** Upstream's strings for a section picked up, dropped and put back, the same for a click, a drag and the keyboard. */
export function railSectionMessages(shownIds: readonly RailSectionId[])
{
	const name = (id: UniqueIdentifier) =>
	{
		const parsed = RailSectionIdSchema.safeParse(id);
		return parsed.success ? RAIL_SECTION_TITLES[parsed.data] : String(id);
	};
	const where = (id: UniqueIdentifier) =>
		`section ${shownIds.findIndex((each) => each === id) + 1} of ${shownIds.length}`;
	return {
		pickedUp: (id: UniqueIdentifier) => `Picked up ${name(id)}. It is ${where(id)}.`,
		movedOver: (id: UniqueIdentifier, over: UniqueIdentifier) => `${name(id)} is now ${where(over)}.`,
		dropped: (id: UniqueIdentifier, over: UniqueIdentifier) => `Dropped ${name(id)} at ${where(over)}.`,
		canceled: (id: UniqueIdentifier) => `Canceled moving ${name(id)}.`,
	};
}

/** Upstream's screen-reader strings for dragging a rail section by pointer or keyboard. */
export function railSectionAccessibility(shownIds: readonly RailSectionId[]):
{
	screenReaderInstructions: ScreenReaderInstructions;
	announcements: Announcements;
}
{
	const messages = railSectionMessages(shownIds);
	return {
		screenReaderInstructions:
		{
			draggable:
				"To pick up a section, press Space or Enter. While it is picked up, press the up or down arrow key to move it, Space or Enter to drop it, or Escape to cancel.",
		},
		announcements:
		{
			onDragStart: ({active}) => messages.pickedUp(active.id),
			onDragOver: ({active, over}) => (over ? messages.movedOver(active.id, over.id) : undefined),
			onDragEnd: ({active, over}) => messages.dropped(active.id, over ? over.id : active.id),
			onDragCancel: ({active}) => messages.canceled(active.id),
		},
	};
}
