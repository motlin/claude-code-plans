import {formatCount} from "./pluralize";

/** The line under a capped commit list, or null when it holds every commit. */
export function olderCommitsNote(totalCommits: number, listedCommits: number): string | null
{
	const older = totalCommits - listedCommits;
	return older > 0 ? `${formatCount(older, "older commit")} not shown` : null;
}
