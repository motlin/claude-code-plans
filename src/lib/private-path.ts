// Port of upstream claude.ai/code's private-path filter for tool row metas (`Ar`
// in c52b02f3f, `Vp` and `pR` in shared-6, `Jn`, `pC` and `rm` in shared-m-w-0,
// bundle-2026-11-10-imgctx). Upstream's minified names are given in comments for
// cross-reference. Its walk over `cd <dir>` words is left out: it only matters for
// shell commands, and the values checked here are server names and resource URIs.

const PRIVATE_CLAUDE_DIRECTORY = /\.claude[. ]*(?:\/\.?)*\/(?:projects[. ]*\/[^/\s]|agent-memory)/;

/** Xn: a Windows 8.3 short name such as `CLAUDE~1`, which can hide any directory. */
const SHORT_NAME = /[^\s/:~]~\d+(?:\.[^\s/:]*)?\/+[^\s/]/;

/** ko and Ox */
const MEMORY_DIRECTORIES = [
	/\/mnt\/\.auto-memory(\/|$)/,
	/^\/mnt\/memory(\/|$)/,
	/^\/tmp\/claude\/memory(\/|$)/,
	/\/\.claude\/agent-memory(?:-local)?(\/|$)/,
	/\/local-agent-mode-sessions\/[^/]+\/[^/]+\/(memory|spaces\/[^/]+\/memory|agent\/memory)(\/|$)/,
	/\/\.claude\/projects\/[^/]+\/(memory|tiny_memory)(\/|$)/,
];

/** ZP */
const ABSOLUTE_PATHS = /(?:[A-Za-z]:[/\\]|\/)[^\s'"]+/g;

/** pR */
function isMemoryPath(path: string): boolean
{
	return MEMORY_DIRECTORIES.some((pattern) => pattern.test(path));
}

/** kr: the path as written, then with its `.`, `..` and empty segments resolved. */
function isPrivateAbsolutePath(path: string): boolean
{
	// Windows ignores dots and spaces at the end of a segment.
	const segments = path
		.split("/")
		.map((segment) => (segment === "." || segment === ".." ? segment : segment.replace(/[. ]+$/, "")));
	const written = segments.join("/");
	if (SHORT_NAME.test(written) || isMemoryPath(written)) return true;

	const resolved: string[] = [];
	for (const segment of segments)
	{
		if (segment === "..") resolved.pop();
		else if (segment !== "." && segment !== "") resolved.push(segment);
	}
	return isMemoryPath(`/${resolved.join("/")}`);
}

/** Ar: whether the text names a Claude transcript or memory path, which upstream keeps off tool rows. */
export function hasPrivatePath(text: string): boolean
{
	const lowercase = text.replace(/\p{Default_Ignorable_Code_Point}/gu, "").toLowerCase();
	// Backslashes are either Windows separators or shell escapes.
	return [lowercase.replaceAll("\\", "/"), lowercase.replace(/["'`\\]/g, "")].some(
		(candidate) =>
			PRIVATE_CLAUDE_DIRECTORY.test(candidate) ||
			SHORT_NAME.test(candidate) ||
			(candidate.match(ABSOLUTE_PATHS) ?? []).some((path) =>
				isPrivateAbsolutePath(path.replace(/[,;|&>]+$/, "")),
			),
	);
}
