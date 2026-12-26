/*
 * 🔗 Finds the URLs and quoted paths that the Files source view links. Ported from upstream chunks cbd02b8f2 and
 * c9ca6a1ab.
 */

import {sanitizeHref} from "./link-href";

const URL_PATTERN = /(?:https?|HTTPS?):[/]{2}[^\s"'!*(){}|\\^<>`]*[^\s"':,.!?{}|\\^~[\]`()<>]/;
/** An absolute path, or one that starts with `./` or `../`, filling its quotes. */
const QUOTED_PATH_PATTERN = /(?<=(?<quote>["'`]))\.{0,2}\/(?!\/)[^"'`\s]*(?=\k<quote>)/;

/** Global, as CodeMirror's `MatchDecorator` requires. */
export const CODE_LINK = new RegExp(`${URL_PATTERN.source}|${QUOTED_PATH_PATTERN.source}`, "g");

/** Bidirectional and invisible controls, which can make a line read differently from its text. */
export const HIDDEN_CONTROL = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u061c]/;

/** Full stops from other scripts that browsers read as dots, and percent escapes. */
const MISLEADING_HOST = /[\u3002\uff0e\uff61%]/;

/** Whether a {@link CODE_LINK} match is a path instead of a URL. */
export function isPathLink(link: string): boolean
{
	return /^[./]/.test(link);
}

/** Whether the URL names its host plainly: no credentials, lookalike dots or escapes. */
function isPlainUrl(link: string): boolean
{
	const url = URL.parse(link);
	if (url === null || url.hostname === "" || url.username !== "" || url.password !== "") return false;
	const [authority = ""] = link.slice(link.indexOf("://") + 3).split(/[/?#]/, 1);
	return !MISLEADING_HOST.test(authority);
}

/** Whether a {@link CODE_LINK} match may be a link. */
export function isCodeLink(link: string): boolean
{
	return isPathLink(link) || (isPlainUrl(link) && sanitizeHref(link) !== null);
}

/** Opens the URLs and quoted paths that the Files source view marks as links. */
export interface CodeLinkOpener
{
	/** Returns false when nothing opened. */
	open(link: string): boolean | Promise<boolean>;
	/** Whether a path leads to a file. */
	findsPath?: (path: string) => Promise<boolean>;
	/** False when only URLs open. */
	opensPaths: boolean;
}
