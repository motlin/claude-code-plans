import {z} from "zod";
import {readJson} from "./read-json";

const EntriesSchema = z.record(z.string(), z.unknown()).catch({});

const StringsSchema = z
	.array(z.unknown())
	.catch([])
	.transform((values) => values.filter((value) => typeof value === "string"));

const SettingsByKeySchema = z.object(
	{
		skillOverrides: EntriesSchema,
		enabledPlugins: EntriesSchema,
		enableAllProjectMcpServers: z.boolean().catch(false),
		enabledMcpjsonServers: StringsSchema,
		permissions: z.preprocess(
			(value) => EntriesSchema.parse(value),
			z.object(
				{
					allow: StringsSchema,
					ask: StringsSchema,
					deny: StringsSchema,
				},
			),
		),
	},
);

export type SettingsByKey = z.infer<typeof SettingsByKeySchema>;

/**
 * The skill, plugin and MCP switches of a settings file. Each key parses on its own, and so does each entry of a list,
 * so an unusable value hides only itself. A missing or unreadable file reads as one that sets nothing.
 */
export async function readSettingsByKey(path: string): Promise<SettingsByKey>
{
	return SettingsByKeySchema.parse(EntriesSchema.parse(await readJson(path)));
}
