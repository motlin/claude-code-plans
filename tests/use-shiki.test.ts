import type {HighlighterCore, LanguageRegistration} from "@shikijs/core";
import {describe, expect, it, vi} from "vite-plus/test";

const shikiMocks = vi.hoisted(() =>
{
	const importedLanguages: string[] = [];
	const loadedLanguages: string[] = [];
	const typeScriptRegistration =
	{
		name: "typescript",
		scopeName: "source.test.typescript",
		aliases: ["ts", "cts", "mts"],
	} as LanguageRegistration;
	const powerShellRegistration =
	{
		name: "powershell",
		scopeName: "source.test.powershell",
	} as LanguageRegistration;
	const cppRegistration =
	{
		name: "cpp",
		scopeName: "source.test.cpp",
	} as LanguageRegistration;
	const engine =
	{
		name: "test-engine",
	};
	const claudeLight =
	{
		name: "claude-light",
		type: "light",
		settings: [],
	};
	const claudeDark =
	{
		name: "claude-dark",
		type: "dark",
		settings: [],
	};
	const loadLanguage = vi.fn<HighlighterCore["loadLanguage"]>(async (...registrations) =>
	{
		for (const {name, aliases = []} of registrations.flat() as LanguageRegistration[])
		{
			loadedLanguages.push(name, ...aliases);
		}
		return Promise.resolve();
	});
	const highlighter =
	{
		getLoadedLanguages: () => loadedLanguages,
		loadLanguage,
	} as unknown as HighlighterCore;
	const createHighlighterCore = vi.fn<typeof import("@shikijs/core").createHighlighterCore>(async () =>
		Promise.resolve(highlighter),
	);

	return {
		claudeLight,
		cppRegistration,
		createHighlighterCore,
		engine,
		claudeDark,
		highlighter,
		importedLanguages,
		loadLanguage,
		loadedLanguages,
		powerShellRegistration,
		typeScriptRegistration,
	};
});

vi.mock("@shikijs/core", () => (
{
	createHighlighterCore: shikiMocks.createHighlighterCore,
}));

vi.mock("@shikijs/engine-javascript", () => (
{
	createJavaScriptRegexEngine: () => shikiMocks.engine,
}));

vi.mock("../src/lib/claude-light-theme", () => (
{
	claudeLight: shikiMocks.claudeLight,
}));

vi.mock("../src/lib/claude-dark-theme", () => (
{
	claudeDark: shikiMocks.claudeDark,
}));

vi.mock("shiki/langs/typescript.mjs", () =>
{
	shikiMocks.importedLanguages.push("typescript");
	return {
		default: [shikiMocks.typeScriptRegistration],
	};
});

vi.mock("shiki/langs/powershell.mjs", () =>
{
	shikiMocks.importedLanguages.push("powershell");
	return {
		default: [shikiMocks.powerShellRegistration],
	};
});

vi.mock("shiki/langs/cpp.mjs", () =>
{
	shikiMocks.importedLanguages.push("cpp");
	return {
		default: [shikiMocks.cppRegistration],
	};
});

import {getHighlighterVersion, requestLanguage, subscribeHighlighter} from "../src/hooks/use-shiki";

describe("requestLanguage", () =>
{
	it("starts with no grammars, deduplicates aliases, and notifies after loading", async () =>
	{
		const notifiedVersions: number[] = [];
		const unsubscribe = subscribeHighlighter(() =>
		{
			notifiedVersions.push(getHighlighterVersion());
		});

		const firstRequest = requestLanguage("ts");
		const duplicateRequest = requestLanguage("typescript");

		expect(duplicateRequest).toBe(firstRequest);
		await firstRequest;
		await requestLanguage("powershell");
		unsubscribe();

		expect(
			{
				createHighlighterCalls: shikiMocks.createHighlighterCore.mock.calls,
				importedLanguages: shikiMocks.importedLanguages,
				languageLoadCalls: shikiMocks.loadLanguage.mock.calls,
				loadedLanguages: shikiMocks.loadedLanguages,
				notifiedVersions,
			},
		).toStrictEqual(
			{
				createHighlighterCalls: [
					[
						{
							themes: [shikiMocks.claudeLight, shikiMocks.claudeDark],
							langs: [],
							engine: shikiMocks.engine,
						},
					],
				],
				importedLanguages: ["typescript", "powershell"],
				languageLoadCalls: [[[shikiMocks.typeScriptRegistration]], [[shikiMocks.powerShellRegistration]]],
				loadedLanguages: ["typescript", "ts", "cts", "mts", "powershell"],
				notifiedVersions: [1, 2, 3],
			},
		);
	});
});
