import {readFile} from "node:fs/promises";
import {parseJsonText} from "./json-text";

const warned = new Set<string>();

/** Log a problem with a file on disk the first time it is seen, not on every read. */
export function warnOnce(message: string): void
{
	if (warned.has(message)) return;
	warned.add(message);
	console.warn(message);
}

/**
 * A JSON file's value, or undefined when it cannot be read or parsed. A parse failure is logged without the parser's
 * message, which quotes the file: settings files can hold secrets.
 */
export async function readJson(path: string): Promise<unknown>
{
	let text: string;
	try
	{
		text = await readFile(path, "utf-8");
	}
	catch
	{
		return undefined;
	}
	try
	{
		return parseJsonText(text);
	}
	catch
	{
		warnOnce(`Cannot parse ${path} as JSON; reading it as missing.`);
		return undefined;
	}
}
