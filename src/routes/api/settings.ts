import {createFileRoute} from "@tanstack/react-router";
import type {z} from "zod";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {SettingsResponse} from "../../lib/api/settings";
import {type FileVersion, filesEtag, notModifiedResponse, validatorHeaders} from "../../lib/conditional-get";

const SETTINGS_FILENAMES = ["settings.json", "settings.local.json"] as const;

export const Route = createFileRoute("/api/settings")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async ({request}: {request: Request}) =>
					{
						const {homedir} = await import("node:os");
						const {join} = await import("node:path");
						const {stat} = await import("node:fs/promises");
						const {readSettingsJson} = await import("../../lib/settings-file");
						const claudeHome = join(homedir(), ".claude");

						const results: z.infer<typeof SettingsResponse> = [];
						const versions: Array<FileVersion | null> = [];

						for (const filename of SETTINGS_FILENAMES)
						{
							const filePath = join(claudeHome, filename);
							versions.push(await stat(filePath).catch(() => null));
							const loaded = await readSettingsJson(filePath);
							results.push(
								{
									filename,
									path: filePath,
									exists: loaded.kind !== "missing",
									content:
										loaded.kind === "loaded"
											? JSON.stringify(loaded.json, null, 2)
											: loaded.kind === "missing"
												? "{}"
												: "",
									error: loaded.kind === "invalid" ? loaded.message : null,
								},
							);
						}

						const etag = filesEtag(versions);
						const notModified = notModifiedResponse(request, etag);
						if (notModified) return notModified;

						return Response.json(
							SettingsResponse.parse(results),
							{
								headers: validatorHeaders(etag),
							},
						);
					},
				},
			),
		},
	},
);
