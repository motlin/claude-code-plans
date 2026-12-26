// @vitest-environment jsdom

import {act, cleanup, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {useSettings} from "../src/components/settings-context";
import {SettingsProvider} from "../src/components/settings-provider";
import type {InterfaceFont} from "../src/lib/appearance";
import {installLocalStorage} from "./fake-storage";

const FONT_ATTRIBUTES = [
	"data-font",
	"data-system-font",
	"data-dyslexic-font",
	"data-atkinson-font",
	"data-interface-font",
] as const;

const NO_ATTRIBUTES =
{
	"data-font": null,
	"data-system-font": null,
	"data-dyslexic-font": null,
	"data-atkinson-font": null,
	"data-interface-font": null,
};
const SYSTEM_ATTRIBUTES =
{
	...NO_ATTRIBUTES,
	"data-font": "system",
	"data-system-font": "",
};
const DYSLEXIC_ATTRIBUTES =
{
	...NO_ATTRIBUTES,
	"data-font": "system",
	"data-dyslexic-font": "",
};

function fontAttributes(): Record<string, string | null>
{
	return Object.fromEntries(FONT_ATTRIBUTES.map((name) => [name, document.documentElement.getAttribute(name)]));
}

let settings: ReturnType<typeof useSettings>;

function SettingsProbe(): null
{
	settings = useSettings();
	return null;
}

function renderProvider(): () => void
{
	return render(
		<SettingsProvider>
			<SettingsProbe />
		</SettingsProvider>,
	).unmount;
}

function choose(font: InterfaceFont): Record<string, string | null>
{
	act(() =>
	{
		settings.setSetting("interfaceFont", font);
	});
	return fontAttributes();
}

beforeEach(() =>
{
	installLocalStorage();
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

describe("SettingsProvider interface font attributes", () =>
{
	it("writes upstream's font attributes on <html> for the stored font and removes them on unmount", () =>
	{
		const result: Record<string, unknown> = {};
		for (const font of ["sans", "system", "dyslexic"])
		{
			localStorage.setItem("ccp-interface-font", font);
			const unmount = renderProvider();
			const mounted = fontAttributes();
			unmount();
			result[font] =
			{
				mounted,
				unmounted: fontAttributes(),
			};
		}
		expect(result).toStrictEqual(
			{
				sans:
				{
					mounted: NO_ATTRIBUTES,
					unmounted: NO_ATTRIBUTES,
				},
				system:
				{
					mounted: SYSTEM_ATTRIBUTES,
					unmounted: NO_ATTRIBUTES,
				},
				dyslexic:
				{
					mounted: DYSLEXIC_ATTRIBUTES,
					unmounted: NO_ATTRIBUTES,
				},
			},
		);
	});

	it("swaps the attributes as the setting goes System → Dyslexic → sans", () =>
	{
		renderProvider();
		expect([choose("system"), choose("dyslexic"), choose("sans")]).toStrictEqual([
			SYSTEM_ATTRIBUTES,
			DYSLEXIC_ATTRIBUTES,
			NO_ATTRIBUTES,
		]);
	});
});
