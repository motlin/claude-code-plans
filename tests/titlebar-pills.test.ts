import {describe, expect, it} from "vite-plus/test";

import {pillPass, pillsCompact, type PillState} from "../src/lib/titlebar-pills";

describe("pillsCompact (upstream qt)", () =>
{
	const base =
	{
		freePx: 0,
		titleClientPx: 50,
		titleNaturalPx: 100,
		pillBudget: 0,
		pillBudgetAtCollapse: 0,
	};

	it("compacts once there is no free space and the title truncates", () =>
	{
		expect(
			{
				truncatedNoFree: pillsCompact(false, base),
				halfPixelFree: pillsCompact(
					false,
					{
						...base,
						freePx: 0.5,
					},
				),
				someFree: pillsCompact(
					false,
					{
						...base,
						freePx: 1,
					},
				),
				titleWhole: pillsCompact(
					false,
					{
						...base,
						titleClientPx: 100,
					},
				),
			},
		).toStrictEqual(
			{
				truncatedNoFree: true,
				halfPixelFree: true,
				someFree: false,
				titleWhole: false,
			},
		);
	});

	it("re-expands only with the pill budget grown past 1px and 96px free", () =>
	{
		const roomy =
		{
			...base,
			freePx: 96,
			pillBudget: 2,
			pillBudgetAtCollapse: 0,
		};
		expect(
			{
				roomy: pillsCompact(true, roomy),
				budgetFlat: pillsCompact(
					true,
					{
						...roomy,
						pillBudget: 1,
					},
				),
				tight: pillsCompact(
					true,
					{
						...roomy,
						freePx: 95,
					},
				),
			},
		).toStrictEqual(
			{
				roomy: false,
				budgetFlat: true,
				tight: true,
			},
		);
	});
});

describe("pillPass (upstream Jt's measure step, compaction only)", () =>
{
	const rest: PillState =
	{
		compact: false,
		pillBudgetAtCollapse: -Infinity,
		compactedThisBurst: false,
	};
	const roomy =
	{
		freePx: 200,
		otherPx: 100,
		titleClientPx: 180,
		titleNaturalPx: 180,
		rootPx: 600,
	};

	it("compacts the pills once the title truncates with no free space, recording the budget", () =>
	{
		expect(
			pillPass(
				{
					freePx: 0,
					otherPx: 200,
					titleClientPx: 40,
					titleNaturalPx: 180,
					rootPx: 300,
				},
				rest,
			),
		).toStrictEqual(
			{
				compact: true,
				pillBudgetAtCollapse: -80,
				compactedThisBurst: true,
			},
		);
	});

	it("refuses to re-expand the pills in the same burst that compacted them", () =>
	{
		expect(
			pillPass(
				roomy,
				{
					compact: true,
					pillBudgetAtCollapse: -80,
					compactedThisBurst: true,
				},
			),
		).toStrictEqual(
			{
				compact: true,
				pillBudgetAtCollapse: 324,
				compactedThisBurst: true,
			},
		);
	});

	it("re-expands after the burst settles when there is room", () =>
	{
		expect(
			pillPass(
				roomy,
				{
					compact: true,
					pillBudgetAtCollapse: -80,
					compactedThisBurst: false,
				},
			),
		).toStrictEqual(
			{
				compact: false,
				pillBudgetAtCollapse: -Infinity,
				compactedThisBurst: false,
			},
		);
	});
});
