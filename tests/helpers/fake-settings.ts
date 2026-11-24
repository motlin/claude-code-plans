import {vi} from "vite-plus/test";

import type {Settings, SettingsContextValue} from "../../src/components/settings-context";
import {outsideProvider} from "../../src/lib/outside-provider";

// The real module, even in files that mock settings-context: a mock factory calls this helper.
const {DEFAULTS} = await vi.importActual<typeof import("../../src/components/settings-context")>(
	"../../src/components/settings-context",
);

/**
 * A full `useSettings()` value: the real defaults with `overrides` on top, so a component never reads a setting the fake
 * left out.
 */
export function fakeSettings(overrides: Partial<Settings> = {}): SettingsContextValue
{
	return {
		settings:
		{
			...DEFAULTS,
			...overrides,
		},
		loaded: true,
		setSetting: () => undefined,
		setVerbosity: () => undefined,
		resetAll: () => undefined,
	};
}

/** Make components rendered outside a SettingsProvider read these settings, until the file ends (tests/setup.ts). */
export function stubSettings(overrides: Partial<Settings> = {}): void
{
	outsideProvider.settings = fakeSettings(overrides);
}
