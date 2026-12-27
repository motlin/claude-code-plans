import {type CSSProperties, Fragment, type ReactNode} from "react";

import {ansiPartStyle, parseAnsiCodes} from "../../lib/ansi-codes";
import {type DiffOutputMode, type DiffOutputRun, diffOutputSegments} from "../../lib/diff-output-segments";
import {findSecrets, maskSecrets, type SecretMatch} from "../../lib/secret-mask";
import {SecretCloak} from "../secret-cloak";

/** One stretch of text with its paint; a run without `style` is drawn as bare text. */
interface PaintedRun
{
	text: string;
	style?: CSSProperties;
}

/** Upstream c5071af19 `Kn`: past this many characters a body's secrets are masked in place, not cloaked. */
const CLOAK_LIMIT = 262_144;

/** Upstream `_e`: the text carries ANSI escape sequences to paint. */
const ANSI_ESCAPE = "\u001b[";

const ESCAPE = "\u001b";

const ADDED_BACKGROUND = "var(--upstream-bg-git-added)";
const REMOVED_BACKGROUND = "var(--upstream-bg-git-removed)";

/** Upstream c479ba1bf `Lr`, `Rr` and `zr`: a painted line is a block as wide as the output, a painted word is inline. */
const DIFF_STYLES: Record<NonNullable<DiffOutputRun["paint"]>, CSSProperties> =
{
	added:
	{
		display: "block",
		background: ADDED_BACKGROUND,
	},
	removed:
	{
		display: "block",
		background: REMOVED_BACKGROUND,
	},
	"added-words":
	{
		background: ADDED_BACKGROUND,
	},
	"removed-words":
	{
		background: REMOVED_BACKGROUND,
	},
};

function ansiRuns(text: string): PaintedRun[]
{
	return parseAnsiCodes(text).map((part) =>
	{
		const style = ansiPartStyle(part);
		return Object.values(style).every((value) => value === undefined)
			?
				{
					text: part.text,
				}
			:
				{
					text: part.text,
					style,
				};
	});
}

/** The painted runs of an ANSI-styled or uncoloured diff text, or null when the text is all plain. */
function paintedRuns(text: string, diff: DiffOutputMode | undefined): PaintedRun[] | null
{
	if (text.includes(ANSI_ESCAPE)) return ansiRuns(text);
	if (diff === undefined || text.includes(ESCAPE)) return null;
	return (
		diffOutputSegments(text, diff)?.map(({text: runText, paint}) =>
			paint === undefined
				?
					{
						text: runText,
					}
				:
					{
						text: runText,
						style: DIFF_STYLES[paint],
					},
		) ?? null
	);
}

/** Upstream cb557955f `a` (`x`): plain runs through `renderPlain`, each secret as a cloak. */
function cloakPlain(
	text: string,
	secrets: readonly SecretMatch[],
	renderPlain: (text: string) => ReactNode,
): ReactNode[]
{
	if (secrets.length === 0) return [<Fragment key="p0">{renderPlain(text)}</Fragment>];
	const nodes: ReactNode[] = [];
	let cursor = 0;
	for (const secret of secrets)
	{
		if (secret.start > cursor)
			nodes.push(<Fragment key={`p${cursor}`}>{renderPlain(text.slice(cursor, secret.start))}</Fragment>);
		nodes.push(<SecretCloak key={`s${secret.start}`} match={secret} />);
		cursor = secret.end;
	}
	if (cursor < text.length) nodes.push(<Fragment key={`p${cursor}`}>{renderPlain(text.slice(cursor))}</Fragment>);
	return nodes;
}

/**
 * Upstream ca484ac3d `U`: painted runs, cut around each secret's cloak. A block run is one span holding its text and
 * cloaks; an inline run is a span per piece, with the cloak beside it.
 */
function drawRuns(runs: readonly PaintedRun[], secrets: readonly SecretMatch[]): ReactNode[]
{
	const nodes: ReactNode[] = [];
	let runStart = 0;
	let next = 0;
	let resumeAt = 0;
	for (const {text, style} of runs)
	{
		const runEnd = runStart + text.length;
		const isBlock = style?.display === "block";
		const pieces: ReactNode[] = [];
		const push = (from: number, to: number) =>
		{
			if (to <= from) return;
			const piece = text.slice(from - runStart, to - runStart);
			pieces.push(
				style === undefined || isBlock ? (
					piece
				) : (
					<span key={`t${from}`} style={style}>
						{piece}
					</span>
				),
			);
		};
		let from = Math.max(runStart, resumeAt);
		for (let secret = secrets[next]; secret !== undefined && secret.start < runEnd; secret = secrets[next])
		{
			push(from, secret.start);
			pieces.push(<SecretCloak key={`s${secret.start}`} match={secret} />);
			resumeAt = secret.end;
			from = Math.min(secret.end, runEnd);
			next++;
			if (secret.end > runEnd) break;
		}
		push(from, runEnd);
		if (!isBlock) nodes.push(...pieces);
		else if (pieces.length > 0)
			nodes.push(
				<span key={`b${runStart}`} style={style} data-code-line-group="">
					{pieces}
				</span>,
			);
		runStart = runEnd;
	}
	return nodes;
}

function identity(text: string): ReactNode
{
	return text;
}

/**
 * Upstream c5071af19 `Kn` (the transcript's plain text, `H`): ANSI SGR runs painted, every secret cloaked
 * behind its own reveal button, and plain (non-ANSI) runs handed to `renderPlain`, which tool bodies use to
 * link URLs. With `diff`, a text without any terminal escape has its diff hunks painted (ca484ac3d `tt`).
 * A body longer than 256 KiB holding a secret is masked in place instead.
 */
export function PlainText({
	children: text,
	diff,
	renderPlain = identity,
}: {
	children: string;
	diff?: DiffOutputMode | undefined;
	renderPlain?: (text: string) => ReactNode;
})
{
	const runs = paintedRuns(text, diff);
	const plain = runs === null ? text : runs.map((run) => run.text).join("");
	if (plain.length > CLOAK_LIMIT)
	{
		const masked = maskSecrets(plain);
		if (masked !== plain)
		{
			if (runs === null) return <>{renderPlain(masked)}</>;
			let cursor = 0;
			const maskedRuns = runs.map((run) =>
			{
				const slice = masked.slice(cursor, cursor + run.text.length);
				cursor += run.text.length;
				return {
					...run,
					text: slice,
				};
			});
			return <>{drawRuns(maskedRuns, [])}</>;
		}
	}
	const secrets = findSecrets(plain);
	return <>{runs === null ? cloakPlain(text, secrets, renderPlain) : drawRuns(runs, secrets)}</>;
}
