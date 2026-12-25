import {describe, expect, it} from "vite-plus/test";
import {type AutoModeSpawn, autoModeSpawnNotice} from "../src/lib/auto-mode-spawn-notice";

const IMPLICIT_AUTO: AutoModeSpawn =
{
	mode: "auto",
	explicitPick: false,
	fallback: true,
	autoModeIsDefault: true,
	noticeEligible: true,
	entryWarningSeen: false,
};

const EXPLICIT_AUTO: AutoModeSpawn =
{
	...IMPLICIT_AUTO,
	explicitPick: true,
	fallback: false,
};

describe("autoModeSpawnNotice", () =>
{
	it("names the one-shot notice a new Auto session owes, the default notice first", () =>
	{
		const notice = (base: AutoModeSpawn, change: Partial<AutoModeSpawn> = {}) =>
			autoModeSpawnNotice(
				{
					...base,
					...change,
				},
			);
		expect(
			{
				implicit: notice(IMPLICIT_AUTO),
				explicit: notice(EXPLICIT_AUTO),
				both: notice(
					EXPLICIT_AUTO,
					{
						fallback: true,
					},
				),
				bothDefaultNoticeSeen: notice(
					EXPLICIT_AUTO,
					{
						fallback: true,
						noticeEligible: false,
					},
				),
				implicitSeen: notice(
					IMPLICIT_AUTO,
					{
						noticeEligible: false,
					},
				),
				explicitSeen: notice(
					EXPLICIT_AUTO,
					{
						entryWarningSeen: true,
					},
				),
				settingsDefault: notice(
					IMPLICIT_AUTO,
					{
						fallback: false,
					},
				),
				notAuto: notice(
					IMPLICIT_AUTO,
					{
						mode: "plan",
					},
				),
				autoNotDefault: [
					notice(
						IMPLICIT_AUTO,
						{
							autoModeIsDefault: false,
						},
					),
					notice(
						EXPLICIT_AUTO,
						{
							autoModeIsDefault: false,
						},
					),
				],
			},
		).toStrictEqual(
			{
				implicit: "fallback_notice",
				explicit: "entry_warning",
				both: "fallback_notice",
				bothDefaultNoticeSeen: "entry_warning",
				implicitSeen: null,
				explicitSeen: null,
				settingsDefault: null,
				notAuto: null,
				autoNotDefault: [null, null],
			},
		);
	});
});
