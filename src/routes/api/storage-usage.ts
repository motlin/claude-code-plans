import {createFileRoute} from "@tanstack/react-router";
import {StorageUsageSchema} from "../../lib/api/storage-usage";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import type {StorageUsageReader} from "../../lib/storage-usage";

/** `?refresh=1` measures again instead of serving a measure up to ten minutes old. */
export async function handleStorageUsageRequest(
	request: Request,
	reader: StorageUsageReader,
	nowMs: number = Date.now(),
): Promise<Response>
{
	const refresh = new URL(request.url).searchParams.get("refresh") === "1";
	return Response.json(
		StorageUsageSchema.parse(await reader.read(refresh, nowMs)),
		{
			headers:
			{
				"Cache-Control": "no-store",
			},
		},
	);
}

export const Route = createFileRoute("/api/storage-usage")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async ({request}: {request: Request}) =>
					{
						const {storageUsageReader} = await import("../../lib/storage-usage");
						return handleStorageUsageRequest(request, storageUsageReader);
					},
				},
			),
		},
	},
);
