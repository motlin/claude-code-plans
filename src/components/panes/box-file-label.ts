import {fileBaseName} from "../files/mention-path";

/** Upstream `St`: a file name longer than this stands alone on the face. */
const LABELLED_NAME_MAX_LENGTH = 12;

/** Upstream `St`'s full label, which is also the composer's placeholder. */
export function boxFileLabel(path: string): string
{
	return `Ask Claude about ${fileBaseName(path)}`;
}

/** The idle pill's label. */
export function boxFaceLabel(path: string | null): string
{
	if (path === null) return "Ask Claude";
	const name = fileBaseName(path);
	return name.length > LABELLED_NAME_MAX_LENGTH ? name : boxFileLabel(path);
}
