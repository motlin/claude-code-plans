import {useToast} from "../components/toast-context";
import {transcriptModeLabels} from "../lib/schema-choices";
import
{
	loadTranscriptViewNudge,
	recordTranscriptViewPick,
	saveTranscriptViewNudge,
	type TranscriptMode,
} from "../lib/transcript-mode";

/** Records a pick of a transcript view, offering to make it the default once a second session picks it too. */
export function useTranscriptViewNudge(sessionId: string):
{
	recordPick: (mode: TranscriptMode, view: DefaultTranscriptView) => void;
	makeDefaultWithToast: (mode: TranscriptMode, view: Pick<DefaultTranscriptView, "makeDefault">) => void;
}
{
	const toast = useToast();
	const makeDefaultWithToast = (mode: TranscriptMode, {makeDefault}: Pick<DefaultTranscriptView, "makeDefault">) =>
	{
		makeDefault(mode);
		toast(
			{
				kind: "success",
				message: `${transcriptModeLabels[mode]} is now the default view.`,
			},
		);
	};
	const recordPick = (mode: TranscriptMode, view: DefaultTranscriptView) =>
	{
		const {state, due} = recordTranscriptViewPick(
			loadTranscriptViewNudge(),
			{
				sessionId,
				mode,
				defaultMode: view.defaultMode,
			},
		);
		saveTranscriptViewNudge(state);
		if (!due) return;
		const label = transcriptModeLabels[mode];
		toast(
			{
				kind: "success",
				message: `Make ${label} your default view?`,
				description: `You’ve picked ${label} in more than one session. You can change the default anytime in Settings.`,
				action:
				{
					label: "Make default",
					onAction: () =>
					{
						makeDefaultWithToast(mode, view);
					},
				},
			},
		);
	};
	return {
		recordPick,
		makeDefaultWithToast,
	};
}

interface DefaultTranscriptView
{
	defaultMode: TranscriptMode;
	makeDefault: (mode: TranscriptMode) => void;
}
