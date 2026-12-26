import type {SessionDiffFile} from "../../lib/api/session-diff";

const LARGE_DIFF_MAX_LINES = 20_000;
const LARGE_DIFF_PATCHLESS_MIN_FILES = 300;

/**
 * Upstream `NF`, which collapses every file of a large diff. The server leaves out patches that are too long, so a
 * diff also counts as large when a changed file has no patch and either no file has one, or there are more than 300
 * files and no patch has a hunk. `files` is the server's list, not the patches fetched since, so scrolling can't
 * change the answer.
 */
export function isLargeDiff(files: readonly SessionDiffFile[]): boolean
{
	const lines = files.reduce((sum, file) => sum + file.additions + file.deletions, 0);
	if (lines > LARGE_DIFF_MAX_LINES) return true;
	if (!files.some((file) => file.additions + file.deletions > 0 && !file.patch)) return false;
	if (files.every((file) => !file.patch)) return true;
	return (
		files.length > LARGE_DIFF_PATCHLESS_MIN_FILES &&
		!files.some((file) => file.patch !== null && /^@@/m.test(file.patch))
	);
}
