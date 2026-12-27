// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {SessionAiTitleLine} from "../src/components/session-ai-title-line";
import {STORAGE_KEYS} from "../src/components/settings-context";
import {SettingsProvider} from "../src/components/settings-provider";
import {SessionsSettings} from "../src/components/settings/settings-sections";
import {TITLE_TEXT_START_CLASS} from "../src/components/titlebar-classes";
import {__unreadStoreTesting} from "../src/lib/unread-store";
import {installLocalStorage} from "./fake-storage";

const RENAMED = "claude.ai";
const AI_TITLE = "Parallel do-task workstreams";

beforeEach(() =>
{
	installLocalStorage();
	vi.stubGlobal(
		"matchMedia",
		vi.fn(() => (
		{
			matches: false,
			addEventListener: () =>
			{
			},
			removeEventListener: () =>
			{
			},
		})),
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	__unreadStoreTesting.reset();
});

function hideAiTitles()
{
	localStorage.setItem(STORAGE_KEYS.showAiTitles, "false");
}

describe("session header AI title line", () =>
{
	function aiTitleLine():
	{
		text: string | null | undefined;
		muted: boolean;
		surface: boolean;
		pullsUp: boolean;
		startsWithTitle: boolean;
	} | null
	{
		const line = document.querySelector("[data-session-ai-title]");
		if (line === null) return null;
		return {
			text: line.textContent,
			muted: line.classList.contains("text-ink-muted"),
			surface: line.classList.contains("bg-surface-1"),
			pullsUp: /(^|\s)-m[ty]-/.test(line.className),
			startsWithTitle: TITLE_TEXT_START_CLASS.split(" ").every((name) => line.classList.contains(name)),
		};
	}

	it("shows a differing AI title as a muted line below the titlebar, in line with the renamed title", async () =>
	{
		render(
			<SettingsProvider>
				<SessionAiTitleLine title={RENAMED} aiTitle={AI_TITLE} />
			</SettingsProvider>,
		);
		await act(async () => {});
		expect(aiTitleLine()).toStrictEqual(
			{
				text: AI_TITLE,
				muted: true,
				surface: true,
				pullsUp: false,
				startsWithTitle: true,
			},
		);
	});

	it("renders nothing when the AI title is the title", async () =>
	{
		render(
			<SettingsProvider>
				<SessionAiTitleLine title={AI_TITLE} aiTitle={AI_TITLE} />
			</SettingsProvider>,
		);
		await act(async () => {});
		expect(aiTitleLine()).toBeNull();
	});

	it("renders nothing when Show AI titles is off", async () =>
	{
		hideAiTitles();
		render(
			<SettingsProvider>
				<SessionAiTitleLine title={RENAMED} aiTitle={AI_TITLE} />
			</SettingsProvider>,
		);
		await act(async () => {});
		expect(aiTitleLine()).toBeNull();
	});
});

describe("Settings ▸ Sessions ▸ Show AI titles", () =>
{
	it("defaults on and persists turning it off", async () =>
	{
		render(
			<SettingsProvider>
				<SessionsSettings />
			</SettingsProvider>,
		);
		await act(async () => {});
		const toggle = screen.getByRole(
			"switch",
			{
				name: "Show AI titles",
			},
		);
		const before = toggle.getAttribute("aria-checked");
		act(() =>
		{
			fireEvent.click(toggle);
		});
		expect(
			{
				before,
				after: toggle.getAttribute("aria-checked"),
				stored: localStorage.getItem(STORAGE_KEYS.showAiTitles),
			},
		).toStrictEqual(
			{
				before: "true",
				after: "false",
				stored: "false",
			},
		);
	});
});
