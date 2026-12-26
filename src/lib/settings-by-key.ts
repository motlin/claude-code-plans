import {z} from "zod";
import {asRecord} from "./narrow";
import {readJson} from "./read-json";

const EntriesSchema = z.record(z.string(), z.unknown()).catch({});

const onlyStrings = (values: readonly unknown[]) => values.filter((value) => typeof value === "string");

const StringsSchema = z.array(z.unknown()).catch([]).transform(onlyStrings);

const StringEntriesSchema = EntriesSchema.transform((entries) =>
	Object.fromEntries(
		Object.entries(entries).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
	),
);

const OptionalStringSchema = z.string().optional().catch(undefined);
const OptionalBooleanSchema = z.boolean().optional().catch(undefined);

/** A key that turns something off with `"disable"`. An unusable value may be a restriction, so it reads as one. */
const DisableSchema = z.string().optional().catch("disable");

/** Stands in for a `permissions` that is not an object: each key in it reads as unusable, not as unset. */
const UNUSABLE_PERMISSIONS =
{
	defaultMode: null,
	disableAutoMode: null,
	disableBypassPermissionsMode: null,
};

const SettingsByKeySchema = z.object(
	{
		model: OptionalStringSchema,
		availableModels: z.array(z.unknown()).transform(onlyStrings).optional().catch(undefined),
		effortLevel: OptionalStringSchema,
		advisorModel: OptionalStringSchema,
		env: StringEntriesSchema,
		/** A managed `false` blocks fast mode, so an unusable value reads as that. */
		fastMode: z.boolean().optional().catch(false),
		fastModePerSessionOptIn: OptionalBooleanSchema,
		skipDangerousModePermissionPrompt: OptionalBooleanSchema,
		skipAutoPermissionPrompt: OptionalBooleanSchema,
		disableAutoMode: DisableSchema,
		additionalDirectories: StringsSchema,
		skillOverrides: EntriesSchema,
		enabledPlugins: EntriesSchema,
		enableAllProjectMcpServers: z.boolean().catch(false),
		enabledMcpjsonServers: StringsSchema,
		permissions: z.preprocess(
			(value) => (value === undefined ? {} : (asRecord(value) ?? UNUSABLE_PERMISSIONS)),
			z.object(
				{
					allow: StringsSchema,
					ask: StringsSchema,
					deny: StringsSchema,
					additionalDirectories: StringsSchema,
					/** Null when set to an unusable value. */
					defaultMode: z.string().optional().nullable().catch(null),
					disableAutoMode: DisableSchema,
					disableBypassPermissionsMode: DisableSchema,
				},
			),
		),
	},
);

export type SettingsByKey = z.infer<typeof SettingsByKeySchema>;

/**
 * The settings this app reads from a settings file's JSON. Each key parses on its own, and so does each entry of a
 * list, so an unusable value hides only itself. An unusable value of a key that can restrict reads as the restriction.
 * Anything but an object, such as a missing file's undefined, sets nothing.
 */
export function parseSettingsByKey(json: unknown): SettingsByKey
{
	return SettingsByKeySchema.parse(EntriesSchema.parse(json));
}

/** `parseSettingsByKey` of what `read` gives; a file it can't read sets nothing. */
export async function readSettingsByKeyWith(read: () => Promise<unknown>): Promise<SettingsByKey>
{
	return parseSettingsByKey(await read().catch(() => undefined));
}

/** `parseSettingsByKey` of the file at `path`. A missing or unreadable file reads as one that sets nothing. */
export async function readSettingsByKey(path: string): Promise<SettingsByKey>
{
	return parseSettingsByKey(await readJson(path));
}
