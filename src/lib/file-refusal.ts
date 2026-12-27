/** Why the file itself could not be read, named in one line in place of the CLI's error text. */
export type FileRefusal = "missing" | "folder" | "binary";

/** Upstream `wm`: the CLI errors that name a problem with the file. */
const REFUSAL_PATTERNS: readonly (readonly [pattern: RegExp, refusal: FileRefusal])[] = [
	[/^File does not exist\. Note: your current working directory is /, "missing"],
	[/^EISDIR: illegal operation on a directory, read /, "folder"],
	[/^This tool cannot read binary files\. /, "binary"],
];

const REFUSABLE_TOOLS: ReadonlySet<string> = new Set(["Read", "Edit", "MultiEdit"]);

/** Upstream `Bu`: the file problem a failed Read, Edit or MultiEdit's result text names. */
export function fileRefusal(name: string, result: string | undefined): FileRefusal | undefined
{
	if (!REFUSABLE_TOOLS.has(name) || result === undefined) return undefined;
	return REFUSAL_PATTERNS.find(([pattern]) => pattern.test(result))?.[1];
}
