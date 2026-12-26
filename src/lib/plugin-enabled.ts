/** Claude Code's rule: a plugin is on only when `enabledPlugins` sets it to true; a missing one is off. */
export function isPluginEnabled(
	settings:
	{
		readonly enabledPlugins: Readonly<Record<string, unknown>>;
	},
	id: string,
): boolean
{
	return settings.enabledPlugins[id] === true;
}
