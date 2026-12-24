/** Upstream `Ug`: the row to open after archiving `archivedId`: the next one listed, else the nearest above. */
export function adjacentRowAfterArchive(
	rowIds: readonly string[],
	archivedId: string,
	skip: (id: string) => boolean,
): string | null
{
	const index = rowIds.indexOf(archivedId);
	if (index === -1) return null;
	const candidates = [...rowIds.slice(index + 1), ...rowIds.slice(0, index).toReversed()];
	return candidates.find((id) => !skip(id)) ?? null;
}
