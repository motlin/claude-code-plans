import type {ReactNode, RefObject} from "react";

import type {AcceptedMention} from "../lib/composer-mentions";
import {ComposerMentionChip} from "./composer-mention-chip";

/** What the composer gives every chip: a left press selects it, its menu's Delete removes it. */
export interface MentionChipContext
{
	onPress: (mention: AcceptedMention) => void;
	onDelete: (mention: AcceptedMention) => void;
	/** Where focus returns when the chip's menu closes. */
	editorRef: RefObject<HTMLTextAreaElement | null>;
	/** The session's working directory; without it the menu holds only Delete. */
	cwd: string | undefined;
	bashMode: boolean;
}

/**
 * `text` (found at `offset` in the prompt) with every mention it fully holds wrapped in a chip,
 * `selected` painted as the selected one.
 */
export function paintMentions(
	text: string,
	offset: number,
	mentions: readonly AcceptedMention[],
	selected: AcceptedMention | undefined,
	context: MentionChipContext,
): ReactNode[]
{
	const end = offset + text.length;
	const inside = mentions
		.filter((mention) => mention.start >= offset && mention.end <= end)
		.toSorted((a, b) => a.start - b.start);
	const nodes: ReactNode[] = [];
	let cursor = offset;
	for (const mention of inside)
	{
		if (mention.start > cursor) nodes.push(text.slice(cursor - offset, mention.start - offset));
		nodes.push(
			<ComposerMentionChip
				key={mention.start}
				{...(mention.kind === "file"
					?
						{
							relPath: mention.relPath,
							isDirectory: mention.isDirectory,
						}
					:
						{
							relPath: mention.title,
							isDirectory: false,
							sessionId: mention.sessionId,
						})}
				selected={mention === selected}
				onPress={() =>
				{
					context.onPress(mention);
				}}
				onDelete={() =>
				{
					context.onDelete(mention);
				}}
				editorRef={context.editorRef}
				cwd={mention.kind === "file" ? context.cwd : undefined}
				text={text.slice(mention.start - offset, mention.end - offset)}
				bashMode={context.bashMode}
			/>,
		);
		cursor = mention.end;
	}
	if (cursor < end) nodes.push(text.slice(cursor - offset));
	return nodes;
}
