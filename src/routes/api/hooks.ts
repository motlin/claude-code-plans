import {createFileRoute} from "@tanstack/react-router";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {z} from "zod";
import {HookMutationResponse} from "../../lib/api/hooks";
import {rejectCrossSite} from "../../lib/same-origin-guard";
import {withFormatOf} from "../../lib/line-endings";
import {asRecord} from "../../lib/narrow";
import
{
	HOOK_EVENT_NAMES,
	NEVER_INSTALLED_HOOK_EVENTS,
	generateHooksConfig,
	removeManagedHooks,
} from "../../lib/hook-config";
import {PersistedCapabilitiesSchema, capabilityIsEnabled} from "../../lib/capabilities";

const HooksMutationBody = z
	.object(
		{
			port: z.number().optional(),
			capabilities: PersistedCapabilitiesSchema.optional(),
		},
	)
	.strict();

async function claudeHomeJoin()
{
	const {homedir} = await import("node:os");
	const {join} = await import("node:path");
	return {
		claudeHome: join(homedir(), ".claude"),
		join,
	};
}

/**
 * Copy the settings file to `settings.json.bak` before rewriting it, so a bad
 * merge can be undone by hand. Returns undefined when there was no file.
 */
async function backupSettings(settingsPath: string, raw: string | undefined): Promise<string | undefined>
{
	if (raw === undefined) return undefined;
	const {writeFile} = await import("node:fs/promises");
	const backupPath = `${settingsPath}.bak`;
	await writeFile(backupPath, raw, "utf-8");
	return backupPath;
}

/** Back up `original`, then replace it with `settings`, keeping its byte order mark, line endings and last line breaks. */
async function saveSettings(
	settingsPath: string,
	original: string | undefined,
	settings: Record<string, unknown>,
): Promise<Response>
{
	const {writeFile} = await import("node:fs/promises");
	const text = JSON.stringify(settings, null, 2) + "\n";
	const backupPath = await backupSettings(settingsPath, original);
	await writeFile(settingsPath, original === undefined ? text : withFormatOf(original, text), "utf-8");
	return mutationResponse(settingsPath, backupPath);
}

/**
 * Strip this server's commands from the named events, dropping an event left
 * with no matchers; every other event, and other tools' hooks, pass through.
 */
function stripManagedHooks(hooks: Record<string, unknown>, events: ReadonlySet<string>): Record<string, unknown>
{
	return Object.fromEntries(
		Object.entries(hooks).flatMap(([eventName, eventEntries]): Array<[string, unknown]> =>
		{
			if (!events.has(eventName) || !Array.isArray(eventEntries)) return [[eventName, eventEntries]];
			const kept = removeManagedHooks(eventEntries);
			return kept.length === 0 ? [] : [[eventName, kept]];
		}),
	);
}

function mutationResponse(settingsPath: string, backupPath: string | undefined): Response
{
	return Response.json(
		HookMutationResponse.parse(
			backupPath === undefined
				?
					{
						ok: true,
						settingsPath,
					}
				:
					{
						ok: true,
						settingsPath,
						backupPath,
					},
		),
		{
			headers:
			{
				"Cache-Control": "private, max-age=0, must-revalidate",
			},
		},
	);
}

export const Route = createFileRoute("/api/hooks")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					POST: async ({request}: {request: Request}) =>
					{
						const rejection = rejectCrossSite(request);
						if (rejection) return rejection;

						const {claudeHome, join} = await claudeHomeJoin();
						const {mkdir} = await import("node:fs/promises");
						const body = HooksMutationBody.parse(await request.json().catch(() => ({})));
						const settingsPath = join(claudeHome, "settings.json");
						const config = generateHooksConfig(
							{
								...(body.port === undefined
									? {}
									:
										{
											port: body.port,
										}),
								includeContextBrief:
									body.capabilities !== undefined &&
									capabilityIsEnabled(body.capabilities, "sessionContextBrief"),
							},
						);

						await mkdir(
							claudeHome,
							{
								recursive: true,
							},
						);

						const {invalidSettingsResponse, readSettingsJson} = await import("../../lib/settings-file");
						const loaded = await readSettingsJson(settingsPath);
						if (loaded.kind === "invalid") return invalidSettingsResponse(loaded.message);
						const existing = loaded.kind === "loaded" ? loaded.json : {};
						const existingHooks = asRecord(existing["hooks"]) ?? {};
						for (const [eventName, matchers] of Object.entries(config.hooks))
						{
							const current = existingHooks[eventName];
							existingHooks[eventName] = [
								...removeManagedHooks(Array.isArray(current) ? current : []),
								...matchers,
							];
						}
						// Forwarders an older build put under events whose hooks replace git's own
						// worktree handling must go; other tools' hooks there stay.
						existing["hooks"] = stripManagedHooks(existingHooks, new Set(NEVER_INSTALLED_HOOK_EVENTS));

						return saveSettings(settingsPath, loaded.kind === "loaded" ? loaded.text : undefined, existing);
					},
					DELETE: async ({request}: {request: Request}) =>
					{
						const rejection = rejectCrossSite(request);
						if (rejection) return rejection;

						const {claudeHome, join} = await claudeHomeJoin();
						const settingsPath = join(claudeHome, "settings.json");

						const {invalidSettingsResponse, readSettingsJson} = await import("../../lib/settings-file");
						const loaded = await readSettingsJson(settingsPath);
						if (loaded.kind === "invalid") return invalidSettingsResponse(loaded.message);
						if (loaded.kind === "missing") return mutationResponse(settingsPath, undefined);
						const existing = loaded.json;

						const managedEvents = new Set<string>([...HOOK_EVENT_NAMES, ...NEVER_INSTALLED_HOOK_EVENTS]);
						const existingHooks = asRecord(existing["hooks"]) ?? {};
						const remainingHooks = stripManagedHooks(existingHooks, managedEvents);
						const {hooks: _hooks, ...rest} = existing;
						const updated =
							Object.keys(remainingHooks).length === 0
								? rest
								:
									{
										...existing,
										hooks: remainingHooks,
									};

						return saveSettings(settingsPath, loaded.text, updated);
					},
				},
			),
		},
	},
);
