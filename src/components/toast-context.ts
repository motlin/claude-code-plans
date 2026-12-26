import {createContext, useCallback, useContext, useEffect, useId} from "react";

/**
 * `error` is upstream's `addError` (renders the warning variant, as upstream's does); `danger` is
 * `addDanger`; `warning` is `addWarning`; `success` is `addInfo`/`addSuccess` (neutral).
 */
export type ToastKind = "success" | "warning" | "error" | "danger";

/** Upstream's cds Toast variant: the bridge maps `toastType` ("info" → "neutral"). */
export type ToastVariant = "neutral" | "warning" | "danger";

export interface ToastAction
{
	label: string;
	onAction: () => void;
	/** Runs after `onAction` when a key pressed the button, to move focus to what the action brought back. */
	onKeyboardAction?: () => void;
	/** Upstream cds Button `shortcut`: keycaps after the label and `aria-keyshortcuts`, hidden while typing. */
	shortcut?: string;
}

export interface ToastOptions
{
	message: string;
	kind: ToastKind;
	description?: string;
	action?: ToastAction;
	/** How long the toast stays up; null keeps it up until dismissed or `signal` aborts. */
	durationMs?: number | null;
	/** Dismisses the toast when aborted, as upstream's `clearToast` does. */
	signal?: AbortSignal;
	/** Upstream's uniqueKey: a toast with the same key closes the open one and enters fresh (never folds as "(×N)"). */
	uniqueKey?: string;
	/** Upstream's answersPress: the toast answers the user's own press, so it shows even while its repeats are quieted. */
	answersPress?: boolean;
	/** Upstream `onClose`: runs when the timer or the user (Dismiss, Escape) closes it, not on its action. */
	onClose?: () => void;
}

export const ToastContext = createContext<((options: ToastOptions) => void) | null>(null);

export function useToast(): (options: ToastOptions) => void
{
	const toast = useContext(ToastContext);
	if (!toast)
	{
		throw new Error("useToast must be used within a ToastProvider");
	}
	return toast;
}

/** A notice pinned in the toast viewport's status slot until its source clears it or the user dismisses it. */
export interface PinnedNotice
{
	/** Names the notice across page loads: a dismissed id stays hidden. */
	id: string;
	message: string;
	description?: string;
	variant: ToastVariant;
	/** Shows the Dismiss button and lets Escape dismiss the notice. */
	dismissible: boolean;
	action?: Pick<ToastAction, "label" | "onAction">;
}

/** Sets or clears (null) the notice of one source. */
export const PinnedNoticeContext = createContext<((source: string, notice: PinnedNotice | null) => void) | null>(null);

/**
 * Upstream's `setPinned`. Each caller is its own source with at most one notice, cleared on unmount;
 * of several sources' notices the slot shows the highest variant.
 */
export function usePinnedNotice(): (notice: PinnedNotice | null) => void
{
	const setNotice = useContext(PinnedNoticeContext);
	if (!setNotice)
	{
		throw new Error("usePinnedNotice must be used within a ToastProvider");
	}
	const source = useId();
	useEffect(
		() => () =>
		{
			setNotice(source, null);
		},
		[setNotice, source],
	);
	return useCallback(
		(notice: PinnedNotice | null) =>
		{
			setNotice(source, notice);
		},
		[setNotice, source],
	);
}
