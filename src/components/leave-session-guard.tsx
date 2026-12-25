import {useQueryClient} from "@tanstack/react-query";
import {type ShouldBlockFn, useBlocker, useRouter} from "@tanstack/react-router";
import {type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";

import {getCachedSessionIdentity} from "../lib/api/session-identity";
import {leavesSessionPage, staysOnSessionPage} from "../lib/file-edit";
import {askedWithFocusRing, keepEditingFocus} from "../lib/keep-editing-focus";
import {mayLeave, registerUnsavedWork} from "../lib/unsaved-session-work";
import {ConfirmDialog} from "./confirm-dialog";

interface LeavePageGuardProps
{
	/** The file with unsaved edits. */
	name: string;
	/** Holds the editor that "Keep editing" returns to. */
	viewerRef: RefObject<HTMLElement | null>;
	/** Drops the edits, just before the navigation goes ahead. */
	onDiscard: () => void;
}

interface LeaveSessionGuardProps extends LeavePageGuardProps
{
	/** The session's UUID; its page may be open under an alias. */
	sessionId: string;
	/** Hides the question while the file's own "Leaving this tab" question is open. */
	suppressed: boolean;
}

interface LeaveGuardProps extends LeavePageGuardProps
{
	/** The session whose archive drops the edits too, if any. */
	sessionId: string | null;
	suppressed: boolean;
	/** What the question says the edits are lost by leaving. */
	place: "session" | "page";
	/** Whether a navigation takes the editor off the page. */
	leaves: ShouldBlockFn;
	/** Whether the router is still on the editor's page. */
	stays: () => boolean;
}

/**
 * Asks before a navigation leaves the session's page, or an archive drops it (upstream c9b26d7c4 `B`). Mount it only
 * while there are unsaved edits: unmounting it while it asks, as when the save succeeds, lets either go ahead.
 */
export function LeaveSessionGuard(props: LeaveSessionGuardProps)
{
	const router = useRouter(
		{
			warn: false,
		},
	);
	// Null without a RouterProvider, whatever the declared type says.
	return (router as typeof router | null | undefined) ? <RoutedLeaveSessionGuard {...props} /> : null;
}

function RoutedLeaveSessionGuard(props: LeaveSessionGuardProps)
{
	const {sessionId} = props;
	const router = useRouter();
	const queryClient = useQueryClient();
	const resolveSessionId = useCallback(
		(routeId: string) => getCachedSessionIdentity(queryClient, routeId),
		[queryClient],
	);
	const leaves = useCallback<ShouldBlockFn>(
		({action, current, next}) =>
			!mayLeave(sessionId) &&
			leavesSessionPage(
				{
					action,
					current,
					next,
					sessionId,
					resolveSessionId,
				},
			),
		[sessionId, resolveSessionId],
	);
	const stays = useCallback(() =>
	{
		const page = router.state.matches.at(-1);
		return page !== undefined && staysOnSessionPage(page, sessionId, resolveSessionId);
	}, [router, sessionId, resolveSessionId]);
	return <LeaveGuard {...props} place="session" leaves={leaves} stays={stays} />;
}

/**
 * The same question for an edit page that belongs to no session. A change of search or hash keeps the page, and so asks
 * nothing.
 */
export function LeavePageGuard(props: LeavePageGuardProps)
{
	const router = useRouter();
	const [pathname] = useState(() => router.state.location.pathname);
	const leaves = useCallback<ShouldBlockFn>(
		({action, next}) => (action === "PUSH" || action === "BACK") && next.pathname !== pathname,
		[pathname],
	);
	const stays = useCallback(() => router.state.location.pathname === pathname, [router, pathname]);
	return <LeaveGuard {...props} sessionId={null} suppressed={false} place="page" leaves={leaves} stays={stays} />;
}

function LeaveGuard({sessionId, name, suppressed, viewerRef, onDiscard, place, leaves, stays}: LeaveGuardProps)
{
	/** The held navigation, until its first answer. */
	const heldRef = useRef<
	{
		proceed: () => void;
		reset: () => void;
	} | null>(null);
	/** Answers the archive that asks: true discards the edits. */
	const archiveAnswerRef = useRef<((discard: boolean) => void) | null>(null);
	const [archiveAsks, setArchiveAsks] = useState(false);
	/** Outlives the answer, so the closing dialog keeps its copy. */
	const [archiveCopy, setArchiveCopy] = useState(false);
	const focusRingRef = useRef(false);
	const focusAfterCloseRef = useRef<HTMLElement | null>(null);
	/** Notes what "Keep editing" gives focus back to, unless a question is open: focus is in the dialog by then. */
	const noteAsker = useCallback(() =>
	{
		if (heldRef.current !== null || archiveAnswerRef.current !== null) return;
		focusRingRef.current = askedWithFocusRing();
		focusAfterCloseRef.current = null;
	}, []);
	const shouldBlockFn = useCallback<ShouldBlockFn>(
		async (navigation) =>
		{
			const blocks = await leaves(navigation);
			if (blocks)
			{
				noteAsker();
				if (archiveAnswerRef.current === null) setArchiveCopy(false);
			}
			return blocks;
		},
		[leaves, noteAsker],
	);
	const blocker = useBlocker(
		{
			shouldBlockFn,
			enableBeforeUnload: false,
			withResolver: true,
		},
	);
	useLayoutEffect(() =>
	{
		heldRef.current = blocker.status === "blocked" ? blocker : null;
	}, [blocker]);
	const takeHeld = useCallback(() =>
	{
		const held = heldRef.current;
		heldRef.current = null;
		return held;
	}, []);
	const answerArchive = useCallback((discard: boolean) =>
	{
		const answer = archiveAnswerRef.current;
		archiveAnswerRef.current = null;
		setArchiveAsks(false);
		answer?.(discard);
	}, []);
	useEffect(() =>
	{
		if (sessionId === null) return undefined;
		return registerUnsavedWork(
			{
				sessionId,
				ask: async () =>
				{
					noteAsker();
					// A newer archive replaces the one that asks.
					answerArchive(false);
					setArchiveAsks(true);
					setArchiveCopy(true);
					return new Promise((resolve) =>
					{
						archiveAnswerRef.current = resolve;
					});
				},
			},
		);
	}, [sessionId, noteAsker, answerArchive]);
	useEffect(
		() => () =>
		{
			answerArchive(true);
		},
		[answerArchive],
	);
	useEffect(
		() => () =>
		{
			const held = takeHeld();
			if (held === null) return;
			if (stays()) held.proceed();
			else held.reset();
		},
		[stays, takeHeld],
	);

	return (
		<ConfirmDialog
			open={(archiveAsks || blocker.status === "blocked") && !suppressed}
			onOpenChange={(open, details) =>
			{
				if (open) return;
				const held = takeHeld();
				if (held === null && archiveAnswerRef.current === null) return;
				focusAfterCloseRef.current = keepEditingFocus(
					focusRingRef.current || details?.reason === "escape-key",
					viewerRef.current,
				);
				held?.reset();
				answerArchive(false);
			}}
			focusAfterClose={() => focusAfterCloseRef.current}
			title="Discard unsaved changes?"
			body={
				archiveCopy
					? `Your edits to ${name} haven’t been saved. Archiving discards them.`
					: `Your edits to ${name} have not been saved. Leaving this ${place} discards them.`
			}
			cancelLabel="Keep editing"
			confirmLabel="Discard"
			variant="danger"
			onConfirm={() =>
			{
				// Taken first, so neither the dialog's close nor the unmount after `onDiscard` answers again.
				const held = takeHeld();
				if (held !== null)
				{
					onDiscard();
					held.proceed();
				}
				// The editor stays while its page does, also when the archive fails, so its edits stay guarded.
				answerArchive(true);
			}}
		/>
	);
}
