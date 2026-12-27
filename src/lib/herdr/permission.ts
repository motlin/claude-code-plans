import {z} from "zod";

import {getActiveSessionEntry, headPermissionRequest, setPendingPermissionRequests} from "../active-session-store";
import {clearNotificationsForSession} from "../notifications-store";
import {outsideReadDialogKind, type PermissionDialogKind} from "../outside-read-prompt";
import
{
	permissionDialogKey,
	persistentAllowKind,
	type PermissionDialogDecision,
	type PersistentAllowKind,
} from "../permission-suggestions";
import {rejectCrossSite} from "../same-origin-guard";
import {sessionAwaitingPermission} from "../session-permission-wait";
import {herdrRequest, type HerdrResult} from "./client";
import type {HerdrRequester} from "./panes";
import
{
	parseOutsideReadFirstPrompt,
	parsePermissionDialog,
	permissionDialogShape,
	permissionDialogSteps,
	showsAnyDialog,
	showsPermissionQuestion,
} from "./permission-screen";
import {herdrWritesEnabled, resolveHerdrPromptTarget, type HerdrPromptTarget} from "./prompt";
import {readHerdrScreen} from "./read-screen";

/** The most shift+tab presses the mode cycle can need: one short of its five modes. */
const MAX_MODE_PRESSES = 4;

const HerdrPermissionSchema = z.union([
	z.strictObject(
		{
			sessionId: z.string().min(1),
			decision: z.enum(["allow", "always", "deny"]),
		},
	),
	// Upstream's "Allow and switch to Auto": `presses` is the client's shift+tab count from its mode to Auto, absent
	// when shift+tab can't reach Auto, so only the CLI's own auto row can switch.
	z.strictObject(
		{
			sessionId: z.string().min(1),
			decision: z.literal("allowAuto"),
			presses: z.number().int().min(1).max(MAX_MODE_PRESSES).optional(),
		},
	),
]);

export interface HerdrPermissionDependencies
{
	rejectRequest: (request: Request) => Response | null;
	writesEnabled: () => boolean;
	hasPendingPermission: (sessionId: string) => boolean;
	/** The persistent option the session's PermissionRequest hook says its dialog offers. */
	persistentAllow: (sessionId: string) => PersistentAllowKind | null;
	/** Whether the pending dialog is auto mode's first outside-read prompt, whose digits mean something else. */
	dialogKind: (sessionId: string) => Promise<PermissionDialogKind>;
	clearPendingPermission: (sessionId: string) => void;
	resolveTarget: (sessionId: string) => Promise<HerdrResult<HerdrPromptTarget>>;
	request: HerdrRequester;
	createRequestId: () => string;
	/** The pane's visible screen as text. */
	readScreen: (sessionId: string, paneId: string) => Promise<HerdrResult<string>>;
	/** Waits between keys so the TUI reads each as its own press. */
	pause: () => Promise<void>;
}

const STEP_PAUSE_MS = 80;

function errorStatus(code: string): number
{
	switch (code)
	{
		case "agent_not_ready":
			return 409;
		case "invalid_key":
			return 400;
		default:
			return 502;
	}
}

export const defaultHerdrPermissionDependencies: HerdrPermissionDependencies =
{
	rejectRequest: rejectCrossSite,
	writesEnabled: herdrWritesEnabled,
	hasPendingPermission: (sessionId) => sessionAwaitingPermission(sessionId),
	persistentAllow: (sessionId) =>
		persistentAllowKind(headPermissionRequest(getActiveSessionEntry(sessionId))?.suggestions),
	dialogKind: async (sessionId) =>
	{
		const entry = getActiveSessionEntry(sessionId);
		return outsideReadDialogKind(headPermissionRequest(entry), entry?.claudeEnv ?? {});
	},
	clearPendingPermission: (sessionId) =>
	{
		clearNotificationsForSession(sessionId);
		// The answer closes the dialog on screen; the asks queued behind it stay open.
		const requests = getActiveSessionEntry(sessionId)?.pendingPermissionRequests ?? [];
		const head = headPermissionRequest(
			{
				pendingPermissionRequests: requests,
			},
		);
		setPendingPermissionRequests(
			sessionId,
			requests.filter((request) => request !== head),
		);
	},
	resolveTarget: async (sessionId) => resolveHerdrPromptTarget(sessionId),
	request: herdrRequest,
	createRequestId: () => `ccp:permission:${crypto.randomUUID()}`,
	readScreen: async (_sessionId, paneId) => readHerdrScreen(paneId),
	pause: async () =>
		new Promise((resolve) =>
		{
			setTimeout(resolve, STEP_PAUSE_MS);
		}),
};

