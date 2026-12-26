import {Dialog} from "@base-ui/react/dialog";
import {type RefObject, type SubmitEvent, useRef, useState} from "react";

import {useEmojiShortcodeField} from "../hooks/use-emoji-shortcode-field";
import {useDialogBandBodyClass} from "./ui/dialog-band";
import {DialogHeader} from "./ui/dialog-header";
import {DIALOG_FOOTER_CLASS, useDialogPad} from "./ui/dialog-pad";
import {DialogPopup} from "./ui/dialog-popup";
import {DIALOG_NESTED_SCRIM_BLUR_CLASS, DIALOG_SURFACE_CLASS} from "./ui/dialog-classes";
import {useLayerClass} from "./ui/layer-depth";

const BUTTON_BASE_CLASS =
	"h-8 rounded-r6 px-3 text-body font-medium transition-colors hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";

/** The name field, a component of its own so its emoji shortcodes start when the dialog mounts it. */
function NameField({
	inputRef,
	label,
	name,
	onNameChange,
}: {
	inputRef: RefObject<HTMLInputElement | null>;
	label: string;
	name: string;
	onNameChange: (name: string) => void;
})
{
	const selectedRef = useRef(false);
	const emojiPopup = useEmojiShortcodeField(inputRef, onNameChange);
	return (
		<>
			<input
				ref={inputRef}
				type="text"
				data-testid="name-session"
				dir="auto"
				value={name}
				onChange={(event) =>
				{
					onNameChange(event.target.value);
				}}
				onFocus={(event) =>
				{
					if (selectedRef.current) return;
					selectedRef.current = true;
					event.currentTarget.select();
				}}
				aria-label={label}
				autoComplete="off"
				className="h-8 w-full rounded-r6 border border-strong bg-surface-1 px-2.5 text-body text-primary outline-none placeholder:text-t6 focus:border-accent-100/60"
			/>
			{emojiPopup}
		</>
	);
}

/**
 * claude.ai/code's small "Rename session" dialog (`vo`, opened from the ⌘K row card as
 * `CodeSessionRenameDialog`): no close X, one name field holding the current title with initial focus and
 * its text selected on first focus, Cancel, and a primary Save disabled while the name is blank. Saving a
 * blank or unchanged name only closes it.
 */
export function SessionRenameDialog({
	open,
	initialName,
	onClose,
	onRename,
	onClosed,
	finalFocus,
	title: titleOverride,
	fieldLabel = "Rename session",
	paletteOwned = false,
}: {
	open: boolean;
	initialName: string;
	onClose: () => void;
	/** Called with the trimmed name when it is non-blank and differs from `initialName`. */
	onRename: (name: string) => void;
	/** Called once the close animation has finished. */
	onClosed?: () => void;
	/** Where focus goes once the dialog closes. */
	finalFocus?: RefObject<HTMLElement | null>;
	/** Heading for renaming something other than a session, such as a terminal tab. */
	title?: string;
	/** The name field's accessible label. */
	fieldLabel?: string;
	/** Opened from the ⌘K palette, so it must not auto-close the palette (see palette-close-hold). */
	paletteOwned?: boolean;
})
{
	const layer = useLayerClass("modal");
	const [name, setName] = useState(initialName);
	const inputRef = useRef<HTMLInputElement>(null);
	const trimmed = name.trim();
	const pad = useDialogPad();
	const bandBody = useDialogBandBodyClass();
	// Upstream's palette caller passes no copy, so its rename dialog keeps the default "Rename session" at every flag state.
	const title = titleOverride ?? "Rename session";

	const submit = (event: SubmitEvent<HTMLFormElement>) =>
	{
		event.preventDefault();
		if (trimmed === "") return;
		if (trimmed !== initialName) onRename(trimmed);
		onClose();
	};

	return (
		<Dialog.Root
			open={open}
			onOpenChange={(isOpen) =>
			{
				if (!isOpen) onClose();
			}}
			onOpenChangeComplete={(isOpen) =>
			{
				if (!isOpen) onClosed?.();
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop
					className={`fixed inset-0 ${layer} bg-backdrop backdrop-blur-[2px] transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 motion-reduce:transition-none`}
				/>
				<DialogPopup
					initialFocus={inputRef}
					data-palette-owned={paletteOwned ? "" : undefined}
					{...(finalFocus === undefined
						? {}
						:
							{
								finalFocus,
							})}
					className={`${DIALOG_NESTED_SCRIM_BLUR_CLASS} fixed top-1/2 left-1/2 ${layer} flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-[400px] -translate-x-1/2 -translate-y-1/2 flex-col ${DIALOG_SURFACE_CLASS} text-body text-primary outline-none transition-[opacity,scale] duration-200 ease-out data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0 motion-reduce:transition-none`}
				>
					<form
						className={`flex min-h-0 flex-1 flex-col overflow-y-auto ${pad.p} ${pad.ring} ${bandBody}`}
						onSubmit={submit}
					>
						<DialogHeader
							title={title}
							showClose={false}
							offHeaderClassName="mb-4 flex items-start gap-2"
							offTitleClassName="text-[17px] leading-6 font-semibold break-words text-primary"
						/>
						<div className="grid gap-2">
							<NameField inputRef={inputRef} label={fieldLabel} name={name} onNameChange={setName} />
						</div>
						<div className={DIALOG_FOOTER_CLASS}>
							<button
								type="button"
								onClick={onClose}
								className={`${BUTTON_BASE_CLASS} border border-strong text-primary hover:bg-fill-ghost-hover`}
							>
								Cancel
							</button>
							<button
								type="submit"
								data-testid="name-session-submit"
								disabled={trimmed === ""}
								className={`${BUTTON_BASE_CLASS} bg-fill-primary text-on-primary hover:bg-fill-primary-hover disabled:pointer-events-none disabled:opacity-50`}
							>
								Save
							</button>
						</div>
					</form>
				</DialogPopup>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
