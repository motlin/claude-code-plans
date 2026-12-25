import {useQuery, useQueryClient} from "@tanstack/react-query";
import {useCallback, useEffect, useState} from "react";
import {autoModeSetupQueryOptions} from "../lib/api/auto-mode-setup";
import {homeDismissalsQueryOptions, postHomeDismissal} from "../lib/api/home-dismissals";
import
{
	AUTO_SETUP_BAND_SEEN_KEY,
	type AutoSetupBandInput,
	REINVITE_TIP_SEEN_KEY,
	type ReinviteTipInput,
	autoSetupBandEligible,
	reinviteTipEligible,
} from "../lib/auto-mode-setup-band";
import {readTryAutoCoachSeenAt} from "../lib/try-auto-coach";
import {ApprovalActionButton} from "./approval-action-button";
import {NoticeBanner} from "./notice-banner";
import type {ReinviteTipSession} from "./reinvite-tip-context";
import {Icon} from "./ui/icon";

const SETUP_COMMAND = "/auto-mode-setup";

/**
 * Upstream's auto-mode setup band (`hye`) in a local session's composer. It is one-shot: the first paint marks it seen
 * (upstream burns `epitaxy-auto-setup-band-seen` then), and it stays up for this mount until Start or Dismiss.
 * Upstream's Start opens the desktop's own setup dialogs; locally the CLI owns that wizard, so Start types
 * `/auto-mode-setup` into the session's pane and the wizard runs there.
 */
export function AutoModeSetupBand({
	input,
	sendLive,
	markSeen,
}: {
	/** Null until the setup state, consent and seen store have loaded. */
	input: AutoSetupBandInput | null;
	sendLive: (prompt: string) => void;
	markSeen: () => void;
})
{
	const [phase, setPhase] = useState<"waiting" | "shown" | "closed">("waiting");
	const eligible = input !== null && autoSetupBandEligible(input);
	useEffect(() =>
	{
		if (phase !== "waiting" || !eligible) return;
		setPhase("shown");
		markSeen();
	}, [phase, eligible, markSeen]);
	if (phase === "closed" || (phase === "waiting" && !eligible)) return null;
	return (
		// Upstream `ET` → `Sf` with kind "notice": the plain `yf` path, a neutral cds Banner card.
		<div role="status" aria-live="polite" className="w-full band-enter">
			<NoticeBanner
				icon={<Icon name="Trust" size="auto" />}
				action={
					<ApprovalActionButton
						variant="secondary"
						onClick={() =>
						{
							setPhase("closed");
							sendLive(SETUP_COMMAND);
						}}
					>
						Start
					</ApprovalActionButton>
				}
				onDismiss={() =>
				{
					setPhase("closed");
				}}
			>
				<span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.75">
					<span className="min-w-0">
						Auto mode works better when it knows your environment. Takes about a minute.
					</span>
				</span>
			</NoticeBanner>
		</div>
	);
}

/** Records a one-shot seen mark in the server's home dismissals store. */
function useMarkSeen(key: string): () => void
{
	const queryClient = useQueryClient();
	return useCallback(() =>
	{
		void postHomeDismissal(key)
			.then((data) => queryClient.setQueryData(homeDismissalsQueryOptions.queryKey, data))
			.catch(() => undefined);
	}, [key, queryClient]);
}

/**
 * The band for a live session: the CLI's setup state for its folder (with the Auto default mapping), the server seen mark
 * and this browser's try-auto coach mark time.
 */
export function SessionAutoModeSetupBand({
	cwd,
	paneWritable,
	effectiveMode,
	sendLive,
}: {
	cwd: string;
	paneWritable: boolean;
	effectiveMode: string | undefined;
	sendLive: (prompt: string) => void;
})
{
	const {data: setup} = useQuery(autoModeSetupQueryOptions(cwd));
	const {data: dismissals} = useQuery(homeDismissalsQueryOptions);
	const markSeen = useMarkSeen(AUTO_SETUP_BAND_SEEN_KEY);
	const input: AutoSetupBandInput | null =
		setup === undefined || dismissals === undefined
			? null
			:
				{
					setup,
					autoModeIsDefault: setup.autoModeIsDefault,
					paneWritable,
					effectiveMode,
					sessionHistoryCount: setup.sessionHistoryCount,
					bandSeen: AUTO_SETUP_BAND_SEEN_KEY in dismissals.dismissals,
					coachSeenAt: readTryAutoCoachSeenAt(),
					now: Date.now(),
				};
	return <AutoModeSetupBand input={input} sendLive={sendLive} markSeen={markSeen} />;
}

/** Upstream's module Set `sj`: tips already shown, so one scrolled out of the virtualized transcript comes back. */
const shownTips = new Set<string>();

/**
 * Upstream's reinvite tip (`cj` → `lj`), under the tool group holding a session's first new policy denial. It is
 * one-shot: its first visible frame marks it seen, and it stays up for that session mount. It has no dismiss control.
 */
export function ReinviteTip({
	input,
	tipKey,
	sendLive,
	markSeen,
}: {
	/** Null until the setup state and seen store have loaded. */
	input: ReinviteTipInput | null;
	/** The session and denied call the tip belongs to. */
	tipKey: string;
	sendLive: (prompt: string) => void;
	markSeen: () => void;
})
{
	const [shown, setShown] = useState(() => shownTips.has(tipKey));
	const eligible = input !== null && reinviteTipEligible(input);
	useEffect(() =>
	{
		if (shown || !eligible) return undefined;
		const showOnceVisible = () =>
		{
			if (document.visibilityState === "hidden") return;
			shownTips.add(tipKey);
			setShown(true);
			markSeen();
		};
		showOnceVisible();
		document.addEventListener("visibilitychange", showOnceVisible);
		return () =>
		{
			document.removeEventListener("visibilitychange", showOnceVisible);
		};
	}, [shown, eligible, tipKey, markSeen]);
	if (!shown && !eligible) return null;
	return (
		<div className="flex items-center gap-1.25 rounded-sm bg-surface-1 px-lg py-md">
			<span className="text-body text-secondary min-w-0 flex-1">
				Auto mode works better when it knows your environment.
			</span>
			<ApprovalActionButton
				variant="secondary"
				size="sm"
				onClick={() =>
				{
					sendLive(SETUP_COMMAND);
				}}
			>
				Start
			</ApprovalActionButton>
		</div>
	);
}

/** The tip for a live session: the CLI's setup state for its folder and the server seen mark. */
export function SessionReinviteTip({callId, session}: {callId: string; session: ReinviteTipSession})
{
	const {data: setup} = useQuery(autoModeSetupQueryOptions(session.cwd));
	const {data: dismissals} = useQuery(homeDismissalsQueryOptions);
	const markSeen = useMarkSeen(REINVITE_TIP_SEEN_KEY);
	const input: ReinviteTipInput | null =
		setup === undefined || dismissals === undefined
			? null
			:
				{
					setup,
					autoModeIsDefault: setup.autoModeIsDefault,
					paneWritable: session.paneWritable,
					effectiveMode: session.effectiveMode,
					bandSeenBeforeMount: session.bandSeenBeforeMount,
					tipSeen: REINVITE_TIP_SEEN_KEY in dismissals.dismissals,
				};
	return (
		<ReinviteTip
			input={input}
			tipKey={`${session.sessionId}:${callId}`}
			sendLive={session.sendLive}
			markSeen={markSeen}
		/>
	);
}
