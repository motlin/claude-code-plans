import {sessionStateKindLabels} from "./schema-choices";
import {UNTITLED_SESSION_TITLE} from "./session-stand-in-title";

/**
 * Upstream's failed-titles copy (`Ar`, intl `k4J+Gf`): the first titled failure's name with how many failed, untitled
 * ones (null) counted too, or the plain error label without any.
 */
export function failedTitlesLabel(titles: readonly (string | null)[]): string
{
	if (titles.length === 0) return sessionStateKindLabels.error;
	const title = titles.find((candidate) => candidate !== null) ?? UNTITLED_SESSION_TITLE;
	return titles.length === 1 ? `“${title}” failed` : `${titles.length} failed, including “${title}”`;
}
