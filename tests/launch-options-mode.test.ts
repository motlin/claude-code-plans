import {describe, expect, it} from "vite-plus/test";
import {modeChip, modeMenuItems} from "../src/lib/launch-options";

/** Each row's id with its badge, or none. */
function badges(...args: Parameters<typeof modeMenuItems>)
{
	return modeMenuItems(...args).map((item) => [item.id, item.badge ?? null]);
}

describe("modeMenuItems badges (upstream's ar/or over the permission rows)", () =>
{
	it("badges the settings default, recommends Auto when it isn't current, and lets Recommended win a shared row", () =>
	{
		expect(
			{
				autoDefaultOnAuto: badges(
					true,
					{
						defaultMode: "auto",
						current: "auto",
					},
				),
				autoDefaultOnPlan: badges(
					true,
					{
						defaultMode: "auto",
						current: "plan",
					},
				),
				acceptEditsOnPlan: badges(
					true,
					{
						defaultMode: "acceptEdits",
						current: "plan",
					},
				),
				acceptEditsOnAuto: badges(
					true,
					{
						defaultMode: "acceptEdits",
						current: "auto",
					},
				),
				noDefault: badges(
					true,
					{
						defaultMode: null,
						current: "default",
					},
				),
				unlistedBypass: badges(
					false,
					{
						defaultMode: "bypassPermissions",
						current: "plan",
					},
				),
				unknownMode: badges(
					false,
					{
						defaultMode: "nonsense",
						current: "auto",
					},
				),
				managedNonAuto: badges(
					false,
					{
						defaultMode: "acceptEdits",
						current: "plan",
						recommendAuto: false,
					},
				),
				noOptions: badges(false),
			},
		).toStrictEqual(
			{
				autoDefaultOnAuto: [
					["auto", "default"],
					["default", null],
					["acceptEdits", null],
					["plan", null],
					["bypassPermissions", null],
				],
				autoDefaultOnPlan: [
					["auto", "recommended"],
					["default", null],
					["acceptEdits", null],
					["plan", null],
					["bypassPermissions", null],
				],
				acceptEditsOnPlan: [
					["auto", "recommended"],
					["default", null],
					["acceptEdits", "default"],
					["plan", null],
					["bypassPermissions", null],
				],
				acceptEditsOnAuto: [
					["auto", null],
					["default", null],
					["acceptEdits", "default"],
					["plan", null],
					["bypassPermissions", null],
				],
				noDefault: [
					["auto", "recommended"],
					["default", null],
					["acceptEdits", null],
					["plan", null],
					["bypassPermissions", null],
				],
				unlistedBypass: [
					["auto", "recommended"],
					["default", null],
					["acceptEdits", null],
					["plan", null],
				],
				unknownMode: [
					["auto", null],
					["default", null],
					["acceptEdits", null],
					["plan", null],
				],
				managedNonAuto: [
					["auto", null],
					["default", null],
					["acceptEdits", "default"],
					["plan", null],
				],
				noOptions: [
					["auto", null],
					["default", null],
					["acceptEdits", null],
					["plan", null],
				],
			},
		);
	});

	it("keeps the rows otherwise unchanged, with no badge key on an unbadged row", () =>
	{
		expect(
			modeMenuItems(
				true,
				{
					defaultMode: "plan",
					current: "auto",
				},
			),
		).toStrictEqual([
			{
				id: "auto",
				label: "Auto",
				description: "Runs what it judges lower-risk, blocks the rest, rarely asks",
				warning: false,
			},
			{
				id: "default",
				label: "Manual",
				description: "Asks before edits and most commands",
				warning: false,
			},
			{
				id: "acceptEdits",
				label: "Accept edits",
				description: "Edits and deletes project files without asking",
				warning: false,
			},
			{
				id: "plan",
				label: "Plan",
				description: "Explores and presents a plan before editing",
				warning: false,
				badge: "default",
			},
			{
				id: "bypassPermissions",
				label: "Bypass permissions",
				description: "Runs even dangerous commands without asking",
				warning: true,
			},
		]);
	});

	it("moves a model-locked Auto to a disabled last row, after Bypass, carrying the lock note, and drops its Recommended badge", () =>
	{
		const note = "Requires Claude 4.6 or newer";
		const rows = modeMenuItems(
			true,
			{
				defaultMode: null,
				current: "acceptEdits",
			},
			note,
		);
		expect(
			{
				rows: rows.map((item) => [item.id, item.disabled ?? false, item.badge ?? null]),
				last: rows.at(-1),
			},
		).toStrictEqual(
			{
				rows: [
					["default", false, null],
					["acceptEdits", false, null],
					["plan", false, null],
					["bypassPermissions", false, null],
					["auto", true, null],
				],
				last:
				{
					id: "auto",
					label: "Auto",
					description: note,
					warning: false,
					disabled: true,
				},
			},
		);
	});
});

describe("modeChip (upstream's QF)", () =>
{
	it("names any known mode but Auto, warns for Bypass and for Manual under a recommended Auto, and rests on Auto only when it is offered, both only once the badge settings load", () =>
	{
		const badges =
		{
			defaultMode: null,
			recommendAuto: true,
		};
		const open =
		{
			bypassPermissionsAllowed: false,
			badges,
			autoLockNote: null,
		};
		const locked =
		{
			...open,
			autoLockNote: "Requires Claude 4.6 or newer",
		};
		const resting =
		{
			mode: "auto",
			label: "Auto",
		};
		expect(
			{
				unknown: modeChip(
					{
						...open,
						mode: null,
					},
				),
				auto: modeChip(
					{
						...open,
						mode: "auto",
					},
				),
				bypass: modeChip(
					{
						...open,
						mode: "bypassPermissions",
						bypassPermissionsAllowed: true,
					},
				),
				bypassNotOffered: modeChip(
					{
						...open,
						mode: "bypassPermissions",
					},
				),
				manual: modeChip(
					{
						...open,
						mode: "default",
					},
				),
				manualSettling: modeChip(
					{
						...open,
						mode: "default",
						badges: undefined,
					},
				),
				manualNotRecommended: modeChip(
					{
						...open,
						mode: "default",
						badges:
						{
							...badges,
							recommendAuto: false,
						},
					},
				),
				plan: modeChip(
					{
						...open,
						mode: "plan",
					},
				),
				dontAsk: modeChip(
					{
						...open,
						mode: "dontAsk",
					},
				),
				manualLocked: modeChip(
					{
						...locked,
						mode: "default",
					},
				),
				planLocked: modeChip(
					{
						...locked,
						mode: "plan",
					},
				),
			},
		).toStrictEqual(
			{
				unknown: null,
				auto: null,
				bypass:
				{
					label: "Bypass permissions",
					warning: "Claude can modify or delete files without asking",
					resting,
				},
				bypassNotOffered:
				{
					label: "Bypass permissions",
					warning: "Claude can modify or delete files without asking",
					resting,
				},
				manual:
				{
					label: "Manual",
					warning: "Claude asks before making changes. Auto is recommended.",
					resting,
				},
				manualSettling:
				{
					label: "Manual",
				},
				manualNotRecommended:
				{
					label: "Manual",
					resting,
				},
				plan:
				{
					label: "Plan",
					resting,
				},
				dontAsk:
				{
					label: "Don't ask",
					resting,
				},
				manualLocked:
				{
					label: "Manual",
				},
				planLocked:
				{
					label: "Plan",
				},
			},
		);
	});
});
