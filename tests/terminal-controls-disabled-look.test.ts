import {describe, expect, it} from "vite-plus/test";

import {GHOST_ICON_BUTTON} from "../src/components/panes/terminal-tab-strip";
import {CDS_BUTTON_DISABLED, CDS_ICON_ONLY_DISABLED} from "../src/components/ui/cds-button-disabled";

describe("local-only terminal controls take upstream's cds Button disabled look", () =>
{
	it("gives the tab strip's icon buttons the icon-only look", () =>
	{
		expect(GHOST_ICON_BUTTON.split(" ").filter((name) => name.includes("disabled"))).toStrictEqual([
			...CDS_BUTTON_DISABLED.split(" "),
			CDS_ICON_ONLY_DISABLED,
		]);
	});
});
