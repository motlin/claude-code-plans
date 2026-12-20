import {describe, expect, it} from "vite-plus/test";

import {codeSurfaceStyle} from "../src/components/panes/code-surface";
import {PaneKindSchema} from "../src/lib/pane-layout";

const PANE_GROUND =
	"light-dark(var(--code-theme-light-bg, var(--cds-page-bg)), var(--code-theme-dark-bg, var(--cds-page-bg)))";

const CODE_SURFACE =
{
	"--cds-page-bg": "var(--upstream-surface-1)",
	"--focus-shadow": "inset 0 0 0 1px var(--cds-page-bg), var(--focus-shadow-ring)",
	"--focus-shadow-danger": "inset 0 0 0 1px var(--cds-page-bg), var(--focus-shadow-danger-ring)",
	background: PANE_GROUND,
	"--epitaxy-transcript-surface": "var(--code-theme-bg)",
	"--scroll-fade-strip-color": PANE_GROUND,
};

describe("codeSurfaceStyle", () =>
{
	it("paints the code theme over upstream's code-surface tiles (file, diff, terminal) and publishes it as the transcript surface", () =>
	{
		expect(
			Object.fromEntries(PaneKindSchema.options.map((kind) => [kind, codeSurfaceStyle(kind) ?? null])),
		).toStrictEqual(
			{
				files: CODE_SURFACE,
				links: null,
				changes: CODE_SURFACE,
				terminal: CODE_SURFACE,
				"background-tasks": null,
				plan: null,
				artifacts: null,
				subagents: null,
				"side-chat": null,
				"session-details": null,
				launcher: null,
			},
		);
	});
});
