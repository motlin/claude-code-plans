import {vi} from "vite-plus/test";

import type {Settings, SettingsContextValue} from "../../src/components/settings-context";

// The real module, even in files that mock settings-context: a mock factory calls this helper.
const {DEFAULTS} = await vi.importActual<typeof import("../../src/components/settings-context")>(
	"../../src/components/settings-context",
);

/**
 * A full `useSettings()` value for mocking settings-context: the real defaults with `overrides` on top, so a component
 * never reads a setting the fake left out.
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
