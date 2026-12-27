import {closeSync, mkdtempSync, openSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

/**
 * Calls `run` with a file descriptor that reads `input`, for the `stdio` of a synchronous child process. The `input`
 * option feeds the child through a socket instead, and the child waits for that socket to close. On macOS a jq once
 * never saw the close, and the blocked worker hung the whole test run, since a synchronous spawn also stops test
 * timeouts. A file ends by itself.
 */
export function withStdinFile<Result>(input: string | Buffer, run: (stdin: number) => Result): Result
{
	const directory = mkdtempSync(join(tmpdir(), "stdin-file-"));
	try
	{
		const file = join(directory, "stdin");
		writeFileSync(file, input);
		const stdin = openSync(file, "r");
		try
		{
			return run(stdin);
		}
		finally
		{
			closeSync(stdin);
		}
	}
	finally
	{
		rmSync(
			directory,
			{
				recursive: true,
			},
		);
	}
}
