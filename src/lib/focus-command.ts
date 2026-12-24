import {commandArg} from "./composer-host-commands";

/** Upstream's uniqueKey for the `/focus` notice, so a repeat replaces the open one. */
export const FOCUS_COMMAND_NOTICE_KEY = "epitaxy-focus-command-notice";

/** What `/focus` reads and switches: a session's transcript view, or the home draft's pick for its session. */
export interface ComposerFocusView
{
	inFocus: () => boolean;
	set: (on: boolean) => void;
}

export type FocusCommandRoute =
	|
	  {
			kind: "refuse";
			toast: string;
	  }
	|
	  {
			kind: "set";
			on: boolean;
			notice: string;
	  };

/** The trimmed argument after `/focus` (case-insensitive), or null when `text` isn't a `/focus` command. */
export function focusCommandArg(text: string): string | null
{
	return commandArg("focus", text);
}

/** Upstream's `onf`: a bare `/focus` toggles, on/off set it (repeats included), and any other argument is refused. */
export function routeFocusCommand(
	arg: string,
	{
		inFocus,
	}:
	{
		inFocus: boolean;
	},
): FocusCommandRoute
{
	const word = arg.toLowerCase();
	if (word !== "" && word !== "on" && word !== "off")
		return {
			kind: "refuse",
			toast: "Unknown argument. Use /focus on or /focus off.",
		};
	const on = word === "" ? !inFocus : word === "on";
	return {
		kind: "set",
		on,
		notice: on ? "Focus view is on." : "Focus view is off.",
	};
}