const DIALOG_MISMATCH =
{
	error: "The terminal\u2019s permission dialog doesn\u2019t match this card",
	code: "dialog_mismatch",
} as const;

const NOT_ACCEPTED =
{
	error: "The terminal\u2019s permission dialog didn\u2019t take the answer",
	code: "not_accepted",
} as const;

/** Auto mode's first outside-read prompt: its rows are one-time or lasting grants, never a session one, so the card offers Allow once only. */
const NO_PERSISTENT_SHAPE =
{
	denyFirst: false,
	allowStaysPrimary: false,
	persistent: false,
	auto: false,
	autoWithheld: false,
	reason: null,
} as const;

const NOT_PENDING =
{
	error: "No permission request is pending",
	code: "not_pending",
} as const;

const NO_SESSION_GRANT =
{
	error: "The terminal offers no session-only grant for this read",
	code: "dialog_mismatch",
} as const;

/** The keys for `decision`, and the screen they were planned from (none on the hook's legacy path). */
type PlannedSteps =
{
	ok: true;
	steps: string[][];
	screen: string | null;
};

/** Whether the screen shows a dialog this card answers: a tool permission dialog or the outside-read first prompt. */
function showsAnswerableDialog(screen: string): boolean
{
	return parsePermissionDialog(screen) !== null || parseOutsideReadFirstPrompt(screen) !== null;
}

/**
 * The keys for `decision`, read from the dialog on screen. A screen that shows
 * no "Do you want to …?" question falls back to the hook's fixed digits; one that
 * can't be read does too, except for the persistent option, which upstream never
 * offers while the ask flags are unknown. A question whose rows don't fit the
 * card, or lack the chosen row, is refused rather than typed into. Auto mode's
 * first outside-read prompt on screen wins over the hook state: Allow takes its
 * one-time "Yes, but ask again next time" digit, and always is refused, as no
 * row there is a session-only grant.
 */
async function permissionSteps(
	sessionId: string,
	paneId: string,
	decision: PermissionDialogDecision,
	dependencies: HerdrPermissionDependencies,
): Promise<
	| PlannedSteps
	|
	  {
			ok: false;
			response: Response;
	  }
>
{
	const screen = await dependencies.readScreen(sessionId, paneId);
	if (!screen.ok && decision === "always")
	{
		return {
			ok: false,
			response: Response.json(
				DIALOG_MISMATCH,
				{
					status: 409,
				},
			),
		};
	}
	const outsideRead = screen.ok ? parseOutsideReadFirstPrompt(screen.value) : null;
	if (screen.ok && outsideRead !== null)
	{
		if (decision === "always")
			return {
				ok: false,
				response: Response.json(
					NO_SESSION_GRANT,
					{
						status: 409,
					},
				),
			};
		const keys = decision === "allow" ? [String(outsideRead.rows.yesAskAgain)] : ["esc"];
		return {
			ok: true,
			steps: [keys],
			screen: screen.value,
		};
	}
	if (!screen.ok || !showsPermissionQuestion(screen.value))
	{
		const dialogKind = await dependencies.dialogKind(sessionId);
		if (dialogKind === "outsideReadFirstPrompt" && decision === "always")
		{
			return {
				ok: false,
				response: Response.json(
					NO_SESSION_GRANT,
					{
						status: 409,
					},
				),
			};
		}
		const persistent = dialogKind === "generic" ? dependencies.persistentAllow(sessionId) : null;
		const key = permissionDialogKey(decision, persistent, dialogKind);
		return key === null
			?
				{
					ok: false,
					response: Response.json(
						{
							error: "This permission request has no persistent allow option",
						},
						{
							status: 409,
						},
					),
				}
			:
				{
					ok: true,
					steps: [[key]],
					screen: null,
				};
	}
	const rows = parsePermissionDialog(screen.value);
	const steps = rows === null ? null : permissionDialogSteps(rows, decision);
	return steps === null || rows === null
		?
			{
				ok: false,
				response: Response.json(
					DIALOG_MISMATCH,
					{
						status: 409,
					},
				),
			}
		:
			{
				ok: true,
				steps,
				screen: screen.value,
			};
}

