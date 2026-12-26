/** How long a saved Blob's URL stays valid for the browser to read (upstream `eM.save`). */
const BLOB_URL_LIFETIME_MS = 30_000;

function clickDownloadLink(href: string, name: string): void
{
	const anchor = document.createElement("a");
	anchor.href = href;
	anchor.download = name;
	anchor.click();
}

/** Save bytes the page already has. */
export function saveBlob(blob: Blob, name: string): void
{
	const url = URL.createObjectURL(blob);
	clickDownloadLink(url, name);
	setTimeout(() =>
	{
		URL.revokeObjectURL(url);
	}, BLOB_URL_LIFETIME_MS);
}

/** Let the browser stream a URL to disk; the response names the file. */
export function saveUrl(href: string): void
{
	clickDownloadLink(href, "");
}
