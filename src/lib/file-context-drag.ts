import {COARSE_POINTER_QUERY} from "./use-phone-sheet";

/*
 * Upstream's drag protocol for attaching files to a chat (chunk c052e27aa). The DataTransfer carries only a marker
 * type; what a drop attaches stays in this module, so only a chat in the same window can take it.
 */

export const FILE_CONTEXT_MIME = "application/x-claude-file-context";

interface FileContextDrag
{
	/** The session whose files are dragged; only its own chat accepts them. */
	owner: string;
	absPaths: readonly string[];
	attach: () => void;
}

interface FileContextDragStart
{
	dataTransfer: Pick<DataTransfer, "setData" | "effectAllowed">;
	currentTarget: Pick<EventTarget, "addEventListener">;
	preventDefault: () => void;
}

interface FileContextDragOver
{
	dataTransfer: Pick<DataTransfer, "types">;
}

interface FileDrag
{
	dataTransfer: Pick<DataTransfer, "types" | "dropEffect">;
	preventDefault: () => void;
	stopPropagation: () => void;
}

let current: FileContextDrag | null = null;

function clearFileContextDrag(): void
{
	current = null;
}

/** Starts a drag of `absPaths` whose drop on the owner's chat calls `attach`; a touch pointer never drags. */
export function startFileContextDrag(
	event: FileContextDragStart,
	owner: string,
	absPaths: readonly string[],
	attach: () => void,
): void
{
	if (matchMedia(COARSE_POINTER_QUERY).matches)
	{
		event.preventDefault();
		return;
	}
	event.dataTransfer.setData(FILE_CONTEXT_MIME, "1");
	event.dataTransfer.effectAllowed = "copy";
	current =
	{
		owner,
		absPaths,
		attach,
	};
	event.currentTarget.addEventListener(
		"dragend",
		clearFileContextDrag,
		{
			once: true,
		},
	);
}

export function fileContextAccepts(event: FileContextDragOver, owner: string): boolean
{
	return current?.owner === owner && event.dataTransfer.types.includes(FILE_CONTEXT_MIME);
}

/** Attaches the dragged files and ends the drag, so a second drop does nothing. */
export function dropFileContext(): void
{
	const dropped = current;
	clearFileContextDrag();
	dropped?.attach();
}

/** Refuses OS files, so a drop here neither opens them in the browser nor reaches a drop target around it. */
export function refuseFileDrag(event: FileDrag): void
{
	if (!event.dataTransfer.types.includes("Files")) return;
	event.preventDefault();
	event.stopPropagation();
	event.dataTransfer.dropEffect = "none";
}
