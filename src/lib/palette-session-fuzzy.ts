// Upstream's fuzzy session pass (c170e20a8 `Xe`/`qe`): the shared bitap filter over title, then names, PR and summary.
import {createPaletteFilter} from "./palette-matcher";

const KEYS = [
	{
		name: "titleLower",
		weight: 0.7,
	},
	{
		name: "textsLower",
		weight: 0.3,
	},
] as const;

/** Upstream's `Ae`. A query of 1-3 letters or digits outside the CJK scripts keeps the matcher's stricter default. */
const LOOSE_THRESHOLD = 0.35;
const SHORT_QUERY = /^[\p{L}\p{M}\p{N}]{1,3}$/u;
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;

interface LooseSession
{
	title: string;
	projectName: string;
	gitBranch?: string | undefined;
	recap?: string | undefined;
	pr?:
		|
		  {
				number: number;
		  }
		| undefined;
}

/** The sessions whose title, folder, branch, PR number or recap loosely match `query`, literal matches included. */
export function matchLooseSessions<T extends LooseSession>(sessions: readonly T[], query: string): T[]
{
	const trimmed = query.trim();
	if (trimmed === "") return [];
	const haystacks = sessions.map((session) => (
	{
		session,
		titleLower: session.title.toLowerCase(),
		textsLower: [
			session.projectName,
			session.gitBranch,
			session.pr === undefined ? undefined : `#${session.pr.number}`,
			session.recap,
		].flatMap((text) => (text ? [text.toLowerCase()] : [])),
	}));
	const options =
		SHORT_QUERY.test(trimmed) && !CJK.test(trimmed)
			? {}
			:
				{
					threshold: LOOSE_THRESHOLD,
				};
	return createPaletteFilter(haystacks, KEYS, options)(query).map(({item}) => item.session);
}
