import {type AttachSnippet, parseAttachSnippets, parseReplyLead} from "./attach-markers";
import {type DiffAnnotation, parseDiffAnnotations} from "./diff-annotation-markers";
import {cleanPromptText} from "./session-utils";

/** One run of a prompt bubble's body: plain prompt text, or a later reply block's inline quote. */
export interface PromptPiece
{
	kind: "quote" | "text";
	text: string;
}

/**
 * The prompt text minus harness tags, split like upstream's `Q`: an `<!-- reply -->` lead first (its quote
 * becomes the bubble's reply quote, later quotes stay inline), then each text run's `<!-- attach -->` blocks as
 * snippets and its diff comment blocks as annotations (`B` first, then the fences).
 */
export function cleanPromptParts(text: string):
{
	replyQuote: string | null;
	snippets: AttachSnippet[];
	annotations: DiffAnnotation[];
	pieces: PromptPiece[];
}
{
	const cleaned = cleanPromptText(text);
	const lead = parseReplyLead(cleaned);
	const runs = lead?.parts ?? [
		{
			kind: "text" as const,
			text: cleaned,
		},
	];
	const snippets: AttachSnippet[] = [];
	const annotations: DiffAnnotation[] = [];
	const pieces: PromptPiece[] = [];
	for (const run of runs)
	{
		if (run.kind === "quote")
		{
			pieces.push(run);
			continue;
		}
		const attached = parseAttachSnippets(run.text);
		const parsed = parseDiffAnnotations(attached.rest);
		snippets.push(...attached.snippets);
		annotations.push(...parsed.annotations);
		if (parsed.rest)
			pieces.push(
				{
					kind: "text",
					text: parsed.rest,
				},
			);
	}
	return {
		replyQuote: lead?.replyQuote ?? null,
		snippets,
		annotations,
		pieces,
	};
}