/** How many times the screen is re-read for the dialog to go after the last key. */
const ACCEPT_READS = 3;

/** The dialog block: from the last divider above its question to the end of the screen. */
function dialogBlock(screen: string): string
{
	const lines = screen.split("\n").map((line) => line.trimEnd());
	const divider = lines.findLastIndex((line) => line.trimStart().startsWith("\u2500\u2500\u2500"));
	return lines.slice(Math.max(divider, 0)).join("\n").trim();
}

/**
 * Whether the CLI took the keys: the same dialog (its rows and the text above
 * them) is gone from the screen. A disabled Yes row ignores its digit, so the
 * dialog stays put. A screen that can't be read counts as taken, as the keys were.
 */
async function dialogTookAnswer(
	sessionId: string,
	paneId: string,
	before: string,
	dependencies: HerdrPermissionDependencies,
): Promise<boolean>
{
	const block = dialogBlock(before);
	for (let read = 0; read < ACCEPT_READS; read++)
	{
		await dependencies.pause();
		const screen = await dependencies.readScreen(sessionId, paneId);
		if (!screen.ok || !showsAnswerableDialog(screen.value) || dialogBlock(screen.value) !== block)
		{
			return true;
		}
	}
	return false;
}

/** After Down on the hidden form, Enter goes only once the focus sits on Yes; the screen it read, or null. */
async function focusedOnYes(
	sessionId: string,
	paneId: string,
	dependencies: HerdrPermissionDependencies,
): Promise<string | null>
{
	const screen = await dependencies.readScreen(sessionId, paneId);
	if (!screen.ok) return null;
	const dialog = parsePermissionDialog(screen.value);
	return dialog?.rows[dialog.focused]?.kind === "yes" ? screen.value : null;
}

/**
 * Send each step's keys, pausing between them. Before a hidden-form Enter the focus must sit on Yes. Returns the
 * last screen the keys were planned from (null on the hook's legacy path), or the error response.
 */
async function sendSteps(
	sessionId: string,
	paneId: string,
	steps: readonly string[][],
	screen: string | null,
	dependencies: HerdrPermissionDependencies,
): Promise<
	|
	  {
			ok: true;
			lastScreen: string | null;
	  }
	|
	  {
			ok: false;
			response: Response;
	  }
>
{
	let lastScreen = screen;
	for (const [index, keys] of steps.entries())
	{
		if (index > 0)
		{
			await dependencies.pause();
			if (keys[0] === "enter")
			{
				lastScreen = await focusedOnYes(sessionId, paneId, dependencies);
				if (lastScreen === null)
					return {
						ok: false,
						response: Response.json(
							DIALOG_MISMATCH,
							{
								status: 409,
							},
						),
					};
			}
		}
		const response = await dependencies.request(
			{
				id: dependencies.createRequestId(),
				method: "agent.send_keys",
				params:
				{
					target: paneId,
					keys,
				},
			},
		);
		if (!response.ok)
		{
			return {
				ok: false,
				response: Response.json(
					{
						error: response.message,
					},
					{
						status: errorStatus(response.code),
					},
				),
			};
		}
	}
	return {
		ok: true,
		lastScreen,
	};
}

