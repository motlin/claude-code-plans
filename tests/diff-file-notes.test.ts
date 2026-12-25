import {describe, expect, it} from "vite-plus/test";
import {headerTooltip} from "../src/components/changes/diff-file-notes";

describe("headerTooltip", () =>
{
	it("folds the rename, the notes in order, and then the stale suffix over the path", () =>
	{
		const path = "src/a.png";
		const newBinary =
		{
			status: "added",
			binary: true,
		} as const;

		expect(
			{
				plain: headerTooltip(
					{
						path,
						facts: {},
					},
				),
				newBinary: headerTooltip(
					{
						path,
						facts: newBinary,
					},
				),
				renamed: headerTooltip(
					{
						path,
						prevPath: "src/old.png",
						facts: {},
					},
				),
				samePrevPath: headerTooltip(
					{
						path,
						prevPath: path,
						facts: {},
					},
				),
				madeExecutable: headerTooltip(
					{
						path,
						facts:
						{
							modeChange:
							{
								previous: "100644",
								next: "100755",
							},
						},
					},
				),
				stale: headerTooltip(
					{
						path,
						facts: newBinary,
						stale: true,
					},
				),
				replacementPattern: headerTooltip(
					{
						path: "src/$&.png",
						facts:
						{
							binary: true,
						},
						stale: true,
					},
				),
			},
		).toStrictEqual(
			{
				plain: "src/a.png",
				newBinary: "src/a.png (new file) (binary file)",
				renamed: "src/old.png → src/a.png",
				samePrevPath: "src/a.png",
				madeExecutable: "src/a.png (made executable)",
				stale: "src/a.png (new file) (binary file) (changed since you viewed it)",
				replacementPattern: "src/$&.png (binary file) (changed since you viewed it)",
			},
		);
	});
});
