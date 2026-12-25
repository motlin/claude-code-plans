import {hmrPersist} from "./hmr-persist";
import {DOMAIN_EVENTS, type SessionTranscriptTailsPayload, type TranscriptTail} from "./hook-events";
import {broadcastTyped} from "./sse-broadcast";

/**
 * Sessions and subagents whose transcript a client asked for before the index knew them, so it was answered with
 * nothing. The first index build can take minutes, and announcing only these ids keeps it from sending an event per
 * session on disk.
 */
const awaitedIds = hmrPersist("awaitedTranscriptIds", () => new Set<string>());

/** Where each awaited transcript ended when it was indexed, for a stream that opens after the event was sent. */
const announcedTails = hmrPersist("announcedTranscriptTails", () => new Map<string, number>());

/** Remember that a client holds an empty transcript for `id` only because the index doesn't know it yet. */
export function awaitTranscriptIndexed(id: string): void
{
	awaitedIds.add(id);
}

/** The index now knows `id`: tell the tabs that read its transcript too early where it ends, so they read it again. */
export function announceTranscriptIndexed(id: string, byteOffset: number): void
{
	if (!awaitedIds.delete(id)) return;
	announcedTails.set(id, byteOffset);
	broadcastTyped(
		DOMAIN_EVENTS.SESSION_TRANSCRIPT_TAILS,
		{
			tails: [
				{
					sessionId: id,
					byteOffset,
				},
			],
		} satisfies SessionTranscriptTailsPayload,
	);
}

export function announcedTranscriptTails(): TranscriptTail[]
{
	return [...announcedTails].map(([sessionId, byteOffset]) => (
	{
		sessionId,
		byteOffset,
	}));
}