/** How the mode reached Auto: the CLI's own row, shift+tab after the allow, or not at all (the tool was still allowed). */
type AllowAutoVia = "row" | "shiftTab" | "none";

/**
 * Upstream's "Allow and switch to Auto" through the CLI dialog on screen, never blind. With the CLI's own
 * "Yes, and switch to auto mode" row up, its digit allows and switches in one press. Otherwise "Yes" allows once,
 * and only once the dialog is gone and no other dialog has taken the screen do `presses` shift+tabs step the mode:
 * the dialog binds shift+tab to `confirm:cycleMode`, so a press onto the next prompt would accept its session
 * option. A screen that can't be read, shows no dialog, or shows a deny-first one, is refused.
 */
async function answerAllowAuto(
	sessionId: string,
	paneId: string,
	presses: number | undefined,
	dependencies: HerdrPermissionDependencies,
): Promise<Response>
{
	const screen = await dependencies.readScreen(sessionId, paneId);
	const dialog = screen.ok ? parsePermissionDialog(screen.value) : null;
	if (!screen.ok || dialog === null || permissionDialogShape(dialog, screen.value).denyFirst)
	{
		return Response.json(
			DIALOG_MISMATCH,
			{
				status: 409,
			},
		);
	}
	const autoRow = dialog.rows.findIndex((row) => row.kind === "auto");
	const steps =
		autoRow >= 0 ? [[String(autoRow + 1)]] : presses === undefined ? null : permissionDialogSteps(dialog, "allow");
	if (steps === null)
		return Response.json(
			DIALOG_MISMATCH,
			{
				status: 409,
			},
		);

	const sent = await sendSteps(sessionId, paneId, steps, screen.value, dependencies);
	if (!sent.ok) return sent.response;
	if (sent.lastScreen !== null && !(await dialogTookAnswer(sessionId, paneId, sent.lastScreen, dependencies)))
	{
		return Response.json(
			NOT_ACCEPTED,
			{
				status: 409,
			},
		);
	}
	dependencies.clearPendingPermission(sessionId);
	if (autoRow >= 0)
		return Response.json(
			{
				ok: true,
				via: "row" satisfies AllowAutoVia,
			},
		);

	await dependencies.pause();
	const after = await dependencies.readScreen(sessionId, paneId);
	if (!after.ok || showsAnyDialog(after.value))
		return Response.json(
			{
				ok: true,
				via: "none" satisfies AllowAutoVia,
			},
		);
	const response = await dependencies.request(
		{
			id: dependencies.createRequestId(),
			method: "agent.send_keys",
			params:
			{
				target: paneId,
				keys: Array.from(
					{
						length: presses ?? 0,
					},
					() => "shift+tab",
				),
			},
		},
	);
	const via: AllowAutoVia = response.ok ? "shiftTab" : "none";
	return Response.json(
		{
			ok: true,
			via,
		},
	);
}

/**
 * Answer the CLI's tool permission prompt in the session's live herdr pane.
 * Keys are only sent while the hook state or the CLI registry still shows the prompt, so a stale
 * card can never type "1" into the composer of a pane that moved on. The digits
 * come from the dialog's rows on screen; only when no permission question can be
 * read does the PermissionRequest hook's suggestion pick the persistent "2".
 */
