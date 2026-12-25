import {mkdir, readFile, rename, rm, stat, writeFile} from "node:fs/promises";
import {homedir} from "node:os";
import {basename, join} from "node:path";
import type {JSONPath} from "jsonc-parser";
import {ClaudeSettingsSchema} from "./runtime-schemas";
import {editJsonText, parseJsonText} from "./json-text";
import {asRecord, errnoCode} from "./narrow";

/** Shared guarded read / edit / atomic write of ~/.claude/settings.json. */

const SETTINGS_FILENAME = "settings.json";
export const SETTINGS_RESPONSE_HEADERS =
{
	"Cache-Control": "private, max-age=0, must-revalidate",
};
const INVALID_SETTINGS_JSON = "settings.json is not valid JSON";
const INVALID_SETTINGS_SCHEMA = "settings.json does not match the settings schema";

export type ParsedSettings = ReturnType<typeof ClaudeSettingsSchema.parse>;

interface MissingSettings
{
	kind: "missing";
}

interface InvalidSettings
{
	kind: "invalid";
	message: string;
}

export type SettingsJson =
	| MissingSettings
	| InvalidSettings
	|
	  {
			kind: "loaded";
			text: string;
			mtimeMs: number;
			json: Record<string, unknown>;
	  };

export type LoadedSettings =
	| MissingSettings
	| InvalidSettings
	|
	  {
			kind: "loaded";
			text: string;
			mtimeMs: number;
			settings: ParsedSettings;
	  };

export function defaultClaudeDir(): string
{
	return join(homedir(), ".claude");
}

export function settingsPathIn(claudeDir: string): string
{
	return join(claudeDir, SETTINGS_FILENAME);
}

/** A settings file's text and JSON object, not checked against the schema. A read error other than "missing" throws. */
export async function readSettingsJson(path: string): Promise<SettingsJson>
{
	let text: string;
	let mtimeMs: number;
	try
	{
		mtimeMs = (await stat(path)).mtimeMs;
		text = await readFile(path, "utf-8");
	}
	catch (error)
	{
		if (errnoCode(error) === "ENOENT")
			return {
				kind: "missing",
			};
		throw error;
	}
	let parsed: unknown;
	try
	{
		parsed = parseJsonText(text);
	}
	catch
	{
		return {
			kind: "invalid",
			message: `${basename(path)} is not valid JSON`,
		};
	}
	const json = asRecord(parsed);
	if (json === undefined)
		return {
			kind: "invalid",
			message: `${basename(path)} is not a JSON object`,
		};
	return {
		kind: "loaded",
		text,
		mtimeMs,
		json,
	};
}

export async function loadSettings(path: string): Promise<LoadedSettings>
{
	const read = await readSettingsJson(path);
	if (read.kind !== "loaded") return read;
	const parsed = ClaudeSettingsSchema.safeParse(read.json);
	if (!parsed.success)
		return {
			kind: "invalid",
			message: INVALID_SETTINGS_SCHEMA,
		};
	return {
		kind: "loaded",
		text: read.text,
		mtimeMs: read.mtimeMs,
		settings: parsed.data,
	};
}

/** The answer to a request that needs a settings file the app can't read; nothing was written. */
export function invalidSettingsResponse(message: string): Response
{
	return Response.json(
		{
			error: message,
		},
		{
			status: 422,
			headers: SETTINGS_RESPONSE_HEADERS,
		},
	);
}

/** A write refused because settings.json, or the edited text, is invalid. */
export class InvalidSettingsError extends Error
{
}

/**
 * Edit one JSON path (undefined removes it), keeping every other byte, then
 * re-validate the whole result with the settings schema. Returns the new text,
 * or an error message.
 */
export function editSettingsText(
	baseText: string,
	jsonPath: JSONPath,
	value: unknown,
):
	|
	  {
			ok: true;
			text: string;
	  }
	|
	  {
			ok: false;
			message: string;
	  }
{
	const text = editJsonText(baseText, jsonPath, value);
	let json: unknown;
	try
	{
		json = parseJsonText(text);
	}
	catch
	{
		return {
			ok: false,
			message: INVALID_SETTINGS_JSON,
		};
	}
	if (!ClaudeSettingsSchema.safeParse(json).success)
		return {
			ok: false,
			message: INVALID_SETTINGS_SCHEMA,
		};
	return {
		ok: true,
		text,
	};
}

/** Replace the file via a temp file in the same directory + rename. */
export async function writeSettingsAtomically(path: string, dir: string, text: string): Promise<void>
{
	const temporaryPath = join(dir, `.settings-${crypto.randomUUID()}.tmp`);
	await mkdir(
		dir,
		{
			recursive: true,
		},
	);
	try
	{
		await writeFile(
			temporaryPath,
			text,
			{
				encoding: "utf-8",
				flag: "wx",
			},
		);
		await rename(temporaryPath, path);
	}
	catch (error)
	{
		await rm(
			temporaryPath,
			{
				force: true,
			},
		);
		throw error;
	}
}
