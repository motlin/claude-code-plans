import {type AttachSnippet, parseAttachSnippets, parseReplyLead} from "./attach-markers";
import {type DiffAnnotation, parseDiffAnnotations} from "./diff-annotation-markers";
import {cleanPromptText} from "./session-utils";

/** One run of a prompt bubble's body: plain prompt text, or a later reply block's inline quote. */
export interface PromptPiece
{
	kind: "quote" | "text";
	text: string;
}

/** A file or folder a sent prompt names in its leading `@"path"` tokens. */
export interface SentFile
{
	path: string;
	fileName: string;
	isDirectory: boolean;
}

/** Upstream shared-35 `uy`: one quoted token at the start of the text. */
const SENT_FILE_TOKEN = /^@"([^"\n]+)"(?:[ \n]|$)/;

/** Upstream c1128a44c `Ho`: peels the `@"path"` tokens a prompt starts with. */
function peelSentFiles(text: string):
{
	files: SentFile[];
	rest: string;
}
{
	const files: SentFile[] = [];
	let rest = text;
	for (let token = SENT_FILE_TOKEN.exec(rest); token !== null; token = SENT_FILE_TOKEN.exec(rest))
	{
		const path = token[1] ?? "";
		files.push(
			{
				path,
				fileName: path.split(/[/\\]/).findLast((segment) => segment !== "") ?? path,
				isDirectory: /[/\\]$/.test(path),
			},
		);
		rest = rest.slice(token[0].length);
	}
	return {
		files,
		rest: rest.trimStart(),
	};
}

/**
 * The prompt text minus harness tags, split like upstream's `Q`: an `<!-- reply -->` lead first (its quote
 * becomes the bubble's reply quote, later quotes stay inline), then each text run's `<!-- attach -->` blocks as
 * snippets and its diff comment blocks as annotations (`B` first, then the fences). What remains of the first text
 * run gives up the `@"path"` tokens it starts with as files.
 */
export function cleanPromptParts(text: string):
{
	replyQuote: string | null;
	snippets: AttachSnippet[];
	annotations: DiffAnnotation[];
	files: SentFile[];
	pieces: PromptPiece[];
	/** The pieces with the files' tokens still in the text, for callers that draw no tile for a file. */
	piecesWithFileTokens: PromptPiece[];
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
	const piecesWithFileTokens: PromptPiece[] = [];
	let files: SentFile[] | null = null;
	for (const run of runs)
	{
		if (run.kind === "quote")
		{
			pieces.push(run);
			piecesWithFileTokens.push(run);
			continue;
		}
		const attached = parseAttachSnippets(run.text);
		const parsed = parseDiffAnnotations(attached.rest);
		snippets.push(...attached.snippets);
		annotations.push(...parsed.annotations);
		if (!parsed.rest) continue;
		piecesWithFileTokens.push(
			{
				kind: "text",
				text: parsed.rest,
			},
		);
		let words = parsed.rest;
		if (files === null)
		{
			const peeled = peelSentFiles(parsed.rest);
			files = peeled.files;
			words = peeled.rest;
		}
		if (words)
			pieces.push(
				{
					kind: "text",
					text: words,
				},
			);
	}
	return {
		replyQuote: lead?.replyQuote ?? null,
		snippets,
		annotations,
		files: files ?? [],
		pieces,
		piecesWithFileTokens,
	};
}
