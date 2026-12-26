/** The Changes pane's name on its tile, header and side panel tab: another repository's adds that repository's folder. */
export function changesPaneTitle(repo: string | undefined): string
{
	return repo === undefined ? "Changes" : `Changes: ${repo.slice(repo.lastIndexOf("/") + 1)}`;
}
