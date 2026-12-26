import {createReadStream} from "node:fs";
import {Readable} from "node:stream";

/**
 * A web ReadableStream over the first `sizeBytes` of a file on disk, typed as the body `new Response(...)` expects.
 * The bound keeps the body equal to a Content-Length taken from an earlier stat when the file is still growing.
 * An empty file has no body, because a read stream's inclusive `end` cannot express zero bytes.
 */
export function fileBodyStream(path: string, sizeBytes: number): ReadableStream<Uint8Array> | null
{
	if (sizeBytes === 0) return null;
	const stream = createReadStream(
		path,
		{
			end: sizeBytes - 1,
		},
	);
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Readable.toWeb returns node:stream/web's ReadableStream, the same runtime class as the DOM global Response takes; only the type declarations differ
	return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
}
