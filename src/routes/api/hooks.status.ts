import {createFileRoute} from "@tanstack/react-router";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {HookStatusResponse} from "../../lib/api/hooks";
import {asRecord} from "../../lib/narrow";
import {hookInstallStatus} from "../../lib/hook-config";

export const Route = createFileRoute("/api/hooks/status")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async () =>
					{
						const {homedir} = await import("node:os");
						const {join} = await import("node:path");
						const {invalidSettingsResponse, readSettingsJson} = await import("../../lib/settings-file");
						const settingsPath = join(homedir(), ".claude", "settings.json");

						const loaded = await readSettingsJson(settingsPath);
						if (loaded.kind === "invalid") return invalidSettingsResponse(loaded.message);
						const hooks = loaded.kind === "loaded" ? asRecord(loaded.json["hooks"]) : undefined;
						return Response.json(
							HookStatusResponse.parse(
								{
									...hookInstallStatus(hooks),
									settingsPath,
								},
							),
							{
								headers:
								{
									"Cache-Control": "private, max-age=0, must-revalidate",
								},
							},
						);
					},
				},
			),
		},
	},
);
