import {describe, expect, it} from "vite-plus/test";

import {DIALOG_FOOTER_CLASS, DIALOG_PAD} from "../src/components/ui/dialog-pad";

const PAD_16 =
{
	p: "p-4",
	mx: "-mx-4",
	mb: "-mb-4",
	mt: "-mt-4",
	px: "px-4",
	pb: "pb-4",
	scrollMb: "last:scroll-mb-4",
	maxHList: "max-h-[calc(50vh+16px)]",
	ring: "m-[var(--ring-inner)]",
};

describe("dialog pads (upstream js: _z)", () =>
{
	it("holds the 16px set and the popup markers", () =>
	{
		expect(DIALOG_PAD).toStrictEqual(
			{
				popup:
				{
					"data-cds": "Dialog",
					"data-cds-fizzy": "",
				},
				...PAD_16,
			},
		);
	});

	it("exports upstream RQ's 16px footer", () =>
	{
		expect(DIALOG_FOOTER_CLASS).toBe("mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end");
	});
});
