import {vi} from "vite-plus/test";

export interface RecordedDownload
{
	/** The anchor's `download` name; empty when the server names the file. */
	name: string;
	/** The anchor's `href`, for a download the browser fetches itself. */
	url?: string;
	/** The saved Blob, for a download of text the page already had. */
	blob?:
	{
		type: string;
		text: string;
	};
}

/** Records the `<a download>` clicks of the page instead of following them. Restored by `vi.restoreAllMocks`. */
export function recordDownloads(): () => Promise<RecordedDownload[]>
{
	const blobs = new Map<string, Blob>();
	Object.assign(
		URL,
		{
			createObjectURL: (blob: Blob) =>
			{
				const url = `blob:fake-${blobs.size}`;
				blobs.set(url, blob);
				return url;
			},
			revokeObjectURL: () =>
			{
			},
		},
	);
	const clicks:
	{
		name: string;
		url: string;
	}[] = [];
	vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement)
	{
		clicks.push(
			{
				name: this.download,
				url: this.getAttribute("href") ?? "",
			},
		);
	});
	return async () =>
		Promise.all(
			clicks.map(async ({name, url}) =>
			{
				const blob = blobs.get(url);
				if (blob === undefined)
					return {
						name,
						url,
					};
				return {
					name,
					blob:
					{
						type: blob.type,
						text: await new Response(await blob.arrayBuffer()).text(),
					},
				};
			}),
		);
}
