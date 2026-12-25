import {announcedTranscriptTails} from "./awaited-transcripts";
import {buildSha} from "./build-sha";
import {getHookContexts} from "./hook-context-store";
import {DOMAIN_EVENTS, SSE_EVENTS, type ServerBuildPayload, type SessionTranscriptTailsPayload} from "./hook-events";
import {sentTranscriptTails} from "./jsonl-append-reader";
import {getLiveSubagentNodes} from "./live-subagent-store";
import type {SnapshotEvent} from "./shared-event-source";

/** The events a stream sends as soon as it connects, which a tab following another tab's stream fetches instead. */
export function connectEvents(): SnapshotEvent[]
{
	const tails = [...sentTranscriptTails(), ...announcedTranscriptTails()];
	return [
		{
			type: SSE_EVENTS.SERVER_BUILD,
			data: JSON.stringify(
				{
					buildSha: buildSha(),
				} satisfies ServerBuildPayload,
			),
		},
		{
			type: DOMAIN_EVENTS.SUBAGENTS_SNAPSHOT,
			data: JSON.stringify(
				{
					subagents: getLiveSubagentNodes(),
				},
			),
		},
		...[...getHookContexts().values()].map((context) => (
		{
			type: DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED,
			data: JSON.stringify(context),
		})),
		...(tails.length === 0
			? []
			: [
					{
						type: DOMAIN_EVENTS.SESSION_TRANSCRIPT_TAILS,
						data: JSON.stringify(
							{
								tails,
							} satisfies SessionTranscriptTailsPayload,
						),
					},
				]),
	];
}
