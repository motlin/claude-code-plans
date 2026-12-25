import {describe, expect, it} from "vite-plus/test";
import {panesInViewReminder} from "../src/lib/panes-in-view";
import {MAX_WAITING_REMINDERS, rememberPanesInView} from "../src/lib/panes-in-view-store";
import {handlePanesInViewRequest} from "../src/routes/api/panes-in-view";

const PANES = [
	{
		kind: "files",
		path: "src/alice.ts",
	},
] as const;
const REMINDER = panesInViewReminder(PANES);

async function ask(body: string, headers?: HeadersInit): Promise<string>
{
	const response = await handlePanesInViewRequest(
		new Request(
			"http://127.0.0.1:7526/api/panes-in-view",
			{
				method: "POST",
				body,
				...(headers === undefined
					? {}
					:
						{
							headers,
						}),
			},
		),
	);
	return `${response.status} ${response.headers.get("Content-Type")}\n${await response.text()}`;
}

function hookStdin(sessionId: string, prompt: string): string
{
	return JSON.stringify(
		{
			session_id: sessionId,
			transcript_path: "/tmp/test/session-test-100.jsonl",
			cwd: "/tmp/test/project",
			hook_event_name: "UserPromptSubmit",
			prompt,
		},
	);
}

const NOTHING = "200 text/plain; charset=utf-8\n";

describe("panes-in-view route", () =>
{
	it("answers the reminder once, and only for the session and prompt it was captured with", async () =>
	{
		rememberPanesInView("session-test-100", "Explain this file\n", PANES);

		expect(
			{
				otherSession: await ask(hookStdin("session-test-200", "Explain this file")),
				otherPrompt: await ask(hookStdin("session-test-100", "Typed in the terminal")),
				invalidJson: await ask("{"),
				missingPrompt: await ask('{"session_id":"session-test-100"}'),
				crossSite: await ask(
					hookStdin("session-test-100", "Explain this file"),
					{
						Origin: "https://attacker.example.com",
					},
				),
				first: await ask(hookStdin("session-test-100", "Explain this file")),
				second: await ask(hookStdin("session-test-100", "Explain this file")),
			},
		).toStrictEqual(
			{
				otherSession: NOTHING,
				otherPrompt: NOTHING,
				invalidJson: NOTHING,
				missingPrompt: NOTHING,
				crossSite: '403 application/json\n{"error":"Forbidden"}',
				first: `${NOTHING}${REMINDER}`,
				second: NOTHING,
			},
		);
	});

	it("tells nothing for a prompt sent again with no pane shown", async () =>
	{
		rememberPanesInView("session-test-100", "Explain this file", PANES);
		rememberPanesInView("session-test-100", "Explain this file", []);

		expect(await ask(hookStdin("session-test-100", "Explain this file"))).toBe(NOTHING);
	});

	it("drops the oldest reminder once too many wait", async () =>
	{
		for (let index = 0; index <= MAX_WAITING_REMINDERS; index++)
		{
			rememberPanesInView("session-test-100", `Prompt ${index}`, PANES);
		}

		expect(
			{
				oldest: await ask(hookStdin("session-test-100", "Prompt 0")),
				next: await ask(hookStdin("session-test-100", "Prompt 1")),
				newest: await ask(hookStdin("session-test-100", `Prompt ${MAX_WAITING_REMINDERS}`)),
			},
		).toStrictEqual(
			{
				oldest: NOTHING,
				next: `${NOTHING}${REMINDER}`,
				newest: `${NOTHING}${REMINDER}`,
			},
		);
	});
});
