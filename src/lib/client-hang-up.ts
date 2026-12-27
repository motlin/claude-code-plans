/**
 * When a client disconnects before its response is finished, Node destroys the request with "Error: aborted"
 * (ECONNRESET). That rejects a body still being read and, through the request's signal, any other request Start is
 * still answering: a page load whose tab closed as much as a hook whose POST was cut off. Start logs the error as a
 * bare stack that names neither, so log the method and path here instead. The query string is left out: it can hold
 * file paths and search text.
 *
 * Wrap Start's own handler, inside the server entry: the entry catches and logs whatever this rethrows.
 */
export function withClientHangUpLog(
	handler: (request: Request) => Response | Promise<Response>,
): (request: Request) => Promise<Response>
{
	return async (request) =>
	{
		// Read before the handler runs: the server only watches for the disconnect once something has asked for the signal.
		const {signal} = request;
		try
		{
			return await handler(request);
		}
		catch (error)
		{
			if (!signal.aborted || !isConnectionReset(error)) throw error;
			console.warn(`Client hung up before its response: ${request.method} ${new URL(request.url).pathname}`);
			// Nobody receives this; 499 is the customary status for a client that closed its request.
			return new Response(
				null,
				{
					status: 499,
				},
			);
		}
	};
}

function isConnectionReset(error: unknown): boolean
{
	return error instanceof Error && "code" in error && error.code === "ECONNRESET";
}
