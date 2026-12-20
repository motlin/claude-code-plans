import {describe, expect, it} from "vite-plus/test";

import {codeSurfaceStyle, paneGroundClass} from "../src/components/panes/code-surface";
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
	it("grounds upstream's code-surface tiles (file, diff, terminal) on surface-1 under the code theme and publishes it as the transcript surface", () =>
	{
		expect(
			Object.fromEntries(
				PaneKindSchema.options.map((kind) => [kind, [paneGroundClass(kind), codeSurfaceStyle(kind) ?? null]]),
			),
		).toStrictEqual(
			{
				files: ["bg-surface-1", CODE_SURFACE],
				links: ["bg-surface-2", null],
				changes: ["bg-surface-1", CODE_SURFACE],
				terminal: ["bg-surface-1", CODE_SURFACE],
				"background-tasks": ["bg-surface-2", null],
				plan: ["bg-surface-2", null],
				artifacts: ["bg-surface-2", null],
				subagents: ["bg-surface-2", null],
				"side-chat": ["bg-surface-2", null],
				"session-details": ["bg-surface-2", null],
				launcher: ["bg-surface-2", null],
			},
		);
	});
});