export async function handleHerdrPermission(
	request: Request,
	dependencies: HerdrPermissionDependencies = defaultHerdrPermissionDependencies,
): Promise<Response>
{
	const rejection = dependencies.rejectRequest(request);
	if (rejection) return rejection;

	if (!dependencies.writesEnabled())
	{
		return Response.json(
			{
				error: "herdr writes are disabled",
			},
			{
				status: 403,
			},
		);
	}

	const parsed = HerdrPermissionSchema.safeParse(await request.json());
	if (!parsed.success)
	{
		return Response.json(
			{
				error: 'sessionId is required and decision must be "allow", "always", "deny", or "allowAuto"',
			},
			{
				status: 400,
			},
		);
	}
	const {sessionId} = parsed.data;

	if (!dependencies.hasPendingPermission(sessionId))
	{
		return Response.json(
			NOT_PENDING,
			{
				status: 409,
			},
		);
	}

	const target = await dependencies.resolveTarget(sessionId);
	if (!target.ok)
	{
		return Response.json(
			{
				error: target.message,
			},
			{
				status: errorStatus(target.code),
			},
		);
	}
	const {paneId} = target.value;

	if (parsed.data.decision === "allowAuto")
	{
		return answerAllowAuto(sessionId, paneId, parsed.data.presses, dependencies);
	}

	const planned = await permissionSteps(sessionId, paneId, parsed.data.decision, dependencies);
	if (!planned.ok) return planned.response;

	const sent = await sendSteps(sessionId, paneId, planned.steps, planned.screen, dependencies);
	if (!sent.ok) return sent.response;
	const {lastScreen} = sent;

	if (lastScreen !== null && !(await dialogTookAnswer(sessionId, paneId, lastScreen, dependencies)))
	{
		return Response.json(
			NOT_ACCEPTED,
			{
				status: 409,
			},
		);
	}

	// A denial ends the turn with Stop (idle), which never clears the prompt.
	dependencies.clearPendingPermission(sessionId);
	return Response.json(
		{
			ok: true,
		},
	);
}

/**
 * GET: the shape of the permission dialog on screen (deny-first, persistent row,
 * auto row), the local analogue of upstream's `can_use_tool` ask flags. Same
 * guards as the answer; 409 `dialog_not_shown` when no dialog this card answers is up.
 */
export async function handleHerdrPermissionDialog(
	request: Request,
	dependencies: HerdrPermissionDependencies = defaultHerdrPermissionDependencies,
): Promise<Response>
{
	const rejection = dependencies.rejectRequest(request);
	if (rejection) return rejection;
	if (!dependencies.writesEnabled())
	{
		return Response.json(
			{
				error: "herdr writes are disabled",
			},
			{
				status: 403,
			},
		);
	}
	const sessionId = new URL(request.url).searchParams.get("sessionId");
	if (sessionId === null || sessionId === "")
	{
		return Response.json(
			{
				error: "sessionId is required",
			},
			{
				status: 400,
			},
		);
	}
	if (!dependencies.hasPendingPermission(sessionId))
	{
		return Response.json(
			NOT_PENDING,
			{
				status: 409,
			},
		);
	}
	const target = await dependencies.resolveTarget(sessionId);
	if (!target.ok)
	{
		return Response.json(
			{
				error: target.message,
			},
			{
				status: errorStatus(target.code),
			},
		);
	}
	const screen = await dependencies.readScreen(sessionId, target.value.paneId);
	if (!screen.ok)
		return Response.json(
			{
				error: screen.message,
			},
			{
				status: 502,
			},
		);
	const rows = parsePermissionDialog(screen.value);
	if (rows !== null)
		return Response.json(
			{
				dialog: permissionDialogShape(rows, screen.value),
			},
		);
	if (parseOutsideReadFirstPrompt(screen.value) !== null)
		return Response.json(
			{
				dialog: NO_PERSISTENT_SHAPE,
			},
		);
	if (
		!showsPermissionQuestion(screen.value) &&
		(await dependencies.dialogKind(sessionId)) === "outsideReadFirstPrompt"
	)
	{
		return Response.json(
			{
				dialog: NO_PERSISTENT_SHAPE,
			},
		);
	}
	return Response.json(
		{
			error: "The terminal is not showing the permission dialog",
			code: "dialog_not_shown",
		},
		{
			status: 409,
		},
	);
}
