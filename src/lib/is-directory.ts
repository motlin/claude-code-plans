import {stat} from "node:fs/promises";

/** Whether `path` is a directory that can be opened; false when it does not exist. */
export async function isDirectory(path: string): Promise<boolean>
{
	try
	{
		return (await stat(path)).isDirectory();
	}
	catch
	{
		return false;
	}
}
