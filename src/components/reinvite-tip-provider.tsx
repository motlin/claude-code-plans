import {useQuery} from "@tanstack/react-query";
import {type ReactNode, useContext, useMemo, useState} from "react";
import {homeDismissalsQueryOptions} from "../lib/api/home-dismissals";
import {AUTO_SETUP_BAND_SEEN_KEY} from "../lib/auto-mode-setup-band";
import {type ReinviteAnchor, firstNewPolicyDenial, reinviteScanEntries} from "../lib/reinvite-tip-scan";
import type {ToolResultInfo} from "../lib/sessions";
import type {SessionLine} from "../lib/transcript";
import {type ReinviteTipSession, ReinviteTipCallContext, ReinviteTipSessionContext} from "./reinvite-tip-context";
import {DeferredSessionReinviteTip} from "./session-dock-extras-entry";

/** What is latched once per session mount. */
interface MountLatch
{
	sessionId: string;
	anchor: ReinviteAnchor | null;
	/** Undefined until the seen store has loaded. */
	bandSeen: boolean | undefined;
}

/**
 * Watches a session for its first policy denial since mount (upstream `Ak`), and tells the tool group holding it to
 * draw the reinvite tip.
 */
export function ReinviteTipProvider({
	sessionId,
	cwd,
	paneWritable,
	effectiveMode,
	lines,
	toolResultMap,
	sendLive,
	children,
}: {
	sessionId: string;
	cwd: string | null | undefined;
	paneWritable: boolean;
	effectiveMode: string | undefined;
	lines: readonly SessionLine[];
	toolResultMap: ReadonlyMap<string, ToolResultInfo>;
	sendLive: (prompt: string) => void;
	children: ReactNode;
})
{
	const {data: dismissals} = useQuery(
		{
			...homeDismissalsQueryOptions,
			enabled: paneWritable,
		},
	);
	const [stored, setLatch] = useState<MountLatch>(
		{
			sessionId,
			anchor: null,
			bandSeen: undefined,
		},
	);
	const latch: MountLatch =
		stored.sessionId === sessionId
			? stored
			:
				{
					sessionId,
					anchor: null,
					bandSeen: undefined,
				};
	const scans = latch.anchor === null || (latch.anchor.callId === null && paneWritable && effectiveMode === "auto");
	const entries = useMemo(
		() => (scans ? reinviteScanEntries(lines, toolResultMap) : null),
		[scans, lines, toolResultMap],
	);
	const anchor = entries === null ? latch.anchor : firstNewPolicyDenial(entries, latch.anchor);
	const bandSeen =
		latch.bandSeen ?? (dismissals === undefined ? undefined : AUTO_SETUP_BAND_SEEN_KEY in dismissals.dismissals);
	if (latch !== stored || anchor !== latch.anchor || bandSeen !== latch.bandSeen)
	{
		setLatch(
			{
				sessionId,
				anchor,
				bandSeen,
			},
		);
	}

	const session = useMemo<ReinviteTipSession | null>(
		() =>
			typeof cwd !== "string" || bandSeen === undefined
				? null
				:
					{
						sessionId,
						cwd,
						paneWritable,
						effectiveMode,
						bandSeenBeforeMount: bandSeen,
						sendLive,
					},
		[sessionId, cwd, paneWritable, effectiveMode, bandSeen, sendLive],
	);
	return (
		<ReinviteTipCallContext value={paneWritable ? (anchor?.callId ?? null) : null}>
			<ReinviteTipSessionContext value={session}>{children}</ReinviteTipSessionContext>
		</ReinviteTipCallContext>
	);
}

/** The reinvite tip, after the tool group whose calls include the denied one. */
export function ReinviteTipSlot({
	calls,
}: {
	calls: readonly
	{
		id: string;
	}[];
})
{
	const callId = useContext(ReinviteTipCallContext);
	if (callId === null || !calls.some((call) => call.id === callId)) return null;
	return <DeniedCallTip callId={callId} />;
}

function DeniedCallTip({callId}: {callId: string})
{
	const session = useContext(ReinviteTipSessionContext);
	if (session === null) return null;
	return (
		// The tip is chrome, so find in the transcript passes over it.
		<div data-find-omitted="" className="contents">
			<DeferredSessionReinviteTip key={`${session.sessionId}:${callId}`} callId={callId} session={session} />
		</div>
	);
}
