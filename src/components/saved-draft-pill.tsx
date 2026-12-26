import {lazy, Suspense, useRef, useState} from "react";

import {type ContextChip, savedDraftAriaLabel, updateContextChipText} from "../lib/context-attach";
import {ComposerPill} from "./composer-pill";
import {RemoveSavedDraftConfirm} from "./remove-saved-draft-confirm";
import {Icon} from "./ui/icon";
import {MenuItem} from "./ui/menu";

// The editor loads only when the pill opens, keeping its dialog out of the composer chunk.
const SavedDraftDialog = lazy(async () =>
	import("./saved-draft-dialog").then((module) => (
	{
		default: module.SavedDraftDialog,
	})),
);

/**
 * Upstream's "Saved draft" pill (cc4a5adb7 `va` → `ya`): a stored draft too long to restore inline. Click or
 * menu Edit opens its editor; ×, Delete/Backspace and menu Remove ask first, since it is the only copy.
 * While an upload is in flight it is view-only: no remove, and the editor can't save.
 */
export function SavedDraftPill({
	sessionId,
	chip,
	restored,
	readOnly,
	onRemove,
}: {
	sessionId: string;
	chip: ContextChip;
	restored: boolean;
	readOnly: boolean;
	/** Removes the chip, handing focus from `item` to its neighbour or the prompt. */
	onRemove: (item: Element | null) => void;
})
{
	const bodyRef = useRef<HTMLButtonElement>(null);
	// Upstream keys the dialog `${id}:${opening}`, so every open remounts it.
	const [opening, setOpening] = useState<number | null>(null);
	const opens = useRef(0);
	const [confirmRemove, setConfirmRemove] = useState(false);
	const text = chip.text ?? "";
	const open = () =>
	{
		opens.current += 1;
		setOpening(opens.current);
	};
	const requestRemove = () =>
	{
		setConfirmRemove(true);
	};
	const remove = () =>
	{
		onRemove(bodyRef.current?.closest("[data-cds-attachment]") ?? null);
	};
	return (
		<ComposerPill
			value={chip.id}
			thumbnail={<Icon name="Note" customSize={12} />}
			label="Saved draft"
			ariaLabel={savedDraftAriaLabel(text.length)}
			detail={readOnly ? "Click to view." : "Click to edit."}
			quiet
			wideLabel
			opensDialog
			restored={restored}
			menuItems={<MenuItem onSelect={open}>Edit</MenuItem>}
			bodyRef={bodyRef}
			onClick={open}
			{...(readOnly
				? {}
				:
					{
						onRequestRemove: requestRemove,
					})}
		>
			<RemoveSavedDraftConfirm open={confirmRemove} onOpenChange={setConfirmRemove} onConfirm={remove} />
			{opening === null ? null : (
				<Suspense fallback={null}>
					<SavedDraftDialog
						key={`${chip.id}:${opening}`}
						text={text}
						readOnly={readOnly}
						onSave={(next) =>
						{
							updateContextChipText(sessionId, chip.id, next);
						}}
						onRemove={remove}
						onClose={() =>
						{
							setOpening(null);
						}}
						finalFocus={() => (bodyRef.current?.isConnected === true ? bodyRef.current : true)}
					/>
				</Suspense>
			)}
		</ComposerPill>
	);
}
