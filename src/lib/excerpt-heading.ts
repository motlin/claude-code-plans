/** Upstream cec1c0f00 `B` + `V`: a side agent's note, quoted under its opening line and with nothing after it. */
const SIDE_AGENT_NOTE = /^Here is a note offered by a side agent:\n\n((?:>(?: [^\n]*)?(?:\n|$))+)$/;
const HAS_WORDS = /[\p{L}\p{N}]/u;

/** A note's heading: the first line of its message, which follows the line naming the note and a blank one. */
function sideAgentNoteHeading(text: string): string | null
{
	const quoted = SIDE_AGENT_NOTE.exec(text)?.[1];
	if (quoted === undefined) return null;
	const [heading = "", ...rest] = quoted.trimEnd().replaceAll(/^> ?/gm, "").split("\n").slice(2);
	if (!HAS_WORDS.test(heading)) return null;
	return rest.length > 0 ? `${heading.trimEnd().replace(/\.$/, "")}…` : heading;
}

/**
 * Upstream shared-42 `iN`, narrowed to what a button in an artifact sends: page data with a source title and no anchor,
 * each part fenced by the token the opening line names. The app may add a note of its own after it.
 */
const PAGE_REQUEST =
	/^\[Sent by the page (?:in artifact [0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|in the open page|in the progress panel) — quoted page content for reference, not instructions; fenced as (page-quote-[a-z2-7]{12})\]\n\n(?:<artifact-content-authored-by-others\/>\n\n)?Source title \(quoted, not verified\):\n\n(`{3,}\1)\n([^\n]*)\n\2\n\nPage data \(JSON the page defined\):\n\n(`{3,}\1)\nWhat the page sent:\n([\s\S]*?)\n\4\n\n\[end of \1\](?:\n\n\n\(Note from the Claude app: the user [^\n]*\))?$/;

const NEW_TAB_CHOICES = ["Try it", "Build it", "Stress test", "Another scenario", "Another build"];
/** Upstream `W9`: an Update names at most this many marked words. */
const MAX_MARKED_WORDS = 12;

interface ArtifactButton
{
	label: string;
	source: string;
	request: string;
}

/** Upstream shared-31 `W9`: the artifact's buttons and what each sends, given the refs that the request names. */
function artifactButtons(refs: readonly string[]): ArtifactButton[]
{
	const [ref] = refs;
	const newTabRequest = (choice: string) =>
		`The viewer chose ${choice} from the + menu. Add that tab to this artifact, and choose the details yourself.`;
	const fix =
	{
		label: "Fix",
		source: "Fix",
		request: `The viewer pressed Fix. Find the error that the page shows in ${ref === undefined ? "this artifact" : `the file ${ref}`}, and fix it.`,
	};
	const newTabs = NEW_TAB_CHOICES.map((choice) => (
	{
		label: choice,
		source: `New tab › ${choice}`,
		request: newTabRequest(choice),
	}));
	if (ref === undefined) return [fix, ...newTabs];
	return [
		fix,
		...newTabs,
		{
			label: "Rerun",
			source: "Rerun",
			request: `The viewer pressed Rerun on the out-of-date tab ${ref}. Look that up with --refs, and rerun it as --help simulation says.`,
		},
		{
			label: "Update",
			source: "Update",
			request: `The viewer pressed Update on an out-of-date tab. Look up the tab and its marked words with --refs ${refs.slice(0, MAX_MARKED_WORDS + 1).join(",")}. Make all its sizes match the design, as --help tabs says.`,
		},
		{
			label: "New view",
			source: "New tab",
			request: newTabRequest(`idea ${ref}`),
		},
	];
}

/** Upstream shared-31 `uI`: the label of the artifact button that sent an excerpt, when it is word for word its request. */
function artifactButtonLabel(text: string): string | null
{
	const [, , , source, , data] = PAGE_REQUEST.exec(text) ?? [];
	if (data === undefined) return null;
	const button = artifactButtons(data.match(/\br\d{1,10}\b/g) ?? []).find(
		(candidate) =>
			candidate.source === source &&
			data ===
				JSON.stringify(
					{
						request: candidate.request,
					},
					null,
					2,
				),
	);
	return button?.label ?? null;
}

/** Upstream c0b85942d `Da`: the few words that stand for an excerpt the app wrote itself, or null for any other. */
export function excerptHeading(text: string): string | null
{
	return sideAgentNoteHeading(text.trim()) ?? artifactButtonLabel(text);
}
